/**
 * ============================================================
 * Direct Trade Automation — Code.gs (Swiggy Instamart)
 * ============================================================
 *
 * Python -> Apps Script -> Google Sheet
 *
 * GET:
 *   /exec?token=...
 *   Returns Credentials + Settings
 *
 * POST:
 *   Normal body:
 *     {row, otp, otpTime, status, remarks}
 *
 *   Dump:
 *     {
 *       action: "dump_csv",
 *       headers: [...],
 *       rows: [...],
 *       keyHeaders: ["PoNumber", "SkuDescription"],
 *       reportMonth: "...",
 *       chunkKey: "..."
 *     }
 *
 *   Months:
 *     {action: "dump_months"}
 *
 *   Build Data Source:
 *     {action: "build_data_source"}
 *
 *   Clean & Compact Dump:
 *     {action: "cleanup_dump"}
 *
 * DUMP_DATA RULE
 * ------------------------------------------------------------
 * Key = PoNumber + SkuDescription (or SkuCode)
 *
 * New PoNumber + Sku
 *     -> ADD
 *
 * Existing PoNumber + Sku + same ReceivedQty AND same Status AND
 * nothing new to fill in PoCreatedAt / PoExpiryDate
 *     -> SKIP
 *
 * Existing PoNumber + Sku + changed ReceivedQty OR changed Status
 * OR a blank PoCreatedAt / PoExpiryDate that can now be filled
 *     -> UPDATE in-place
 *
 * Normal CSV uploads NEVER intentionally clear Dump_Data.
 *
 * DATA_SOURCE BUILD RULE (18 Columns for Website)
 * ------------------------------------------------------------
 *  1. PO Number         <- PoNumber (Col A / Index 0)
 *  2. Po Date           <- PoCreatedAt (Col F / Index 5)
 *  3. Month             <- Derived from PoCreatedAt (e.g. Sep)
 *  4. Po Expiry Date    <- PoExpiryDate (Col X / Index 23)  [Column X Expiry Date]
 *  5. City              <- City (Col E / Index 4)
 *  6. SKU Code          <- SkuCode (Col L / Index 11)
 *  7. SKU Name          <- SkuDescription (Col M / Index 12)
 *  8. Category          <- CategoryId / BrandName (Col N / Index 13)
 *  9. PO Qty            <- OrderedQty (Col O / Index 14)
 * 10. Po Value          <- PoLineValueWithTax (Col T / Index 19)
 * 11. PO Status         <- Status (Col H / Index 7)
 * 12. GRN Qty           <- ReceivedQty (Col P / Index 15)
 * 13. GRN Value         <- Calculated GRN Value
 * 14. Trade             <- "Swiggy" / Depo mapping
 * 15. Region            <- Depo mapping (Default: City)
 * 16. MMD Item Code     <- MMD mapping lookup / fallback SKU Code
 * 17. MMD SKU name      <- MMD mapping lookup / fallback SKU Name
 * 18. Key               <- PoNumber + SKU Code (e.g. JC2PO0854812888)
 *
 * IMPORTANT
 * ------------------------------------------------------------
 * TOKEN must match config.py:
 *
 * APPSCRIPT_TOKEN = "PASTE_TOKEN_HERE"
 */

// ============================================================
// CONFIG
// ============================================================

const TOKEN = "PASTE_TOKEN_HERE";

const SHEET_ID = "13QX1hkm1-MePcPYocFzU-27T2DSZHCW9Ae0BWsVmlZA";

const CREDENTIALS_SHEET = "Credentials";
const SETTINGS_SHEET = "Settings";
const DUMP_SHEET = "Dump_Data";
const DATA_SOURCE_SHEET = "Data_Source";
const DEPO_MAP_SHEET = "Depo_Mapping";
const MMD_MAP_SHEET = "MMD_Mapping";

const LAST_CHUNK_KEY = "lastDumpChunkKey";
const DUMP_MONTHS_KEY = "dumpReportMonths";
const TIMEZONE = "Asia/Kolkata";


// ============================================================
// CREDENTIALS COLUMNS
// ============================================================

const COL = {
  PLATFORM: 1,
  LINK: 2,
  USERNAME: 3,
  PASSWORD: 4,
  OTP: 5,
  OTP_TIME: 6,
  STATUS: 7,
  REMARKS: 8
};


// ============================================================
// DUMP_DATA — EXACT 29 SWIGGY INSTAMART REPORT COLUMNS
// ============================================================

const DUMP_HEADERS = [
  "PoNumber",              // 0: A
  "Entity",                // 1: B
  "FacilityId",            // 2: C
  "FacilityName",          // 3: D
  "City",                  // 4: E
  "PoCreatedAt",           // 5: F
  "PoModifiedAt",          // 6: G
  "Status",                // 7: H
  "SupplierCode",          // 8: I
  "VendorName",            // 9: J
  "PoAmount",              // 10: K
  "SkuCode",               // 11: L
  "SkuDescription",        // 12: M
  "CategoryId",            // 13: N
  "OrderedQty",            // 14: O
  "ReceivedQty",           // 15: P
  "BalancedQty",           // 16: Q
  "Tax",                   // 17: R
  "PoLineValueWithoutTax", // 18: S
  "PoLineValueWithTax",    // 19: T
  "Mrp",                   // 20: U
  "UnitBasedCost",         // 21: V
  "ExpectedDeliveryDate",  // 22: W (Delivery Date)
  "PoExpiryDate",          // 23: X (Hard Expiry Date)
  "OtbReferenceNumber",    // 24: Y
  "InternalExternalPo",    // 25: Z
  "PoAgeing",              // 26: AA
  "BrandName",             // 27: AB
  "ReferencePoNumber"      // 28: AC
];

// 18 Columns for Data_Source (Exact feed consumed by website)
const DATA_SOURCE_HEADERS = [
  "PO Number",
  "Po Date",
  "Month",
  "Po Expiry Date",
  "City",
  "SKU Code",
  "SKU Name",
  "Category",
  "PO Qty",
  "Po Value",
  "PO Status",
  "GRN Qty",
  "GRN Value",
  "Trade",
  "Region",
  "MMD Item Code",
  "MMD SKU name",
  "Key"
];

const DEFAULT_KEY_HEADERS = [
  "PoNumber",
  "SkuDescription"
];

const GRN_HEADER = "ReceivedQty";
const STATUS_HEADER = "Status";


// ============================================================
// GET
// ============================================================

function doGet(e) {
  try {
    const token = (e && e.parameter && e.parameter.token) ? String(e.parameter.token) : "";

    if (token !== TOKEN) {
      return jsonOutput({
        success: false,
        message: "Unauthorized"
      });
    }

    const action = (e && e.parameter && e.parameter.action) ? String(e.parameter.action) : "credentials";

    if (action === "build_data_source") {
      const res = BUILD_DATA_SOURCE();
      return jsonOutput({ success: true, result: res });
    }

    if (action === "cleanup_dump") {
      const res = CLEANUP_AND_COMPACT_DUMP();
      return jsonOutput({ success: true, result: res });
    }

    const sheet = getCredentialsSheet();
    if (!sheet) {
      return jsonOutput({
        success: false,
        message: "Credentials sheet not found: " + CREDENTIALS_SHEET
      });
    }

    const values = sheet.getDataRange().getValues();
    const accounts = [];

    for (let i = 1; i < values.length; i++) {
      const row = values[i];
      const username = String(row[COL.USERNAME - 1] || "").trim();
      const password = String(row[COL.PASSWORD - 1] || "").trim();

      if (!username) continue;

      accounts.push({
        row: i + 1,
        platform: row[COL.PLATFORM - 1] || "",
        link: row[COL.LINK - 1] || "https://partner.instamart.in/instamart/sales-insights",
        username: username,
        password: password,
        otp: row[COL.OTP - 1] || "",
        otpTime: row[COL.OTP_TIME - 1] || "",
        status: row[COL.STATUS - 1] || "",
        remarks: row[COL.REMARKS - 1] || ""
      });
    }

    return jsonOutput({
      success: true,
      total: accounts.length,
      accounts: accounts,
      settings: getSettings()
    });
  } catch (err) {
    return jsonOutput({
      success: false,
      message: String(err)
    });
  }
}


// ============================================================
// SETTINGS
// ============================================================

function getSettings() {
  const spreadsheet = getSpreadsheet();
  const sheet = spreadsheet.getSheetByName(SETTINGS_SHEET);
  if (!sheet) return {};

  const values = sheet.getDataRange().getValues();
  const settings = {};

  for (let i = 1; i < values.length; i++) {
    const key = String(values[i][0] || "").trim();
    if (key) {
      settings[key] = values[i][1];
    }
  }

  return settings;
}


// ============================================================
// POST
// ============================================================

function doPost(e) {
  try {
    const token = (e && e.parameter && e.parameter.token) ? String(e.parameter.token) : "";

    if (token !== TOKEN) {
      return jsonOutput({
        success: false,
        message: "Unauthorized"
      });
    }

    if (!e.postData || !e.postData.contents) {
      return jsonOutput({
        success: false,
        message: "No request body"
      });
    }

    const body = JSON.parse(e.postData.contents);

    // CSV DUMP
    if (body.action === "dump_csv") {
      const dumpRes = appendDumpRows(body);
      return dumpRes;
    }

    // DUMP MONTHS
    if (body.action === "dump_months") {
      return dumpMonths();
    }

    // MANUAL TRIGGER BUILD DATA SOURCE
    if (body.action === "build_data_source") {
      const res = BUILD_DATA_SOURCE();
      return jsonOutput({ success: true, result: res });
    }

    // MANUAL TRIGGER CLEANUP DUMP
    if (body.action === "cleanup_dump") {
      const res = CLEANUP_AND_COMPACT_DUMP();
      return jsonOutput({ success: true, result: res });
    }

    // MANUAL TRIGGER RESET DUMP
    if (body.action === "reset_dump") {
      const res = RESET_DUMP_DATA();
      return jsonOutput({ success: true, result: res });
    }

    // CREDENTIAL UPDATE
    return updateCredentialRow(body);
  } catch (err) {
    return jsonOutput({
      success: false,
      message: String(err)
    });
  }
}


// ============================================================
// UPDATE CREDENTIALS
// ============================================================

function updateCredentialRow(body) {
  const row = Number(body.row);
  const sheet = getCredentialsSheet();

  if (!sheet) {
    return jsonOutput({
      success: false,
      message: "Credentials sheet not found"
    });
  }

  const lastRow = sheet.getLastRow();
  if (!row || row < 2 || row > lastRow) {
    return jsonOutput({
      success: false,
      message: "Invalid row: " + body.row
    });
  }

  if (body.otp !== undefined) sheet.getRange(row, COL.OTP).setValue(body.otp);
  if (body.otpTime !== undefined) sheet.getRange(row, COL.OTP_TIME).setValue(body.otpTime);
  if (body.status !== undefined) sheet.getRange(row, COL.STATUS).setValue(body.status);
  if (body.remarks !== undefined) sheet.getRange(row, COL.REMARKS).setValue(body.remarks);

  SpreadsheetApp.flush();

  return jsonOutput({
    success: true,
    row: row,
    message: "Updated successfully"
  });
}


// ============================================================
// HELPER: FIND ACTUAL LAST DATA ROW (BASED ON COLUMN A PoNumber)
// ============================================================
/**
 * Accurately finds the last row containing an actual PO Number.
 * This prevents ghost empty rows (caused by manual clearing or formula columns)
 * from pushing new data down after 45,000 blank rows.
 */
function getActualDumpLastRow(sheet) {
  if (!sheet) return 0;
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return lastRow;

  // Read Column A (PoNumber) values to find the actual last row with content
  const values = sheet.getRange(1, 1, lastRow, 1).getValues();
  for (let r = values.length - 1; r >= 1; r--) {
    const val = String(values[r][0] || "").trim();
    if (val !== "") {
      return r + 1; // 1-indexed row number
    }
  }
  return 1; // Only header row exists or all data rows below are empty
}

/**
 * Finds the first row number (>=2) containing actual data in Column A.
 * If data starts at row 45595 with rows 2-45594 blank, returns 45595.
 * Returns 0 if no data rows exist.
 */
function getFirstDataRow(sheet) {
  if (!sheet) return 0;
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return 0;

  const values = sheet.getRange(1, 1, lastRow, 1).getValues();
  for (let r = 1; r < values.length; r++) {
    const val = String(values[r][0] || "").trim();
    if (val !== "") {
      return r + 1; // 1-indexed row number of first data row
    }
  }
  return 0;
}


// ============================================================
// DUMP CSV RECONCILIATION
// ============================================================

function appendDumpRows(body) {
  const lock = LockService.getScriptLock();

  try {
    lock.waitLock(120000);

    const incomingHeaders = Array.isArray(body.headers) ? body.headers : [];
    const rows = Array.isArray(body.rows) ? body.rows : [];
    const chunkKey = String(body.chunkKey || "").trim();
    const reportMonth = String(body.reportMonth || "").trim();
    const mode = String(body.mode || "").trim().toLowerCase();

    if (!incomingHeaders.length) {
      return jsonOutput({
        success: false,
        message: "CSV contains no headers"
      });
    }

    if (!rows.length) {
      return jsonOutput({
        success: true,
        added: 0,
        updated: 0,
        skipped: 0,
        appended: 0,
        total: getDumpTotal(),
        message: "No rows in this chunk"
      });
    }

    // REQUIRED INPUT COLUMNS (Swiggy: PoNumber, SkuDescription, ReceivedQty)
    let poIncomingIndex = headerIndex(incomingHeaders, "PoNumber");
    if (poIncomingIndex < 0) poIncomingIndex = headerIndex(incomingHeaders, "PO No.");

    let skuIncomingIndex = headerIndex(incomingHeaders, "SkuDescription");
    if (skuIncomingIndex < 0) skuIncomingIndex = headerIndex(incomingHeaders, "SKU");

    let grnIncomingIndex = headerIndex(incomingHeaders, GRN_HEADER);
    if (grnIncomingIndex < 0) grnIncomingIndex = headerIndex(incomingHeaders, "GRN Quantity");

    if (poIncomingIndex < 0 || skuIncomingIndex < 0 || grnIncomingIndex < 0) {
      return jsonOutput({
        success: false,
        message: "CSV must contain PoNumber (or PO No.), SkuDescription (or SKU), and ReceivedQty (or GRN Quantity)"
      });
    }

    // REPLAY PROTECTION
    const properties = PropertiesService.getScriptProperties();

    if (chunkKey && properties.getProperty(LAST_CHUNK_KEY) === chunkKey) {
      return jsonOutput({
        success: true,
        duplicate: true,
        added: 0,
        updated: 0,
        skipped: rows.length,
        appended: 0,
        total: getDumpTotal(),
        message: "Chunk already applied - replay ignored"
      });
    }

    // GET/CREATE Dump_Data
    const spreadsheet = getSpreadsheet();
    let sheet = spreadsheet.getSheetByName(DUMP_SHEET);
    if (!sheet) {
      sheet = spreadsheet.insertSheet(DUMP_SHEET);
    }

    // Handle explicit replace mode
    if (mode === "replace") {
      sheet.clearContents();
      writeDumpHeaders(sheet);
    } else {
      ensureDumpSchema(sheet);

      // AUTO-SELF-HEALING: If data is floating with 45K blank rows above it (e.g. data starts at row 45595),
      // automatically compact and shift data up to start from Row 2!
      const firstRowWithData = getFirstDataRow(sheet);
      if (firstRowWithData > 2) {
        Logger.log("Detected " + (firstRowWithData - 2) + " blank rows before row " + firstRowWithData + ". Auto-compacting...");
        CLEANUP_AND_COMPACT_DUMP();
      }
    }

    // DUMP COLUMN INDEXES
    const dumpPoIndex = poIndexForDump();
    const dumpSkuIndex = skuIndexForDump();
    const dumpGrnIndex = grnIndexForDump();
    const dumpStatusIndex = statusIndexForDump();
    const dumpPoDateIndex = poDateIndexForDump();
    const dumpExpiryIndex = expiryIndexForDump();

    // READ ALL EXISTING REAL DATA ROWS ONCE
    const actualLastRow = getActualDumpLastRow(sheet);
    const existingRows = actualLastRow >= 2
      ? sheet.getRange(2, 1, actualLastRow - 1, DUMP_HEADERS.length).getValues()
      : [];

    // BUILD EXISTING INDEX (Normalized key = PoNumber + SkuDescription)
    const existingRowIndex = {};
    const existingGrnIndex = {};
    const existingStatusIndex = {};
    const existingPoDateIndex = {};
    const existingExpiryIndex = {};

    for (let i = 0; i < existingRows.length; i++) {
      const oldRow = existingRows[i];
      const key = makeRowKey([oldRow[dumpPoIndex], oldRow[dumpSkuIndex]]);

      if (!key) continue;

      if (existingRowIndex[key] === undefined) {
        existingRowIndex[key] = i + 2;
        existingGrnIndex[key] = normalizeKeyValue(oldRow[dumpGrnIndex]);
        existingStatusIndex[key] = normalizeKeyValue(oldRow[dumpStatusIndex]);
        existingPoDateIndex[key] = normalizeKeyValue(oldRow[dumpPoDateIndex]);
        existingExpiryIndex[key] = normalizeKeyValue(oldRow[dumpExpiryIndex]);
      }
    }

    // RECONCILE
    const additions = [];
    const updates = [];
    const chunkSeen = {};
    let skipped = 0;
    let invalid = 0;

    for (let i = 0; i < rows.length; i++) {
      const incoming = mapIncomingRow(incomingHeaders, rows[i]);
      const key = makeRowKey([incoming[dumpPoIndex], incoming[dumpSkuIndex]]);

      if (!key) {
        invalid++;
        continue;
      }

      if (chunkSeen[key] !== undefined) {
        const previous = chunkSeen[key];
        if (previous.type === "add") {
          additions[previous.index] = incoming;
        } else if (previous.type === "update") {
          updates[previous.index].row = incoming;
        }
        continue;
      }

      if (existingRowIndex[key] !== undefined) {
        const oldGrn = existingGrnIndex[key];
        const newGrn = normalizeKeyValue(incoming[dumpGrnIndex]);

        const oldStatus = existingStatusIndex[key];
        const newStatus = normalizeKeyValue(incoming[dumpStatusIndex]);

        const oldPoDate = existingPoDateIndex[key];
        const newPoDate = normalizeKeyValue(incoming[dumpPoDateIndex]);

        const oldExpiry = existingExpiryIndex[key];
        const newExpiry = normalizeKeyValue(incoming[dumpExpiryIndex]);

        const dateNowFillable = (!oldPoDate && newPoDate) || (!oldExpiry && newExpiry);

        if (oldGrn === newGrn && oldStatus === newStatus && !dateNowFillable) {
          skipped++;
          chunkSeen[key] = { type: "skip" };
          continue;
        }

        updates.push({
          rowNumber: existingRowIndex[key],
          row: incoming
        });

        chunkSeen[key] = {
          type: "update",
          index: updates.length - 1
        };
        continue;
      }

      additions.push(incoming);
      chunkSeen[key] = {
        type: "add",
        index: additions.length - 1
      };
    }

    // APPLY UPDATES IN-PLACE
    for (let i = 0; i < updates.length; i++) {
      sheet
        .getRange(updates[i].rowNumber, 1, 1, DUMP_HEADERS.length)
        .setValues([updates[i].row]);
    }

    // APPLY ADDITIONS (Always append immediately after the actual last data row)
    if (additions.length) {
      const currentLastDataRow = getActualDumpLastRow(sheet);
      const startRow = currentLastDataRow + 1;
      ensureGridSize(sheet, startRow + additions.length - 1, DUMP_HEADERS.length);

      sheet
        .getRange(startRow, 1, additions.length, DUMP_HEADERS.length)
        .setValues(additions);

      extendManualFormulaColumns(sheet, DUMP_HEADERS.length, startRow, additions.length);
    }

    if (reportMonth) rememberReportMonth(reportMonth);
    if (chunkKey) properties.setProperty(LAST_CHUNK_KEY, chunkKey);

    SpreadsheetApp.flush();

    const total = getDumpTotal();

    return jsonOutput({
      success: true,
      duplicate: false,
      added: additions.length,
      updated: updates.length,
      skipped: skipped,
      invalid: invalid,
      appended: additions.length,
      total: total,
      message: "Reconciled " + rows.length + " rows: " + additions.length + " added, " + updates.length + " updated, " + skipped + " skipped."
    });

  } catch (err) {
    return jsonOutput({
      success: false,
      message: String(err)
    });
  } finally {
    try {
      lock.releaseLock();
    } catch (ignore) {}
  }
}


// ============================================================
// CLEAN & COMPACT DUMP DATA (FIX 45K BLANK ROWS & DEDUPLICATE)
// ============================================================
/**
 * Reads Dump_Data, removes any blank rows (e.g. 45,000 blank rows),
 * deduplicates rows by PO + SKU keeping the latest records,
 * writes clean data starting at Row 2, trims empty sheet rows,
 * and refreshes Data_Source.
 */
function CLEANUP_AND_COMPACT_DUMP() {
  const ss = getSpreadsheet();
  const dumpSheet = ss.getSheetByName(DUMP_SHEET);
  if (!dumpSheet) {
    return { status: "Dump_Data does not exist" };
  }

  const lastRow = dumpSheet.getLastRow();
  const lastCol = Math.max(dumpSheet.getLastColumn(), DUMP_HEADERS.length);

  if (lastRow < 2) {
    dumpSheet.clearContents();
    writeDumpHeaders(dumpSheet);
    return { status: "Sheet is already empty", rowsRemaining: 0 };
  }

  const allData = dumpSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  const allFormulas = dumpSheet.getRange(2, 1, lastRow - 1, lastCol).getFormulas();
  const poIdx = poIndexForDump();
  const skuIdx = skuIndexForDump();
  const skuCodeIdx = headerIndex(DUMP_HEADERS, "SkuCode");

  const cleanRows = [];
  const seenKeyIndex = {};
  let blankCount = 0;
  let dupCount = 0;

  for (let i = 0; i < allData.length; i++) {
    const row = allData[i];
    const po = String(row[poIdx] || "").trim();
    if (!po) {
      blankCount++;
      continue; // Skip blank rows
    }

    // Merge formulas if present in manual formula columns
    const mergedRow = new Array(lastCol).fill("");
    for (let c = 0; c < lastCol; c++) {
      const formula = allFormulas[i] && allFormulas[i][c];
      mergedRow[c] = (formula && String(formula).startsWith("=")) ? formula : (row[c] !== undefined ? row[c] : "");
    }

    const sku = String(row[skuIdx] || row[skuCodeIdx] || "").trim();
    const key = makeRowKey([po, sku]);

    if (seenKeyIndex[key] !== undefined) {
      // Overwrite earlier duplicate with latest row
      cleanRows[seenKeyIndex[key]] = mergedRow;
      dupCount++;
    } else {
      seenKeyIndex[key] = cleanRows.length;
      cleanRows.push(mergedRow);
    }
  }

  // Preserve existing extra headers if any
  const existingHeaders = readSheetHeaders(dumpSheet);

  // Rewrite cleanly
  dumpSheet.clearContents();
  ensureGridSize(dumpSheet, Math.max(cleanRows.length + 1, 1), lastCol);
  writeDumpHeaders(dumpSheet);

  if (lastCol > DUMP_HEADERS.length) {
    const extraHeaders = existingHeaders.slice(DUMP_HEADERS.length, lastCol);
    if (extraHeaders.length > 0) {
      dumpSheet.getRange(1, DUMP_HEADERS.length + 1, 1, extraHeaders.length).setValues([extraHeaders]);
    }
  }

  if (cleanRows.length > 0) {
    dumpSheet.getRange(2, 1, cleanRows.length, lastCol).setValues(cleanRows);
  }

  // Trim excess empty rows
  const currentMax = dumpSheet.getMaxRows();
  const neededMax = Math.max(cleanRows.length + 1, 10);
  if (currentMax > neededMax) {
    try {
      dumpSheet.deleteRows(neededMax + 1, currentMax - neededMax);
    } catch (ignore) {}
  }

  SpreadsheetApp.flush();

  // Rebuild / Sync Data_Source (Preserves formulas)
  try {
    BUILD_DATA_SOURCE();
  } catch (err) {
    Logger.log("BUILD_DATA_SOURCE sync warning: " + err);
  }

  const msg = "Cleaned Dump_Data: Removed " + blankCount + " blank rows, resolved " + dupCount + " duplicates. Active rows: " + cleanRows.length + " (Rows 2 to " + (cleanRows.length + 1) + ").";
  Logger.log(msg);

  try {
    SpreadsheetApp.getActiveSpreadsheet().toast(msg, "Cleanup Complete", 8);
  } catch (ignore) {}

  return {
    status: "Success",
    blankRowsRemoved: blankCount,
    duplicatesResolved: dupCount,
    activeRows: cleanRows.length
  };
}

/**
 * Resets Dump_Data tab completely (Header only) and clears Data_Source rows
 * while keeping Row 1 (Headers) and Row 2 (Formula Template) 100% intact!
 */
function RESET_DUMP_DATA() {
  const ss = getSpreadsheet();
  const dumpSheet = ss.getSheetByName(DUMP_SHEET);
  if (dumpSheet) {
    dumpSheet.clearContents();
    writeDumpHeaders(dumpSheet);
  }

  const dsSheet = ss.getSheetByName(DATA_SOURCE_SHEET);
  if (dsSheet && dsSheet.getLastRow() > 2) {
    dsSheet.getRange(3, 1, dsSheet.getLastRow() - 2, dsSheet.getLastColumn()).clearContent();
  }

  SpreadsheetApp.flush();
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast("Dump_Data reset. Data_Source formula template preserved.", "Reset Complete", 5);
  } catch (ignore) {}

  return { status: "Reset complete" };
}


// ============================================================
// EXTEND MANUAL FORMULA COLUMNS
// ============================================================

function extendManualFormulaColumns(sheet, width, startRow, numRows) {
  const maxCols = sheet.getMaxColumns();
  if (maxCols <= width) return;

  const properties = PropertiesService.getScriptProperties();

  for (let col = width + 1; col <= maxCols; col++) {
    const propKey = "manualFormulaCol_" + col;

    let formula = "";
    let templateRow = startRow - 1;

    while (templateRow >= 2) {
      formula = sheet.getRange(templateRow, col).getFormula();
      if (formula) break;
      templateRow--;
    }

    if (formula) {
      properties.setProperty(propKey, JSON.stringify({ formula: formula, row: templateRow }));
      sheet.getRange(templateRow, col).copyTo(sheet.getRange(startRow, col, numRows, 1));
      continue;
    }

    const saved = properties.getProperty(propKey);
    if (!saved) continue;

    const template = JSON.parse(saved);
    const shifted = shiftFormulaRows(template.formula, template.row, startRow);

    sheet.getRange(startRow, col).setFormula(shifted);

    if (numRows > 1) {
      sheet.getRange(startRow, col).copyTo(sheet.getRange(startRow + 1, col, numRows - 1, 1));
    }
  }
}

function shiftFormulaRows(formula, fromRow, toRow) {
  const delta = toRow - fromRow;
  if (!delta) return formula;

  return formula.replace(/(\$?[A-Z]+)(\$?)(\d+)/g, function (match, colPart, dollarRow, rowPart) {
    if (dollarRow === "$") return match;
    const newRow = Number(rowPart) + delta;
    return colPart + newRow;
  });
}


// ============================================================
// MAP INCOMING CSV ROW
// ============================================================

function mapIncomingRow(incomingHeaders, row) {
  const output = new Array(DUMP_HEADERS.length).fill("");

  for (let i = 0; i < incomingHeaders.length; i++) {
    const target = headerIndex(DUMP_HEADERS, incomingHeaders[i]);
    if (target < 0) continue;

    output[target] = (row[i] !== undefined && row[i] !== null) ? row[i] : "";
  }

  return output;
}


// ============================================================
// KEY SETTINGS
// ============================================================

function getKeyColumnsSetting() {
  const settings = getSettings();
  const raw = String(settings["DUMP_KEY_COLUMNS"] || "").trim();

  if (!raw) return DEFAULT_KEY_HEADERS.slice();

  return raw.split(",").map(function(part) { return part.trim(); }).filter(String);
}


// ============================================================
// DUMP COLUMN INDEXES
// ============================================================

function poIndexForDump() {
  let idx = headerIndex(DUMP_HEADERS, "PoNumber");
  if (idx < 0) idx = headerIndex(DUMP_HEADERS, "PO No.");
  return idx >= 0 ? idx : 0;
}

function skuIndexForDump() {
  let idx = headerIndex(DUMP_HEADERS, "SkuDescription");
  if (idx < 0) idx = headerIndex(DUMP_HEADERS, "SKU");
  return idx >= 0 ? idx : 12;
}

function grnIndexForDump() {
  let idx = headerIndex(DUMP_HEADERS, GRN_HEADER);
  if (idx < 0) idx = headerIndex(DUMP_HEADERS, "GRN Quantity");
  return idx >= 0 ? idx : 15;
}

function statusIndexForDump() {
  const idx = headerIndex(DUMP_HEADERS, STATUS_HEADER);
  return idx >= 0 ? idx : 7;
}

function poDateIndexForDump() {
  let idx = headerIndex(DUMP_HEADERS, "PoCreatedAt");
  if (idx < 0) idx = headerIndex(DUMP_HEADERS, "PO Date");
  return idx >= 0 ? idx : 5;
}

function expiryIndexForDump() {
  let idx = headerIndex(DUMP_HEADERS, "PoExpiryDate");
  if (idx < 0) idx = headerIndex(DUMP_HEADERS, "PO Expiry Date");
  return idx >= 0 ? idx : 23;
}


// ============================================================
// ROW KEY
// ============================================================

function makeRowKey(values) {
  const normalized = values.map(normalizeKeyValue);
  if (normalized.every(function(value) { return value === ""; })) return "";
  return normalized.join("\u0001");
}

function normalizeKeyValue(value) {
  if (value === null || value === undefined) return "";

  if (Object.prototype.toString.call(value) === "[object Date]") {
    return Utilities.formatDate(value, TIMEZONE, "yyyy-MM-dd HH:mm:ss");
  }

  if (typeof value === "number") {
    return isFinite(value) ? String(value) : "";
  }

  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }

  const text = String(value).trim();
  if (/^-?[\d,]+(\.\d+)?$/.test(text)) {
    const number = Number(text.replace(/,/g, ""));
    if (isFinite(number)) return String(number);
  }

  return text.toLowerCase();
}


// ============================================================
// HEADER HELPERS
// ============================================================

function normalizeHeader(name) {
  return String(name === null || name === undefined ? "" : name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function headerIndex(headers, name) {
  const wanted = normalizeHeader(name);
  if (!wanted) return -1;

  for (let i = 0; i < headers.length; i++) {
    if (normalizeHeader(headers[i]) === wanted) return i;
  }
  return -1;
}

function readSheetHeaders(sheet) {
  if (!sheet || sheet.getLastRow() < 1 || sheet.getLastColumn() < 1) return [];
  return sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
}


// ============================================================
// DUMP SCHEMA
// ============================================================

function ensureDumpSchema(sheet) {
  ensureGridSize(sheet, 1, DUMP_HEADERS.length);
  const currentHeaders = readSheetHeaders(sheet);

  if (!currentHeaders.length) {
    writeDumpHeaders(sheet);
    return;
  }

  const ownHeaders = currentHeaders.slice(0, DUMP_HEADERS.length);

  if (ownHeaders.length === DUMP_HEADERS.length && headersMatch(ownHeaders, DUMP_HEADERS)) {
    return;
  }

  const actualLastRow = getActualDumpLastRow(sheet);
  if (actualLastRow >= 2) {
    migrateDumpDataTo28Columns(sheet, currentHeaders);
  } else {
    sheet.clearContents();
    writeDumpHeaders(sheet);
  }
}


// ============================================================
// MIGRATE OLD Dump_Data
// ============================================================

function migrateDumpDataTo28Columns(sheet, oldHeaders) {
  const actualLastRow = getActualDumpLastRow(sheet);
  const oldLastCol = sheet.getLastColumn();
  const oldData = actualLastRow >= 2 ? sheet.getRange(2, 1, actualLastRow - 1, oldLastCol).getValues() : [];
  const oldFormulas = actualLastRow >= 2 ? sheet.getRange(2, 1, actualLastRow - 1, oldLastCol).getFormulas() : [];

  const oldIndexes = {};
  for (let i = 0; i < oldHeaders.length; i++) {
    const key = normalizeHeader(oldHeaders[i]);
    if (key) oldIndexes[key] = i;
  }

  const extraColCount = Math.max(oldLastCol - DUMP_HEADERS.length, 0);
  const width = DUMP_HEADERS.length + extraColCount;

  const newData = oldData.map(function(row, rowIdx) {
    const output = new Array(width).fill("");

    for (let i = 0; i < DUMP_HEADERS.length; i++) {
      const key = normalizeHeader(DUMP_HEADERS[i]);
      if (oldIndexes[key] !== undefined) {
        output[i] = row[oldIndexes[key]];
      }
    }

    for (let c = DUMP_HEADERS.length; c < width; c++) {
      const formula = oldFormulas[rowIdx] && oldFormulas[rowIdx][c];
      output[c] = formula ? formula : (row[c] !== undefined ? row[c] : "");
    }

    return output;
  });

  sheet.clearContents();

  ensureGridSize(sheet, Math.max(newData.length + 1, 1), width);
  writeDumpHeaders(sheet);

  if (extraColCount > 0) {
    const extraHeaderNames = oldHeaders
      .slice(DUMP_HEADERS.length, DUMP_HEADERS.length + extraColCount)
      .concat(new Array(extraColCount).fill(""))
      .slice(0, extraColCount);

    sheet.getRange(1, DUMP_HEADERS.length + 1, 1, extraColCount).setValues([extraHeaderNames]);
  }

  if (newData.length) {
    sheet.getRange(2, 1, newData.length, width).setValues(newData);
  }
}

function writeDumpHeaders(sheet) {
  ensureGridSize(sheet, 1, DUMP_HEADERS.length);
  sheet.getRange(1, 1, 1, DUMP_HEADERS.length).setValues([DUMP_HEADERS]).setFontWeight("bold");
}

function headersMatch(actual, expected) {
  if (actual.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (normalizeHeader(actual[i]) !== normalizeHeader(expected[i])) return false;
  }
  return true;
}


// ============================================================
// DUMP TOTAL
// ============================================================

function getDumpTotal() {
  const sheet = getSpreadsheet().getSheetByName(DUMP_SHEET);
  if (!sheet) return 0;
  return Math.max(getActualDumpLastRow(sheet) - 1, 0);
}


// ============================================================
// MONTH INFORMATION
// ============================================================

function rememberReportMonth(reportMonth) {
  if (!reportMonth) return;

  const properties = PropertiesService.getScriptProperties();
  let months = {};

  try {
    months = JSON.parse(properties.getProperty(DUMP_MONTHS_KEY) || "{}");
  } catch (ignore) {
    months = {};
  }

  if (!months[reportMonth]) {
    months[reportMonth] = { rows: 0, through: "" };
  }

  months[reportMonth].rows = getDumpTotal();
  properties.setProperty(DUMP_MONTHS_KEY, JSON.stringify(months));
}

function dumpMonths() {
  const properties = PropertiesService.getScriptProperties();
  let months = {};

  try {
    months = JSON.parse(properties.getProperty(DUMP_MONTHS_KEY) || "{}");
  } catch (ignore) {
    months = {};
  }

  const total = getDumpTotal();
  Object.keys(months).forEach(function(month) {
    months[month].rows = total;
  });

  properties.setProperty(DUMP_MONTHS_KEY, JSON.stringify(months));

  return jsonOutput({
    success: true,
    months: months,
    total: total,
    legacy: false
  });
}


// ============================================================
// CORE: BUILD DATA_SOURCE (FORMULA-SAFE & AUTO-SYNC)
// ============================================================
/**
 * Automatically builds, syncs, and refreshes the Data_Source tab
 * while 100% PRESERVING all user formulas!
 *
 * Rules:
 * 1. Checks if Data_Source has formulas in Row 2 (or header ArrayFormulas).
 * 2. If formulas exist:
 *    - Saves them permanently to ScriptProperties (DATA_SOURCE_SAVED_FORMULAS).
 *    - Never wipes them with clearContents()!
 *    - Auto-extends standard formulas down from Row 2 to match Dump_Data's row count.
 *    - Leaves ARRAYFORMULA columns alone so they expand naturally without #REF! blockage.
 *    - Cleans up any stale excess rows below the actual dump data range.
 * 3. If Data_Source is completely blank or missing formulas:
 *    - Checks if saved formulas exist in ScriptProperties and restores them.
 *    - Otherwise, initializes standard dynamic formulas in Row 2 referencing Dump_Data
 *      and extends them down across all active data rows.
 */
function BUILD_DATA_SOURCE() {
  const ss = getSpreadsheet();
  const dumpSheet = ss.getSheetByName(DUMP_SHEET);

  if (!dumpSheet) {
    throw new Error("Sheet '" + DUMP_SHEET + "' not found.");
  }

  let dsSheet = ss.getSheetByName(DATA_SOURCE_SHEET);
  if (!dsSheet) {
    dsSheet = ss.insertSheet(DATA_SOURCE_SHEET);
  }

  const properties = PropertiesService.getScriptProperties();
  const actualDumpLastRow = getActualDumpLastRow(dumpSheet);
  const dumpRowCount = Math.max(actualDumpLastRow - 1, 0); // Active data rows in Dump_Data

  const lastDsCol = Math.max(dsSheet.getLastColumn(), DATA_SOURCE_HEADERS.length);

  // Ensure headers in Data_Source Row 1
  if (dsSheet.getLastRow() < 1 || dsSheet.getLastColumn() < DATA_SOURCE_HEADERS.length) {
    ensureGridSize(dsSheet, 1, DATA_SOURCE_HEADERS.length);
    dsSheet.getRange(1, 1, 1, DATA_SOURCE_HEADERS.length).setValues([DATA_SOURCE_HEADERS]).setFontWeight("bold");
  }

  // 1. Detect existing formulas in Row 2 and Row 1
  let row2Formulas = [];
  let row1Formulas = [];
  let hasRow2Formulas = false;

  if (dsSheet.getLastRow() >= 1) {
    row1Formulas = dsSheet.getRange(1, 1, 1, lastDsCol).getFormulas()[0] || [];
  }

  if (dsSheet.getLastRow() >= 2) {
    row2Formulas = dsSheet.getRange(2, 1, 1, lastDsCol).getFormulas()[0] || [];
    for (let c = 0; c < row2Formulas.length; c++) {
      if (row2Formulas[c] && String(row2Formulas[c]).trim().startsWith("=")) {
        hasRow2Formulas = true;
        break;
      }
    }
  }

  // 2. Check if Row 1 has any ARRAYFORMULA
  let hasRow1ArrayFormula = false;
  for (let c = 0; c < row1Formulas.length; c++) {
    if (row1Formulas[c] && String(row1Formulas[c]).toUpperCase().indexOf("ARRAYFORMULA") >= 0) {
      hasRow1ArrayFormula = true;
      break;
    }
  }

  // 3. If Row 2 has no formulas, check ScriptProperties backup
  if (!hasRow2Formulas && !hasRow1ArrayFormula) {
    const savedFormulasJson = properties.getProperty("DATA_SOURCE_SAVED_FORMULAS");
    if (savedFormulasJson) {
      try {
        const saved = JSON.parse(savedFormulasJson);
        if (Array.isArray(saved) && saved.some(function(f) { return f && String(f).trim().startsWith("="); })) {
          row2Formulas = saved;
          hasRow2Formulas = true;
          ensureGridSize(dsSheet, 2, row2Formulas.length);
          for (let c = 0; c < row2Formulas.length; c++) {
            if (row2Formulas[c]) {
              dsSheet.getRange(2, c + 1).setFormula(row2Formulas[c]);
            }
          }
          Logger.log("BUILD_DATA_SOURCE: Restored Row 2 formulas from ScriptProperties backup.");
        }
      } catch (ignore) {}
    }
  }

  // 4. If still no formulas exist (e.g. fresh installation or blank sheet), set default formula template
  if (!hasRow2Formulas && !hasRow1ArrayFormula) {
    row2Formulas = getDefaultDataSourceFormulas();
    hasRow2Formulas = true;
    ensureGridSize(dsSheet, 2, DATA_SOURCE_HEADERS.length);
    dsSheet.getRange(1, 1, 1, DATA_SOURCE_HEADERS.length).setValues([DATA_SOURCE_HEADERS]).setFontWeight("bold");
    for (let c = 0; c < row2Formulas.length; c++) {
      if (row2Formulas[c]) {
        dsSheet.getRange(2, c + 1).setFormula(row2Formulas[c]);
      }
    }
    Logger.log("BUILD_DATA_SOURCE: Applied default formula template to Row 2.");
  }

  // 5. Save Row 2 formulas to ScriptProperties permanently
  if (hasRow2Formulas && row2Formulas.length > 0) {
    properties.setProperty("DATA_SOURCE_SAVED_FORMULAS", JSON.stringify(row2Formulas));
  }

  const effectiveCols = Math.max(dsSheet.getLastColumn(), row2Formulas.length, DATA_SOURCE_HEADERS.length);

  // 6. Handle Empty Dump Data Case (0 active data rows)
  if (dumpRowCount === 0) {
    // Keep Row 1 (Header) and Row 2 (Formula Template), clear any stale rows 3+
    const curLastRow = dsSheet.getLastRow();
    if (curLastRow > 2) {
      dsSheet.getRange(3, 1, curLastRow - 2, effectiveCols).clearContent();
    }
    SpreadsheetApp.flush();
    Logger.log("BUILD_DATA_SOURCE: Dump_Data is empty. Preserved Row 2 formula template.");
    return { status: "Empty dump sheet", rowCount: 0, mode: "formula_template_preserved" };
  }

  // 7. Sync & Extend Formulas to match Dump_Data rows
  const targetEndRow = dumpRowCount + 1; // Row 2 to Row (dumpRowCount + 1)
  ensureGridSize(dsSheet, targetEndRow, effectiveCols);

  for (let c = 1; c <= effectiveCols; c++) {
    const r1f = row1Formulas[c - 1] || "";
    const r2f = row2Formulas[c - 1] || (dsSheet.getLastRow() >= 2 ? dsSheet.getRange(2, c).getFormula() : "");

    const isArrayFormula = (r1f && r1f.toUpperCase().indexOf("ARRAYFORMULA") >= 0) ||
                          (r2f && (r2f.toUpperCase().indexOf("ARRAYFORMULA") >= 0 ||
                                  r2f.toUpperCase().indexOf("MAP(") >= 0 ||
                                  r2f.toUpperCase().indexOf("BYROW(") >= 0));

    if (isArrayFormula) {
      // Clear rows 3+ for this column so ArrayFormula can spill downwards without #REF! collision
      const curLastRow = dsSheet.getLastRow();
      if (curLastRow > 2) {
        dsSheet.getRange(3, c, curLastRow - 2, 1).clearContent();
      }
      continue;
    }

    if (r2f && String(r2f).trim().startsWith("=")) {
      // Standard row formula: copy Row 2 formula down to all active dump rows
      if (dumpRowCount > 1) {
        dsSheet.getRange(2, c).copyTo(dsSheet.getRange(2, c, dumpRowCount, 1));
      }
    }
  }

  // 8. Clean up any excess rows below targetEndRow
  const currentDsLastRow = dsSheet.getLastRow();
  if (currentDsLastRow > targetEndRow) {
    dsSheet.getRange(targetEndRow + 1, 1, currentDsLastRow - targetEndRow, effectiveCols).clearContent();
  }

  // 9. Trim excess empty rows from bottom to keep sheet fast
  const currentMax = dsSheet.getMaxRows();
  const neededMax = Math.max(targetEndRow, 10);
  if (currentMax > neededMax + 50) {
    try {
      dsSheet.deleteRows(neededMax + 1, currentMax - neededMax);
    } catch (ignore) {}
  }

  SpreadsheetApp.flush();
  Logger.log("BUILD_DATA_SOURCE: Successfully synchronized formulas for " + dumpRowCount + " rows (Rows 2 to " + targetEndRow + ").");
  return { status: "Success", rowsProcessed: dumpRowCount, mode: "formula_sync" };
}

/**
 * Returns clean default Google Sheets formulas for the 18 Data_Source columns.
 * These dynamically pull and compute values from Dump_Data.
 */
function getDefaultDataSourceFormulas() {
  return [
    '=IF(ISBLANK(Dump_Data!A2), "", Dump_Data!A2)',                                                                  // 1. PO Number
    '=IF(ISBLANK(Dump_Data!F2), "", IF(ISNUMBER(Dump_Data!F2), TEXT(Dump_Data!F2, "dd-mm-yyyy"), Dump_Data!F2))',   // 2. Po Date
    '=IF(ISBLANK(Dump_Data!F2), "", TEXT(Dump_Data!F2, "mmm"))',                                                    // 3. Month
    '=IF(ISBLANK(Dump_Data!X2), "", IF(ISNUMBER(Dump_Data!X2), TEXT(Dump_Data!X2, "dd-mm-yyyy"), Dump_Data!X2))',   // 4. Po Expiry Date
    '=IF(ISBLANK(Dump_Data!E2), "", Dump_Data!E2)',                                                                  // 5. City
    '=IF(ISBLANK(Dump_Data!L2), "", Dump_Data!L2)',                                                                  // 6. SKU Code
    '=IF(ISBLANK(Dump_Data!M2), "", Dump_Data!M2)',                                                                  // 7. SKU Name
    '=IF(ISBLANK(Dump_Data!A2), "", IF(Dump_Data!N2<>"", Dump_Data!N2, IF(Dump_Data!AB2<>"", Dump_Data!AB2, "General")))', // 8. Category
    '=IF(ISBLANK(Dump_Data!O2), 0, Dump_Data!O2)',                                                                   // 9. PO Qty
    '=IF(ISBLANK(Dump_Data!T2), IF(ISBLANK(Dump_Data!K2), 0, Dump_Data!K2), Dump_Data!T2)',                          // 10. Po Value
    '=IF(ISBLANK(Dump_Data!H2), "PENDING", Dump_Data!H2)',                                                           // 11. PO Status
    '=IF(ISBLANK(Dump_Data!P2), 0, Dump_Data!P2)',                                                                   // 12. GRN Qty
    '=IF(ISBLANK(Dump_Data!A2), 0, IF(Dump_Data!V2>0, ROUND(L2*Dump_Data!V2, 2), IF(AND(I2>0, J2>0), ROUND((L2/I2)*J2, 2), 0)))', // 13. GRN Value
    '=IF(ISBLANK(Dump_Data!A2), "", "Swiggy")',                                                                      // 14. Trade
    '=IF(ISBLANK(Dump_Data!E2), "", Dump_Data!E2)',                                                                  // 15. Region
    '=IF(ISBLANK(Dump_Data!L2), "", Dump_Data!L2)',                                                                  // 16. MMD Item Code
    '=IF(ISBLANK(Dump_Data!M2), "", Dump_Data!M2)',                                                                  // 17. MMD SKU name
    '=IF(ISBLANK(Dump_Data!A2), "", Dump_Data!A2 & Dump_Data!L2)'                                                   // 18. Key
  ];
}

/**
 * Manually saves the current Row 2 formulas in Data_Source as the master formula template.
 */
function SAVE_DATA_SOURCE_FORMULA_TEMPLATE() {
  const ss = getSpreadsheet();
  const dsSheet = ss.getSheetByName(DATA_SOURCE_SHEET);
  if (!dsSheet || dsSheet.getLastRow() < 2) {
    try {
      SpreadsheetApp.getActiveSpreadsheet().toast("Data_Source sheet or Row 2 not found.", "Error", 5);
    } catch (ignore) {}
    return;
  }

  const lastCol = Math.max(dsSheet.getLastColumn(), DATA_SOURCE_HEADERS.length);
  const formulas = dsSheet.getRange(2, 1, 1, lastCol).getFormulas()[0] || [];
  
  PropertiesService.getScriptProperties().setProperty("DATA_SOURCE_SAVED_FORMULAS", JSON.stringify(formulas));
  const validCount = formulas.filter(function(f) { return f && String(f).trim().startsWith("="); }).length;
  const msg = "Saved " + validCount + " formula(s) from Row 2 as the permanent template.";
  Logger.log(msg);
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast(msg, "Template Saved", 5);
  } catch (ignore) {}
}

/**
 * Restores default formulas to Data_Source Row 2 and syncs all active rows.
 */
function RESTORE_DEFAULT_DATA_SOURCE_FORMULAS() {
  const ss = getSpreadsheet();
  let dsSheet = ss.getSheetByName(DATA_SOURCE_SHEET);
  if (!dsSheet) {
    dsSheet = ss.insertSheet(DATA_SOURCE_SHEET);
  }

  const defaultFormulas = getDefaultDataSourceFormulas();
  PropertiesService.getScriptProperties().setProperty("DATA_SOURCE_SAVED_FORMULAS", JSON.stringify(defaultFormulas));

  ensureGridSize(dsSheet, 2, DATA_SOURCE_HEADERS.length);
  dsSheet.getRange(1, 1, 1, DATA_SOURCE_HEADERS.length).setValues([DATA_SOURCE_HEADERS]).setFontWeight("bold");

  for (let c = 0; c < defaultFormulas.length; c++) {
    if (defaultFormulas[c]) {
      dsSheet.getRange(2, c + 1).setFormula(defaultFormulas[c]);
    }
  }

  BUILD_DATA_SOURCE();
  try {
    SpreadsheetApp.getActiveSpreadsheet().toast("Default formulas restored and synchronized!", "Success", 5);
  } catch (ignore) {}
}


// ============================================================
// MAPPINGS & HELPERS
// ============================================================

function loadDepoMapping(ss) {
  const map = {};
  let sheet = ss.getSheetByName(DEPO_MAP_SHEET) || ss.getSheetByName("City_Mapping") || ss.getSheetByName("Region_Mapping") || ss.getSheetByName("pan_Ind_Depo_Name");
  if (!sheet) return map;

  const actualLastRow = sheet.getLastRow();
  if (actualLastRow < 2) return map;

  const data = sheet.getRange(2, 1, actualLastRow - 1, Math.max(sheet.getLastColumn(), 3)).getValues();
  for (let i = 0; i < data.length; i++) {
    const key = String(data[i][0] || "").trim().toUpperCase();
    const trade = String(data[i][1] || "").trim();
    const region = String(data[i][2] || "").trim();
    if (key) {
      map[key] = { trade: trade || "Swiggy", region: region };
    }
  }
  return map;
}

function loadMmdMapping(ss) {
  const map = {};
  let sheet = ss.getSheetByName(MMD_MAP_SHEET) || ss.getSheetByName("Sku_Itemcode_Mapping");
  if (!sheet) return map;

  const actualLastRow = sheet.getLastRow();
  if (actualLastRow < 2) return map;

  const data = sheet.getRange(2, 1, actualLastRow - 1, Math.max(sheet.getLastColumn(), 3)).getValues();
  for (let i = 0; i < data.length; i++) {
    const key = String(data[i][0] || "").trim().toUpperCase();
    const mmdCode = String(data[i][1] || "").trim();
    const mmdName = String(data[i][2] || "").trim();
    if (key) {
      map[key] = { code: mmdCode, name: mmdName };
    }
  }
  return map;
}

function formatDateFeed(val) {
  if (!val) return "";
  if (Object.prototype.toString.call(val) === "[object Date]") {
    return Utilities.formatDate(val, TIMEZONE, "dd-MM-yyyy");
  }
  const s = String(val).trim();
  if (!s) return "";

  // If DD-MM-YYYY or DD/MM/YYYY
  const ddmmyyyy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (ddmmyyyy) {
    return ("0" + ddmmyyyy[1]).slice(-2) + "-" + ("0" + ddmmyyyy[2]).slice(-2) + "-" + ddmmyyyy[3];
  }

  // If YYYY-MM-DD
  const yyyymmdd = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (yyyymmdd) {
    return ("0" + yyyymmdd[3]).slice(-2) + "-" + ("0" + yyyymmdd[2]).slice(-2) + "-" + yyyymmdd[1];
  }

  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return Utilities.formatDate(d, TIMEZONE, "dd-MM-yyyy");
  }
  return s;
}

function extractMonthYear(val) {
  if (!val) return "";
  if (Object.prototype.toString.call(val) === "[object Date]") {
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return monthNames[val.getMonth()];
  }
  const s = String(val).trim();
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return monthNames[d.getMonth()];
  }
  return "";
}


// ============================================================
// GRID SIZE
// ============================================================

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


// ============================================================
// SPREADSHEET HELPERS
// ============================================================

function getSpreadsheet() {
  return SpreadsheetApp.openById(SHEET_ID);
}

function getCredentialsSheet() {
  return getSpreadsheet().getSheetByName(CREDENTIALS_SHEET);
}


// ============================================================
// JSON
// ============================================================

function jsonOutput(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}


// ============================================================
// MENU
// ============================================================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("⚡ Swiggy Trade Automation")
    .addItem("🔄 Sync Data_Source (Preserve Formulas)", "BUILD_DATA_SOURCE")
    .addItem("💾 Save Data_Source Formula Template", "SAVE_DATA_SOURCE_FORMULA_TEMPLATE")
    .addItem("🩹 Restore Default Data_Source Formulas", "RESTORE_DEFAULT_DATA_SOURCE_FORMULAS")
    .addSeparator()
    .addItem("🧹 Clean & Fix 45K Blank Rows / Deduplicate", "CLEANUP_AND_COMPACT_DUMP")
    .addItem("🗑️ Reset Dump_Data (Keep Formula Template)", "RESET_DUMP_DATA")
    .addSeparator()
    .addItem("⏱️ Setup 15-Min Auto-Sync Trigger", "SETUP_AUTO_TRIGGER")
    .addItem("Show Pending Accounts (log)", "logPendingAccounts")
    .addItem("Preview Dump Reconciliation", "PREVIEW_RECONCILIATION")
    .addItem("Audit Cells", "AUDIT_CELLS")
    .addItem("Refresh Stale Status Rows (Status-only)", "REFRESH_STALE_STATUS")
    .addItem("Refresh Blank PO/Expiry Dates", "REFRESH_BLANK_DATES")
    .addItem("Trim All Sheets", "TRIM_ALL_SHEETS")
    .addToUi();
}

function SETUP_AUTO_TRIGGER() {
  const triggers = ScriptApp.getProjectTriggers();
  for (let i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "BUILD_DATA_SOURCE") {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }

  ScriptApp.newTrigger("BUILD_DATA_SOURCE")
    .timeBased()
    .everyMinutes(15)
    .create();

  SpreadsheetApp.getActiveSpreadsheet().toast("15-Minute auto-sync trigger installed!", "Success", 5);
}

function logPendingAccounts() {
  const result = doGet({ parameter: { token: TOKEN } });
  Logger.log(result.getContent());
}


// ============================================================
// TEST GET / POST
// ============================================================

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
        otpTime: Utilities.formatDate(new Date(), TIMEZONE, "dd-MM-yyyy HH:mm:ss"),
        status: "SUCCESS",
        remarks: "Login Successful"
      })
    }
  };
  Logger.log(doPost(fake).getContent());
}


// ============================================================
// PREVIEW RECONCILIATION
// ============================================================

function PREVIEW_RECONCILIATION() {
  const sheet = getSpreadsheet().getSheetByName(DUMP_SHEET);
  if (!sheet) {
    Logger.log("Dump_Data does not exist.");
    return;
  }

  Logger.log("BEFORE schema check: " + sheet.getLastColumn() + " columns, " + sheet.getLastRow() + " rows");
  ensureDumpSchema(sheet);
  Logger.log("AFTER schema check: " + sheet.getLastColumn() + " columns, " + sheet.getLastRow() + " rows");
  Logger.log("Dump_Data columns: " + sheet.getLastColumn());
  Logger.log("Dump_Data actual rows: " + Math.max(getActualDumpLastRow(sheet) - 1, 0));
  Logger.log("Matching key: PoNumber + SkuDescription");
  Logger.log("Change detection: ReceivedQty + Status + fillable PoCreatedAt/ExpiryDate");
}


// ============================================================
// REFRESH_STALE_STATUS
// ============================================================

function REFRESH_STALE_STATUS() {
  const sheet = getSpreadsheet().getSheetByName(DUMP_SHEET);
  if (!sheet) {
    Logger.log("Dump_Data does not exist.");
    return;
  }

  const actualLastRow = getActualDumpLastRow(sheet);
  if (actualLastRow < 2) {
    Logger.log("Dump_Data has no data rows.");
    return;
  }

  const poIdx = poIndexForDump();
  const statusIdx = statusIndexForDump();
  const range = sheet.getRange(2, 1, actualLastRow - 1, DUMP_HEADERS.length);
  const values = range.getValues();

  const poStatusCounts = {};
  for (let i = 0; i < values.length; i++) {
    const po = normalizeKeyValue(values[i][poIdx]);
    const status = normalizeKeyValue(values[i][statusIdx]);
    if (!po || !status) continue;

    if (!poStatusCounts[po]) poStatusCounts[po] = {};
    poStatusCounts[po][status] = (poStatusCounts[po][status] || 0) + 1;
  }

  const canonicalStatus = {};
  Object.keys(poStatusCounts).forEach(function(po) {
    const counts = poStatusCounts[po];
    let bestStatus = "";
    let bestCount = -1;
    Object.keys(counts).forEach(function(status) {
      if (counts[status] > bestCount) {
        bestCount = counts[status];
        bestStatus = status;
      }
    });
    canonicalStatus[po] = bestStatus;
  });

  let fixed = 0;
  for (let i = 0; i < values.length; i++) {
    const po = normalizeKeyValue(values[i][poIdx]);
    const status = normalizeKeyValue(values[i][statusIdx]);
    if (!po) continue;

    const correct = canonicalStatus[po];
    if (correct && status !== correct) {
      sheet.getRange(i + 2, statusIdx + 1).setValue(correct);
      fixed++;
    }
  }

  SpreadsheetApp.flush();
  Logger.log("Refreshed " + fixed + " stale Status cell(s).");
}


// ============================================================
// REFRESH_BLANK_DATES
// ============================================================

function REFRESH_BLANK_DATES() {
  const sheet = getSpreadsheet().getSheetByName(DUMP_SHEET);
  if (!sheet) {
    Logger.log("Dump_Data does not exist.");
    return;
  }

  const actualLastRow = getActualDumpLastRow(sheet);
  if (actualLastRow < 2) {
    Logger.log("Dump_Data has no data rows.");
    return;
  }

  const poIdx = poIndexForDump();
  const dateIdx = poDateIndexForDump();
  const expiryIdx = expiryIndexForDump();
  const range = sheet.getRange(2, 1, actualLastRow - 1, DUMP_HEADERS.length);
  const values = range.getValues();

  const canonicalDate = {};
  const canonicalExpiry = {};

  for (let i = 0; i < values.length; i++) {
    const po = normalizeKeyValue(values[i][poIdx]);
    if (!po) continue;

    const d = normalizeKeyValue(values[i][dateIdx]);
    const ex = normalizeKeyValue(values[i][expiryIdx]);

    if (d && !canonicalDate[po]) canonicalDate[po] = values[i][dateIdx];
    if (ex && !canonicalExpiry[po]) canonicalExpiry[po] = values[i][expiryIdx];
  }

  let fixed = 0;
  for (let i = 0; i < values.length; i++) {
    const po = normalizeKeyValue(values[i][poIdx]);
    if (!po) continue;

    const dBlank = !normalizeKeyValue(values[i][dateIdx]);
    const eBlank = !normalizeKeyValue(values[i][expiryIdx]);

    if (dBlank && canonicalDate[po]) {
      sheet.getRange(i + 2, dateIdx + 1).setValue(canonicalDate[po]);
      fixed++;
    }

    if (eBlank && canonicalExpiry[po]) {
      sheet.getRange(i + 2, expiryIdx + 1).setValue(canonicalExpiry[po]);
      fixed++;
    }
  }

  SpreadsheetApp.flush();
  Logger.log("Filled " + fixed + " blank PO Date / PO Expiry Date cell(s).");
}


// ============================================================
// AUDIT CELLS
// ============================================================

function AUDIT_CELLS() {
  const sheets = getSpreadsheet().getSheets();
  let allocated = 0;
  let used = 0;
  const lines = ["", "Sheet                     Allocated        Used     Wasted"];

  sheets.forEach(function(sh) {
    const allocatedCells = sh.getMaxRows() * sh.getMaxColumns();
    const usedCells = Math.max(sh.getLastRow(), 1) * Math.max(sh.getLastColumn(), 1);
    allocated += allocatedCells;
    used += usedCells;

    lines.push(
      pad(sh.getName(), 24) +
      pad(String(allocatedCells), 12) +
      pad(String(usedCells), 12) +
      String(allocatedCells - usedCells) +
      " (" + sh.getMaxRows() + " rows x " + sh.getMaxColumns() + " cols)"
    );
  });

  lines.push("");
  lines.push("TOTAL allocated: " + allocated);
  lines.push("TOTAL used:      " + used);
  lines.push("Reclaimable:     " + (allocated - used));

  Logger.log(lines.join("\n"));
}


// ============================================================
// TRIM ALL SHEETS
// ============================================================

function TRIM_ALL_SHEETS() {
  const sheets = getSpreadsheet().getSheets();
  let freed = 0;

  sheets.forEach(function(sh) {
    const lastRow = Math.max(sh.getLastRow(), 1);
    const lastCol = Math.max(sh.getLastColumn(), 1);
    const maxRows = sh.getMaxRows();
    const maxCols = sh.getMaxColumns();

    if (maxRows > lastRow) {
      const removedRows = maxRows - lastRow;
      sh.deleteRows(lastRow + 1, removedRows);
      freed += removedRows * maxCols;
    }

    if (maxCols > lastCol) {
      const removedCols = maxCols - lastCol;
      sh.deleteColumns(lastCol + 1, removedCols);
      freed += removedCols * lastRow;
    }

    Logger.log(sh.getName() + ": now " + sh.getMaxRows() + " rows x " + sh.getMaxColumns() + " cols");
  });

  Logger.log("Freed roughly " + freed + " cells");
}


// ============================================================
// PADDING HELPER
// ============================================================

function pad(text, width) {
  let out = String(text);
  while (out.length < width) out += " ";
  return out;
}
