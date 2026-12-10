"""
sheets.py

Talks to the Apps Script Web App you deployed (doGet / doPost), which
sits in front of the Google Sheet. This keeps all Google auth on the
Apps Script side, so Python only ever talks HTTPS to one URL.

Note: doGet() as written earlier returns the plaintext password in the
JSON payload. That's necessary for Playwright to log in, but it does
mean this URL should never be shared or logged anywhere. Treat the
Apps Script URL + token exactly like a secret.
"""

import csv
import logging
import os
import re
import time
from datetime import datetime, timedelta

import requests

import settings as app_settings
from config import APPSCRIPT_URL, APPSCRIPT_TOKEN, to_short_path

logger = logging.getLogger(__name__)

# (connect, read). The read half is generous on purpose: Apps Script
# cold-starts, then reads the whole Credentials sheet AND the Settings
# tab before answering, and observed round trips run 18-25s - right on
# top of a 20s limit, which is why calls failed intermittently rather
# than never. Waiting a minute costs nothing; timing out costs the run.
REQUEST_TIMEOUT = (10, 60)
DUMP_REQUEST_TIMEOUT = (10, 300)  # appending thousands of rows takes far longer


ATTEMPTS = 3          # Apps Script's echo host 404s intermittently
RETRY_BACKOFF_SEC = 8

_URL_RE = re.compile(r"https?://\S+")


def _describe(err) -> str:
    """
    A short, log-safe description of a failed Apps Script call.

    Apps Script answers every POST with a redirect to a one-time
    script.googleusercontent.com/macros/echo page holding the reply. That
    page 404s intermittently even though doPost already ran - so a 404
    there means "the reply was lost", not "the write failed". The raw
    requests error also embeds the full URL (incl. ?token=), which must
    not end up in logs or the dashboard console, so URLs are stripped.
    """
    resp = getattr(err, "response", None)
    if resp is not None and "googleusercontent.com" in (getattr(resp, "url", "") or ""):
        return f"Google's reply page returned {resp.status_code} (the write itself usually still landed)"
    return _URL_RE.sub("<apps-script-url>", str(err))


def get_accounts():
    """
    Fetch all rows that have a username from the sheet. This portal
    doesn't use a password - only the email, then an OTP - so a
    Password column is still read if present (for a different portal
    that might need it) but is never required.

    Apps Script serves the real body through a one-shot
    script.googleusercontent.com/macros/echo URL, and that URL 404s
    every so often for no reason on Google's side - the identical call
    a few seconds later works. So this retries a couple of times before
    giving up, instead of ending the whole run on a blip.
    """
    for attempt in range(1, ATTEMPTS + 1):
        accounts = _get_accounts_once()
        if accounts:
            return accounts
        if attempt < ATTEMPTS:
            logger.warning(
                "get_accounts returned nothing (attempt %s/%s) - retrying in %ss",
                attempt, ATTEMPTS, RETRY_BACKOFF_SEC,
            )
            time.sleep(RETRY_BACKOFF_SEC)
    return []


def _get_accounts_once():
    """
    One attempt. Returns a list of dicts like:
        {row, platform, link, username, password, otp, otpTime, status, remarks}
    Returns [] on any failure (and logs the error) rather than raising.
    """
    response = None
    try:
        response = requests.get(
            APPSCRIPT_URL,
            params={"token": APPSCRIPT_TOKEN},
            allow_redirects=True,
            timeout=REQUEST_TIMEOUT,
        )
        

        # A successful Apps Script call always 302s through
        # script.googleusercontent.com/macros/echo?... to serve the
        # actual body, so that redirect is normal and already followed
        # above. The only redirect that indicates a real problem is one
        # that lands on a Google account/login page, which happens when
        # the deployment's "Who has access" isn't set to "Anyone".
        if "accounts.google.com" in response.url:
            logger.error(
                "Apps Script redirected to a Google login page (%s). Redeploy the web app and ensure 'Who has access' is set to 'Anyone'.",
                response.url,
            )
            return []

        response.raise_for_status()

        content_type = response.headers.get("content-type", "")
        if "json" not in content_type.lower():
            snippet = response.text[:500].replace("\n", " ").strip()
            logger.error(
                "Apps Script returned non-JSON response (status %s, content-type %s): %s",
                response.status_code,
                content_type or "unknown",
                snippet,
            )
            return []

        data = response.json()
    except requests.RequestException as err:
        logger.error("Failed to reach Apps Script for get_accounts: %s", _describe(err))
        return []
    except ValueError as err:
        snippet = response.text[:500].replace("\n", " ").strip() if response is not None else ""
        logger.error(
            "Apps Script returned invalid JSON (status %s, content-type %s): %s",
            response.status_code if response is not None else "n/a",
            response.headers.get("content-type", "unknown") if response is not None else "unknown",
            snippet or err,
        )
        return []

    if not data.get("success"):
        logger.error("Apps Script get_accounts error: %s", data.get("message"))
        return []

    return data.get("accounts", [])


def update_sheet(row: int, otp: str = "", status: str = "", remarks: str = ""):
    """
    Push a status update back to the sheet for a specific row.
    Silently logs failures instead of raising, so one bad update
    doesn't stop the rest of the batch from being processed.
    """
    payload = {
        "row": row,
        "otp": otp,
        "otpTime": datetime.now().strftime("%d-%m-%Y %H:%M:%S"),
        "status": status,
        "remarks": remarks,
    }

    # A row update only sets the same four cells, so re-sending it after a
    # lost reply (Google's echo 404) is harmless.
    for attempt in range(1, ATTEMPTS + 1):
        try:
            response = requests.post(
                APPSCRIPT_URL,
                params={"token": APPSCRIPT_TOKEN},
                json=payload,
                timeout=REQUEST_TIMEOUT,
            )
            response.raise_for_status()
            result = response.json()
            if not result.get("success"):
                logger.error("Sheet update rejected for row %s: %s", row, result.get("message"))
            return result
        except (requests.RequestException, ValueError) as err:
            if attempt < ATTEMPTS:
                logger.warning(
                    "Sheet update for row %s: no reply on attempt %s/%s (%s) - retrying",
                    row, attempt, ATTEMPTS, _describe(err),
                )
                time.sleep(RETRY_BACKOFF_SEC)
            else:
                logger.error(
                    "Could not confirm sheet update for row %s after %s attempts: %s",
                    row, ATTEMPTS, _describe(err),
                )
    return None


DUMP_CHUNK_ROWS = 5000 # rows per request

# Dump chunks get more attempts than other calls. Google's echo redirect
# 404s often - and thanks to the script's replay guard, re-sending a
# chunk that already landed is a no-op, so retrying costs nothing but
# time and each extra attempt is another chance at a clean reply.
DUMP_ATTEMPTS = 6


def get_dump_months() -> dict:
    """
    Asks the sheet which months Dump_Data already holds.

    Returns {"months": {"Jul 2026": 7002, ...}, "total": n, "legacy": bool}.
    legacy=True means the tab predates the Report Month column, so its
    rows can't be matched to a month and a one-off rebuild is needed
    before incremental updates can work.

    On any failure it returns legacy=True: rebuilding is wasteful but
    correct, whereas assuming the sheet is empty would append a second
    copy of everything.
    """
    try:
        response = requests.post(
            APPSCRIPT_URL,
            params={"token": APPSCRIPT_TOKEN},
            json={"action": "dump_months"},
            timeout=REQUEST_TIMEOUT,
        )
        response.raise_for_status()
        result = response.json()
    except (requests.RequestException, ValueError) as err:
        logger.warning("Could not read Dump_Data's months (%s) - assuming a rebuild", _describe(err))
        return {"months": {}, "total": 0, "legacy": True}

    if not result.get("success"):
        logger.warning("dump_months rejected: %s", result.get("message"))
        return {"months": {}, "total": 0, "legacy": True}

    return {
        "months": result.get("months") or {},
        "total": result.get("total", 0),
        "legacy": bool(result.get("legacy")),
    }


# How Dump_Data is written. Overridable from the Settings tab with a
# DUMP_WRITE_MODE row.
#
#   append_new  (default) nothing is ever deleted or rewritten. Apps
#               Script drops each incoming row whose key is already in
#               the tab, so a run over 01 Aug -> today adds only the
#               days that weren't there yet.
#   month       the older behaviour - delete the month's rows, write
#               them again. Correct, but it rewrites rows that were
#               already right.
DEFAULT_WRITE_MODE = "append_new"

# Header wording for the column that identifies a row, and the shape of
# a Zepto PO number - kept in step with DUMP_KEY_HEADER_PATTERNS and
# PO_VALUE_RE in Code.gs.
_KEY_HEADER_RE = re.compile(
    r"^(po[\s._-]*(no|num|number|#|id)?\.?|purchase[\s._-]*order([\s._-]*(no|num|number|id))?\.?)$",
    re.I,
)
_PO_VALUE_RE = re.compile(r"^P\d{6,}$", re.I)


def _write_mode() -> str:
    mode = (app_settings.get("DUMP_WRITE_MODE", DEFAULT_WRITE_MODE) or "").strip().lower()
    if mode in ("append_new", "month", "append", "replace"):
        return mode

    logger.warning(
        "DUMP_WRITE_MODE=%r is not a mode I know - using %s", mode, DEFAULT_WRITE_MODE
    )
    return DEFAULT_WRITE_MODE


def _key_headers() -> list:
    """
    Report columns that identify a row, from DUMP_KEY_COLUMNS in the
    Settings tab (comma-separated header names, e.g. "PO No.").

    Left blank, Apps Script finds the PO number column on its own.
    Naming more columns makes matching stricter: add the status or
    quantity column and an amended PO line lands as a new row instead
    of being recognised as one already stored.
    """
    raw = app_settings.get("DUMP_KEY_COLUMNS", "") or ""
    return [part.strip() for part in raw.split(",") if part.strip()]


def _key_index(headers: list, first_row: list, key_headers: list):
    """
    Which CSV column identifies a row, as an index - or None.

    Only used to keep chunk boundaries tidy (see _chunks below); the
    real matching happens in Apps Script against the sheet itself.
    """
    def normalize(name):
        return re.sub(r"[^a-z0-9]+", "", str(name or "").lower())

    if key_headers:
        wanted = normalize(key_headers[0])
        for index, header in enumerate(headers):
            if normalize(header) == wanted:
                return index
        return None

    for index, header in enumerate(headers):
        if _KEY_HEADER_RE.match(str(header or "").strip()):
            return index

    for index, value in enumerate(first_row or []):
        if _PO_VALUE_RE.match(str(value or "").strip()):
            return index

    return None


def _chunks(data_rows: list, key_index, size: int):
    """
    Splits the rows into batches that don't cut a PO in half.

    Matching is on the PO number, so a PO is all-or-nothing: if a batch
    failed halfway through one, the lines that did land would make the
    whole PO look "already stored" on the next run and the rest would
    never arrive. Line-level rows come out of the report grouped by PO,
    so a boundary only ever has to slide forward a few rows to reach
    the next one.

    The stretch is capped at half a batch again, so a report where the
    key barely changes degrades to plain fixed-size batches rather than
    building one enormous request.
    """
    if key_index is None:
        for start in range(0, len(data_rows), size):
            yield start, data_rows[start:start + size]
        return

    def key_of(row):
        return str(row[key_index]).strip() if key_index < len(row) else ""

    limit = size + size // 2
    start = 0
    total = len(data_rows)

    while start < total:
        end = min(start + size, total)

        while (
            end < total
            and end - start < limit
            and key_of(data_rows[end]) == key_of(data_rows[end - 1])
        ):
            end += 1

        yield start, data_rows[start:end]
        start = end


def _dump_mode(start: int, replace: bool, report_month: str, write_mode: str) -> str:
    """Which write mode this batch uses - see appendDumpRows in Code.gs."""
    # append_new deletes nothing, so every chunk uses it - there is no
    # "first chunk clears, the rest append" split to make. It also wins
    # over a rebuild request: a rebuild wipes the tab, and the caller
    # asks for one whenever it merely FAILED to read what's stored, so
    # honouring it here would let a network blip erase months of rows.
    if write_mode == "append_new":
        return "append_new"
    if start != 0:
        return "append"
    if replace:
        return "replace"
    if report_month:
        return "month"
    return "append"


def dump_row_count() -> int:
    """Rows currently in Dump_Data, or -1 if it can't be read."""
    info = get_dump_months()
    return -1 if info.get("legacy") and not info.get("total") else info.get("total", -1)


def _post_dump_chunk(payload: dict, label: str):
    """
    Sends one chunk, with the same retry treatment as the other calls.

    Returns the Apps Script reply on success (it carries the tab's real
    row count) or None on failure.
    """
    for attempt in range(1, DUMP_ATTEMPTS + 1):
        try:
            response = requests.post(
                APPSCRIPT_URL,
                params={"token": APPSCRIPT_TOKEN},
                json=payload,
                timeout=DUMP_REQUEST_TIMEOUT,
            )
            response.raise_for_status()
            result = response.json()
        except (requests.RequestException, ValueError) as err:
            logger.warning(
                "Dump %s: no reply on attempt %s/%s (%s)",
                label, attempt, DUMP_ATTEMPTS, _describe(err),
            )
            if attempt < DUMP_ATTEMPTS:
                time.sleep(RETRY_BACKOFF_SEC)
            continue

        if not result.get("success"):
            logger.error("Dump_Data write rejected (%s): %s", label, result.get("message"))
            return None

        return result

    logger.error("Giving up on dump %s after %s attempts", label, DUMP_ATTEMPTS)
    return None


def dump_csv_to_sheet(
    csv_path: str,
    account: str,
    report_month: str = "",
    covered_through: str = "",
    replace: bool = False,
) -> bool:
    """
    Writes a downloaded report CSV into the Dump_Data tab via Apps Script.

    Sent in batches of DUMP_CHUNK_ROWS rather than as one request. A
    month of line-level PO data is a couple of MB and tens of thousands
    of rows; as a single POST that risks both a client timeout and Apps
    Script's 6-minute execution limit, and any failure would lose the
    whole file. In batches, each request stays small and the log shows
    exactly how far it got.

    By default the write is append-only: every batch goes out as
    mode="append_new" and Apps Script drops the rows whose key (the PO
    number, unless DUMP_KEY_COLUMNS says otherwise) is already in the
    tab. Nothing existing is deleted or rewritten, and re-running over
    a range that is already stored writes nothing at all.

    Set DUMP_WRITE_MODE=month in the Settings tab for the older
    behaviour, where the first batch deletes that month's rows and
    writes them again from scratch.

    report_month ("Jul 2026") tags every row either way - it is what
    lets a month be replaced selectively, and what dump_months reads to
    decide which months can be skipped at download time.

    replace=True instead wipes the whole tab on the first batch. That is
    only for the one-off rebuild when the sheet predates the Report
    Month column and its rows can't be matched to a month.

    Logs and returns False on failure rather than raising - a failed
    dump shouldn't take down the rest of the run.
    """
    try:
        try:
            csv_path = to_short_path(csv_path)
        except Exception:
            pass
        with open(csv_path, newline="", encoding="utf-8-sig") as f:
            rows = list(csv.reader(f))
    except OSError as err:
        logger.error("Could not read %s to dump: %s", csv_path, err)
        return False

    if len(rows) < 2:
        logger.warning("%s has no data rows - nothing to dump", csv_path)
        return False

    if not report_month and not replace:
        # Without a month tag the rows can't be matched later, so every
        # future run would silently fall back to a full rebuild instead
        # of updating just the current month.
        logger.warning(
            "%s: no report_month for %s - its rows will be untagged and "
            "Dump_Data will rebuild from scratch next run",
            account, os.path.basename(csv_path),
        )

    headers, data_rows = rows[0], rows[1:]
    total = len(data_rows)
    sent = 0
    skipped = 0
    processed = 0
    lost = 0
    sheet_total = None
    downloaded_at = datetime.now().strftime("%d-%m-%Y %H:%M:%S")

    write_mode = _write_mode()
    key_headers = _key_headers()
    append_only = write_mode == "append_new"

    if replace and append_only:
        logger.warning(
            "%s: a full rebuild was requested but DUMP_WRITE_MODE is append_new, "
            "so nothing will be wiped - matching against what's already stored "
            "instead. Set DUMP_WRITE_MODE=replace for one run if you really do "
            "want the tab rebuilt.",
            account,
        )
        replace = False

    logger.info(
        "%s: writing %s rows from %s to Dump_Data%s [%s]",
        account, total, os.path.basename(csv_path),
        f" ({report_month})" if report_month else "",
        "append-only, existing rows untouched" if append_only else write_mode,
    )

    # Identifies each chunk uniquely for this run, so the script can
    # recognise - and ignore - a retry of a write that already landed.
    run_id = f"{int(time.time())}-{os.path.basename(csv_path)}"

    key_index = _key_index(headers, data_rows[0], key_headers)

    for start, chunk in _chunks(data_rows, key_index, DUMP_CHUNK_ROWS):
        payload = {
            "action": "dump_csv",
            # In append_new every batch is the same: match, then append
            # what's new. In the older modes only the FIRST batch of a
            # month clears anything and the rest append onto it.
            "mode": _dump_mode(start, replace, report_month, write_mode),
            "reportMonth": report_month,
            "coveredThrough": covered_through,
            "chunkKey": f"{run_id}:{start}",
            "headers": headers,
            # Which columns identify a row. Blank lets Apps Script find
            # the PO number column itself.
            "keyHeaders": key_headers,
            "rows": chunk,
            "account": account,
            "downloadedAt": downloaded_at,
        }

        label = f"rows {start + 1}-{start + len(chunk)} of {total}"
        reply = _post_dump_chunk(payload, label)

        if reply is None:
            if append_only:
                # Every reply for this chunk was lost, and unlike the
                # older modes there is no row-count arithmetic that can
                # tell us whether the write landed - some of the chunk
                # was probably skipped as already stored, so the tab
                # growing by less than len(chunk) proves nothing.
                #
                # It doesn't matter. append_new is idempotent: rows that
                # did land are skipped next time, rows that didn't are
                # added. So note it, keep going with the rest of the
                # file, and let the run finish PARTIAL so it repeats.
                lost += 1
                processed += len(chunk)
                logger.warning(
                    "%s: %s - no reply after %s attempts. Whatever is missing "
                    "will be picked up by the next run.",
                    account, label, DUMP_ATTEMPTS,
                )
                continue

            # Every reply for this chunk was lost, but the write itself
            # may well have landed - that is exactly what the 404s look
            # like. Ask the sheet how many rows it actually holds before
            # reporting a partial file, otherwise a successful dump gets
            # logged as a failure (and the row marked PARTIAL).
            expected = None if sheet_total is None else sheet_total + len(chunk)
            actual = dump_row_count()

            if expected is not None and actual == expected:
                logger.info(
                    "%s: %s - reply was lost but the rows are in the sheet (%s rows)",
                    account, label, actual,
                )
                sent += len(chunk)
                processed += len(chunk)
                sheet_total = actual
                continue

            logger.error(
                "Dump stopped after %s of %s rows - Dump_Data holds %s rows",
                sent, total, actual if actual >= 0 else "an unknown number of",
            )
            return False

        if reply.get("duplicate"):
            logger.info("%s: chunk %s was already applied - replay ignored", account, label)

        sent += int(reply.get("appended") or 0)
        skipped += int(reply.get("skipped") or 0)
        processed += len(chunk)
        sheet_total = reply.get("total")

        logger.info(
            "%s: %s/%s rows processed - %s added, %s already stored",
            account, processed, total, sent, skipped,
        )

    summary = f"{sent} new row(s) added"
    if skipped:
        summary += f", {skipped} skipped as already stored"
    if lost:
        summary += f", {lost} batch(es) with no reply"

    if sheet_total is not None:
        logger.info(
            "%s: %s from %s - Dump_Data now holds %s rows",
            account, summary, os.path.basename(csv_path), sheet_total,
        )
    else:
        logger.info("%s: %s from %s", account, summary, os.path.basename(csv_path))

    # Sync Data_Source tab once after all chunks land
    try:
        requests.post(
            APPSCRIPT_URL,
            params={"token": APPSCRIPT_TOKEN},
            json={"action": "build_data_source"},
            timeout=DUMP_REQUEST_TIMEOUT,
        )
        logger.info("Data_Source tab synchronized successfully.")
    except Exception as err:
        logger.warning("Data_Source auto-sync warning: %s", err)

    return not lost


_TIMESTAMP_FORMATS = (
    "%d-%m-%Y %H:%M:%S",
    "%d/%m/%Y %H:%M:%S",
    "%Y-%m-%d %H:%M:%S",
    "%d-%m-%Y %H:%M",
    "%m/%d/%Y %H:%M:%S",
)


def _parse_timestamp(value):
    """
    Parse the 'OTP Received Time' cell. It is written as a string, but
    Sheets sometimes hands it back re-formatted as a date, so several
    shapes are tried before giving up.
    """
    text = str(value or "").strip()
    if not text:
        return None

    for fmt in _TIMESTAMP_FORMATS:
        try:
            return datetime.strptime(text, fmt)
        except ValueError:
            continue

    try:
        return datetime.fromisoformat(text.replace("Z", "").replace("T", " "))
    except ValueError:
        return None


def should_process(account: dict) -> bool:
    """
    Decides whether this row runs on this pass.

    The original rule was "skip anything already marked SUCCESS", which
    was right when the job's only output was an OTP: re-running would
    have burned OTP attempts for nothing. Now that a run also downloads
    a report, a permanent skip is wrong - yesterday's SUCCESS should not
    stop today's file from being pulled. So SUCCESS now expires.

    Controlled from the Settings tab:
        RERUN_MODE = always   (default) - a SUCCESS from an earlier
                                          calendar day is re-run
                     once              - the old behaviour, SUCCESS is
                                          final until you clear the cell
                     hours             - re-run once RERUN_AFTER_HOURS
                                          have passed
                     always            - never skip
        RERUN_AFTER_HOURS = 24         (only for RERUN_MODE=hours)
        FORCE_RUN = false              - true overrides everything, for
                                          a one-off manual re-run
    """
    if app_settings.get_bool("FORCE_RUN", False):
        return True

    status = str(account.get("status", "")).strip().upper()

    # Blank, FAILED, PARTIAL, Processing... - anything not finished runs.
    if status != "SUCCESS":
        return True

    mode = (app_settings.get("RERUN_MODE", "always") or "always").strip().lower()

    if mode == "once":
        return False
    if mode == "always":
        return True

    last_run = _parse_timestamp(account.get("otpTime"))

    # SUCCESS with no readable timestamp: run it rather than silently
    # skipping forever on an unparseable cell.
    if last_run is None:
        return True

    if mode in ("hours", "after_hours"):
        hours = app_settings.get_int("RERUN_AFTER_HOURS", 24)
        return datetime.now() - last_run >= timedelta(hours=hours)

    return last_run.date() < datetime.now().date()  # daily