/**
 * Direct-Trade-Automation — Apps Script Web App
 *
 * Sits between the Google Sheet and the Python automation.
 * Python calls this over HTTPS:
 *   GET  /exec?token=...                        -> returns pending accounts
 *   POST /exec?token=...                        -> updates a row's OTP/status/remarks
 *   POST /exec?token=...  {action:"dump_csv"}    -> writes a downloaded report's
 *                                                   rows to the Dump_Data tab
 *
 * Deploy:
 *   Deploy -> New deployment -> Web app
 *   Execute as: Me
 *   Who has access: Anyone with the link
 *
 * After deploying, copy the /exec URL into APPSCRIPT_URL in the
 * Python project's .env file, and this token into APPSCRIPT_TOKEN.
 */

// Keep this in sync with APPSCRIPT_TOKEN in the Python .env file.
// Treat it as a secret - anyone with this token + the URL can read
// every stored password in this sheet.
const TOKEN = "PASTE_TOKEN_HERE";

// Google Sheet ID - update this to the correct sheet
const SHEET_ID = "1dXEg6SYvpADRy6xWFQuULfFelEsJe3bkQeSCZNHtNFw";

const SHEET_NAME = "Credentials";
const SETTINGS_SHEET_NAME = "Settings";
const DUMP_SHEET_NAME = "Dump_Data";

// Provenance columns prepended to every dumped row. "Report Month" is
// the key that lets one month be replaced without touching the others.
const DUMP_TAG_COLUMNS = [
  "Source Account",
  "Downloaded At",
  "Report Month",
  "Covered Through",
];
const DUMP_MONTH_COL = 3;

// Script-property name holding the last dump chunk applied, used to
// ignore a retry of a write that already succeeded.
const LAST_CHUNK_KEY = "lastDumpChunkKey";
const DUMP_THROUGH_COL = 4;

/*
Expected columns:
A Platform | B Link | C Username | D Password | E OTP | F OTP Time | G Status | H Remarks
*/

const COL = {
  PLATFORM: 1,
  LINK: 2,
  USERNAME: 3,
  PASSWORD: 4,
  OTP: 5,
  OTP_TIME: 6,
  STATUS: 7,
  REMARKS: 8,
};

//------------------------------------------------------------
// GET — return pending accounts to Python
//------------------------------------------------------------

function doGet(e) {
  const token = (e && e.parameter && e.parameter.token) || "";

  if (token !== TOKEN) {
    return jsonOutput({ success: false, message: "Unauthorized" });
  }

  const sheet = getSheet();
  if (!sheet) {
    return jsonOutput({ success: false, message: "Sheet not found: " + SHEET_NAME });
  }

  const values = sheet.getDataRange().getValues();
  const accounts = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const username = String(row[COL.USERNAME - 1] || "").trim();
    const password = String(row[COL.PASSWORD - 1] || "").trim();

    if (!username || !password) continue;

    accounts.push({
      row: i + 1,
      platform: row[COL.PLATFORM - 1],
      link: row[COL.LINK - 1] || "https://brands.zepto.co.in/login",
      username: username,
      password: password,
      otp: row[COL.OTP - 1],
      otpTime: row[COL.OTP_TIME - 1],
      status: row[COL.STATUS - 1],
      remarks: row[COL.REMARKS - 1],
    });
  }

  return jsonOutput({
    success: true,
    total: accounts.length,
    accounts: accounts,
    settings: getSettings(),
  });
}

/**
 * Reads the "Settings" tab (Key | Value columns, row 1 = header) and
 * returns it as a plain object, e.g. {"IMAP_USER": "...", "HEADLESS": "true"}.
 * Lets non-account config (IMAP creds, feature flags, URLs) live in the
 * sheet instead of hardcoded in Python.
 */
function getSettings() {
  const spreadsheet = getSpreadsheet();
  const sheet = spreadsheet.getSheetByName(SETTINGS_SHEET_NAME);
  if (!sheet) return {};

  const values = sheet.getDataRange().getValues();
  const settings = {};

  for (let i = 1; i < values.length; i++) {
    const key = String(values[i][0] || "").trim();
    const value = values[i][1];
    if (key) settings[key] = value;
  }

  return settings;
}

//------------------------------------------------------------
// POST — Python reports back status/OTP for a row
//------------------------------------------------------------

function doPost(e) {
  try {
    const token = (e && e.parameter && e.parameter.token) || "";
    if (token !== TOKEN) {
      return jsonOutput({ success: false, message: "Unauthorized" });
    }

    if (!e.postData || !e.postData.contents) {
      return jsonOutput({ success: false, message: "No body" });
    }

    const body = JSON.parse(e.postData.contents);

    if (body.action === "dump_csv") {
      return appendDumpRows(body);
    }

    if (body.action === "dump_months") {
      return dumpMonths();
    }

    const row = Number(body.row);

    const sheet = getSheet();
    if (!sheet) {
      return jsonOutput({ success: false, message: "Sheet not found: " + SHEET_NAME });
    }

    // Bounds check: reject rows outside the actual data range instead
    // of silently writing to (or creating) an arbitrary row.
    const lastRow = sheet.getLastRow();
    if (!row || row < 2 || row > lastRow) {
      return jsonOutput({ success: false, message: "Invalid row: " + body.row });
    }

    if (body.otp !== undefined) sheet.getRange(row, COL.OTP).setValue(body.otp);
    if (body.otpTime !== undefined) sheet.getRange(row, COL.OTP_TIME).setValue(body.otpTime);
    if (body.status !== undefined) sheet.getRange(row, COL.STATUS).setValue(body.status);
    if (body.remarks !== undefined) sheet.getRange(row, COL.REMARKS).setValue(body.remarks);

    return jsonOutput({ success: true, row: row, message: "Updated successfully" });
  } catch (err) {
    return jsonOutput({ success: false, message: err.toString() });
  }
}

/**
 * Writes a downloaded report's rows into the Dump_Data tab.
 *
 * body:
 *   mode: "replace" | "month" | "append"
 *   reportMonth: "Jul 2026"      which month these rows belong to
 *   headers: [...]               the CSV's own header row
 *   rows: [[...], ...]           the CSV's data rows
 *   account, downloadedAt        provenance, prepended to every row
 *
 * Modes:
 *   replace - wipe the whole tab first (a full rebuild)
 *   month   - delete just this month's existing rows, then append the
 *             fresh ones. This is what makes a daily run cheap: only
 *             the current month is rewritten, closed months are left
 *             alone, and re-running never duplicates.
 *   append  - add rows as-is (used for the 2nd+ chunk of one month)
 *
 * "Report Month" in column C is what makes selective replacement
 * possible - without it there is no way to tell which rows to remove.
 */
function appendDumpRows(body) {
  const headers = Array.isArray(body.headers) ? body.headers : [];
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const account = String(body.account || "");
  const downloadedAt = String(body.downloadedAt || "");
  const reportMonth = String(body.reportMonth || "");
  const coveredThrough = String(body.coveredThrough || "");

  const chunkKey = String(body.chunkKey || "");

  // Replay guard.
  //
  // Apps Script answers through a one-shot redirect that sometimes 404s
  // AFTER the write has already happened. Python can't tell that apart
  // from a write that never landed, so it retries - and the same rows go
  // in twice. Remembering the last chunk applied makes a repeat of it a
  // no-op, so a lost response costs nothing instead of duplicating a
  // couple of thousand rows.
  const properties = PropertiesService.getScriptProperties();

  if (chunkKey && properties.getProperty(LAST_CHUNK_KEY) === chunkKey) {
    const existing = getSpreadsheet().getSheetByName(DUMP_SHEET_NAME);
    return jsonOutput({
      success: true,
      appended: 0,
      duplicate: true,
      total: existing ? existing.getLastRow() - 1 : 0,
      message: "Chunk already applied - ignored the replay",
    });
  }

  const spreadsheet = getSpreadsheet();
  let sheet = spreadsheet.getSheetByName(DUMP_SHEET_NAME);
  if (!sheet) {
    sheet = spreadsheet.insertSheet(DUMP_SHEET_NAME);
  }

  let removed = 0;

  if (body.mode === "replace") {
    resetDumpGrid(sheet, headers.length + DUMP_TAG_COLUMNS.length);
  } else if (body.mode === "month" && reportMonth) {
    removed = deleteMonthRows(sheet, reportMonth);
  }

  const fullWidth = headers.length + DUMP_TAG_COLUMNS.length;

  if (sheet.getLastRow() === 0) {
    ensureGridSize(sheet, 1, fullWidth);
    sheet.getRange(1, 1, 1, fullWidth).setValues([
      DUMP_TAG_COLUMNS.concat(headers).slice(0, fullWidth),
    ]);
  }

  if (!rows.length) {
    return jsonOutput({
      success: true,
      appended: 0,
      removed: removed,
      message: "No rows in this chunk",
    });
  }

  // setValues() rejects a ragged array, and CSV rows come back short
  // whenever the trailing fields are empty - so every row is padded out
  // to the header width before writing.
  const width = headers.length + DUMP_TAG_COLUMNS.length;

  const data = rows.map(function (row) {
    const out = [account, downloadedAt, reportMonth, coveredThrough].concat(row);
    while (out.length < width) out.push("");
    return out.slice(0, width);
  });

  const startRow = sheet.getLastRow() + 1;
  ensureGridSize(sheet, startRow + data.length - 1, width);

  sheet.getRange(startRow, 1, data.length, width).setValues(data);

  // Recorded only after the write, so a chunk that genuinely failed is
  // still retried normally.
  if (chunkKey) properties.setProperty(LAST_CHUNK_KEY, chunkKey);

  return jsonOutput({
    success: true,
    appended: data.length,
    removed: removed,
    total: sheet.getLastRow() - 1,
    message: "Wrote " + data.length + " rows to " + DUMP_SHEET_NAME,
  });
}

/**
 * Removes every row tagged with the given month.
 *
 * Deletes bottom-up in contiguous runs: row numbers below a deletion
 * shift up, so working upwards keeps the numbers collected earlier
 * valid, and deleting a block at a time is far cheaper than one row at
 * a time on a sheet with thousands of rows.
 */
function deleteMonthRows(sheet, reportMonth) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return 0;

  const column = sheet.getRange(2, DUMP_MONTH_COL, lastRow - 1, 1).getValues();

  const matches = [];
  for (let i = 0; i < column.length; i++) {
    if (String(column[i][0]).trim() === reportMonth) matches.push(i + 2);
  }

  if (!matches.length) return 0;

  let removed = 0;
  let end = matches.length - 1;

  while (end >= 0) {
    let start = end;
    while (start > 0 && matches[start - 1] === matches[start] - 1) start--;
    sheet.deleteRows(matches[start], end - start + 1);
    removed += end - start + 1;
    end = start - 1;
  }

  return removed;
}

/**
 * Reports what Dump_Data already holds, so Python can skip re-downloading
 * months that are closed and already stored.
 *
 * legacy=true means the tab predates the Report Month column - its rows
 * can't be matched to a month, so the next run has to rebuild once
 * before incremental updates can work.
 */
function dumpMonths() {
  const spreadsheet = getSpreadsheet();
  const sheet = spreadsheet.getSheetByName(DUMP_SHEET_NAME);

  if (!sheet || sheet.getLastRow() < 2) {
    return jsonOutput({ success: true, months: {}, total: 0, legacy: false });
  }

  const headerCell = String(
    sheet.getRange(1, DUMP_THROUGH_COL).getValue() || ""
  ).trim();

  if (headerCell !== DUMP_TAG_COLUMNS[DUMP_THROUGH_COL - 1]) {
    return jsonOutput({
      success: true,
      months: {},
      total: sheet.getLastRow() - 1,
      legacy: true,
    });
  }

  // Month tag AND how far that month was actually covered - a month
  // stored as "to date" must be re-fetched once it closes, so the row
  // count alone is not enough to decide whether to skip it.
  const column = sheet
    .getRange(2, DUMP_MONTH_COL, sheet.getLastRow() - 1, 2)
    .getValues();

  const months = {};
  for (let i = 0; i < column.length; i++) {
    const key = String(column[i][0] || "").trim();
    if (!key) continue;

    if (!months[key]) months[key] = { rows: 0, through: "" };
    months[key].rows += 1;

    const through = String(column[i][1] || "").trim();
    if (through) months[key].through = through;
  }

  return jsonOutput({
    success: true,
    months: months,
    total: sheet.getLastRow() - 1,
    legacy: false,
  });
}

/**
 * Grows the sheet so a write of this size actually fits.
 *
 * Neither getRange() nor appendRow() expands the grid - they throw if
 * you address a row or column that doesn't exist yet. That matters
 * because a trimmed Dump_Data can legitimately be 1x1, and because
 * resetDumpGrid deliberately shrinks it. Rows and columns are added
 * only as needed, which keeps the workbook's cell count near what the
 * data actually uses.
 */
function ensureGridSize(sheet, neededRows, neededCols) {
  const maxRows = sheet.getMaxRows();
  if (neededRows > maxRows) {
    sheet.insertRowsAfter(maxRows, neededRows - maxRows);
  }

  const maxCols = sheet.getMaxColumns();
  if (neededCols > maxCols) {
    sheet.insertColumnsAfter(maxCols, neededCols - maxCols);
  }
}

/**
 * Empties Dump_Data AND gives the grid space back.
 *
 * clear() only blanks cells - the rows and columns stay allocated, and
 * Google counts allocated cells against the workbook's 10,000,000
 * limit. So a tab that has been written and cleared repeatedly keeps
 * every row it ever grew to, and eventually a rebuild fails with
 * "would increase the number of cells above the limit" even though the
 * tab looks empty. Deleting the rows is what actually frees them.
 */
function resetDumpGrid(sheet, keepColumns) {
  sheet.clear();

  const maxRows = sheet.getMaxRows();
  if (maxRows > 1) sheet.deleteRows(2, maxRows - 1);

  const keep = Math.max(keepColumns, 1);
  const maxCols = sheet.getMaxColumns();
  if (maxCols > keep) {
    sheet.deleteColumns(keep + 1, maxCols - keep);
  } else if (maxCols < keep) {
    sheet.insertColumnsAfter(maxCols, keep - maxCols);
  }
}

/**
 * Run from the editor: reports where the workbook's cells actually are.
 *
 * "Allocated" is what counts against the 10,000,000 limit; "used" is
 * what holds data. A big gap between them is wasted space you can
 * reclaim with TRIM_ALL_SHEETS below.
 */
function AUDIT_CELLS() {
  const sheets = getSpreadsheet().getSheets();
  let allocated = 0;
  let used = 0;

  const lines = ["", "Sheet                     Allocated        Used     Wasted"];

  sheets.forEach(function (sh) {
    const a = sh.getMaxRows() * sh.getMaxColumns();
    const u = Math.max(sh.getLastRow(), 1) * Math.max(sh.getLastColumn(), 1);
    allocated += a;
    used += u;

    lines.push(
      pad(sh.getName(), 24) +
        pad(String(a), 12) +
        pad(String(u), 12) +
        String(a - u) +
        "   (" + sh.getMaxRows() + " rows x " + sh.getMaxColumns() + " cols)"
    );
  });

  lines.push("");
  lines.push("TOTAL allocated: " + allocated + " of 10000000");
  lines.push("TOTAL used:      " + used);
  lines.push("Reclaimable:     " + (allocated - used));

  Logger.log(lines.join("\n"));
}

/**
 * Deletes the empty rows and columns sitting beyond the data in every
 * sheet, returning those cells to the workbook.
 *
 * Only touches space past getLastRow()/getLastColumn(), so no data is
 * removed - but formatting or validation applied to empty areas will
 * go with them.
 */
function TRIM_ALL_SHEETS() {
  const sheets = getSpreadsheet().getSheets();
  let freed = 0;

  sheets.forEach(function (sh) {
    const lastRow = Math.max(sh.getLastRow(), 1);
    const lastCol = Math.max(sh.getLastColumn(), 1);
    const maxRows = sh.getMaxRows();
    const maxCols = sh.getMaxColumns();

    if (maxRows > lastRow) {
      sh.deleteRows(lastRow + 1, maxRows - lastRow);
      freed += (maxRows - lastRow) * maxCols;
    }

    if (maxCols > lastCol) {
      sh.deleteColumns(lastCol + 1, maxCols - lastCol);
      freed += (maxCols - lastCol) * lastRow;
    }

    Logger.log(
      sh.getName() + ": now " + sh.getMaxRows() + " rows x " + sh.getMaxColumns() + " cols"
    );
  });

  Logger.log("Freed roughly " + freed + " cells");
}

function pad(text, width) {
  let out = String(text);
  while (out.length < width) out += " ";
  return out;
}

//------------------------------------------------------------
// Helpers
//------------------------------------------------------------

function getSheet() {
  const spreadsheet = SpreadsheetApp.openById(SHEET_ID);
  return spreadsheet.getSheetByName(SHEET_NAME);
}

function getSpreadsheet() {
  return SpreadsheetApp.openById(SHEET_ID);
}

function jsonOutput(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

//------------------------------------------------------------
// Manual menu (optional - lets you eyeball the sheet state,
// separate from the scheduled Python run)
//------------------------------------------------------------

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Direct Trade Automation")
    .addItem("Show Pending Accounts (log)", "logPendingAccounts")
    .addToUi();
}

function logPendingAccounts() {
  const result = doGet({ parameter: { token: TOKEN } });
  Logger.log(result.getContent());
}

//------------------------------------------------------------
// Test functions - run these from the Apps Script editor to
// sanity-check doGet/doPost without needing Python running yet.
//------------------------------------------------------------

function TEST_GET() {
  Logger.log(doGet({ parameter: { token: TOKEN } }).getContent());
}

function TEST_POST() {
  const fake = {
    parameter: { token: TOKEN },
    postData: {
      contents: JSON.stringify({
        row: 2,
        otp: "654321",
        otpTime: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss"),
        status: "SUCCESS",
        remarks: "Login Successful",
      }),
    },
  };
  Logger.log(doPost(fake).getContent());
}

/**
 * Writes two fake rows into Dump_Data. Run this from the editor to
 * prove the dump path works before involving Python or a deployment -
 * it includes a deliberately short row to exercise the padding.
 */
function TEST_DUMP() {
  const fake = {
    parameter: { token: TOKEN },
    postData: {
      contents: JSON.stringify({
        action: "dump_csv",
        mode: "replace",
        headers: ["PO No.", "SKU", "Qty", "Notes"],
        rows: [
          ["P5164597", "Curd 400g", "120", "ok"],
          ["P5163127", "Paneer 200g"],
        ],
        account: "vasanth@milkymist.com",
        downloadedAt: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "dd-MM-yyyy HH:mm:ss"),
      }),
    },
  };
  Logger.log(doPost(fake).getContent());
}
