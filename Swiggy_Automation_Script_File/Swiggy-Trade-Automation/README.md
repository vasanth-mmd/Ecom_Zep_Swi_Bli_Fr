# Direct-Trade-Automation

Automates login to the Swiggy Instamart Brand Portal using credentials
stored in a Google Sheet, retrieves the login OTP from Outlook on the
web (a saved browser session, not desktop Outlook), and reports status
back to the sheet.

## Architecture

```
Google Sheet
    |
Apps Script (Web App: doGet / doPost)
    |
Python (main.py)
    |-- sheets.py           -> talks to Apps Script over HTTPS
    |-- login.py             -> Playwright browser automation
    |-- otp_reader_web.py    -> Outlook Web (saved Playwright session), extracts OTP from email
    |
Instamart Brand Portal
```

OTP flow: OTP email arrives -> the mailbox's Outlook Web inbox
receives it -> Python opens outlook.office.com with a saved logged-in
session -> searches for the newest email from Instamart -> extracts
the 6-digit OTP -> returns it to `login.py`.

> There's an older `otp_reader.py` still in this folder that reads OTPs
> via the local Outlook Desktop app (COM/pywin32) instead - useful if
> the automation ever runs on a machine that has Outlook Desktop signed
> in rather than a browser session. `login.py` currently imports
> `otp_reader_web`; swap the import back to `otp_reader` to use that
> path instead.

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

3. **Save an Outlook Web session** (one-time, on the machine that runs
   this automation, and again any time it expires):
   ```bash
   python setup_outlook_session.py
   ```
   This opens a real, visible browser at outlook.office.com. Log into
   the mailbox that receives Instamart's OTP emails by hand - including
   any MFA prompt - then press Enter in the terminal once the inbox is
   on screen. The logged-in session (cookies/local storage, never the
   password) is saved to `credentials/outlook_session.json`, which
   `otp_reader_web.py` reuses for every OTP poll after that.
   - This needs a normal desktop session the one time you run it (a
     browser window has to actually open for you to log into), but
     every run after that can be headless - see `OWA_HEADLESS` below.
   - `credentials/outlook_session.json` is in `.gitignore` - it's
     equivalent to a logged-in session for that mailbox, so treat it
     like a credential and never commit or share it.
   - Sessions eventually expire (Microsoft's own session lifetime
     policy, a password change, etc.). If `otp_reader_web.py` starts
     logging "Saved Outlook Web session has expired," just re-run this
     step.

4. **Add a "Settings" tab to the Google Sheet** with two columns,
   `Key` and `Value`, one row per setting:

   | Key | Value |
   |---|---|
   | ZEPTO_LOGIN_URL | https://partner.instamart.in/instamart/sales-insights |
   | HEADLESS | true |
   | OWA_HEADLESS | true |
   | OTP_SENDER_FILTER | instamart |
   | OTP_WAIT_TIMEOUT_SEC | 90 |
   | OTP_CONFIRM_DELAY_SEC | 25 |
   | OTP_MAX_ATTEMPTS | 3 |

   `settings.py` reads this tab at runtime through the same Apps Script
   Web App. All of these are optional and fall back to sensible
   defaults if a row is missing. `OTP_SENDER_FILTER` is what
   `otp_reader_web.py` searches Outlook Web for (`from:<value>`) - set
   it to whatever the OTP sender address/domain actually is if
   "instamart" doesn't match cleanly.

5. **Deploy the Apps Script Web App** (in the Sheet's Extensions ->
   Apps Script): Deploy -> New deployment -> Web app -> Execute as
   "Me" -> Who has access "Anyone with the link". Copy the `/exec`
   URL into `APPSCRIPT_URL` in `config.py`.

6. **Check the Playwright selectors** in `login.py` and
   `otp_reader_web.py` against the real pages. The login-page selectors
   already target the Instamart Brand Portal's OTP screen; the OWA
   message-list/reading-pane selectors in `otp_reader_web.py` are the
   ones most likely to need adjusting if Microsoft changes Outlook
   Web's DOM - open outlook.office.com, inspect a message row and the
   reading pane, and update `MESSAGE_ROW_SELECTORS` /
   `READING_PANE_SELECTORS` there if the OTP stops being found.

7. **Run once manually to test:**
   ```bash
   python main.py
   ```
   Check `logs/run_YYYYMMDD.log` for what happened.

   To test just the OTP-reading piece in isolation:
   ```bash
   python -c "from otp_reader_web import fetch_latest_otp; print(fetch_latest_otp(sender_filter='instamart'))"
   ```
   Run that with `OWA_HEADLESS=false` (or edit the default in
   `otp_reader_web.py`) the first few times so you can watch it search
   and open the email, rather than debugging blind.

8. **Schedule it** (Task Scheduler / cron, every 5 minutes):
   ```
   */5 * * * * cd /path/to/Direct-Trade-Automation && /path/to/venv/bin/python main.py
   ```
   Because OTP reading now goes through a saved browser session rather
   than desktop COM, this can run headless / unattended once the
   one-time `setup_outlook_session.py` step is done - no interactive
   desktop session is required for scheduled runs.

## Security notes

- `config.py` still holds two secrets (Apps Script token, and the URL
  itself). Keep it out of git and don't share it outside the team.
- `credentials/outlook_session.json` is equivalent to being logged into
  that mailbox - anyone with that file can read its email the same as
  if they'd logged in themselves. Keep it out of git, restrict who has
  access to the machine/repo it lives on, and re-run
  `setup_outlook_session.py` (which overwrites it) if you ever suspect
  it's been exposed.
- The sheet stores plaintext passwords for the portal itself. Restrict
  sheet sharing to only people who need it.
- `should_process()` in `sheets.py` skips rows already marked `SUCCESS`,
  so a scheduled run won't repeatedly re-trigger OTP requests for
  accounts that already logged in.

---

## Step 2 — Report download (download.py)

After a successful login the same browser page carries straight on into
the Purchase Orders bulk-report download, so there is no second login
and no second OTP. This step targets the **Swiggy Instamart Supply
Portal**, not the old Zepto vendor portal — the two look nothing alike,
so this was rewritten from a screen recording of the real flow rather
than reusing the earlier Zepto-shaped code.

Flow automated (matches the screen recording):

1. Login lands on the **Brand Portal** (Sales Dashboard). Open the
   portal switcher, top-left (**Brand Portal ⌄**), and choose
   **Supply Portal**.
2. The Supply Portal opens straight onto **Purchase Orders** — that's
   the default landing page, nothing to click for it.
3. Click **Bulk Download** (next to "Quick Summary").
4. In the **Set Filters for Download** popup, pick the **Date Range**
   (`Last 7 Days` / `Last 30 Days` / `Last 60 Days` — the portal only
   offers these three, there's no custom from/to picker) → **Download
   Bulk Data**.
5. Dismiss the confirmation popup ("Downloads are in progress... You
   will be able to download them from 'Downloads'").
6. Open **Downloads** in the left nav. The row for what we just
   requested sits at the top of "Available Downloads" and reads
   "Waiting for Files to be ready" until the CSV is built — that's why
   this can't be one click.
7. Reload / **Refresh List** on an interval until that row shows a
   **Download** button instead, click it, and save the CSV (Instamart
   names it `PO_<epoch>.csv`) into `downloads/`.

The path of the saved file is written back into the sheet's Remarks
column. If the login works but the download doesn't, the row is marked
`PARTIAL` rather than `SUCCESS`, so the next run retries it.

Because the portal only offers fixed lookback windows rather than a
custom range, there's no month-by-month slicing here — every run just
re-requests the configured window, and `sheets.dump_csv_to_sheet`'s own
append-and-dedupe logic (keyed on PO number) keeps re-runs from
duplicating rows in Dump_Data.

### Settings rows (all optional — Settings tab, Key | Value)

| Key | Default | Notes |
|---|---|---|
| `DOWNLOAD_AFTER_LOGIN` | `true` | set `false` to stop after login |
| `REPORT_DATE_RANGE` | `Last 30 Days` | or `Last 7 Days` / `Last 60 Days` — must match the portal's own wording exactly |
| `DOWNLOAD_DIR` | `<project>/downloads` | |
| `REPORT_READY_TIMEOUT_SEC` | `600` | how long to wait for the row to stop saying "Waiting for Files to be ready" |
| `REPORT_POLL_INTERVAL_SEC` | `20` | gap between reloads of the Downloads page |
| `PAGE_SETTLE_SEC` | `6` | pause after each page / portal switch |
| `STEP_PAUSE_SEC` | `3` | pause between panel actions |
| `AFTER_SUBMIT_WAIT_SEC` | `8` | wait after "Download Bulk Data" before opening Downloads |
| `DOWNLOAD_WAIT_SEC` | `15` | wait after clicking Download, before reading the file |

### Debugging just this step

`py download.py` reuses the session saved by the last successful login
(`logs/session_<user>.json`), so you can iterate on the download flow
without burning an OTP each time.

### Step 3 — Dumping the CSV into the sheet (Dump_Data tab)

After a report is saved locally, `main.py` reads that CSV and POSTs it
to Apps Script's `dump_csv` action (`sheets.dump_csv_to_sheet`), which
appends the rows to the **Dump_Data** tab (created automatically on
first use). Every row is prefixed with **Source Account** and
**Downloaded At** columns so rows from different accounts/runs stay
distinguishable once they land in the same tab.

This always appends — nothing already in Dump_Data is ever cleared or
overwritten — so the tab accumulates a full history across runs. If
that's not what you want, clear the tab manually between runs, or
change `RERUN_MODE`/scheduling so `main.py` runs less often.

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
