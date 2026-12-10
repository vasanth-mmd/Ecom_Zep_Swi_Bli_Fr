"""
main.py

Entry point. Run this directly to process every pending row in the
sheet once. Wire it up to Windows Task Scheduler / cron for periodic
runs - there's no built-in scheduling loop here on purpose, so each run
is a clean, observable, one-shot process (easier to debug than a
long-running daemon).

    py main.py                          normal run
    py main.py --force                  run even if the row says SUCCESS
    py main.py --account vasanth@...    override ONLY_ACCOUNT for this run
    py main.py --all                    ignore ONLY_ACCOUNT, do every row

--force exists so a re-run never requires editing the Google Sheet by
hand. It only bypasses the "already done" check; nothing else changes.
"""

import argparse
import logging
import os
import sys
import time
from datetime import datetime

from config import LOG_DIR, BASE_DIR

# A second run launched while one is still writing to Dump_Data collides
# with it on the Apps Script side (same spreadsheet, same web app) and
# both end up failing with "Lock timeout" / stray 404s, silently adding
# 0 rows. This lock file stops a second run.py from starting at all.
# A lock older than STALE_LOCK_SECONDS is assumed to be from a crashed
# run and is cleared automatically, so a real crash can't lock you out.
LOCK_FILE = os.path.join(BASE_DIR, "run.lock")
STALE_LOCK_SECONDS = 30 * 60  # 30 min - longer than any observed run


def acquire_run_lock(logger):
    if os.path.exists(LOCK_FILE):
        age = time.time() - os.path.getmtime(LOCK_FILE)
        if age < STALE_LOCK_SECONDS:
            with open(LOCK_FILE, "r", encoding="utf-8") as f:
                started_at = f.read().strip()
            logger.error(
                "Another run appears to be in progress (started %s, %.0fs ago). "
                "Refusing to start a second run - this is what causes the "
                "'Lock timeout' / 0-rows-added failures in Dump_Data. "
                "If you're sure no run is active, delete %s and try again.",
                started_at, age, LOCK_FILE,
            )
            sys.exit(1)
        logger.warning(
            "Found a stale lock (%.0fs old) - a previous run likely crashed. Clearing it.",
            age,
        )
        os.remove(LOCK_FILE)

    with open(LOCK_FILE, "w", encoding="utf-8") as f:
        f.write(datetime.now().isoformat())


def release_run_lock():
    try:
        os.remove(LOCK_FILE)
    except FileNotFoundError:
        pass
from sheets import get_accounts, update_sheet, should_process, dump_csv_to_sheet

try:
    from login import login_and_get_status, ONLY_ACCOUNT
except ImportError:
    # Older login.py without the constant - don't take the whole run
    # down over it, just process every pending row as before.
    from login import login_and_get_status
    ONLY_ACCOUNT = ""
    print(
        "WARNING: login.py has no ONLY_ACCOUNT constant - it is the old version. "
        "Replace it to get single-account mode and the network diagnostics."
    )


def setup_logging():
    log_file = os.path.join(LOG_DIR, f"run_{datetime.now().strftime('%Y%m%d')}.log")
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
        handlers=[
            logging.FileHandler(log_file, encoding="utf-8"),
            logging.StreamHandler(sys.stdout),
        ],
    )


def parse_args():
    parser = argparse.ArgumentParser(
        description="Zepto vendor portal: log in, fetch the OTP, download the PO report."
    )
    parser.add_argument(
        "-f", "--force", action="store_true",
        help="process the row even if its Status is already SUCCESS",
    )
    parser.add_argument(
        "-a", "--account", default=None,
        help="email fragment or sheet row number; overrides ONLY_ACCOUNT for this run",
    )
    parser.add_argument(
        "--all", action="store_true",
        help="ignore ONLY_ACCOUNT and process every matching row",
    )
    return parser.parse_args()


def matches(account: dict, target: str) -> bool:
    target = target.strip().lower()
    if target.isdigit():
        return str(account.get("row")) == target
    return target in str(account.get("username", "")).lower()


def main():
    args = parse_args()
    setup_logging()
    logger = logging.getLogger("main")

    acquire_run_lock(logger)
    try:
        _run(args, logger)
    finally:
        release_run_lock()


def _run(args, logger):
    logger.info("Starting run%s", " (--force)" if args.force else "")
    accounts = get_accounts()

    if not accounts:
        logger.info("No accounts returned from sheet. Nothing to do.")
        return

    # --force skips the "already succeeded" guard, so a re-run never
    # needs the Status cell cleared by hand.
    pending = accounts if args.force else [a for a in accounts if should_process(a)]

    # Single-account mode. ONLY_ACCOUNT lives in login.py so the
    # scheduled run here and the `py login.py` debug run always target
    # the same credential, unless --account/--all says otherwise.
    target = "" if args.all else (args.account or ONLY_ACCOUNT)

    if target:
        pending = [a for a in pending if matches(a, target)]

        if not pending:
            logger.warning(
                "Nothing to do for %r. Rows in the sheet: %s",
                target,
                ", ".join(
                    f"{a['row']}:{a.get('username', '')} "
                    f"[status={a.get('status') or 'blank'}, "
                    f"{'pending' if should_process(a) else 'already done'}]"
                    for a in accounts
                ),
            )
            if any(matches(a, target) for a in accounts):
                logger.warning(
                    "That row exists but is already marked done - re-run with "
                    "`py main.py --force`, or set RERUN_MODE in the Settings tab."
                )
            return

        logger.info("Targeting %r - other rows will be skipped", target)

    logger.info("Fetched %d accounts, %d to process", len(accounts), len(pending))

    for account in pending:
        row = account["row"]
        username = account.get("username", "")
        logger.info("Processing row %s (%s)", row, username)

        update_sheet(row, status="Processing...", remarks="")

        try:
            result = login_and_get_status(account)
        except Exception as err:
            logger.exception("Unhandled exception processing row %s", row)
            result = {"status": "FAILED", "otp": "", "remarks": f"Unhandled error: {err}"}

        update_sheet(
            row,
            otp=result.get("otp", ""),
            status=result.get("status", "FAILED"),
            remarks=result.get("remarks", ""),
        )

        logger.info("Row %s finished: %s - %s", row, result.get("status"), result.get("remarks"))

        # One CSV per calendar month. Each is written with its month tag,
        # so it replaces only that month's rows and leaves the rest of
        # Dump_Data alone - a daily run rewrites the current month and
        # nothing else.
        #
        # The exception is a rebuild: when the tab predates the Report
        # Month column its rows can't be matched, so the first file
        # wipes the tab once and the rest append.
        slices = result.get("slices") or []
        rebuild = bool(result.get("rebuild", False))

        if isinstance(slices, list):
            for index, item in enumerate(slices):
                if isinstance(item, dict):
                    file_path = str(item.get("file", "") or "")
                    logger.info("Row %s report saved to: %s", row, file_path)
                    dump_csv_to_sheet(
                        file_path,
                        username,
                        report_month=str(item.get("month", "") or ""),
                        covered_through=str(item.get("through", "") or ""),
                        replace=(rebuild and index == 0),
                    )

    logger.info("Run complete")


if __name__ == "__main__":
    main()
    