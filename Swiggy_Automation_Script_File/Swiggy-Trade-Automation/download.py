"""
download.py  —  Swiggy Instamart Supply Portal: request a Purchase
                 Orders bulk report, wait for it, download the CSV.

This is the step *after* login.py finishes. It reuses the same
authenticated Playwright page, so no second login and no second OTP.

The flow it automates (exactly the one in the screen recording,
2026-08-27, updated 2026-09-08 for the 60-day range + popup handling):

    1. Login lands on the Brand Portal (Sales Dashboard). A promo popup
       ("<something> is now live!") sometimes covers the screen here -
       IF it's showing, close it; ELSE just carry on. It doesn't appear
       on every run, so this is a genuine if/else, not a fixed wait.
    2. Open the portal switcher, top-left ("Brand Portal" with a
       chevron), and choose "Supply Portal".
    3. The Supply Portal opens straight onto Purchase Orders
       (Fulfilment -> Purchase Orders) - nothing to click for that,
       it's the default landing page. A second popup ("Report an
       Issue") sometimes appears here too - same if/else treatment:
       close it if present, skip past it if not.
    4. Click "Bulk Download" (next to the "Quick Summary" heading).
    5. A "Set Filters for Download" popup opens with one control -
       Date Range (Last 7 Days / Last 30 Days / Last 60 Days). Pick
       "Last 60 Days" (configurable) and click "Download Bulk Data".
    6. A confirmation popup - "Downloads are in progress. You will be
       able to download them from 'Downloads'" - dismiss it
       ("Okay, got it").
    7. Open "Downloads" in the left nav (below Inventory). Before
       waiting for anything, note down whatever is currently sitting
       on top of "Available Downloads" - that's the *previous* report,
       not the one we just asked for, and must never be the one that
       gets downloaded.
    8. Wait 150 seconds for Instamart to build the new file, then click
       "Refresh List" (not a full page reload - that's the control the
       portal actually gives you for this). Check the top row again:
         - if it's still the same row noted in step 7, the new report
           hasn't landed yet -> wait another 150 seconds and refresh
           again;
         - if a new row has appeared but still shows the
           "Waiting for Files to be ready" hourglass state -> also wait
           another 150 seconds and refresh again;
         - only once the top row is BOTH new (different from step 7)
           AND ready (a clickable "Download" button) do we proceed.
    9. Click that row's Download button and save the CSV that the
       browser downloads (Instamart names it "PO_<epoch>.csv").

Unlike the old Zepto vendor portal this replaced, there is no From/To
date picker and no Report Type / Line-Level panel - the portal only
offers three fixed lookback windows, and "Purchase Orders" is the only
report this flow needs. So there's also nothing to slice into <=31-day
chunks here; one request covers the whole configured window.

Settings (all optional, read from the "Settings" tab of the sheet -
Key | Value - and falling back to the defaults shown here):

    DOWNLOAD_AFTER_LOGIN      true
    REPORT_DATE_RANGE         Last 60 Days      (or "Last 7 Days" / "Last 30 Days" -
                                                 must match the portal's own wording)
    DOWNLOAD_DIR              <project>/downloads
    REPORT_READY_TIMEOUT_SEC  900               (overall budget for the wait+refresh
                                                 loop in step 8 to finish)
    REPORT_POLL_INTERVAL_SEC  150               (the 150s wait between each
                                                 "Refresh List" click in step 8)
    DOWNLOAD_WAIT_SEC         15                (after clicking Download on the
                                                 ready row, before reading the file)

Pacing - the portal is a slow SPA and rushing it silently loses clicks:

    PAGE_SETTLE_SEC           6                 (after each page/portal switch)
    STEP_PAUSE_SEC            3                 (between panel actions)
    AFTER_SUBMIT_WAIT_SEC     8                 (after "Download Bulk Data", before
                                                 opening the Downloads page)

Standalone debug run (no login, reuses the saved session):
    py download.py
    py download.py vasanth@milkymist.com
"""

import logging
import os
import re
import time
from datetime import date

# pyrefly: ignore [missing-import]
from playwright.sync_api import TimeoutError as PlaywrightTimeoutError

import settings as app_settings
from config import BASE_DIR, LOG_DIR, to_short_path

logger = logging.getLogger(__name__)

DEFAULT_DATE_RANGE = "Last 60 Days"
VALID_DATE_RANGES = ("Last 7 Days", "Last 30 Days", "Last 60 Days")

SCREENSHOT_DIR = os.path.join(LOG_DIR, "screenshots")
os.makedirs(SCREENSHOT_DIR, exist_ok=True)

REPORT_TYPE_LABEL = "Purchase Orders"

# ----------------------------------------------------------------------
# Selectors
# ----------------------------------------------------------------------

# Top-left portal switcher ("Brand Portal  v" / "Supply Portal  v").
PORTAL_SWITCHER_SELECTORS = [
    'header button:has-text("Brand Portal")',
    'button:has-text("Brand Portal")',
    '[role="button"]:has-text("Brand Portal")',
    'text="Brand Portal"',
]

SUPPLY_PORTAL_OPTION_SELECTORS = [
    '[role="option"]:has-text("Supply Portal")',
    '[role="menuitem"]:has-text("Supply Portal")',
    'li:has-text("Supply Portal")',
    'text="Supply Portal"',
]

# Marks that Supply Portal (rather than Brand Portal) is the active app -
# either the switcher itself now reads "Supply Portal", or a
# Supply-Portal-only nav item ("Purchase Orders", "Bulk Download") is visible.
SUPPLY_PORTAL_MARKERS = [
    'button:has-text("Supply Portal")',
    'text="Purchase Orders"',
    'text="Fulfilment"',
    'a:has-text("Purchase Orders")',
    'text="Bulk Download"',
    'text="Quick Summary"',
    'a:has-text("Downloads")',
    'nav a:has-text("Downloads")',
]

SUPPLY_PORTAL_URL_FRAGMENT = "supply"

# ----------------------------------------------------------------------
# The two post-login popups. Neither is guaranteed to show up on any
# ----------------------------------------------------------------------
# Post-login popups and modal handling
# ----------------------------------------------------------------------

# Generic selectors that identify an open modal dialog or backdrop overlay
GENERIC_MODAL_SELECTORS = [
    '[data-floating-ui-portal-root="modal"]',
    'div[data-floating-ui-portal]:has([role="dialog"])',
    'div[data-floating-ui-portal]:has(button)',
    'div[class*="_overlay_"]',
    '[role="dialog"]',
    '[aria-modal="true"]',
    'div[class*="_modal_"]',
    'div[class*="popup"]',
]

# Popup 1 - Marketing/promo popups on the Brand Portal dashboard
PROMO_POPUP_MARKERS = [
    '[data-floating-ui-portal-root="modal"]',
    'div[class*="_overlay_"]',
    '[role="dialog"]',
    'text=/is now live!?/i',
    'text=/Guaranteed [Tt]op [Ss]lot/i',
    'text=/what\'?s new/i',
    'text=/introducing/i',
    'text=/announcement/i',
    'text=/targeting like never before/i',
    'text=/Scale your ad spend/i',
    'text=/Dynamic Bid Booster/i',
    'text=/Bid Booster/i',
    'text=/TRY IT NOW/i',
]

# Popup 2 - "Report an Issue" / support / feedback popup on Supply Portal
REPORT_ISSUE_POPUP_MARKERS = [
    'text="Report an Issue"',
    'text=/Report an Issue/i',
    r'text=/Need Help\??/i',
    'text=/Feedback/i',
]

# Selectors targeting close buttons on popups/modals
POPUP_CLOSE_LABEL_SELECTORS = [
    '[data-floating-ui-portal-root="modal"] button:has(svg)',
    '[data-floating-ui-portal-root="modal"] [aria-label*="close" i]',
    '[data-floating-ui-portal-root="modal"] button',
    '[role="dialog"] button:has(svg)',
    '[role="dialog"] [aria-label*="close" i]',
    '[role="dialog"] button',
    'div[class*="_overlay_"] button',
    'button[aria-label*="close" i]',
    '[aria-label*="close" i]',
    'button:has-text("Close")',
    'button:has-text("Dismiss")',
    'button:has-text("Skip")',
    'button:has-text("Not now")',
    'button:has-text("Later")',
    'button:has-text("Maybe later")',
    'button:has-text("Got it")',
    'button:has-text("Okay, got it")',
]

BULK_DOWNLOAD_SELECTORS = [
    'a:has-text("Bulk Download")',
    'button:has-text("Bulk Download")',
    'text="Bulk Download"',
]

FILTER_MODAL_MARKERS = [
    'text="Set Filters for Download"',
]

# The Date Range control inside the "Set Filters for Download" popup.
DATE_RANGE_CONTROL_SELECTORS = [
    'xpath=//*[contains(text(),"Set Filters for Download")]/ancestor::*[self::div or self::section][position()<=5]//*[contains(text(),"Last 30 Days") or contains(text(),"Last 7 Days") or contains(text(),"Last 60 Days")][last()]',
    'xpath=//*[contains(text(),"Set Filters for Download")]/following::*[contains(text(),"Last 30 Days") or contains(text(),"Last 7 Days") or contains(text(),"Last 60 Days")][1]',
    'xpath=//text()[contains(.,"Date Range")]/following::*[contains(text(),"Last")][1]',
    'xpath=//*[contains(text(),"Set Filters for Download")]/ancestor::*[self::div or self::section][position()<=5]//*[@role="combobox" or @role="button" or contains(@class,"select") or contains(@class,"dropdown")][1]',
]

DOWNLOAD_BULK_DATA_SELECTORS = [
    'button:has-text("Download Bulk Data")',
]

# "Downloads are in progress" confirmation popup.
CONFIRM_DISMISS_SELECTORS = [
    'button:has-text("Okay, got it")',
    'button:has-text("Okay")',
    'button:has-text("Got it")',
]

DOWNLOADS_NAV_SELECTORS = [
    'nav a:has-text("Downloads")',
    'a:has-text("Downloads")',
    'li:has-text("Downloads")',
    'text="Downloads"',
]

REFRESH_LIST_SELECTORS = [
    'a:has-text("Refresh List")',
    'button:has-text("Refresh List")',
    'text="Refresh List"',
]

ROW_DOWNLOAD_BUTTON_SELECTORS = [
    'button:has-text("Download")',
    'a:has-text("Download")',
    '[role="button"]:has-text("Download")',
    'xpath=.//*[text()="Download" or normalize-space()="Download"]',
]

WAITING_WORDS = ("waiting", "in progress", "processing")


# ----------------------------------------------------------------------
# Small shared helpers (deliberately mirrors login.py's style)
# ----------------------------------------------------------------------

def _safe(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9_.-]", "_", name)


def _shot(page, username: str, tag: str) -> str:
    """Screenshot for evidence. Never raises."""
    path = os.path.join(
        SCREENSHOT_DIR, f"{_safe(username)}_dl_{tag}_{int(time.time())}.png"
    )
    try:
        page.screenshot(path=path, full_page=True)
        return path
    except Exception:
        return ""


def _first_visible(page, selectors, timeout_ms: int = 8000):
    """First selector in the list that resolves to a visible element
    within the budget, or (None, None)."""
    deadline = time.time() + timeout_ms / 1000
    while time.time() < deadline:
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
        except Exception:
            return None, None
    return None, None


def _pause(page, seconds: float, why: str) -> None:
    """
    A deliberate wait, logged so the console shows what it's waiting on
    rather than looking frozen.
    """
    if seconds <= 0:
        return
    logger.info("waiting %ss - %s", round(seconds, 1), why)
    try:
        page.wait_for_timeout(int(seconds * 1000))
    except Exception:
        time.sleep(seconds)


def _has_blocking_overlay_or_modal(page) -> bool:
    """Checks if any floating modal dialog or backdrop overlay is currently visible."""
    for sel in GENERIC_MODAL_SELECTORS:
        try:
            loc = page.locator(sel).first
            if loc.count() and loc.is_visible():
                return True
        except Exception:
            continue
    return False


def _find_close_icon_by_position(dialog):
    """
    Among all button-like nodes inside `dialog`, return whichever is
    closest to the dialog's top-right corner.
    """
    try:
        box = dialog.bounding_box()
    except Exception:
        box = None
    if not box:
        return None

    corner_x = box["x"] + box["width"]
    corner_y = box["y"]

    candidates = dialog.locator('button, [role="button"], svg')
    try:
        count = candidates.count()
    except Exception:
        return None

    best, best_dist = None, None
    for i in range(min(count, 30)):
        node = candidates.nth(i)
        try:
            if not node.is_visible():
                continue
            nb = node.bounding_box()
            if not nb:
                continue
            if nb["width"] > 40 or nb["height"] > 40:
                continue
            cx = nb["x"] + nb["width"] / 2
            cy = nb["y"] + nb["height"] / 2
            dist = ((cx - corner_x) ** 2 + (cy - corner_y) ** 2) ** 0.5
            if best_dist is None or dist < best_dist:
                best, best_dist = node, dist
        except Exception:
            continue
    return best


def _dismiss_all_popups(page, username: str = "", max_passes: int = 3) -> bool:
    """
    Dismisses any promo, announcement, or feedback modals currently visible.
    Tries multiple strategies:
      1. Clicking explicit close buttons (aria-labels, SVG icons, text buttons)
      2. Clicking the geometric top-right corner of the modal container
      3. Pressing the Escape key
      4. Clicking the backdrop / overlay
      5. JavaScript cleanup: clicking close nodes or removing inert backdrop overlays
    """
    tag = username or "download"
    dismissed_any = False

    for pass_num in range(1, max_passes + 1):
        if not _has_blocking_overlay_or_modal(page):
            break

        logger.info("%s: detected open promo popup/modal (pass %d) - dismissing", tag, pass_num)
        dismissed_any = True

        # Strategy 1: Explicit close buttons / SVGs
        closed = False
        for sel in POPUP_CLOSE_LABEL_SELECTORS:
            try:
                candidates = page.locator(sel)
                count = candidates.count()
                for i in range(count):
                    btn = candidates.nth(i)
                    if btn.is_visible():
                        logger.info("%s: clicking close button via %s", tag, sel)
                        try:
                            btn.click(timeout=1500, force=True)
                            page.wait_for_timeout(400)
                            closed = True
                            break
                        except Exception:
                            continue
                if closed or not _has_blocking_overlay_or_modal(page):
                    break
            except Exception:
                continue

        if not _has_blocking_overlay_or_modal(page):
            logger.info("%s: modal successfully closed via button", tag)
            continue

        # Strategy 2: Positional click near the top-right corner of the modal
        for modal_sel in ('[role="dialog"]', '[data-floating-ui-portal-root="modal"]', 'div[class*="_overlay_"]'):
            try:
                modal = page.locator(modal_sel).first
                if modal.count() and modal.is_visible():
                    box = modal.bounding_box()
                    if box and box.get("width", 0) > 60:
                        click_x = box["x"] + box["width"] - 25
                        click_y = box["y"] + 25
                        logger.info("%s: clicking top-right modal corner at (%.0f, %.0f)", tag, click_x, click_y)
                        try:
                            page.mouse.click(click_x, click_y)
                            page.wait_for_timeout(400)
                        except Exception:
                            pass
                        if not _has_blocking_overlay_or_modal(page):
                            break
            except Exception:
                continue

        if not _has_blocking_overlay_or_modal(page):
            logger.info("%s: modal successfully closed via top-right coordinate click", tag)
            continue

        # Strategy 3: Escape key
        logger.info("%s: pressing Escape to dismiss modal", tag)
        try:
            page.keyboard.press("Escape")
            page.wait_for_timeout(400)
        except Exception:
            pass

        if not _has_blocking_overlay_or_modal(page):
            logger.info("%s: modal dismissed via Escape key", tag)
            continue

        # Strategy 4: Click backdrop overlay
        try:
            page.mouse.click(10, 10)
            page.wait_for_timeout(300)
        except Exception:
            pass

        if not _has_blocking_overlay_or_modal(page):
            continue

        # Strategy 5: JavaScript cleanup (trigger close click and remove blocking overlays)
        logger.info("%s: executing JS fallback to clear lingering modal overlay", tag)
        try:
            page.evaluate("""() => {
                const modals = document.querySelectorAll('[data-floating-ui-portal], [data-floating-ui-portal-root="modal"], [role="dialog"], div[class*="_overlay_"]');
                modals.forEach(m => {
                    const closeBtns = m.querySelectorAll('button, svg, [role="button"]');
                    closeBtns.forEach(b => {
                        try { b.click(); } catch(e) {}
                    });
                });
                const overlays = document.querySelectorAll('div[class*="_overlay_"], [data-floating-ui-portal-root="modal"]');
                overlays.forEach(ov => {
                    try {
                        ov.style.display = 'none';
                        ov.style.pointerEvents = 'none';
                        ov.remove();
                    } catch(e) {}
                });
            }""")
            page.wait_for_timeout(400)
        except Exception as e:
            logger.warning("%s: JS overlay cleanup failed: %s", tag, e)

    return dismissed_any


def _dismiss_popup_if_present(page, marker_selectors, popup_name: str, settle_ms: int = 500) -> bool:
    """Wrapper that runs popup dismissal if markers or generic overlays are present."""
    if _has_blocking_overlay_or_modal(page):
        return _dismiss_all_popups(page, popup_name)

    marker, marker_sel = _first_visible(page, marker_selectors, 2000)
    if not marker:
        logger.info("%s: not shown this run - continuing", popup_name)
        return False

    return _dismiss_all_popups(page, popup_name)


def month_label(day=None) -> str:
    """'Aug 2026' - the month tag main.py/sheets.py expect on a slice."""
    return (day or date.today()).strftime("%b %Y")


# ----------------------------------------------------------------------
# Step 1 - switch from Brand Portal to Supply Portal
# ----------------------------------------------------------------------

def _wait_for_dashboard_ready(page, username: str, settle_pause: float = 3) -> None:
    """
    Waits for post-login redirects to leave /account-select or /login
    and for the main dashboard header to load.
    """
    logger.info("%s: waiting for portal dashboard to settle...", username)
    try:
        page.wait_for_url(
            lambda url: "/login" not in url.lower() and "/account-select" not in url.lower(),
            timeout=8000,
        )
    except Exception:
        pass

    try:
        page.wait_for_load_state("domcontentloaded", timeout=5000)
    except Exception:
        pass

    try:
        page.wait_for_timeout(1500)
    except Exception:
        pass


def _switch_to_supply_portal(page, username: str, settle_pause: float) -> bool:
    marker, _ = _first_visible(page, SUPPLY_PORTAL_MARKERS, 2000)
    if marker:
        logger.info("%s: already on Supply Portal", username)
        return True

    # Dismiss any promo popups that loaded with the dashboard
    _dismiss_all_popups(page, username)

    switcher, selector = _first_visible(page, PORTAL_SWITCHER_SELECTORS, 15000)
    if not switcher:
        _shot(page, username, "no_portal_switcher")
        logger.error(
            "%s: 'Brand Portal' switcher not found on %s - the login may not "
            "have landed on the expected dashboard",
            username, page.url,
        )
        return False

    logger.info("%s: clicking %s", username, selector)
    if not _robust_click(page, switcher, timeout_ms=4000):
        logger.info("%s: switcher click was blocked, dismissing popups and retrying...", username)
        _dismiss_all_popups(page, username)
        if not _robust_click(page, switcher, timeout_ms=4000):
            _shot(page, username, "no_portal_switcher_clicked")
            logger.error("%s: failed to click portal switcher", username)
            return False

    page.wait_for_timeout(500)

    # In case opening the dropdown triggered/exposed an overlay
    _dismiss_all_popups(page, username)

    option, opt_sel = _first_visible(page, SUPPLY_PORTAL_OPTION_SELECTORS, 5000)
    if not option:
        logger.info("%s: 'Supply Portal' option not seen, retrying switcher click...", username)
        _robust_click(page, switcher, timeout_ms=3000)
        page.wait_for_timeout(500)
        option, opt_sel = _first_visible(page, SUPPLY_PORTAL_OPTION_SELECTORS, 5000)

    if not option:
        _shot(page, username, "no_supply_portal_option")
        logger.error("%s: 'Supply Portal' option did not appear in the switcher", username)
        return False

    logger.info("%s: clicking Supply Portal (%s)", username, opt_sel)
    if not _robust_click(page, option, timeout_ms=4000):
        _dismiss_all_popups(page, username)
        _robust_click(page, option, timeout_ms=4000)

    marker, _ = _first_visible(page, SUPPLY_PORTAL_MARKERS, 10000)
    if not marker and ("im-vendor" in page.url.lower() or "supply" in page.url.lower()):
        try:
            logger.info("%s: on %s - ensuring po-dashboard is loaded", username, page.url)
            page.goto("https://partner.instamart.in/im-vendor/po-dashboard", wait_until="domcontentloaded")
            page.wait_for_timeout(2000)
            marker, _ = _first_visible(page, SUPPLY_PORTAL_MARKERS, 10000)
        except Exception as e:
            logger.warning("%s: error navigating to po-dashboard: %s", username, e)

    if not marker:
        _shot(page, username, "supply_portal_not_loaded")
        logger.error("%s: Supply Portal did not finish loading (still on %s)", username, page.url)
        return False

    _pause(page, settle_pause, "letting the Supply Portal / Purchase Orders page finish loading")

    # Dismiss any Supply Portal popups (e.g. "Report an Issue")
    _dismiss_all_popups(page, username)

    _shot(page, username, "supply_portal_loaded")
    return True


# ----------------------------------------------------------------------
# Step 2 - Bulk Download panel
# ----------------------------------------------------------------------

def _robust_click(page, locator, timeout_ms: int = 4000) -> bool:
    """
    Click a locator, falling back to popup dismissal, forced click,
    and JS dispatch if pointer events are intercepted.
    """
    try:
        locator.click(timeout=timeout_ms)
        return True
    except Exception as err:
        logger.info(
            "Normal click was blocked/timed out (%s) - checking popups and retrying with forced click",
            str(err).splitlines()[0] if str(err) else err,
        )

    try:
        _dismiss_all_popups(page)
    except Exception:
        pass

    try:
        locator.click(timeout=timeout_ms, force=True)
        return True
    except Exception as err:
        logger.info("Forced click also failed: %s - trying dispatch_event", str(err).splitlines()[0] if str(err) else err)

    try:
        locator.dispatch_event("click")
        return True
    except Exception as err:
        logger.info("dispatch_event click also failed: %s", str(err).splitlines()[0] if str(err) else err)
        try:
            page.keyboard.press("Escape")
        except Exception:
            pass
        return False


def _select_date_range_via_keyboard(page, control, wanted: str) -> bool:
    """
    Keyboard-only fallback for picking the Date Range option.

    Opens the combobox and drives it with Home + ArrowDown x N + Enter
    instead of clicking the option with the mouse. Kept as a fallback
    behind _robust_click's forced click, in case the control itself
    can be focused but nothing on screen can safely be clicked at all.
    """
    try:
        index = VALID_DATE_RANGES.index(wanted)
    except ValueError:
        return False

    if not _robust_click(page, control, timeout_ms=3000):
        return False

    try:
        page.wait_for_timeout(250)
        page.keyboard.press("Home")
        for _ in range(index):
            page.keyboard.press("ArrowDown")
            page.wait_for_timeout(80)
        page.keyboard.press("Enter")
        page.wait_for_timeout(300)
        return True
    except Exception as err:
        logger.info("Keyboard fallback for Date Range failed: %s", err)
        try:
            page.keyboard.press("Escape")
        except Exception:
            pass
        return False


def _set_date_range(page, wanted: str) -> bool:
    """
    Selects one of the preset windows in the 'Set Filters for Download' popup.

    Returns True if the control already showed `wanted`, if the switch
    succeeded, or if the control wasn't found at all. Returns False only
    when the control was found but could not be switched.
    """
    control, _ = _first_visible(page, DATE_RANGE_CONTROL_SELECTORS, 5000)
    if not control:
        logger.warning(
            "Date Range control not found in the download popup - continuing "
            "with whatever the portal has selected by default"
        )
        return True

    try:
        current = (control.inner_text() or "").strip()
    except Exception:
        current = ""

    if wanted.lower() in current.lower():
        logger.info("Date Range already %s", current or wanted)
        return True

    def _confirmed() -> bool:
        try:
            now = (control.inner_text() or "").strip()
        except Exception:
            return False
        return wanted.lower() in now.lower()

    # Step 1: Open the dropdown
    logger.info("Opening Date Range dropdown (currently %r)...", current)
    try:
        control.click(timeout=3000)
    except Exception:
        control.click(timeout=3000, force=True)
    page.wait_for_timeout(500)

    # Step 2: Click the matching option in the opened dropdown menu
    option_selectors = [
        f'xpath=//*[(text()="{wanted}" or normalize-space()="{wanted}") and not(contains(@class,"hidden"))]',
        f'xpath=//*[contains(text(),"{wanted}")]',
        f'text="{wanted}"',
        f'[role="option"]:has-text("{wanted}")',
        f'li:has-text("{wanted}")',
        f'div:has-text("{wanted}")',
    ]

    for sel in option_selectors:
        try:
            nodes = page.locator(sel)
            count = nodes.count()
            for i in range(count - 1, -1, -1):
                opt_node = nodes.nth(i)
                if opt_node.is_visible():
                    logger.info("Clicking %r option via %s", wanted, sel)
                    try:
                        opt_node.click(timeout=2000)
                    except Exception:
                        opt_node.click(timeout=2000, force=True)
                    page.wait_for_timeout(400)
                    break
            if _confirmed():
                break
        except Exception as err:
            logger.info("Option click error on %s: %s", sel, err)

    if _confirmed():
        logger.info("Date Range successfully set to %s", wanted)
        return True

    # Step 3: Keyboard navigation fallback
    logger.info(
        "Date Range still reads %r after click attempts - retrying with keyboard navigation",
        current,
    )
    if _select_date_range_via_keyboard(page, control, wanted) and _confirmed():
        logger.info("Date Range set to %s (via keyboard)", wanted)
        return True

    try:
        final_text = (control.inner_text() or "").strip()
    except Exception:
        final_text = "<unreadable>"
    logger.warning(
        "Could not confirm Date Range switched to %r - control still reads %r",
        wanted, final_text,
    )
    return False


def _request_bulk_download(page, username: str, date_range: str, step_pause: float) -> dict:
    """Opens the Bulk Download popup, sets the date range, submits, and
    dismisses the confirmation. Returns {"ok": bool, "remarks": str}."""
    result = {"ok": False, "remarks": ""}

    button, selector = _first_visible(page, BULK_DOWNLOAD_SELECTORS, 15000)
    if not button:
        _shot(page, username, "no_bulk_download_button")
        result["remarks"] = f"'Bulk Download' link not found on {page.url}"
        return result

    logger.info("%s: clicking %s", username, selector)
    button.click()
    _pause(page, step_pause, "opening the Set Filters for Download popup")

    panel, _ = _first_visible(page, FILTER_MODAL_MARKERS, 10000)
    if not panel:
        _shot(page, username, "no_filter_modal")
        result["remarks"] = "'Set Filters for Download' popup did not open"
        return result

    if not _set_date_range(page, date_range):
        _shot(page, username, "date_range_not_set")
        result["remarks"] = (
            f"Could not confirm Date Range was switched to {date_range!r} in "
            f"the download popup - stopping rather than risk submitting with "
            f"the wrong window (or leaving the popup stuck)"
        )
        return result
    _pause(page, step_pause, "after setting the Date Range")

    submit, submit_selector = _first_visible(page, DOWNLOAD_BULK_DATA_SELECTORS, 8000)
    if not submit:
        _shot(page, username, "no_download_bulk_data_button")
        result["remarks"] = "'Download Bulk Data' button not found in the popup"
        return result

    logger.info("%s: clicking %s", username, submit_selector)
    submit.click()

    # "Downloads are in progress" confirmation - dismiss it if it shows up.
    # Not fatal if it doesn't; some accounts may skip straight past it.
    confirm, _ = _first_visible(page, CONFIRM_DISMISS_SELECTORS, 8000)
    if confirm:
        _shot(page, username, "download_queued")
        confirm.click()
    else:
        logger.info(
            "%s: no 'Downloads are in progress' confirmation seen - continuing anyway",
            username,
        )

    result["ok"] = True
    result["remarks"] = f"Bulk download requested for {date_range}"
    return result


# ----------------------------------------------------------------------
# Step 3 - Downloads page: poll until ready, then download
# ----------------------------------------------------------------------

def _goto_downloads(page, username: str, settle_pause: float) -> bool:
    link, selector = _first_visible(page, DOWNLOADS_NAV_SELECTORS, 10000)
    if not link:
        _shot(page, username, "no_downloads_nav")
        logger.error("%s: 'Downloads' nav item not found", username)
        return False

    logger.info("%s: clicking %s", username, selector)
    link.click()
    _pause(page, settle_pause, "letting the Downloads page load")
    return True


def _downloads_rows(page):
    for selector in ("tbody tr", "tr"):
        locator = page.locator(selector)
        try:
            if locator.count():
                return locator
        except Exception:
            continue
    return page.locator("tr")


def _click_refresh_list(page, username: str) -> None:
    """Clicks the Downloads page's own 'Refresh List' control. Falls
    back to a full page reload only if that control can't be found -
    'Refresh List' is what the portal actually gives you for this, so
    it's preferred over reloading the whole page every cycle."""
    link, selector = _first_visible(page, REFRESH_LIST_SELECTORS, 5000)
    if link:
        logger.info("%s: clicking %s", username, selector)
        try:
            link.click()
            return
        except Exception as err:
            logger.warning("%s: 'Refresh List' click failed (%s), reloading instead", username, err)

    try:
        page.reload(wait_until="domcontentloaded")
    except Exception as err:
        logger.warning("%s: reload failed: %s", username, err)


def _top_row_signature(page) -> str:
    """Cheap fingerprint of whatever row currently sits on top of
    'Available Downloads'. Used only to tell 'the report that was
    already there before we asked for anything' apart from 'the fresh
    report we just requested', once both occupy the same top slot in
    sequence. Not tied to report type - deliberately the literal first
    row, whatever it is."""
    rows = _downloads_rows(page)
    try:
        if rows.count() == 0:
            return ""
        text = (rows.nth(0).inner_text() or "").strip()
        return " ".join(text.split())
    except Exception:
        return ""


def _find_report_row(page, report_type: str = REPORT_TYPE_LABEL):
    """
    The freshest request for `report_type` on the Downloads page.

    The table is sorted newest-first (the "Requested Date" column has a
    sort control, and in the recording a just-submitted request always
    appeared above the already-Completed ones) - so the first row whose
    text mentions our report type is the one we just asked for.
    """
    rows = _downloads_rows(page)
    try:
        count = rows.count()
    except Exception:
        return None, ""

    # Match both "Purchase Orders" and "Purchase Order" (singular)
    aliases = [report_type.lower(), report_type.lower().rstrip("s")]

    for index in range(count):
        row = rows.nth(index)
        try:
            text = (row.inner_text() or "").strip()
        except Exception:
            continue
        if not text or "Requested Date" in text:
            continue
        if any(alias in text.lower() for alias in aliases):
            return row, text

    return None, ""


def _row_ready(row) -> bool:
    """True once the row's action cell shows a clickable Download
    button rather than the waiting/hourglass state."""
    for selector in ROW_DOWNLOAD_BUTTON_SELECTORS:
        try:
            candidate = row.locator(selector).first
            if candidate.count() and candidate.is_visible():
                return True
        except Exception:
            continue
    return False


def _row_failed(text: str) -> bool:
    lowered = text.lower()
    return any(word in lowered for word in ("failed", "error", "expired"))


def _download_from_row(page, row, username: str, download_dir: str, download_wait: float) -> dict:
    result = {"ok": False, "file": "", "remarks": ""}

    action = None
    for selector in ROW_DOWNLOAD_BUTTON_SELECTORS:
        candidate = row.locator(selector).first
        try:
            if candidate.count() and candidate.is_visible():
                action = candidate
                break
        except Exception:
            continue

    if action is None:
        _shot(page, username, "no_row_download_button")
        result["remarks"] = "Report is ready but its Download button was not found"
        return result

    os.makedirs(download_dir, exist_ok=True)
    logger.info("%s: triggering Download button in report row...", username)

    # Hook window.open so when Instamart React calls window.open(file_url, "_blank"),
    # we capture the URL and trigger a direct download on the current page.
    try:
        page.evaluate("""() => {
            window._lastDownloadUrl = null;
            window.open = function(url) {
                window._lastDownloadUrl = url;
                try {
                    const a = document.createElement('a');
                    a.href = url;
                    a.setAttribute('download', '');
                    document.body.appendChild(a);
                    a.click();
                    a.remove();
                } catch (e) {}
                return null;
            };
        }""")
    except Exception as e:
        logger.warning("%s: failed to inject window.open hook: %s", username, e)

    download = None
    try:
        with page.expect_download(timeout=30000) as download_info:
            try:
                action.click(timeout=5000)
            except Exception as e:
                logger.info("%s: standard click failed (%s), retrying with force=True", username, e)
                action.click(force=True)
        download = download_info.value
    except Exception as err:
        logger.warning("%s: page.expect_download timed out or failed: %s", username, err)

    target = ""
    if download is not None:
        _pause(page, download_wait, "letting the file finish downloading")
        name = download.suggested_filename or f"po_report_{int(time.time())}.csv"
        target = os.path.join(download_dir, name)
        if os.path.exists(target):
            stem, ext = os.path.splitext(name)
            target = os.path.join(download_dir, f"{stem}_{int(time.time())}{ext}")
        os.makedirs(os.path.dirname(os.path.abspath(target)), exist_ok=True)
        try:
            download.save_as(target)
        except Exception as save_err:
            logger.warning("%s: download.save_as direct save failed (%s), trying temp copy...", username, save_err)
            tmp_path = download.path()
            if tmp_path and os.path.exists(tmp_path):
                import shutil
                shutil.copy2(tmp_path, target)
            else:
                raise save_err
    else:
        # Check if window._lastDownloadUrl was captured
        captured_url = ""
        try:
            captured_url = page.evaluate("() => window._lastDownloadUrl || ''")
        except Exception:
            pass

        if captured_url:
            logger.info("%s: captured download URL directly: %s - fetching via HTTP...", username, captured_url[:100])
            import requests
            try:
                resp = requests.get(captured_url, timeout=120)
                resp.raise_for_status()
                name = f"po_report_{int(time.time())}.csv"
                cd = resp.headers.get("content-disposition", "")
                if "filename=" in cd:
                    fname = cd.split("filename=")[-1].strip('"\'; ')
                    if fname:
                        name = fname
                target = os.path.join(download_dir, name)
                if os.path.exists(target):
                    stem, ext = os.path.splitext(name)
                    target = os.path.join(download_dir, f"{stem}_{int(time.time())}{ext}")
                with open(target, "wb") as f:
                    f.write(resp.content)
            except Exception as http_err:
                _shot(page, username, "http_download_failed")
                logger.error("%s: failed to download from captured URL: %s", username, http_err)
                result["remarks"] = f"Failed to download from captured URL: {http_err}"
                return result
        else:
            _shot(page, username, "download_trigger_error")
            result["remarks"] = "Download button clicked but no download event or URL was captured"
            return result

    size_mb = os.path.getsize(target) / (1024 * 1024)
    logger.info("%s: saved %s (%.1f MB)", username, target, size_mb)

    result["ok"] = True
    result["file"] = target
    result["remarks"] = f"Purchase Orders report saved to {target} ({size_mb:.1f} MB)"
    return result


def _wait_for_report_and_download(
    page, username: str, download_dir: str,
    ready_timeout: int, poll_interval: int, download_wait: int, settle_pause: float,
) -> dict:
    """
    Waits for the newly requested report on the Downloads page, then downloads it.
    Polls every `poll_interval` seconds (default 15s) by clicking 'Refresh List',
    up to `ready_timeout` seconds (default 180s = 3 minutes).
    Ensures that an already-completed previous report at the top of the table
    is never mistakenly downloaded before the fresh report finishes building.
    """
    result = {"ok": False, "file": "", "remarks": ""}

    # Check the initial state of the Downloads table right as we land
    initial_row, initial_row_text = _find_report_row(page)
    initial_top_ready = False
    initial_top_sig = ""
    if initial_row is not None and _row_ready(initial_row):
        initial_top_ready = True
        initial_top_sig = " ".join(initial_row_text.split())
        logger.info(
            "%s: previous completed report detected at top: %r - will wait for newly requested report to build",
            username, initial_top_sig[:120],
        )

    initial_rows = _downloads_rows(page)
    try:
        initial_count = initial_rows.count()
    except Exception:
        initial_count = 0

    saw_in_progress = False
    if initial_row is not None and not _row_ready(initial_row) and not _row_failed(initial_row_text):
        saw_in_progress = True
        logger.info("%s: fresh report request is already visible in table (in-progress/waiting)", username)

    deadline = time.time() + ready_timeout
    cycle = 0

    while time.time() < deadline:
        cycle += 1
        logger.info(
            "%s: waiting %ss for the new report to build (cycle %s, max wait %ss)...",
            username, poll_interval, cycle, ready_timeout,
        )
        time.sleep(poll_interval)

        _click_refresh_list(page, username)
        _pause(page, settle_pause, "letting the Downloads table refresh")

        row, row_text = _find_report_row(page)

        if row is None:
            logger.info("%s: report row not listed yet (cycle %s)", username, cycle)
            continue

        if _row_failed(row_text):
            _shot(page, username, "report_failed")
            result["remarks"] = (
                f"Instamart marked the report as failed: "
                f"{' '.join(row_text.split())[:200]}"
            )
            return result

        current_sig = " ".join(row_text.split())

        if not _row_ready(row):
            saw_in_progress = True
            logger.info(
                "%s: report row found but still building/processing (cycle %s, max wait %ss)...",
                username, cycle, ready_timeout,
            )
            continue

        # If the row has a Download button:
        # Avoid downloading the old report that was already ready when we arrived
        if initial_top_ready and not saw_in_progress:
            rows_now = _downloads_rows(page)
            try:
                count_now = rows_now.count()
            except Exception:
                count_now = 0

            # If the row count is unchanged and the top row matches the previous completed signature,
            # this is still the old completed report.
            if count_now <= initial_count and current_sig == initial_top_sig:
                logger.info(
                    "%s: top row is still the previous completed report (cycle %s) - continuing to wait for new build...",
                    username, cycle,
                )
                continue

        logger.info("%s: new report is ready (cycle %s)! Triggering download...", username, cycle)
        return _download_from_row(page, row, username, download_dir, download_wait)

    _shot(page, username, "report_not_ready")
    result["remarks"] = f"Report was still not ready after {ready_timeout}s"
    return result


# ----------------------------------------------------------------------
# Main flow
# ----------------------------------------------------------------------

def download_report(page, username: str = "session") -> dict:
    """
    Runs the whole request-and-download flow on an already-logged-in page:
    Brand Portal -> Supply Portal -> Bulk Download -> Downloads -> save CSV.

    Returns {"ok", "file", "files", "slices", "rebuild", "request_id",
    "remarks"} - the same shape the old Zepto flow returned, so main.py
    and login.py don't need to change. "request_id" is always empty
    here (the portal doesn't surface one); "slices" holds a single entry
    tagging the file with the current month, since - unlike the old
    flow - there's no month-by-month slicing to track (the portal only
    offers fixed 7/30/60-day lookback windows, not a custom range), so
    every run simply re-requests the configured window and Dump_Data's
    own append-and-dedupe logic (see sheets.dump_csv_to_sheet) takes
    care of not duplicating rows.
    """
    date_range = (app_settings.get("REPORT_DATE_RANGE", DEFAULT_DATE_RANGE) or "").strip()
    if date_range not in VALID_DATE_RANGES:
        logger.warning(
            "REPORT_DATE_RANGE %r is not one of %s - using %s instead",
            date_range, VALID_DATE_RANGES, DEFAULT_DATE_RANGE,
        )
        date_range = DEFAULT_DATE_RANGE

    raw_dir = app_settings.get("DOWNLOAD_DIR")
    if not raw_dir or "<project>" in str(raw_dir) or str(raw_dir).strip() in ("downloads", "./downloads", ".\\downloads"):
        download_dir = os.path.join(BASE_DIR, "downloads")
    elif not os.path.isabs(str(raw_dir)):
        download_dir = os.path.abspath(os.path.join(BASE_DIR, str(raw_dir)))
    else:
        download_dir = os.path.abspath(str(raw_dir))
    download_dir = to_short_path(download_dir)
    os.makedirs(download_dir, exist_ok=True)
    ready_timeout = app_settings.get_int("REPORT_READY_TIMEOUT_SEC", 180)  # 3 minutes total wait
    poll_interval = app_settings.get_int("REPORT_POLL_INTERVAL_SEC", 15)   # Trigger "Refresh List" every 15 seconds
    download_wait = app_settings.get_int("DOWNLOAD_WAIT_SEC", 15)

    settle_pause = app_settings.get_int("PAGE_SETTLE_SEC", 3)
    step_pause = app_settings.get_int("STEP_PAUSE_SEC", 2)
    submit_wait = app_settings.get_int("AFTER_SUBMIT_WAIT_SEC", 5)

    logger.info("%s: requesting Purchase Orders bulk report for %s", username, date_range)

    empty = {
        "ok": False, "file": "", "files": [], "slices": [], "rebuild": False,
        "request_id": "", "remarks": "",
    }

    try:
        # Step 0: Wait for the dashboard to settle after login
        _wait_for_dashboard_ready(page, username, settle_pause)

        # Popup 1: Dismiss any Brand Portal promo popup or modal
        _dismiss_all_popups(page, username)

        if not _switch_to_supply_portal(page, username, settle_pause):
            empty["remarks"] = "Could not switch from Brand Portal to Supply Portal"
            return empty
        # (Popup 2, "Report an Issue", is handled inside
        # _switch_to_supply_portal right after the Supply Portal loads.)

        request_outcome = _request_bulk_download(page, username, date_range, step_pause)
        if not request_outcome["ok"]:
            empty["remarks"] = request_outcome["remarks"]
            return empty

        _pause(page, submit_wait, "letting Instamart start building the file")

        if not _goto_downloads(page, username, settle_pause):
            empty["remarks"] = "Requested the report but could not open the Downloads page"
            return empty

        outcome = _wait_for_report_and_download(
            page, username, download_dir,
            ready_timeout, poll_interval, download_wait, settle_pause,
        )

        if not outcome["ok"]:
            return {**empty, "remarks": outcome["remarks"]}

        slice_entry = {"file": outcome["file"], "month": month_label(), "through": date.today().strftime("%m/%d/%Y")}

        return {
            "ok": True,
            "file": outcome["file"],
            "files": [outcome["file"]],
            "slices": [slice_entry],
            "rebuild": False,
            "request_id": "",
            "remarks": outcome["remarks"],
        }

    except PlaywrightTimeoutError as err:
        _shot(page, username, "timeout")
        logger.error("%s: timeout during report download: %s", username, err)
        return {**empty, "remarks": f"Timeout during report download: {err}"}
    except Exception as err:
        _shot(page, username, "error")
        logger.exception("%s: unexpected error during report download", username)
        return {**empty, "remarks": f"Report download error: {err}"}


# ----------------------------------------------------------------------
# Standalone debug run:  py download.py
#
# Skips login entirely and reuses the session login.py saved on its last
# successful run (logs/session_<user>.json), so you can iterate on the
# download step without burning an OTP every time.
# ----------------------------------------------------------------------

if __name__ == "__main__":
    import json
    import sys

    # pyrefly: ignore [missing-import]
    from playwright.sync_api import sync_playwright

    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=[logging.StreamHandler(sys.stdout)],
    )

    try:
        from login import ONLY_ACCOUNT, USER_AGENT
    except ImportError:
        ONLY_ACCOUNT, USER_AGENT = "", None

    wanted = (sys.argv[1] if len(sys.argv) > 1 else ONLY_ACCOUNT).strip()
    session_file = os.path.join(LOG_DIR, f"session_{_safe(wanted)}.json")

    if not os.path.exists(session_file):
        available = [f for f in os.listdir(LOG_DIR) if f.startswith("session_")]
        print(f"No saved session at {session_file}")
        print("Run main.py once to create one. Sessions found:", available or "none")
        sys.exit(1)

    print(f"Reusing session {session_file}")

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=app_settings.get_bool("HEADLESS", False),
            args=["--disable-blink-features=AutomationControlled"],
        )
        context = browser.new_context(
            storage_state=session_file,
            user_agent=USER_AGENT,
            viewport={"width": 1440, "height": 900},
            locale="en-IN",
            accept_downloads=True,
        )
        debug_page = context.new_page()
        debug_page.set_default_timeout(20000)
        debug_page.goto("https://partner.instamart.in/account-select", wait_until="domcontentloaded")
        debug_page.wait_for_timeout(3000)

        outcome = download_report(debug_page, wanted or "session")
        print(json.dumps(outcome, indent=2))

        # main.py dumps to the sheet after a full run; do the same here
        # so a standalone debug run isn't quietly a half-run that leaves
        # Dump_Data untouched.
        if outcome.get("ok") and outcome.get("file"):
            from sheets import dump_csv_to_sheet
            slices = outcome.get("slices") or []
            slice_0 = slices[0] if slices and isinstance(slices[0], dict) else {}
            dump_csv_to_sheet(
                outcome["file"],
                wanted or "session",
                report_month=slice_0.get("month", month_label()),
                covered_through=slice_0.get("through", date.today().strftime("%m/%d/%Y")),
            )

        context.close()
        browser.close()