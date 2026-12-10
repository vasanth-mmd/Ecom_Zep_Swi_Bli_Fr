"""
download.py  —  Zepto vendor portal: request a PO report, wait for it,
                download the CSV.

This is the step *after* login.py finishes. It reuses the same
authenticated Playwright page, so no second login and no second OTP.

The flow it automates (exactly the one in the screen recording):

    1. Go to  PO Management -> PO Lifecycle   (/vendor/po/lifecycle)
    2. Click the purple "Download" button, top right
    3. In the "Download Report" side panel:
         Report Type  = PO            (default, configurable)
         Level        = Line Level    (configurable)
         From Date    = 07/01/2026    (mm/dd/yyyy, computed - see below)
         To Date      = 07/31/2026
         Vendor / PO No. / Status / Location -> left blank
    4. Submit
    5. Read the Request ID out of the success toast
       ("Request ID #746d8efe-... Your CSV requested Successfully!")
    6. Follow "View Progress" -> /vendor/reports
    7. Poll that table until the row for OUR Request ID says "Completed"
    8. Click Download on that row and save the CSV to disk

Step 7 is why this can't be a single click: Zepto generates the report
asynchronously. The row appears immediately but sits in progress for a
while, so we reload and re-check on an interval rather than assuming
it's ready.

Settings (all optional, read from the "Settings" tab of the sheet -
Key | Value - and falling back to the defaults shown here):

    DOWNLOAD_AFTER_LOGIN      true
    PO_LIFECYCLE_URL          https://brands.zepto.co.in/vendor/po/lifecycle
    REPORTS_URL               https://brands.zepto.co.in/vendor/reports
    REPORT_TYPE               PO
    REPORT_LEVEL              Line Level        (or "Header Level")
    REPORT_DATE_MODE          current_and_last_month (default: current & last month |
                                                 this_month | last_month |
                                                 last_n_days | since | custom)
    REPORT_START_DATE         07/01/2026        (only for mode "since")
    REPORT_LAST_N_DAYS        30                (only for last_n_days)
    REPORT_FROM_DATE          -                 (only for custom, mm/dd/yyyy)
    REPORT_TO_DATE            -                 (only for custom, mm/dd/yyyy)
    DOWNLOAD_DIR              <project>/downloads
    REPORT_READY_TIMEOUT_SEC  600               (how long to wait for "Completed")
    REPORT_POLL_INTERVAL_SEC  20                (gap between reloads)
    DOWNLOAD_WAIT_SEC         15                (after clicking Download on the
                                                 ready row, before reading the file)

Pacing - the portal is a slow SPA and rushing it silently loses clicks:

    PAGE_SETTLE_SEC           6                 (after each page load)
    STEP_PAUSE_SEC            3                 (between panel actions)
    AFTER_SUBMIT_WAIT_SEC     20                (after Submit, before the
                                                 Reports page is checked)
    TYPING_DELAY_MS           120               (per keystroke in the dates)

Standalone debug run (no login, reuses the saved session):
    py download.py
    py download.py vasanth@milkymist.com
"""

import calendar
import json
import logging
import os
import re
import sys
import time
from datetime import date, timedelta

from playwright.sync_api import sync_playwright, TimeoutError as PlaywrightTimeoutError

import settings as app_settings
from config import BASE_DIR, LOG_DIR, to_short_path

logger = logging.getLogger(__name__)

DEFAULT_LIFECYCLE_URL = "https://brands.zepto.co.in/vendor/po/lifecycle"
DEFAULT_REPORTS_URL = "https://brands.zepto.co.in/vendor/reports"

# Fixed From Date for the default "since" mode. Every run pulls this
# date through to today, so the window only ever grows forwards.
DEFAULT_START_DATE = "07/01/2026"

# Zept requested ino rejects a Download Report request spanning more than this many
# days, so a wider window has to be slices.
MAX_RANGE_DAYS = 31

SCREENSHOT_DIR = os.path.join(LOG_DIR, "screenshots")
os.makedirs(SCREENSHOT_DIR, exist_ok=True)

# The toast reads: "Request ID #746d8efe-f404-4df2-937e-ded268f71e17"
UUID_RE = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.I
)

DOWNLOAD_BUTTON_SELECTORS = [
    'button:has-text("Download")',
    '[role="button"]:has-text("Download")',
    'button:has(svg):has-text("Download")',
]

PANEL_MARKERS = [
    'text="Download Report"',
    'text=Report Type',
]

DATE_INPUT_SELECTORS = [
    'input[placeholder="mm/dd/yyyy" i]',
    'input[placeholder*="mm/dd" i]',
    'input[placeholder*="yyyy" i]',
]

SUBMIT_SELECTORS = [
    'button:has-text("Submit")',
    'button[type="submit"]:has-text("Submit")',
]

VIEW_PROGRESS_SELECTORS = [
    'text=View Progress',
    'a:has-text("View Progress")',
    'button:has-text("View Progress")',
]

ROW_DOWNLOAD_SELECTORS = [
    'a:has-text("Download")',
    'button:has-text("Download")',
    'span:has-text("Download")',
    'td:has-text("Download")',
]

# Row status wording seen on the Reports table.
DONE_WORDS = ("completed", "success", "ready")
FAILED_WORDS = ("failed", "error", "expired")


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


def _click_row_download(page, action, username: str):
    """
    Click a Reports-row Download action and capture whatever it produces.

    Returns (download, popup_url): a Playwright Download if one fired (on
    this page or a new tab), else the URL of a new tab that opened on the
    file, else (None, None).

    Why not just click(force=True): the Reports table pins its last column
    (the ">" scroll arrow) on top of the Actions column, so the Download
    link is half hidden. force=True still sends a real mouse click at the
    link's centre - which lands on the pinned column, so nothing happens.
    We scroll the link fully into view and, if that's not enough, fire the
    click from JavaScript, which goes straight to the element regardless
    of what's painted over it.

    Each strategy only runs if the previous one produced nothing, so a
    slow-but-working click can't trigger a second, duplicate download.
    """
    context = page.context
    downloads, popups = [], []

    def on_download(dl):
        downloads.append(dl)

    def on_page(new_page):
        popups.append(new_page)
        new_page.on("download", on_download)

    page.on("download", on_download)
    context.on("page", on_page)

    def got_something(wait_s: float) -> bool:
        end = time.time() + wait_s
        while time.time() < end:
            if downloads:
                return True
            for p in popups:
                try:
                    if p.url and p.url not in ("about:blank", page.url):
                        return True
                except Exception:
                    pass
            page.wait_for_timeout(500)
        return bool(downloads)

    def scroll_into_view():
        try:
            action.evaluate(
                "el => el.scrollIntoView({block: 'center', inline: 'center'})"
            )
            page.wait_for_timeout(500)
        except Exception:
            pass

    def normal_click():
        scroll_into_view()
        action.click(timeout=5000)

    def js_click():
        scroll_into_view()
        action.evaluate("el => el.click()")

    def force_click():
        scroll_into_view()
        action.click(force=True, timeout=5000)

    strategies = [
        ("normal click", normal_click, 20),
        ("JavaScript click", js_click, 30),
        ("forced mouse click", force_click, 60),
    ]

    try:
        for label, do_click, wait_s in strategies:
            try:
                do_click()
            except Exception as err:
                logger.info(
                    "%s: Download %s failed (%s), trying next method",
                    username, label, str(err).splitlines()[0][:120],
                )
                continue
            if got_something(wait_s):
                logger.info("%s: download started via %s", username, label)
                break
            logger.info(
                "%s: no download %ss after %s, trying next method",
                username, wait_s, label,
            )

        if downloads:
            return downloads[0], None
        for p in popups:
            try:
                if p.url and p.url not in ("about:blank", page.url):
                    logger.info("%s: file opened in a new tab: %s", username, p.url[:120])
                    return None, p.url
            except Exception:
                pass
        return None, None
    finally:
        try:
            page.remove_listener("download", on_download)
            context.remove_listener("page", on_page)
        except Exception:
            pass


def _pause(page, seconds: float, why: str) -> None:
    """
    A deliberate wait, logged so the console shows what it's waiting on
    rather than looking frozen. Used instead of racing the portal: this
    is a slow SPA, and a click that lands before the panel has finished
    rendering is silently dropped.
    """
    if seconds <= 0:
        return
    logger.info("waiting %ss - %s", round(seconds, 1), why)
    try:
        page.wait_for_timeout(int(seconds * 1000))
    except Exception:
        time.sleep(seconds)


def _page_text(page) -> str:
    try:
        return page.locator("body").inner_text(timeout=5000) or ""
    except Exception:
        return ""


# ----------------------------------------------------------------------
# Date range
# ----------------------------------------------------------------------

_DATE_INPUT_FORMATS = ("%m/%d/%Y", "%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%m-%d-%Y")


def _parse_date(value: str):
    from datetime import datetime

    value = (value or "").strip()
    for fmt in _DATE_INPUT_FORMATS:
        try:
            return datetime.strptime(value, fmt).date()
        except ValueError:
            continue
    return None


def resolve_date_range():
    """
    Returns (from_date, to_date) as mm/dd/yyyy strings - the format the
    portal's date fields use.

    Default mode is "current_and_last_month":
    From Date is 1st of the previous (last) calendar month and To Date is today
    (current date).

    For example:
      - Current month = November  -> Downloads October (last month) & November (current month)
      - Current month = October   -> Downloads September (last month) & October (current month)

    This 2-month window is enough to verify and update 'GRN status & GRN qty'
    for recent POs, while past months (July, August, etc.) are permanently
    stored in the Google Sheet (Dump_Data) and are neither re-downloaded
    nor removed.
    """
    mode = (
        app_settings.get("REPORT_DATE_MODE", "current_and_last_month") or ""
    ).strip().lower()
    today = date.today()

    if mode in ("since", "anchored", "fixed_start", "since_start", "all_since"):
        start = (
            _parse_date(app_settings.get("REPORT_START_DATE", DEFAULT_START_DATE))
            or _parse_date(DEFAULT_START_DATE)
        )
        if start > today:
            logger.warning(
                "REPORT_START_DATE %s is in the future - using today instead",
                start.strftime("%m/%d/%Y"),
            )
            start = today
        return start.strftime("%m/%d/%Y"), today.strftime("%m/%d/%Y")

    if mode == "custom":
        start = _parse_date(app_settings.get("REPORT_FROM_DATE", ""))
        end = _parse_date(app_settings.get("REPORT_TO_DATE", ""))
        if start and end:
            return start.strftime("%m/%d/%Y"), end.strftime("%m/%d/%Y")
        logger.warning(
            "REPORT_DATE_MODE=custom but REPORT_FROM_DATE/REPORT_TO_DATE are "
            "missing or unparseable - falling back to current_and_last_month"
        )
        mode = "current_and_last_month"

    if mode == "this_month":
        start, end = today.replace(day=1), today
    elif mode == "last_month":
        end = today.replace(day=1) - timedelta(days=1)
        start = end.replace(day=1)
    elif mode in ("last_n_days", "last_days", "rolling"):
        days = max(1, app_settings.get_int("REPORT_LAST_N_DAYS", 30))
        start, end = today - timedelta(days=days - 1), today
    else:  # current_and_last_month (default)
        first_of_this_month = today.replace(day=1)
        last_of_prev_month = first_of_this_month - timedelta(days=1)
        first_of_prev_month = last_of_prev_month.replace(day=1)
        start, end = first_of_prev_month, today

    return start.strftime("%m/%d/%Y"), end.strftime("%m/%d/%Y")


def month_label(day_string: str) -> str:
    """'07/01/2026' -> 'Jul 2026'. The key rows are tagged with."""
    parsed = _parse_date(day_string)
    return parsed.strftime("%b %Y") if parsed else ""


def is_month_complete(slice_to: str) -> bool:
    """
    True when this slice ends on the last day of a month that has
    already finished - i.e. the data is final and won't change again,
    so there's no reason to re-download it tomorrow.
    """
    end = _parse_date(slice_to)
    if not end:
        return False

    last_of_month = calendar.monthrange(end.year, end.month)[1]
    today = date.today()

    return end.day == last_of_month and (end.year, end.month) < (today.year, today.month)


def split_date_range(from_date: str, to_date: str, max_days: int = MAX_RANGE_DAYS):
    """
    Breaks a date range into consecutive slices, one per calendar month.

    The portal caps a single Download Report request at 31 days, so an
    anchored window like 01 Jul -> today outgrows one request within
    weeks. Rather than shrinking the window (which would silently drop
    the older data out of the sheet), the run asks for it in slices and
    stitches the CSVs back together.

    Slicing on month boundaries rather than in flat 31-day blocks: no
    calendar month is longer than 31 days, so the limit is always
    satisfied, and each slice lines up with a month you can actually
    name. Flat blocks drift the moment a 30-day month appears - from a
    01 Jul anchor, the third block would run 09/01 -> 10/01 and every
    slice after it would straddle two months.

    The final slice ends at `to_date`, so the current month comes
    through as month-to-date.

    Returns a list of (from, to) mm/dd/yyyy pairs covering the range
    exactly once, with no gaps and no overlaps.
    """
    start, end = _parse_date(from_date), _parse_date(to_date)
    if not start or not end or start > end:
        return [(from_date, to_date)]

    slices = []
    cursor = start

    while cursor <= end:
        last_of_month = date(
            cursor.year,
            cursor.month,
            calendar.monthrange(cursor.year, cursor.month)[1],
        )
        slice_end = min(last_of_month, end)

        # Safety net for a hand-lowered max_days - a calendar month
        # never trips this on its own.
        if (slice_end - cursor).days + 1 > max_days:
            slice_end = cursor + timedelta(days=max_days - 1)

        slices.append((cursor.strftime("%m/%d/%Y"), slice_end.strftime("%m/%d/%Y")))
        cursor = slice_end + timedelta(days=1)

    return slices


# ----------------------------------------------------------------------
# Panel field helpers
# ----------------------------------------------------------------------

def _digits(value: str) -> str:
    return re.sub(r"\D", "", value or "")


def _set_date(page, locator, value: str, label: str, delay_ms: int = 120) -> bool:
    """
    Types a date into one of the mm/dd/yyyy fields.

    These are segmented date inputs, so three strategies are tried in
    order and each one is VERIFIED against the field's own value rather
    than assumed - a date that silently didn't take is the difference
    between last month's report and an empty one.
    """
    strategies = (
        ("digits", _digits(value)),      # 07012026 -> segments auto-advance
        ("slashes", value),              # 07/01/2026
        ("fill", value),                 # last resort, bypasses keystrokes
    )

    for name, payload in strategies:
        try:
            locator.click()
            page.wait_for_timeout(400)
            try:
                locator.press("Control+a")
            except Exception:
                pass

            if name == "fill":
                locator.fill(value)
            else:
                locator.press_sequentially(payload, delay=delay_ms)

            locator.blur()
            page.wait_for_timeout(600)

            current = locator.input_value() or ""
            if _digits(current) == _digits(value):
                logger.info("%s set to %s (via %s)", label, current.strip(), name)
                return True

            logger.warning(
                "%s reads %r after the %s attempt, expected %s",
                label, current.strip(), name, value,
            )
        except Exception as err:
            logger.warning("%s: %s attempt raised: %s", label, name, err)

    return False


def _set_level(page, wanted: str) -> bool:
    """Header Level / Line Level radio pair."""
    wanted = (wanted or "Line Level").strip()
    index = 0 if wanted.lower().startswith("header") else 1

    # Preferred: click the visible label, exactly like a person would.
    try:
        page.get_by_text(wanted, exact=True).first.click()
        page.wait_for_timeout(200)
    except Exception:
        pass

    radios = page.locator('input[type="radio"]')
    try:
        if radios.count() > index and radios.nth(index).is_checked():
            logger.info("Report level set to %s", wanted)
            return True
    except Exception:
        pass

    # Fallback: check the radio directly by position.
    try:
        radios.nth(index).check(force=True)
        page.wait_for_timeout(200)
        if radios.nth(index).is_checked():
            logger.info("Report level set to %s (direct check)", wanted)
            return True
    except Exception as err:
        logger.warning("Could not select %r: %s", wanted, err)

    return False


def _set_report_type(page, wanted: str) -> bool:
    """
    Report Type dropdown. Defaults to PO in the portal, so if that's what
    we want this is a no-op - we only touch the control when the wanted
    value differs from what's already showing.
    """
    wanted = (wanted or "PO").strip()

    combo, _ = _first_visible(
        page,
        [
            'xpath=//*[contains(text(),"Report Type")]/following::*[@role="combobox"][1]',
            'xpath=//*[contains(text(),"Report Type")]/following::div[contains(@class,"select")][1]',
            '[role="combobox"]',
            "select",
        ],
        4000,
    )

    if not combo:
        logger.warning(
            "Report Type control not found - continuing with whatever the "
            "portal has selected by default"
        )
        return False

    try:
        current = (combo.inner_text() or "").strip()
    except Exception:
        current = ""

    if wanted.lower() in current.lower():
        logger.info("Report Type already %s", current or wanted)
        return True

    try:
        combo.click()
        page.wait_for_timeout(400)
        option = page.locator(
            '[role="option"], li[role="option"], li'
        ).filter(has_text=re.compile(rf"^\s*{re.escape(wanted)}\s*$", re.I)).first
        option.click()
        page.wait_for_timeout(300)
        logger.info("Report Type set to %s", wanted)
        return True
    except Exception as err:
        logger.warning("Could not set Report Type to %r: %s", wanted, err)
        try:
            page.keyboard.press("Escape")
        except Exception:
            pass
        return False


# ----------------------------------------------------------------------
# Reports table
# ----------------------------------------------------------------------

def _rows(page):
    """The Reports table rows, whichever way the grid is marked up."""
    for selector in ("tbody tr", "tr", '[role="row"]'):
        locator = page.locator(selector)
        try:
            if locator.count() > 1:
                return locator
        except Exception:
            continue
    return page.locator("tr")


def _id_fragments(request_id: str):
    """
    Pieces of the Request ID to match a table row against.

    The table truncates the id and can be horizontally scrolled, so the
    leading block isn't always the part that survives into the cell's
    text. Matching on either the first block or the middle two gives two
    independent chances, and both are long enough to stay unique across
    the handful of rows the table holds.
    """
    rid = (request_id or "").strip().lower()
    if not rid:
        return []

    fragments = [rid[:8]]
    parts = rid.split("-")
    if len(parts) >= 3:
        fragments.append(f"{parts[1]}-{parts[2]}")
    return [f for f in fragments if len(f) >= 6]


def _find_row(page, request_id: str, report_type: str, date_range_hint: str):
    """
    Locate our row. The table truncates the Request ID
    ("746d8efe-f404-4df2-937e-d..."), so we match on the first block of
    the UUID, which is unique enough in practice.

    Without a Request ID (toast missed) we fall back to the newest row
    whose report type and date range match what we just asked for -
    the table is sorted newest first.
    """
    fragments = _id_fragments(request_id)
    rows = _rows(page)

    try:
        count = rows.count()
    except Exception:
        return None, ""

    for index in range(count):
        row = rows.nth(index)
        try:
            text = (row.inner_text() or "").strip()
        except Exception:
            continue

        if not text or "Requested At" in text:
            continue

        if fragments:
            lowered = text.lower()
            if any(fragment in lowered for fragment in fragments):
                return row, text
            continue

        # No request id - first row matching type (+ dates when known).
        if report_type.lower() in text.lower():
            if not date_range_hint or date_range_hint in text:
                return row, text

    return None, ""


def _row_state(text: str) -> str:
    lowered = text.lower()
    if any(word in lowered for word in FAILED_WORDS):
        return "failed"
    if any(word in lowered for word in DONE_WORDS):
        return "done"
    return "pending"


def _human_range(from_date: str, to_date: str) -> str:
    """01 Jul 2026 - 31 Jul 2026, the way the table prints it."""
    start, end = _parse_date(from_date), _parse_date(to_date)
    if not start or not end:
        return ""
    return f"{start.strftime('%d %b %Y')} - {end.strftime('%d %b %Y')}"


# ----------------------------------------------------------------------
# Main flow
# ----------------------------------------------------------------------

def download_report(page, username: str = "session") -> dict:
    """
    Runs the whole request-and-download flow on an already-logged-in page.

    The configured window is split into <=31-day slices (the portal's
    limit) and each slice is requested and downloaded in turn, so
    "01 Jul -> today" keeps working as it grows past a month.

    Returns {"ok", "file", "files", "request_id", "remarks"}. "files" is
    every CSV in date order; "file" is the first, kept so older callers
    that expect a single path still work.

    A slice that fails aborts the rest: a partial set of CSVs would
    write a partial window into the sheet, which is worse than writing
    nothing and retrying on the next run.
    """
    from_date, to_date = resolve_date_range()
    slices = split_date_range(from_date, to_date)

    stored = {}
    rebuild = False

    if app_settings.get_bool("SKIP_STORED_MONTHS", True):
        try:
            from sheets import get_dump_months

            info = get_dump_months()
            stored = info.get("months", {})
            rebuild = info.get("legacy", False)
        except Exception as err:
            logger.warning("Could not check what Dump_Data holds (%s)", err)
            rebuild = True

    if rebuild:
        logger.info(
            "%s: Dump_Data has no Report Month column - rebuilding it once, "
            "after which only changed months are touched",
            username,
        )

    logger.info(
        "%s: window %s -> %s = %s month(s)", username, from_date, to_date, len(slices)
    )

    slice_results = []
    request_ids = []

    first_of_this_month = date.today().replace(day=1)
    last_of_prev_month = first_of_this_month - timedelta(days=1)
    first_of_prev_month = last_of_prev_month.replace(day=1)

    for index, (slice_from, slice_to) in enumerate(slices, start=1):
        label = month_label(slice_from)
        slice_end = _parse_date(slice_to)

        # Last month and current month are always re-downloaded to verify and update
        # GRN status & GRN qty. Only historical months older than last month are
        # eligible to be skipped when already stored.
        is_older_past_month = slice_end and slice_end < first_of_prev_month

        if is_older_past_month and not rebuild and is_month_complete(slice_to):
            entry = stored.get(label) or {}
            through = _parse_date(str(entry.get("through", "")))
            wanted = _parse_date(slice_to)

            if through and wanted and through >= wanted:
                logger.info(
                    "%s: skipping %s - complete through %s, already stored (%s rows)",
                    username, label, entry.get("through"), entry.get("rows"),
                )
                continue

            if entry:
                logger.info(
                    "%s: re-fetching %s - stored only through %s, month has since closed",
                    username, label, entry.get("through") or "an unknown date",
                )

        logger.info(
            "%s: slice %s/%s - %s (%s to %s)",
            username, index, len(slices), label, slice_from, slice_to,
        )

        outcome = _download_one_slice(page, username, slice_from, slice_to)

        if outcome.get("request_id"):
            request_ids.append(outcome["request_id"])

        if not outcome.get("ok"):
            return {
                "ok": False,
                "file": slice_results[0]["file"] if slice_results else "",
                "files": [r["file"] for r in slice_results],
                "slices": slice_results,
                "rebuild": rebuild,
                "request_id": ", ".join(request_ids),
                "remarks": (
                    f"Slice {index}/{len(slices)} ({label}) failed: "
                    f"{outcome.get('remarks')}"
                ),
            }

        slice_results.append({"file": outcome["file"], "month": label, "through": slice_to})

    if not slice_results:
        return {
            "ok": True,
            "file": "",
            "files": [],
            "slices": [],
            "rebuild": rebuild,
            "request_id": "",
            "remarks": "Every month in the window is already stored - nothing to download",
        }

    return {
        "ok": True,
        "file": slice_results[0]["file"],
        "files": [r["file"] for r in slice_results],
        "slices": slice_results,
        "rebuild": rebuild,
        "request_id": ", ".join(request_ids),
        "remarks": (
            f"{len(slice_results)} report(s) "
            f"({', '.join(r['month'] for r in slice_results)}) downloaded"
        ),
    }


def _download_one_slice(page, username: str, from_date: str, to_date: str) -> dict:
    """
    Requests and downloads ONE report for the given date range.

    Called once per slice by download_report() below. Returns
    {"ok": bool, "file": str, "request_id": str, "remarks": str} and
    never raises - login already succeeded by the time we get here, so a
    problem in this step is reported, not thrown.
    """
    result = {"ok": False, "file": "", "request_id": "", "remarks": ""}

    lifecycle_url = app_settings.get("PO_LIFECYCLE_URL", DEFAULT_LIFECYCLE_URL)
    reports_url = app_settings.get("REPORTS_URL", DEFAULT_REPORTS_URL)
    report_type = app_settings.get("REPORT_TYPE", "PO")
    report_level = app_settings.get("REPORT_LEVEL", "Line Level")
    raw_dir = app_settings.get("DOWNLOAD_DIR")
    if not raw_dir or "<project>" in str(raw_dir) or str(raw_dir).strip() in ("downloads", "./downloads", ".\\downloads"):
        download_dir = os.path.join(BASE_DIR, "downloads")
    elif not os.path.isabs(str(raw_dir)):
        download_dir = os.path.abspath(os.path.join(BASE_DIR, str(raw_dir)))
    else:
        download_dir = os.path.abspath(str(raw_dir))
    download_dir = to_short_path(download_dir)
    os.makedirs(download_dir, exist_ok=True)
    ready_timeout = app_settings.get_int("REPORT_READY_TIMEOUT_SEC", 600)
    poll_interval = app_settings.get_int("REPORT_POLL_INTERVAL_SEC", 20)
    download_wait = app_settings.get_int("DOWNLOAD_WAIT_SEC", 15)

    settle_pause = app_settings.get_int("PAGE_SETTLE_SEC", 6)
    step_pause = app_settings.get_int("STEP_PAUSE_SEC", 3)
    submit_wait = app_settings.get_int("AFTER_SUBMIT_WAIT_SEC", 20)
    typing_delay = app_settings.get_int("TYPING_DELAY_MS", 120)

    os.makedirs(download_dir, exist_ok=True)

    logger.info(
        "%s: requesting %s report (%s) for %s -> %s",
        username, report_type, report_level, from_date, to_date,
    )

    try:
        # -- 1. PO Lifecycle ------------------------------------------
        page.goto(lifecycle_url, wait_until="domcontentloaded")
        _pause(page, settle_pause, "letting the PO Lifecycle page finish loading")

        # -- 2. Open the Download Report panel -------------------------
        button, selector = _first_visible(page, DOWNLOAD_BUTTON_SELECTORS, 20000)
        if not button:
            _shot(page, username, "no_download_button")
            result["remarks"] = (
                f"'Download' button not found on {page.url} - the session may "
                f"have expired or the page never finished loading"
            )
            return result

        logger.info("%s: clicking %s", username, selector)
        button.click()
        _pause(page, step_pause, "opening the Download Report panel")

        panel, _ = _first_visible(page, PANEL_MARKERS, 12000)
        if not panel:
            _shot(page, username, "no_panel")
            result["remarks"] = "Download Report panel did not open"
            return result

        _pause(page, step_pause, "letting the panel render before typing")

        # -- 3. Fill the panel ----------------------------------------
        _set_report_type(page, report_type)
        _pause(page, step_pause, "after setting Report Type")

        _set_level(page, report_level)
        _pause(page, step_pause, "after setting the report level")

        date_fields, _ = None, None
        for selector in DATE_INPUT_SELECTORS:
            locator = page.locator(selector)
            try:
                if locator.count() >= 2:
                    date_fields = locator
                    break
            except Exception:
                continue

        if date_fields is None:
            _shot(page, username, "no_date_fields")
            result["remarks"] = "From/To date fields not found in the panel"
            return result

        ok_from = _set_date(page, date_fields.nth(0), from_date, "From Date", typing_delay)
        _pause(page, step_pause, "after the From Date")

        ok_to = _set_date(page, date_fields.nth(1), to_date, "To Date", typing_delay)
        _pause(page, step_pause, "after the To Date")

        if not (ok_from and ok_to):
            _shot(page, username, "dates_not_set")
            result["remarks"] = (
                f"Could not set the date range ({from_date} - {to_date}); "
                f"submitting was skipped so no wrong-period report is generated"
            )
            return result

        # Vendor / PO No. / Status / Location stay empty on purpose -
        # blank means "everything", which is what the recording did.

        # -- 4. Submit -------------------------------------------------
        submit, submit_selector = _first_visible(page, SUBMIT_SELECTORS, 8000)
        if not submit:
            _shot(page, username, "no_submit")
            result["remarks"] = "Submit button not found in the panel"
            return result

        before_text = _page_text(page)
        logger.info("%s: clicking %s", username, submit_selector)
        submit.click()

        # -- 5. Request ID out of the toast, then let the report build --
        #
        # This deliberately runs the FULL wait rather than breaking out
        # as soon as the Request ID is spotted. Zepto starts generating
        # the CSV the moment Submit lands, so this wait is not idle time
        # - it's the head start that usually means the row already reads
        # "Completed" by the time we look at the Reports table, instead
        # of us arriving to find it "In Progress" and having to poll.
        request_id = ""
        wait_for = max(submit_wait, 5)
        logger.info(
            "%s: submitted - waiting %ss for Zepto to build the file",
            username, wait_for,
        )

        deadline = time.time() + wait_for
        while time.time() < deadline:
            page.wait_for_timeout(1000)
            if request_id:
                continue

            current = _page_text(page)
            new_text = current.replace(before_text, "") or current
            match = UUID_RE.search(new_text) or UUID_RE.search(current)
            if match:
                request_id = match.group(0)
                logger.info("%s: request id %s", username, request_id)

        _shot(page, username, "after_submit")

        if request_id:
            result["request_id"] = request_id
            logger.info("%s: report queued, request id %s", username, request_id)
        else:
            logger.warning(
                "%s: no Request ID found in the toast - will match the newest "
                "matching row on the Reports page instead", username,
            )

        # -- 6. Reports page -------------------------------------------
        #
        # The success toast auto-dismisses well inside the wait above, so
        # its "View Progress" link is usually long gone by now. That's
        # fine - it only ever was a shortcut to /vendor/reports, and we
        # navigate there directly when it isn't on screen.
        link, _ = _first_visible(page, VIEW_PROGRESS_SELECTORS, 3000)
        if link:
            try:
                link.click()
                _pause(page, step_pause, "following View Progress")
            except Exception:
                pass

        if "/reports" not in page.url:
            logger.info("%s: opening %s directly", username, reports_url)
            page.goto(reports_url, wait_until="domcontentloaded")

        _pause(page, settle_pause, "letting the Reports table load")

        # -- 7. Poll until Completed -----------------------------------
        date_hint = _human_range(from_date, to_date)
        deadline = time.time() + ready_timeout
        row, row_text, state = None, "", "pending"

        while time.time() < deadline:
            row, row_text = _find_row(page, request_id, report_type, date_hint)

            if row is not None:
                state = _row_state(row_text)
                if state == "done":
                    break
                if state == "failed":
                    _shot(page, username, "report_failed")
                    result["remarks"] = (
                        f"Zepto marked the report as failed: "
                        f"{' '.join(row_text.split())[:200]}"
                    )
                    return result
                logger.info("%s: report still processing, waiting...", username)
            else:
                logger.info("%s: report row not listed yet, waiting...", username)

            time.sleep(poll_interval)
            try:
                page.reload(wait_until="domcontentloaded")
                _pause(page, settle_pause, "reloading the Reports table")
            except Exception as err:
                logger.warning("%s: reload failed: %s", username, err)

        if row is None or state != "done":
            _shot(page, username, "report_not_ready")
            result["remarks"] = (
                f"Report was still not ready after {ready_timeout}s "
                f"(request id: {request_id or 'unknown'})"
            )
            return result

        # -- 8. Download the CSV ---------------------------------------
        action = None
        for selector in ROW_DOWNLOAD_SELECTORS:
            candidate = row.locator(selector).first
            try:
                if candidate.count() and candidate.is_visible():
                    action = candidate
                    break
            except Exception:
                continue

        if action is None:
            _shot(page, username, "no_row_download")
            result["remarks"] = "Report is Completed but its Download action was not found"
            return result

        _pause(page, step_pause, "before clicking Download on the ready row")

        download, popup_url = _click_row_download(page, action, username)

        if download is None and not popup_url:
            _shot(page, username, "download_never_started")
            result["remarks"] = (
                "Clicked the Download action on the Completed row but no file "
                f"download started (request id: {request_id or 'unknown'})"
            )
            return result

        _pause(page, download_wait, "letting the file finish downloading")

        if download is not None:
            name = download.suggested_filename or f"zepto_report_{int(time.time())}.csv"
        else:
            name = os.path.basename(popup_url.split("?", 1)[0]) or ""
            if not name.lower().endswith((".csv", ".xlsx", ".zip")):
                name = f"zepto_report_{int(time.time())}.csv"
        target = os.path.join(download_dir, name)

        # Don't clobber yesterday's file if the portal reuses a name.
        if os.path.exists(target):
            stem, ext = os.path.splitext(name)
            target = os.path.join(download_dir, f"{stem}_{int(time.time())}{ext}")

        os.makedirs(os.path.dirname(os.path.abspath(target)), exist_ok=True)
        if download is None:
            # The portal opened the file URL in a new tab instead of firing
            # a download - fetch it with the logged-in session's cookies.
            resp = page.context.request.get(popup_url, timeout=120000)
            if not resp.ok:
                raise RuntimeError(f"file URL returned HTTP {resp.status}")
            with open(target, "wb") as fh:
                fh.write(resp.body())
        else:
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

        size_mb = os.path.getsize(target) / (1024 * 1024)
        logger.info("%s: saved %s (%.1f MB)", username, target, size_mb)

        result["ok"] = True
        result["file"] = target
        result["remarks"] = (
            f"{report_type} {report_level} report {from_date}-{to_date} "
            f"saved to {target} ({size_mb:.1f} MB)"
        )
        return result

    except PlaywrightTimeoutError as err:
        _shot(page, username, "timeout")
        logger.error("%s: timeout during report download: %s", username, err)
        result["remarks"] = f"Timeout during report download: {err}"
        return result
    except Exception as err:
        _shot(page, username, "error")
        logger.exception("%s: unexpected error during report download", username)
        result["remarks"] = f"Report download error: {err}"
        return result


# ----------------------------------------------------------------------
# Standalone debug run:  py download.py
#
# Skips login entirely and reuses the session login.py saved on its last
# successful run (logs/session_<user>.json), so you can iterate on the
# download step without burning an OTP every time.
# ----------------------------------------------------------------------

if __name__ == "__main__":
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

        outcome = download_report(debug_page, wanted or "session")
        print(json.dumps(outcome, indent=2))

        # main.py dumps to the sheet after a full run; do the same here
        # so a standalone debug run isn't quietly a half-run that leaves
        # Dump_Data untouched.
        if outcome.get("ok"):
            from sheets import dump_csv_to_sheet
            slices = outcome.get("slices") or []
            if slices:
                for item in slices:
                    dump_csv_to_sheet(
                        item["file"],
                        wanted or "session",
                        report_month=item.get("month", ""),
                        covered_through=item.get("through", ""),
                        replace=False,
                    )
            elif outcome.get("file"):
                dump_csv_to_sheet(
                    outcome["file"],
                    wanted or "session",
                    replace=False,
                )

        context.close()
        browser.close()
