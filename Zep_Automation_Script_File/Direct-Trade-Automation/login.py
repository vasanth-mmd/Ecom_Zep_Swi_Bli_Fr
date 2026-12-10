"""
login.py  —  Zepto vendor portal login + OTP  (instrumented build)

What changed vs the previous version, and why:

1. Real keystrokes instead of page.fill().
   page.fill() sets the DOM value and fires one input event. React /
   react-hook-form apps sometimes never register that, so the field
   LOOKS filled in a screenshot while the app's own state is still
   empty -> "Log In" does nothing. We now click the field and type
   character by character, then blur, which is indistinguishable from
   a human for any framework.

2. The login button click is verified, not assumed.
   We snapshot the URL + DOM before clicking and check whether
   anything actually changed. If the page is identical 3s later, the
   click did not submit and that gets logged explicitly.

3. Network capture.
   Every XHR/fetch the portal makes is recorded with its status code
   and response body. This is the single most useful signal: it tells
   you whether the server said "OTP sent", "invalid credentials",
   "403 blocked", or was never called at all.

4. Evidence is captured IMMEDIATELY after the click, not 15s later.
   The old code screenshotted only after the OTP wait timed out, by
   which point any error toast had already auto-dismissed. We now
   capture at +1.5s, +4s, and at the timeout, plus the page HTML.

5. The OTP field is detected with a list of candidate selectors.
   input[name="otp"] was a placeholder from the scaffold. Most vendor
   portals use either autocomplete="one-time-code" or six separate
   maxlength=1 boxes. Both are handled.

Run this file directly for a headed debug run of ONE account:
    py login.py                          -> uses ONLY_ACCOUNT below
    py login.py vasanth@milkymist.com    -> or name it explicitly
    py login.py 3                        -> or give the sheet row number
"""

import json
import logging
import os
import re
import time

from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeoutError

import settings as app_settings
from config import LOG_DIR
from otp_reader import fetch_latest_otp

try:
    from download import download_report
except ImportError:
    # Old project folder without download.py - login still works,
    # the report step is simply skipped.
    download_report = None

logger = logging.getLogger(__name__)

# Which account the standalone debug run below targets. Matched
# case-insensitively against the Username column; a bare number is
# treated as a sheet row instead. Only affects `py login.py` — main.py
# still walks every pending row unless you filter it there too.
ONLY_ACCOUNT = "vasanth@milkymist.com"

DEFAULT_TIMEOUT_MS = 20000
# The OTP verify call chain (WAF challenge -> telemetry -> auth/sign-in)
# can take noticeably longer than a normal page action. Give it its own,
# longer budget so a slow-but-correct OTP isn't declared "rejected" just
# because we stopped watching too early.
OTP_VERIFY_TIMEOUT_MS = 40000
SCREENSHOT_DIR = os.path.join(LOG_DIR, "screenshots")
HTML_DIR = os.path.join(LOG_DIR, "html")
os.makedirs(SCREENSHOT_DIR, exist_ok=True)
os.makedirs(HTML_DIR, exist_ok=True)

# A stock headless Chromium UA string advertises HeadlessChrome, which
# some portals block outright. Present as normal desktop Chrome.
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"
)

EMAIL_SELECTORS = [
    'input[name="email"]',
    'input[type="email"]',
    'input[id*="email" i]',
    'input[placeholder*="email" i]',
]

PASSWORD_SELECTORS = [
    'input[name="password"]',
    'input[type="password"]',
    'input[id*="password" i]',
    'input[placeholder*="password" i]',
]

LOGIN_BUTTON_SELECTORS = [
    'button:has-text("Log In")',
    'button:has-text("Login")',
    'button:has-text("Sign In")',
    'button[type="submit"]',
    '[role="button"]:has-text("Log In")',
]

# Anything here appearing means we reached the OTP screen.
OTP_SELECTORS = [
    'input[autocomplete="one-time-code"]',
    'input[name="otp"]',
    'input[name*="otp" i]',
    'input[id*="otp" i]',
    'input[placeholder*="otp" i]',
    'input[placeholder*="code" i]',
    'input[inputmode="numeric"]',
    'input[maxlength="1"]',
]

OTP_SUBMIT_SELECTORS = [
    'button:has-text("Confirm")',
    'button:has-text("Verify")',
    'button:has-text("Submit")',
    'button:has-text("Continue")',
    'button:has-text("Log In")',
    'button[type="submit"]',
]

# Common toast / inline-validation containers. Used to grab the error
# text the portal shows before it auto-dismisses.
ERROR_SELECTORS = [
    '[role="alert"]',
    '.Toastify__toast',
    '[class*="toast" i]',
    '[class*="error" i]',
    '[class*="helper" i]',
]


# ----------------------------------------------------------------------
# Evidence capture
# ----------------------------------------------------------------------

def _safe(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]", "_", name)


def _capture(page, username: str, tag: str) -> str:
    """Screenshot + page HTML. Never raises."""
    stamp = f"{_safe(username)}_{tag}_{int(time.time())}"
    shot = os.path.join(SCREENSHOT_DIR, stamp + ".png")
    html = os.path.join(HTML_DIR, stamp + ".html")
    try:
        page.screenshot(path=shot, full_page=True)
    except Exception:
        shot = ""
    try:
        with open(html, "w", encoding="utf-8") as fh:
            fh.write(page.content())
    except Exception:
        pass
    return shot


def _visible_error_text(page) -> str:
    """Scrape any visible error/toast/validation text on the page."""
    messages = []
    for selector in ERROR_SELECTORS:
        try:
            locator = page.locator(selector)
            for i in range(min(locator.count(), 6)):
                node = locator.nth(i)
                if not node.is_visible():
                    continue
                text = (node.inner_text() or "").strip()
                if text and text not in messages and len(text) < 300:
                    messages.append(text)
        except Exception:
            continue
    return " | ".join(messages)


def _attach_network_logger(page, sink: list):
    """Record every XHR/fetch the portal makes. Bodies are read later,
    outside the event handler, to avoid blocking Playwright's loop."""

    def on_response(response):
        try:
            if response.request.resource_type not in ("xhr", "fetch"):
                return
            sink.append(response)
        except Exception:
            pass

    page.on("response", on_response)


def _dump_network(sink: list, username: str):
    if not sink:
        logger.error(
            "%s: the page made ZERO xhr/fetch calls - the Log In click never "
            "submitted anything to the server.", username,
        )
        return
    for response in sink:
        body = "<body unavailable>"
        try:
            body = (response.text() or "")[:600].replace("\n", " ")
        except Exception:
            pass
        logger.info(
            "%s: network %s %s -> %s", username, response.request.method,
            response.url[:160], response.status,
        )
        if response.status >= 400 or "otp" in response.url.lower() or "login" in response.url.lower():
            logger.info("%s:   body: %s", username, body)


# ----------------------------------------------------------------------
# Element helpers
# ----------------------------------------------------------------------

def _first_visible(page, selectors, timeout_ms: int = 5000):
    """Return the first selector in the list that resolves to a visible
    element within the budget, or None. Handles page closure gracefully."""
    deadline = time.time() + timeout_ms / 1000
    while time.time() < deadline:
        try:
            # Check if the page is still alive before doing anything.
            if page.is_closed():
                return None, None
            
            for selector in selectors:
                try:
                    locator = page.locator(selector).first
                    if locator.count() and locator.is_visible():
                        return locator, selector
                except Exception:
                    continue
            
            try:
                page.wait_for_timeout(250)
            except Exception as e:
                # Page closed while we were waiting.
                if "closed" in str(e).lower():
                    return None, None
                raise
        except Exception:
            return None, None
    return None, None


def _type_value(page, locator, selector: str, value: str) -> None:
    """Click, clear, then type character by character so framework
    state handlers fire exactly as they would for a human. Verified
    against the DOM afterwards."""
    locator.click()
    locator.fill("")
    locator.press_sequentially(value, delay=45)
    locator.blur()
    page.wait_for_timeout(150)
    actual = locator.input_value()
    if actual != value:
        raise PlaywrightTimeoutError(
            f"{selector!r} holds {actual!r} after typing, expected the full value"
        )


def _page_signature(page) -> str:
    """Cheap fingerprint of the current screen, used to tell whether
    the Log In click changed anything at all."""
    try:
        return f"{page.url}|{len(page.content())}"
    except Exception:
        return page.url


def _safe_wait(page, ms: int) -> bool:
    """page.wait_for_timeout(), but treats the page/context/browser
    having been closed out from under us as a normal outcome instead
    of an unhandled exception. Returns False if the page closed during
    the wait, True if the wait completed normally."""
    try:
        page.wait_for_timeout(ms)
        return True
    except Exception as e:
        if "closed" in str(e).lower():
            return False
        raise


def _fill_otp(page, otp: str) -> bool:
    """Handles both a single OTP input and the six-separate-boxes
    pattern. Returns True if the code was entered."""
    try:
        boxes = page.locator('input[autocomplete="one-time-code"], input[maxlength="1"]')
        count = boxes.count()
        if count >= 4 and count >= len(otp):
            for index, char in enumerate(otp):
                boxes.nth(index).fill(char)
            # Blur the last box explicitly - some frameworks only run
            # their "is this field complete" validation (which enables
            # the submit button) on blur/change, not on every fill().
            try:
                boxes.nth(len(otp) - 1).blur()
            except Exception:
                pass
            page.wait_for_timeout(150)
            return True
    except Exception:
        pass

    locator, selector = _first_visible(page, OTP_SELECTORS, 3000)
    if not locator:
        return False
    _type_value(page, locator, selector, otp)
    return True


def _is_logged_in(page) -> bool:
    """Left the login route, or a post-login element is on screen."""
    try:
        if "/login" not in page.url:
            return True
        for selector in ('text=Dashboard', 'text=Logout', 'text=Sign out', '[href*="dashboard" i]'):
            if page.locator(selector).count():
                return True
    except Exception:
        pass
    return False


# ----------------------------------------------------------------------
# Main flow
# ----------------------------------------------------------------------

def _run_download(page, username: str, result: dict) -> None:
    """
    Post-login step: request the PO report and save the CSV, reusing this
    same authenticated page - no second login, no second OTP.

    A failure here never turns a good login into a failed one. The login
    itself worked, so the row is marked PARTIAL: that keeps the evidence
    in the sheet AND lets should_process() pick it up on the next run,
    whereas SUCCESS would skip it forever with no file on disk.
    """
    if download_report is None:
        logger.warning("download.py not present - skipping the report download step")
        return

    if not app_settings.get_bool("DOWNLOAD_AFTER_LOGIN", True):
        logger.info("DOWNLOAD_AFTER_LOGIN is off - stopping after login")
        return

    login_remarks = result.get("remarks") or "Login completed successfully"

    try:
        outcome = download_report(page, username)
    except Exception as err:
        logger.exception("%s: report download raised", username)
        result["status"] = "PARTIAL"
        result["remarks"] = f"{login_remarks}. Report download error: {err}"
        return

    result["file"] = outcome.get("file", "")
    result["files"] = outcome.get("files", [])
    result["slices"] = outcome.get("slices", [])
    result["rebuild"] = outcome.get("rebuild", False)
    result["request_id"] = outcome.get("request_id", "")

    if outcome.get("ok"):
        result["remarks"] = f"{login_remarks}. {outcome.get('remarks')}"
    else:
        result["status"] = "PARTIAL"
        result["remarks"] = f"{login_remarks}. Report download failed: {outcome.get('remarks')}"


def login_and_get_status(account: dict) -> dict:
    """
    Runs the full login + OTP flow for one account dict from
    sheets.get_accounts().

    Returns {"status": "SUCCESS"|"FAILED", "otp": str, "remarks": str}
    """
    username = account["username"]
    password = account["password"]
    login_url = account.get("link") or app_settings.get(
        "ZEPTO_LOGIN_URL", "https://brands.zepto.co.in/login"
    )
    # Default flipped to False: watch it run until the flow is proven,
    # then set HEADLESS=true in the Settings tab.
    headless = app_settings.get_bool("HEADLESS", False)

    result = {"status": "FAILED", "otp": "", "remarks": ""}
    network = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=headless,
            args=["--disable-blink-features=AutomationControlled"],
        )
        context = browser.new_context(
            user_agent=USER_AGENT,
            viewport={"width": 1440, "height": 900},
            locale="en-IN",
            accept_downloads=True,
        )
        page = context.new_page()
        page.set_default_timeout(DEFAULT_TIMEOUT_MS)
        _attach_network_logger(page, network)

        try:
            page.goto(login_url, wait_until="domcontentloaded")
            page.wait_for_timeout(1200)  # let the SPA hydrate before typing

            email_field, email_selector = _first_visible(page, EMAIL_SELECTORS, 10000)
            if not email_field:
                _capture(page, username, "no_email_field")
                result["remarks"] = "Email field not found on the login page"
                return result

            password_field, password_selector = _first_visible(page, PASSWORD_SELECTORS, 10000)
            if not password_field:
                _capture(page, username, "no_password_field")
                result["remarks"] = "Password field not found on the login page"
                return result

            _type_value(page, email_field, email_selector, username)
            _type_value(page, password_field, password_selector, password)

            button, button_selector = _first_visible(page, LOGIN_BUTTON_SELECTORS, 8000)
            if not button:
                _capture(page, username, "no_login_button")
                result["remarks"] = "Log In button not found"
                return result

            if button.is_disabled():
                # The app is telling us it does not consider the form valid.
                _capture(page, username, "login_button_disabled")
                result["remarks"] = (
                    "Log In button is disabled - the app did not register the typed credentials"
                )
                logger.error("%s: %s", username, result["remarks"])
                return result

            before = _page_signature(page)
            logger.info("%s: clicking %s", username, button_selector)
            button.click()

            # Evidence while any error toast is still on screen.
            try:
                page.wait_for_timeout(1500)
            except Exception as e:
                if "closed" in str(e).lower():
                    _capture(page, username, "browser_closed_after_click")
                    logger.error(
                        "%s: browser closed immediately after the click (%s). "
                        "Zepto may be blocking headless Chromium. Try HEADLESS=false "
                        "in the Settings sheet to debug visually.",
                        username, e,
                    )
                    result["remarks"] = "Browser was closed by the portal immediately after login click"
                    return result
                raise
            
            early_error = _visible_error_text(page)
            _capture(page, username, "t+1.5s_after_click")
            try:
                page.wait_for_timeout(2500)
            except Exception:
                pass
            late_error = _visible_error_text(page)
            _capture(page, username, "t+4s_after_click")

            error_text = " | ".join(x for x in (early_error, late_error) if x)
            if error_text:
                logger.error("%s: portal showed: %s", username, error_text)

            if _page_signature(page) == before:
                logger.error(
                    "%s: page is byte-identical 4s after the click - nothing was submitted.",
                    username,
                )

            # Now wait for the OTP screen.
            try:
                otp_field, otp_selector = _first_visible(page, OTP_SELECTORS, DEFAULT_TIMEOUT_MS)
            except Exception as e:
                if "closed" in str(e).lower():
                    result["remarks"] = "Browser was closed while waiting for OTP screen"
                    logger.error("%s: %s", username, result["remarks"])
                    return result
                raise

            if not otp_field:
                if page.is_closed():
                    result["remarks"] = "Browser was closed before OTP screen appeared"
                    return result
                
                if _is_logged_in(page):
                    result["status"] = "SUCCESS"
                    sess_path = os.path.join(LOG_DIR, f"session_{_safe(username)}.json")
                    os.makedirs(os.path.dirname(os.path.abspath(sess_path)), exist_ok=True)
                    try:
                        context.storage_state(path=sess_path)
                    except Exception as se:
                        logger.warning("%s: failed to save session file directly (%s), trying state dump: %s", username, se, sess_path)
                        try:
                            st = context.storage_state()
                            with open(sess_path, "w", encoding="utf-8") as sf:
                                json.dump(st, sf)
                        except Exception as se2:
                            logger.warning("%s: session state dump write failed: %s", username, se2)
                    _run_download(page, username, result)
                    return result

                shot = _capture(page, username, "no_otp_field")
                _dump_network(network, username)
                
                # Check if we even have a network log. If not, the form was never
                # submitted, and the button click didn't do anything.
                if not network:
                    result["remarks"] = (
                        "Log In button click did not submit the form to the server "
                        "(zero network requests detected). Portal may be blocking automation."
                    )
                else:
                    result["remarks"] = (
                        f"OTP screen never appeared. Portal message: {error_text or 'none visible'}"
                    )
                logger.error(
                    "%s: no OTP screen. URL: %s. Screenshot: %s", username, page.url, shot,
                )
                return result

            logger.info("%s: OTP screen detected via %s", username, otp_selector)
            # The OTP email for THIS attempt is often still in flight when the
            # OTP screen appears. Give it time to land before polling, so we
            # don't spend the poll timeout catching it late. (fetch_latest_otp
            # only looks at the newest UNREAD email and marks it read once
            # used, so a stale already-read OTP from an earlier attempt can't
            # be returned here.)
            prefetch_wait_sec = app_settings.get_int("OTP_PREFETCH_WAIT_SEC", 15)
            page.wait_for_timeout(prefetch_wait_sec * 1000)

            max_attempts = app_settings.get_int("OTP_MAX_ATTEMPTS", 3)
            otp = None
            otp_accepted = False

            for attempt in range(1, max_attempts + 1):
                # fetch_latest_otp only ever returns an UNREAD email and
                # marks it read as soon as it's used, so every call here -
                # including retries - is guaranteed to wait for a genuinely
                # new email rather than re-reading the one that just failed.
                otp = fetch_latest_otp(sender_filter="zepto")

                if not otp:
                    _capture(page, username, "otp_not_received")
                    result["remarks"] = (
                        f"OTP screen reached but no OTP email arrived in time "
                        f"(attempt {attempt}/{max_attempts})"
                    )
                    break

                result["otp"] = otp

                if not _fill_otp(page, otp):
                    _capture(page, username, "otp_fill_failed")
                    result["remarks"] = f"Could not type OTP {otp} into the page"
                    break

                # Wait after the OTP is typed, before clicking Confirm. Some
                # portals run their own async validation/resend-timer logic
                # right after the field fills, and clicking too early can
                # hit the button before it's actually ready.
                confirm_delay_sec = app_settings.get_int("OTP_CONFIRM_DELAY_SEC", 25)
                if not _safe_wait(page, confirm_delay_sec * 1000):
                    logger.info(
                        "%s: page/context closed during the pre-Confirm wait - "
                        "treating as a successful, fast navigation",
                        username,
                    )
                    otp_accepted = True
                    break

                submit, submit_selector = _first_visible(page, OTP_SUBMIT_SELECTORS, 5000)

                if submit:
                    # The button can start disabled and only enable once the
                    # framework's own validation sees the completed OTP -
                    # give it a moment rather than clicking blind or bailing.
                    enable_deadline = time.time() + 3
                    while submit.is_disabled() and time.time() < enable_deadline:
                        page.wait_for_timeout(200)

                    if submit.is_disabled():
                        _capture(page, username, "otp_submit_disabled")
                        logger.warning(
                            "%s: OTP submit button (%s) still disabled after filling "
                            "OTP %s - clicking anyway (attempt %s/%s)",
                            username, submit_selector, otp, attempt, max_attempts,
                        )

                    logger.info("%s: clicking OTP submit %s", username, submit_selector)
                    submit.click()
                else:
                    logger.info(
                        "%s: no OTP submit button matched, pressing Enter instead",
                        username,
                    )
                    page.keyboard.press("Enter")

                # Evidence right after the click, same as the credentials step,
                # so a rejection toast (or proof nothing happened) is captured
                # before it can auto-dismiss. If the page closed already (a
                # fast, successful navigation can do this), that's success,
                # not an error - skip straight to checking the outcome.
                if not _safe_wait(page, 1500):
                    logger.info(
                        "%s: page/context closed right after the OTP click - "
                        "treating as a successful, fast navigation",
                        username,
                    )
                    otp_accepted = True
                    break

                otp_error = _visible_error_text(page)
                _capture(page, username, "otp_t+1.5s_after_click")

                try:
                    # This is the "wait until the OTP page closed" check -
                    # the portal navigating off /login is what counts as
                    # the OTP being accepted. Uses a longer budget than a
                    # normal page action: the real WAF-challenge/telemetry/
                    # sign-in call chain can run past 20s even for a
                    # correct OTP.
                    page.wait_for_function(
                        "() => !window.location.pathname.includes('/login')",
                        timeout=OTP_VERIFY_TIMEOUT_MS,
                    )
                    otp_accepted = True
                    break
                except PlaywrightTimeoutError:
                    logger.warning(
                        "%s: OTP %s rejected, portal stayed on login route "
                        "(attempt %s/%s)%s",
                        username, otp, attempt, max_attempts,
                        f". Portal message: {otp_error}" if otp_error else "",
                    )
                    if attempt < max_attempts:
                        # Don't fetch again immediately - give a fresh OTP
                        # email a moment to actually arrive before the next
                        # fetch_latest_otp call starts polling for it.
                        if not _safe_wait(page, prefetch_wait_sec * 1000):
                            logger.info(
                                "%s: page/context closed while waiting to retry - "
                                "treating as a successful, late navigation",
                                username,
                            )
                            otp_accepted = True
                            break
                        continue
                    shot = _capture(page, username, "otp_rejected")
                    _dump_network(network, username)
                    result["remarks"] = (
                        f"OTP {otp} submitted but the portal stayed on the login route "
                        f"after {max_attempts} attempt(s). "
                        f"Message: {_visible_error_text(page) or 'none visible'}"
                    )
                    logger.error("%s: %s Screenshot: %s", username, result["remarks"], shot)
                except Exception as e:
                    if "closed" in str(e).lower():
                        logger.info(
                            "%s: page/context closed while waiting for OTP "
                            "verification - treating as a successful, late "
                            "navigation",
                            username,
                        )
                        otp_accepted = True
                        break
                    raise

            if not otp_accepted:
                return result

            sess_path = os.path.join(LOG_DIR, f"session_{_safe(username)}.json")
            os.makedirs(os.path.dirname(os.path.abspath(sess_path)), exist_ok=True)
            try:
                context.storage_state(path=sess_path)
            except Exception as se:
                logger.warning("%s: failed to save session file directly (%s), trying state dump: %s", username, se, sess_path)
                try:
                    st = context.storage_state()
                    with open(sess_path, "w", encoding="utf-8") as sf:
                        json.dump(st, sf)
                except Exception as se2:
                    logger.warning("%s: session state dump write failed: %s", username, se2)

            result["status"] = "SUCCESS"
            result["remarks"] = "Login completed successfully"

            # Same page, same cookies - go straight on to the report.
            _run_download(page, username, result)

        except PlaywrightTimeoutError as err:
            shot = _capture(page, username, "timeout")
            _dump_network(network, username)
            logger.error("Timeout during login for %s: %s. Screenshot: %s", username, err, shot)
            result["remarks"] = f"Timeout: {err}"
        except Exception as err:
            shot = _capture(page, username, "error")
            _dump_network(network, username)
            logger.exception("Unexpected error during login for %s. Screenshot: %s", username, shot)
            result["remarks"] = f"Error: {err}"
        finally:
            context.close()
            browser.close()

    return result


# ----------------------------------------------------------------------
# Standalone debug run:  py login.py
# ----------------------------------------------------------------------

if __name__ == "__main__":
    import sys
    from sheets import get_accounts

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=[logging.StreamHandler(sys.stdout)],
    )

    accounts = get_accounts()
    if not accounts:
        print("No accounts came back from the sheet - fix that first.")
        sys.exit(1)

    wanted = (sys.argv[1] if len(sys.argv) > 1 else ONLY_ACCOUNT).strip()

    if wanted.isdigit():
        matches = [a for a in accounts if str(a.get("row")) == wanted]
    else:
        matches = [
            a for a in accounts
            if wanted.lower() in str(a.get("username", "")).lower()
        ]

    if not matches:
        print(f"No row in the sheet matches {wanted!r}. Available:")
        for a in accounts:
            print(f"  row {a['row']}: {a['username']}")
        sys.exit(1)

    if len(matches) > 1:
        print(f"{wanted!r} matches more than one row - be more specific:")
        for a in matches:
            print(f"  row {a['row']}: {a['username']}")
        sys.exit(1)

    target = matches[0]
    print(f"Debug run for row {target['row']} ({target['username']})")
    print(json.dumps(login_and_get_status(target), indent=2))