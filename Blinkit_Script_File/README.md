# Blinkit_Automation sheet → website

The Blinkit sheet's **Data** tab already holds clean rows, uploaded by hand, so the website
reads them as they are. There is no cleaning step and no mapping file for Blinkit.

The sheet is private, so the website reads it through a small Apps Script web app
([Code.gs](Code.gs)). The script only reads the sheet; it never changes it.

## Set up (once)

1. Open the Blinkit_Automation sheet, then **Extensions → Apps Script**.
2. Replace everything in `Code.gs` with [Code.gs](Code.gs).
3. In the website's `.env`, copy the value of `GSHEET_BLINKIT_TOKEN` and paste it into
   `const TOKEN = '...'` in the Apps Script. Save.
4. Click **Deploy → New deployment**, then the gear icon, then **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**

   Deploy, allow access when Google asks, and copy the **Web app URL** (it ends in `/exec`).
5. Paste that URL into `.env` as `GSHEET_BLINKIT_SCRIPT_URL="..."`, then click **Sync**.
6. Recommended: in the Apps Script editor, pick **installAutoRefresh** in the function list at
   the top and click **Run** (allow access when Google asks). It re-reads the sheet every
   10 minutes in the background, so a Sync never waits for it.
7. For Vercel, add `GSHEET_BLINKIT_SCRIPT_URL` and `GSHEET_BLINKIT_TOKEN` under
   **Settings → Environment Variables**, then redeploy.

**Test:** open `<Web app URL>?token=<TOKEN>&action=info` in a browser. It should show
`"ok": true`, the row count, the headers and 3 sample rows.

## Why the rows are kept ready

Reading the whole Data tab takes Apps Script 30–60 seconds, which is too slow for a Sync. So the
script keeps the rows ready, compressed (about 1 MB for 40,000 rows), for 60 minutes. Any edit in
the sheet clears them, so the next Sync reads the sheet again. With **installAutoRefresh** they
are re-read every 10 minutes anyway. The first Sync after an edit can take up to 45 seconds;
if it runs out of time, Blinkit keeps its previous rows and the next Sync gets the new ones.

## Dates fixed on the website

When day-first dates like `02-11-2026` (2 November) are pasted into a sheet that uses US date
settings, Google Sheets stores those with a day of 12 or less month-first (11 February), and
keeps later days as text (`26-10-2026`). The website spots rows from such a paste (a text date,
or a Po Date that only matches the row's Month column with day and month swapped) and swaps the
date cells back. To stop it at the source, set **File → Settings → Locale** to **India** before
pasting new data.

## Sheet format

Row 1 of the Data tab is the header row. These are the columns the dashboards use; the
names must stay the same, but the order doesn't matter:

`PO Number`, `Po Date`, `Month`, `Po Expiry Date`, `City`, `Item Code`, `SKU Name`,
`Category`, `Po Qty`, `Po Value` (₹ lakh), `PO Status`, `GRN Qty`, `GRN Value` (₹ lakh),
`Trade` (Blinkit), `Region`, `MMD Item Code`, `MMD SKU name`

## Later changes

- **New rows in the sheet** show up on the next Sync. You don't need to redeploy.
- **After editing the script**, go to **Deploy → Manage deployments**, click the pencil icon,
  set **Version: New version**, and click **Deploy**. The URL stays the same.
- **If the Blinkit feed fails** (wrong token, deployment access not set to "Anyone"),
  Swiggy and Zepto still sync. Blinkit keeps the rows it last loaded while the site has been
  running, or is left out until the feed works again. The Sync message and the terminal
  show what went wrong.
