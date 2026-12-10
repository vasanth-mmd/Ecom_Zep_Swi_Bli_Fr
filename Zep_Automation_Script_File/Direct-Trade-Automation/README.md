# Direct-Trade-Automation

Automates login to the Zepto brand portal using credentials stored in a
Google Sheet, retrieves the login OTP straight from the local Outlook
Desktop app via COM automation, and reports status back to the sheet.

## Architecture

```
Google Sheet
    |
Apps Script (Web App: doGet / doPost)
    |
Python (main.py)
    |-- sheets.py     -> talks to Apps Script over HTTPS
    |-- login.py       -> Playwright browser automation
    |-- otp_reader.py  -> Outlook Desktop (pywin32/COM), extracts OTP from email
    |
Zepto brand portal
```

OTP flow: OTP email arrives -> Outlook Inbox receives it -> Python
reads the newest unread email -> extracts the 4-digit OTP -> returns
it to `login.py`.

## Setup

1. **Install dependencies**
   ```bash
   pip install -r requirements.txt
   playwright install chromium
   ```

2. **Fill in `config.py`** with the two values Python needs just to
   *reach* the sheet in the first place (these can't live in the sheet,
   for obvious chicken-and-egg reasons):
   - `APPSCRIPT_URL` - the Apps Script Web App `/exec` URL
   - `APPSCRIPT_TOKEN` - must exactly match `TOKEN` in `Code.gs`

   `config.py` is listed in `.gitignore` - don't commit it or share it
   outside the team.

3. **Set up Outlook Desktop** (one-time, on the machine that runs this
   automation):
   - Install Outlook Desktop and sign it into the mailbox that
     receives Zepto's OTP emails (Exchange, Microsoft 365, or
     otherwise - COM automation drives whatever Outlook itself is
     signed into).
   - No OAuth app registration, no Azure setup, no IMAP/basic-auth
     policy to fight with - `otp_reader.py` talks to Outlook directly
     via COM (`pywin32`).
   - Outlook doesn't need to be manually open first; COM will launch
     it if needed - but it must be launchable in the same interactive
     Windows session this script runs in. A headless service account
     or a session with no desktop will not work.
   - Nothing to save under `credentials/` for this step - there's no
     token file; Outlook's own signed-in session is the credential.

4. **Add a "Settings" tab to the Google Sheet** with two columns,
   `Key` and `Value`, one row per setting:

   | Key | Value |
   |---|---|
   | ZEPTO_LOGIN_URL | https://brands.zepto.co.in/login |
   | HEADLESS | true |
   | OTP_WAIT_TIMEOUT_SEC | 90 |
   | OTP_CONFIRM_DELAY_SEC | 25 |
   | OTP_MAX_ATTEMPTS | 3 |

   `settings.py` reads this tab at runtime through the same Apps Script
   Web App. All of these are optional and fall back to sensible
   defaults if a row is missing.

5. **Deploy the Apps Script Web App** (in the Sheet's Extensions ->
   Apps Script): Deploy -> New deployment -> Web app -> Execute as
   "Me" -> Who has access "Anyone with the link". Copy the `/exec`
   URL into `APPSCRIPT_URL` in `config.py`.

6. **Fix the Playwright selectors** in `login.py`. Every `# TODO`
   comment marks a placeholder CSS selector that needs to match the
   real Zepto login page - open the page, inspect the email/password/
   OTP fields, and swap in the real `name`, `id`, or `data-testid`
   values.

7. **Run once manually to test:**
   ```bash
   python main.py
   ```
   Outlook must already be installed, configured, and signed into the
   target mailbox (see step 3) - the very first COM call will launch
   Outlook if it isn't already running.
   Check `logs/run_YYYYMMDD.log` for what happened.

   To test just the OTP-reading piece in isolation:
   ```bash
   python -c "from otp_reader import fetch_latest_otp; print(fetch_latest_otp(sender_filter='zepto'))"
   ```

8. **Schedule it** (Windows Task Scheduler, every 5 minutes) - cron
   example if running under WSL/Linux against a networked Windows
   session:
   ```
   */5 * * * * cd /path/to/Direct-Trade-Automation && /path/to/venv/bin/python main.py
   ```
   Note: COM automation needs an interactive Windows desktop session
   for Outlook to run in - a headless service account or Server Core
   box with no desktop will not work. Task Scheduler tasks should run
   "only when user is logged on," not "whether user is logged on or
   not."

## Security notes

- `config.py` still holds two secrets (Apps Script token, and the URL
  itself). Keep it out of git and don't share it outside the team.
- Whoever can log into that Windows session (or remote into it) can
  read the mailbox's email via this automation, the same as if they
  opened Outlook themselves - lock down access to the machine, not a
  token file.
- The sheet stores plaintext passwords for the Zepto portal itself.
  Restrict sheet sharing to only people who need it.
- `should_process()` in `sheets.py` skips rows already marked `SUCCESS`,
  so a scheduled run won't repeatedly re-trigger OTP requests for
  accounts that already logged in.

---

## Step 2 — Report download (download.py)

After a successful login the same browser page carries straight on into
the PO report download, so there is no second login and no second OTP.

Flow automated (matches the screen recording):

1. `/vendor/po/lifecycle` → click **Download** (top right)
2. In the **Download Report** panel: Report Type `PO`, **Line Level**,
   From/To date, everything else left blank → **Submit**
3. Read the Request ID out of the success toast
4. Follow **View Progress** → `/vendor/reports`
5. Reload that table on an interval until our row says **Completed**
   (Zepto builds the CSV asynchronously — this is why it can't be one click)
6. Click **Download** on that row and save the CSV into `downloads/`

The path of the saved file is written back into the sheet's Remarks
column. If the login works but the download doesn't, the row is marked
`PARTIAL` rather than `SUCCESS`, so the next run retries it.

### Settings rows (all optional — Settings tab, Key | Value)

| Key | Default | Notes |
|---|---|---|
| `DOWNLOAD_AFTER_LOGIN` | `true` | set `false` to stop after login |
| `PO_LIFECYCLE_URL` | `https://brands.zepto.co.in/vendor/po/lifecycle` | |
| `REPORTS_URL` | `https://brands.zepto.co.in/vendor/reports` | |
| `REPORT_TYPE` | `PO` | |
| `REPORT_LEVEL` | `Line Level` | or `Header Level` |
| `REPORT_DATE_MODE` | `current_and_last_month` | `current_and_last_month` (default: downloads last month & current month to verify GRN status/qty), `this_month`, `last_month`, `last_n_days`, `since`, `custom` |
| `REPORT_START_DATE` | `07/01/2026` | only for `mode="since"` |
| `REPORT_LAST_N_DAYS` | `30` | only for `last_n_days` |
| `REPORT_FROM_DATE` / `REPORT_TO_DATE` | — | only for `custom`, `mm/dd/yyyy` |
| `DOWNLOAD_DIR` | `<project>/downloads` | |
| `REPORT_READY_TIMEOUT_SEC` | `600` | how long to wait for Completed |
| `REPORT_POLL_INTERVAL_SEC` | `20` | gap between reloads |
| `PAGE_SETTLE_SEC` | `6` | pause after each page load |
| `STEP_PAUSE_SEC` | `3` | pause between panel actions |
| `AFTER_SUBMIT_WAIT_SEC` | `20` | wait after Submit before checking Reports |
| `TYPING_DELAY_MS` | `120` | per-keystroke delay in the date fields |
| `DOWNLOAD_WAIT_SEC` | `15` | wait after clicking Download, before reading the file |

### Debugging just this step

`py download.py` reuses the session saved by the last successful login
(`logs/session_<user>.json`), so you can iterate on the download flow
without burning an OTP each time.

### Step 3 — Dumping the CSV into the sheet (Dump_Data tab)

After reports are saved locally, `main.py` reads the CSVs and POSTs them
to Apps Script's `dump_csv` action (`sheets.dump_csv_to_sheet`), which
updates the **Dump_Data** tab. Every row is prefixed with **Source Account**,
**Downloaded At**, **Report Month**, and **Covered Through** columns.

Data storage rule:
- **Historical stored months** (e.g. July, August) are stored **permanently** in Google Sheets and are never removed or affected.
- **Current month & last month** are downloaded on each run to verify and update recent **GRN status & GRN qty**, and their corresponding rows in Dump_Data are cleanly refreshed without affecting older months.

A failed dump is logged and does not fail the run or affect the
Credentials sheet's Status/Remarks columns for that row — the CSV is
still on disk either way.

### Running it

    py main.py                       normal run
    py main.py --force               run even if the row says SUCCESS
    py main.py --account vasanth@... override ONLY_ACCOUNT for this run
    py main.py --all                 ignore ONLY_ACCOUNT, do every row
    py download.py                   download step only, reuses saved session

### Re-run behaviour (`should_process`)

A `SUCCESS` row is no longer skipped forever — that made sense when the
run only produced an OTP, but not now that it also downloads a file.
By default a `SUCCESS` from an earlier calendar day is re-run.

| Setting | Default | Notes |
|---|---|---|
| `RERUN_MODE` | `daily` | `once` (old behaviour), `hours`, `always` |
| `RERUN_AFTER_HOURS` | `24` | only for `RERUN_MODE=hours` |
| `FORCE_RUN` | `false` | `true` overrides everything, for a one-off manual run |

`get_accounts()` also retries 3× now: Apps Script's
`script.googleusercontent.com/macros/echo` URL 404s intermittently on
Google's side, and the same call seconds later succeeds.
