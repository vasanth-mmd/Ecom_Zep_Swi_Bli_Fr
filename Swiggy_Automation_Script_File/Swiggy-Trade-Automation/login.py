"""
login.py  —  Swiggy Instamart Supply / Brand Portal login + OTP (instrumented build)

What changed vs the previous version, and why:

1. Real keystrokes & event dispatching for OTP fields.
   Swiggy Instamart uses a 6-digit OTP component that requires native
   keystrokes and event dispatching for React reactive state to register
   each digit properly without losing focus.

2. Auto-submit detection on the 6th digit.
   When the 6th digit is entered, the portal often auto-submits and
   redirects immediately. We detect this immediately.

3. Safe session saving without FileNotFoundError.
   Guarantees that the session directory exists before writing the
   storage state to disk using native json.dump.

4. Verified Submit button interaction.
   Expanded candidate selectors for Confirm / Submit / Verify buttons
   with disabled-state waiting and graceful fallback to Enter.

5. Targeted Outlook COM inbox search.
   Finds the specific target mailbox (e.g. trade@milkymist.com) with
   fast 2s polling intervals.
"""

import json
import logging
import os
import re
import time
from typing import Any

from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeoutError

import settings as app_settings
from config import LOG_DIR
from otp_reader import fetch_latest_otp

try:
    from download import download_report
except ImportError:
    download_report = None

logger = logging.getLogger(__name__)

ONLY_ACCOUNT = "trade@milkymist.com"

DEFAULT_TIMEOUT_MS = 20000
OTP_VERIFY_TIMEOUT_MS = 40000

# Ensure directories exist
os.makedirs(LOG_DIR, exist_ok=True)
SCREENSHOT_DIR = os.path.join(LOG_DIR, "screenshots")
HTML_DIR = os.path.join(LOG_DIR, "html")
os.makedirs(SCREENSHOT_DIR, exist_ok=True)
os.makedirs(HTML_DIR, exist_ok=True)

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
    'button:has-text("Send OTP")',
    'button:has-text("Get OTP")',
    'button:has-text("Request OTP")',
    'button:has-text("Log In")',
    'button:has-text("Login")',
    'button:has-text("Sign In")',
    'button[type="submit"]',
    '[role="button"]:has-text("Send OTP")',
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
    'button:has-text("Verify OTP")',
    'button:has-text("Confirm")',
    'button:has-text("Verify")',
    'button:has-text("Submit")',
    'button:has-text("Continue")',
    'button:has-text("Proceed")',
    'button:has-text("Login")',
    'button:has-text("Log In")',
    'button[type="submit"]',
    '[role="button"]:has-text("Verify OTP")',
    '[role="button"]:has-text("Verify")',
    '[role="button"]:has-text("Confirm")',
    '[role="button"]:has-text("Submit")',
]

# Common toast / inline-validation containers.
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
    """Record every XHR/fetch the portal makes."""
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
    """Return the first selector in the list that resolves to a visible element."""
    deadline = time.time() + timeout_ms / 1000
    while time.time() < deadline:
        try:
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
                if "closed" in str(e).lower():
                    return None, None
                raise
        except Exception:
            return None, None
    return None, None


def _type_value(page, locator, selector: str, value: str) -> None:
    """Click, clear, then type character by character so framework
    state handlers fire exactly as they would for a human."""
    locator.click()
    locator.fill("")
    locator.press_sequentially(value, delay=45)
    locator.blur()
    page.wait_for_timeout(150)
    actual = locator.input_value()
    if actual != value:
        logger.warning(
            "%s holds %r after typing, expected %r (continuing anyway)",
            selector, actual, value
        )


def _page_signature(page) -> str:
    """Cheap fingerprint of the current screen."""
    try:
        return f"{page.url}|{len(page.content())}"
    except Exception:
        return page.url


def _safe_wait(page, ms: int) -> bool:
    """page.wait_for_timeout(), handling closed pages gracefully."""
    try:
        page.wait_for_timeout(ms)
        return True
    except Exception as e:
        if "closed" in str(e).lower():
            return False
        raise


def _fill_otp(page, otp: str) -> bool:
    """Handles both single OTP inputs and the separate 6-digit-boxes pattern (Swiggy).
    Dispatches native keyboard sequence typing and DOM events to ensure
    framework state handlers register every digit."""
    clean_otp = str(otp).strip()
    if not clean_otp:
        return False

    if _is_logged_in(page):
        return True

    # --- Strategy 1: find a group of individual digit boxes (e.g. 6 boxes) ---
    box_selectors = [
        'input[autocomplete="one-time-code"]',
        'input[maxlength="1"]',
        'input[inputmode="numeric"]',
        'input[id*="otp" i]',
        'input[name*="otp" i]',
        'input[class*="otp" i]',
        'input[placeholder*="code" i]',
    ]

    for sel in box_selectors:
        try:
            boxes = page.locator(sel)
            count = boxes.count()
            if count >= len(clean_otp):
                logger.info("OTP fill: found %d digit boxes matching %r", count, sel)

                # Method A: Focus first box and type sequence via keyboard
                try:
                    first_box = boxes.nth(0)
                    first_box.click(timeout=1500)
                    page.keyboard.type(clean_otp, delay=90)
                    page.wait_for_timeout(200)

                    filled_chars = []
                    for i in range(len(clean_otp)):
                        try:
                            v = boxes.nth(i).input_value()
                            filled_chars.append(v)
                        except Exception:
                            pass

                    if "".join(filled_chars) == clean_otp:
                        logger.info("OTP fill: sequence typing filled all boxes successfully (%s)", "".join(filled_chars))
                        try:
                            boxes.nth(len(clean_otp) - 1).blur()
                        except Exception:
                            pass
                        return True
                except Exception as e:
                    logger.debug("Sequence typing note: %s", e)

                # Method B: Individual box filling with event dispatch
                logger.info("OTP fill: filling each box individually")
                for index, char in enumerate(clean_otp):
                    try:
                        box = boxes.nth(index)
                        box.click(timeout=1500)
                        box.fill("")
                        box.press_sequentially(char, delay=50)
                        try:
                            box.evaluate("""(el, val) => {
                                el.value = val;
                                el.dispatchEvent(new Event('input', { bubbles: true }));
                                el.dispatchEvent(new Event('change', { bubbles: true }));
                            }""", char)
                        except Exception:
                            pass
                    except Exception as err:
                        logger.warning("Error filling digit box %d: %s", index, err)

                try:
                    boxes.nth(len(clean_otp) - 1).blur()
                except Exception:
                    pass
                page.wait_for_timeout(250)
                return True
        except Exception:
            continue

    # --- Strategy 2: single combined OTP input ---
    locator, selector = _first_visible(page, OTP_SELECTORS, 3000)
    if locator:
        logger.info("OTP fill: typing full OTP into single field %s", selector)
        try:
            locator.click(timeout=2000)
            locator.fill("")
            locator.press_sequentially(clean_otp, delay=50)
            try:
                locator.evaluate("""(el, val) => {
                    el.value = val;
                    el.dispatchEvent(new Event('input', { bubbles: true }));
                    el.dispatchEvent(new Event('change', { bubbles: true }));
                }""", clean_otp)
            except Exception:
                pass
            locator.blur()
            page.wait_for_timeout(250)
            return True
        except Exception as err:
            logger.warning("Error filling single OTP field %s: %s", selector, err)

    logger.warning("OTP fill: no OTP input found on page")
    return False


def _is_logged_in(page) -> bool:
    """Left the login route, or a post-login element is on screen."""
    try:
        if page.is_closed():
            return False
        url = page.url.lower()
        if "/login" not in url and ("instamart" in url or "partner" in url or "swiggy" in url):
            return True
        for selector in ('text=Dashboard', 'text=Logout', 'text=Sign out', '[href*="dashboard" i]', 'text=Supply Portal', 'text=Brand Portal', 'text=Sales Insights'):
            if page.locator(selector).count() > 0:
                return True
    except Exception:
        pass
    return False


# ----------------------------------------------------------------------
# Main flow
# ----------------------------------------------------------------------

def _run_download(page, username: str, result: dict) -> None:
    """Post-login step: request the PO report and save the CSV."""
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


def login_and_get_status(account: dict) -> dict[str, Any]:
    """Runs the full login + OTP flow for one account dict from sheets.get_accounts()."""
    username = account["username"]
    password = account.get("password", "")
    login_url = str(
        account.get("link")
        or app_settings.get("ZEPTO_LOGIN_URL", "https://partner.instamart.in/instamart/sales-insights")
        or "https://partner.instamart.in/instamart/sales-insights"
    )
    headless = app_settings.get_bool("HEADLESS", False)

    result: dict[str, Any] = {"status": "FAILED", "otp": "", "remarks": ""}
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
            page.wait_for_timeout(1200)

            email_field, email_selector = _first_visible(page, EMAIL_SELECTORS, 10000)
            if not email_field:
                _capture(page, username, "no_email_field")
                result["remarks"] = "Email field not found on the login page"
                return result

            _type_value(page, email_field, email_selector, username)

            password_field, password_selector = _first_visible(page, PASSWORD_SELECTORS, 4000)
            if password_field and password:
                _type_value(page, password_field, password_selector, password)
            elif password_field and not password:
                _capture(page, username, "password_required_but_missing")
                result["remarks"] = "Portal is asking for a password but none is set in the sheet"
                return result

            button, button_selector = _first_visible(page, LOGIN_BUTTON_SELECTORS, 8000)
            if not button:
                _capture(page, username, "no_login_button")
                result["remarks"] = "Log In / Send OTP button not found"
                return result

            if button.is_disabled():
                _capture(page, username, "login_button_disabled")
                result["remarks"] = "Log In / Send OTP button is disabled - credentials not registered"
                logger.error("%s: %s", username, result["remarks"])
                return result

            before = _page_signature(page)
            logger.info("%s: clicking %s", username, button_selector)
            button.click()

            try:
                page.wait_for_timeout(1500)
            except Exception as e:
                if "closed" in str(e).lower():
                    _capture(page, username, "browser_closed_after_click")
                    result["remarks"] = "Browser was closed by the portal immediately after login click"
                    return result
                raise
            
            early_error = _visible_error_text(page)
            _capture(page, username, "t+1.5s_after_click")
            try:
                page.wait_for_timeout(2000)
            except Exception:
                pass
            late_error = _visible_error_text(page)
            _capture(page, username, "t+3.5s_after_click")

            error_text = " | ".join(x for x in (early_error, late_error) if x)
            if error_text:
                logger.error("%s: portal showed: %s", username, error_text)

            # Wait for OTP screen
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
                    result["remarks"] = "Login successful without OTP step"
                    session_path = os.path.join(LOG_DIR, f"session_{_safe(username)}.json")
                    os.makedirs(os.path.dirname(os.path.abspath(session_path)), exist_ok=True)
                    try:
                        state = context.storage_state()
                        with open(session_path, "w", encoding="utf-8") as sf:
                            json.dump(state, sf, indent=2)
                        logger.info("%s: session saved to %s", username, session_path)
                    except Exception as err:
                        logger.warning("%s: could not save session: %s", username, err)
                    _run_download(page, username, result)
                    return result

                shot = _capture(page, username, "no_otp_field")
                _dump_network(network, username)
                
                if not network:
                    result["remarks"] = (
                        "Log In / Send OTP button click did not submit the form to the server "
                        "(zero network requests detected)."
                    )
                else:
                    result["remarks"] = (
                        f"OTP screen never appeared. Portal message: {error_text or 'none visible'}"
                    )
                logger.error("%s: no OTP screen. URL: %s. Screenshot: %s", username, page.url, shot)
                return result

            logger.info("%s: OTP screen detected via %s", username, otp_selector)
            
            # Brief prefetch pause
            prefetch_wait_sec = app_settings.get_int("OTP_PREFETCH_WAIT_SEC", 3)
            page.wait_for_timeout(prefetch_wait_sec * 1000)

            max_attempts = app_settings.get_int("OTP_MAX_ATTEMPTS", 3)
            otp = None
            otp_accepted = False

            for attempt in range(1, max_attempts + 1):
                sender_filter = str(app_settings.get("OTP_SENDER_FILTER", "instamart") or "instamart")
                otp = fetch_latest_otp(sender_filter=sender_filter, target_account=username)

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

                # Check if typing the OTP auto-submitted and navigated!
                if _is_logged_in(page) or (not page.url.endswith("/login") and "/login" not in page.url.lower()):
                    logger.info("%s: portal auto-submitted on OTP entry and navigated to %s", username, page.url)
                    otp_accepted = True
                    break

                # Brief settle delay
                confirm_delay_sec = app_settings.get_int("OTP_CONFIRM_DELAY_SEC", 1)
                if not _safe_wait(page, confirm_delay_sec * 1000):
                    logger.info("%s: page closed during confirm delay - treating as navigation", username)
                    otp_accepted = True
                    break

                if _is_logged_in(page) or "/login" not in page.url.lower():
                    logger.info("%s: portal navigated after confirm delay", username)
                    otp_accepted = True
                    break

                submit, submit_selector = _first_visible(page, OTP_SUBMIT_SELECTORS, 4000)

                if submit:
                    enable_deadline = time.time() + 2.0
                    while submit.is_disabled() and time.time() < enable_deadline:
                        page.wait_for_timeout(150)

                    if submit.is_disabled():
                        _capture(page, username, "otp_submit_disabled")
                        logger.warning(
                            "%s: OTP submit button (%s) still disabled after filling OTP %s - clicking anyway",
                            username, submit_selector, otp,
                        )

                    logger.info("%s: clicking OTP submit %s", username, submit_selector)
                    try:
                        submit.click(timeout=4000)
                    except Exception as e:
                        logger.warning("%s: error clicking submit: %s, pressing Enter", username, e)
                        page.keyboard.press("Enter")
                else:
                    logger.info("%s: no OTP submit button matched, pressing Enter", username)
                    page.keyboard.press("Enter")

                if not _safe_wait(page, 1500):
                    logger.info("%s: page closed right after OTP submit - treating as navigation", username)
                    otp_accepted = True
                    break

                otp_error = _visible_error_text(page)
                _capture(page, username, "otp_t+1.5s_after_click")

                try:
                    page.wait_for_function(
                        "() => !window.location.pathname.includes('/login')",
                        timeout=OTP_VERIFY_TIMEOUT_MS,
                    )
                    otp_accepted = True
                    break
                except PlaywrightTimeoutError:
                    if _is_logged_in(page):
                        otp_accepted = True
                        break

                    logger.warning(
                        "%s: OTP %s rejected, portal stayed on login route (attempt %s/%s)%s",
                        username, otp, attempt, max_attempts,
                        f". Portal message: {otp_error}" if otp_error else "",
                    )
                    if attempt < max_attempts:
                        if not _safe_wait(page, prefetch_wait_sec * 1000):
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
                    if "closed" in str(e).lower() or _is_logged_in(page):
                        otp_accepted = True
                        break
                    raise

            if not otp_accepted:
                return result

            session_path = os.path.join(LOG_DIR, f"session_{_safe(username)}.json")
            os.makedirs(os.path.dirname(os.path.abspath(session_path)), exist_ok=True)
            try:
                state = context.storage_state()
                with open(session_path, "w", encoding="utf-8") as sf:
                    json.dump(state, sf, indent=2)
                logger.info("%s: session saved to %s", username, session_path)
            except Exception as err:
                logger.warning("%s: failed to save storage_state: %s", username, err)

            result["status"] = "SUCCESS"
            result["remarks"] = "Login completed successfully"

            post_login_settle = app_settings.get_int("POST_LOGIN_SETTLE_SEC", 3)
            logger.info("%s: waiting %ss for portal to settle after login", username, post_login_settle)
            try:
                page.wait_for_url(
                    lambda url: "/login" not in url.lower() and "/account-select" not in url.lower(),
                    timeout=post_login_settle * 1000,
                )
            except Exception:
                pass
            try:
                page.wait_for_load_state("domcontentloaded", timeout=post_login_settle * 1000)
            except Exception:
                pass

            logger.info("%s: post-login URL: %s", username, page.url)

            # Same page, same cookies - continue to report download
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
            try:
                context.close()
                browser.close()
            except Exception:
                pass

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