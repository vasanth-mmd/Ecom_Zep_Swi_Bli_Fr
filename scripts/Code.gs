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
 * DUMP_DATA RULE
 * ------------------------------------------------------------
 * Key = PoNumber + SkuDescription
 *
 * New PoNumber + SkuDescription
 *     -> ADD
 *
 * Existing PoNumber + SkuDescription + same ReceivedQty AND same Status AND
 * nothing new to fill in PoCreatedAt / PoExpiryDate
 *     -> SKIP
 *
 * Existing PoNumber + SkuDescription + changed ReceivedQty OR changed Status
 * OR a blank PoCreatedAt / PoExpiryDate that can now be filled
 *     -> UPDATE
 *
 * Normal CSV uploads NEVER intentionally clear Dump_Data.
 *
 * DATA_SOURCE BUILD RULE
 * ------------------------------------------------------------
 * Creates the exact 18 columns consumed by the Trade FR Dashboard:
 *  1. PO Number         <- PoNumber (Col A / Index 0)
 *  2. Po Date           <- PoCreatedAt (Col F / Index 5)
 *  3. Month             <- Derived from PoCreatedAt (e.g. Sep 2026)
 *  4. Po Expiry Date    <- PoExpiryDate (Col X / Index 23)  <-- [CRITICAL: Column X Expiry Date, NOT Column W Delivery Date]
 *  5. City              <- City (Col E / Index 4)
 *  6. SKU Code          <- SkuCode (Col L / Index 11)
 *  7. SKU Name          <- SkuDescription (Col M / Index 12)
 *  8. Category          <- CategoryId / BrandName (Col N / Index 13)
 *  9. PO Qty            <- OrderedQty (Col O / Index 14)
 * 10. Po Value          <- PoLineValueWithTax (Col T / Index 19)
 * 11. PO Status         <- Status (Col H / Index 7)
 * 12. GRN Qty           <- ReceivedQty (Col P / Index 15)
 * 13. GRN Value         <- Calculated GRN Value
 * 14. Trade             <- Depo mapping (Default: "Direct Trade")
 * 15. Region            <- Depo mapping (Default: City)
 * 16. MMD Item Code     <- MMD mapping lookup / fallback SKU Code
 * 17. MMD SKU name      <- MMD mapping lookup / fallback SKU Name
 * 18. Key               <- PoNumber + "_" + SkuDescription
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
      // Automatically sync Data_Source after dumping so dashboard is instantly updated
      try {
        BUILD_DATA_SOURCE();
      } catch (syncErr) {
        Logger.log("Auto BUILD_DATA_SOURCE error: " + syncErr);
      }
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

    ensureDumpSchema(sheet);

    // DUMP COLUMN INDEXES
    const dumpPoIndex = poIndexForDump();
    const dumpSkuIndex = skuIndexForDump();
    const dumpGrnIndex = grnIndexForDump();
    const dumpStatusIndex = statusIndexForDump();
    const dumpPoDateIndex = poDateIndexForDump();
    const dumpExpiryIndex = expiryIndexForDump();

    // READ ALL EXISTING ROWS ONCE
    const lastRow = sheet.getLastRow();
    const existingRows = lastRow >= 2
      ? sheet.getRange(2, 1, lastRow - 1, DUMP_HEADERS.length).getValues()
      : [];

    // BUILD EXISTING INDEX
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

    // APPLY UPDATES
    for (let i = 0; i < updates.length; i++) {
      sheet
        .getRange(updates[i].rowNumber, 1, 1, DUMP_HEADERS.length)
        .setValues([updates[i].row]);
    }

    // APPLY ADDITIONS
    if (additions.length) {
      const startRow = sheet.getLastRow() + 1;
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
  return idx;
}

function skuIndexForDump() {
  let idx = headerIndex(DUMP_HEADERS, "SkuDescription");
  if (idx < 0) idx = headerIndex(DUMP_HEADERS, "SKU");
  return idx;
}

function grnIndexForDump() {
  let idx = headerIndex(DUMP_HEADERS, GRN_HEADER);
  if (idx < 0) idx = headerIndex(DUMP_HEADERS, "GRN Quantity");
  return idx;
}

function statusIndexForDump() {
  return headerIndex(DUMP_HEADERS, STATUS_HEADER);
}

function poDateIndexForDump() {
  let idx = headerIndex(DUMP_HEADERS, "PoCreatedAt");
  if (idx < 0) idx = headerIndex(DUMP_HEADERS, "PO Date");
  return idx;
}

function expiryIndexForDump() {
  let idx = headerIndex(DUMP_HEADERS, "PoExpiryDate");
  if (idx < 0) idx = headerIndex(DUMP_HEADERS, "PO Expiry Date");
  return idx;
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

  return text;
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

  if (sheet.getLastRow() >= 2) {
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
  const lastRow = sheet.getLastRow();
  const oldLastCol = sheet.getLastColumn();
  const oldData = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, oldLastCol).getValues() : [];
  const oldFormulas = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, oldLastCol).getFormulas() : [];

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
  sheet.getRange(1, 1, 1, DUMP_HEADERS.length).setValues([DUMP_HEADERS]);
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
  return Math.max(sheet.getLastRow() - 1, 0);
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
// CORE: BUILD DATA_SOURCE (18 COLUMNS FOR WEBSITE)
// ============================================================
/**
 * Automatically builds and refreshes the Data_Source tab with
 * exactly the 18 columns expected by the website, mapping
 * PoExpiryDate (Column X) instead of ExpectedDeliveryDate (Column W).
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

  const lastRow = dumpSheet.getLastRow();
  if (lastRow < 2) {
    dsSheet.clearContents();
    dsSheet.getRange(1, 1, 1, DATA_SOURCE_HEADERS.length).setValues([DATA_SOURCE_HEADERS]).setFontWeight("bold");
    return { status: "Empty dump sheet", rowCount: 0 };
  }

  // Read Dump_Data
  const dumpData = dumpSheet.getRange(2, 1, lastRow - 1, DUMP_HEADERS.length).getValues();

  // Load Depo Mapping & MMD Mapping
  const depoMap = loadDepoMapping(ss);
  const mmdMap = loadMmdMapping(ss);

  const poIdx       = poIndexForDump();          // 0: PoNumber
  const cityIdx     = headerIndex(DUMP_HEADERS, "City"); // 4: City
  const poDateIdx   = poDateIndexForDump();      // 5: PoCreatedAt
  const statusIdx   = statusIndexForDump();      // 7: Status
  const skuCodeIdx  = headerIndex(DUMP_HEADERS, "SkuCode"); // 11: SkuCode
  const skuDescIdx  = skuIndexForDump();         // 12: SkuDescription
  const catIdx      = headerIndex(DUMP_HEADERS, "CategoryId"); // 13: CategoryId
  const brandIdx    = headerIndex(DUMP_HEADERS, "BrandName");  // 27: BrandName
  const orderedIdx  = headerIndex(DUMP_HEADERS, "OrderedQty"); // 14: OrderedQty
  const grnIdx      = grnIndexForDump();         // 15: ReceivedQty
  const poLineValIdx= headerIndex(DUMP_HEADERS, "PoLineValueWithTax"); // 19: PoLineValueWithTax
  const poAmountIdx = headerIndex(DUMP_HEADERS, "PoAmount");           // 10: PoAmount
  const unitCostIdx = headerIndex(DUMP_HEADERS, "UnitBasedCost");      // 21: UnitBasedCost
  const expiryIdx   = expiryIndexForDump();      // 23: PoExpiryDate (Column X)

  const outputRows = [];

  for (let i = 0; i < dumpData.length; i++) {
    const row = dumpData[i];

    const poNumber = String(row[poIdx] || "").trim();
    if (!poNumber) continue;

    const rawPoDate     = row[poDateIdx];
    const rawExpiryDate = row[expiryIdx]; // Col X (Hard Expiry Date)
    const city          = String(row[cityIdx] || "").trim();
    const skuCode       = String(row[skuCodeIdx] || "").trim();
    const skuDesc       = String(row[skuDescIdx] || "").trim();
    const category      = String(row[catIdx] || row[brandIdx] || "General").trim();
    const poQty         = Number(row[orderedIdx]) || 0;
    const poValue       = Number(row[poLineValIdx]) || Number(row[poAmountIdx]) || 0;
    const poStatus      = String(row[statusIdx] || "PENDING").trim();
    const grnQty        = Number(row[grnIdx]) || 0;
    const unitCost      = Number(row[unitCostIdx]) || 0;

    // Calculate GRN Value
    let grnValue = 0;
    if (unitCost > 0) {
      grnValue = Math.round(grnQty * unitCost * 100) / 100;
    } else if (poQty > 0 && poValue > 0) {
      grnValue = Math.round((grnQty / poQty) * poValue * 100) / 100;
    }

    // Format Dates consistently
    const formattedPoDate     = formatDateFeed(rawPoDate);
    const formattedExpiryDate = formatDateFeed(rawExpiryDate);
    const formattedMonth      = extractMonthYear(rawPoDate);

    // Lookups
    const depoKey  = city.toUpperCase();
    const depoInfo = depoMap[depoKey] || { trade: "Direct Trade", region: city || "South" };
    const mmdInfo  = mmdMap[skuCode] || mmdMap[skuDesc.toUpperCase()] || { code: skuCode, name: skuDesc };

    const key = poNumber + "_" + skuDesc;

    // 18 Columns for Data_Source
    outputRows.push([
      poNumber,                         // 1. PO Number
      formattedPoDate,                  // 2. Po Date
      formattedMonth,                   // 3. Month
      formattedExpiryDate,              // 4. Po Expiry Date (From Col X / PoExpiryDate)
      city,                             // 5. City
      skuCode,                          // 6. SKU Code
      skuDesc,                          // 7. SKU Name
      category,                         // 8. Category
      poQty,                            // 9. PO Qty
      poValue,                          // 10. Po Value
      poStatus,                         // 11. PO Status
      grnQty,                           // 12. GRN Qty
      grnValue,                         // 13. GRN Value
      depoInfo.trade || "Direct Trade", // 14. Trade
      depoInfo.region || city,          // 15. Region
      mmdInfo.code || skuCode,          // 16. MMD Item Code
      mmdInfo.name || skuDesc,          // 17. MMD SKU name
      key                               // 18. Key
    ]);
  }

  // Write to Data_Source
  dsSheet.clearContents();
  ensureGridSize(dsSheet, Math.max(outputRows.length + 1, 1), DATA_SOURCE_HEADERS.length);
  dsSheet.getRange(1, 1, 1, DATA_SOURCE_HEADERS.length).setValues([DATA_SOURCE_HEADERS]).setFontWeight("bold");

  if (outputRows.length > 0) {
    dsSheet.getRange(2, 1, outputRows.length, DATA_SOURCE_HEADERS.length).setValues(outputRows);
  }

  SpreadsheetApp.flush();
  Logger.log("BUILD_DATA_SOURCE: Successfully updated " + outputRows.length + " rows.");
  return { status: "Success", rowsProcessed: outputRows.length };
}

// ============================================================
// MAPPINGS & HELPERS
// ============================================================

function loadDepoMapping(ss) {
  const map = {};
  const sheet = ss.getSheetByName(DEPO_MAP_SHEET);
  if (!sheet) return map;

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return map;

  const data = sheet.getRange(2, 1, lastRow - 1, Math.max(sheet.getLastColumn(), 3)).getValues();
  for (let i = 0; i < data.length; i++) {
    const key = String(data[i][0] || "").trim().toUpperCase();
    const trade = String(data[i][1] || "").trim();
    const region = String(data[i][2] || "").trim();
    if (key) {
      map[key] = { trade: trade || "Direct Trade", region: region };
    }
  }
  return map;
}

function loadMmdMapping(ss) {
  const map = {};
  const sheet = ss.getSheetByName(MMD_MAP_SHEET);
  if (!sheet) return map;

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return map;

  const data = sheet.getRange(2, 1, lastRow - 1, Math.max(sheet.getLastColumn(), 3)).getValues();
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
    return monthNames[val.getMonth()] + " " + val.getFullYear();
  }
  const s = String(val).trim();
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return monthNames[d.getMonth()] + " " + d.getFullYear();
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
    .addItem("🔄 Build / Sync Data_Source", "BUILD_DATA_SOURCE")
    .addItem("⏱️ Setup 15-Min Auto-Sync Trigger", "SETUP_AUTO_TRIGGER")
    .addSeparator()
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
  Logger.log("Dump_Data rows: " + Math.max(sheet.getLastRow() - 1, 0));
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

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    Logger.log("Dump_Data has no data rows.");
    return;
  }

  const poIdx = poIndexForDump();
  const statusIdx = statusIndexForDump();
  const range = sheet.getRange(2, 1, lastRow - 1, DUMP_HEADERS.length);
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

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    Logger.log("Dump_Data has no data rows.");
    return;
  }

  const poIdx = poIndexForDump();
  const dateIdx = poDateIndexForDump();
  const expiryIdx = expiryIndexForDump();
  const range = sheet.getRange(2, 1, lastRow - 1, DUMP_HEADERS.length);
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
