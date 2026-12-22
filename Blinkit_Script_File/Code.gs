/**
 * ============================================================
 * Blinkit_Automation — Code.gs
 * Read-only data feed for the Trade FR website
 * ============================================================
 *
 * The "Data" tab of this sheet already holds clean rows (uploaded by hand), so
 * the website only reads them; nothing here changes the sheet. The sheet stays
 * private: this web app hands the rows over only when called with TOKEN.
 *
 * Reading the whole tab takes Apps Script 30-60 seconds, so the rows are kept
 * ready, compressed, for CACHE_MINUTES. Any edit in the sheet clears them, so
 * the next request reads the sheet again. Optionally run installAutoRefresh()
 * once and the rows are re-read every 10 minutes in the background, so the
 * website never has to wait.
 *
 * SETUP (once)
 *   1. In the Blinkit_Automation sheet: Extensions -> Apps Script.
 *   2. Replace everything in Code.gs with this file.
 *   3. Set TOKEN below to the value of GSHEET_BLINKIT_TOKEN in the website's .env.
 *      Save (Ctrl+S).
 *   4. Deploy -> New deployment -> gear icon -> Web app.
 *        Execute as:      Me
 *        Who has access:  Anyone
 *      Deploy, allow access when Google asks, and copy the Web app URL
 *      (it ends in /exec).
 *   5. Put that URL in the website's .env as GSHEET_BLINKIT_SCRIPT_URL
 *      (on Vercel too: Settings -> Environment Variables), then click Sync.
 *   6. Recommended: pick installAutoRefresh in the function list at the top of
 *      the editor and click Run (allow access when Google asks).
 *
 * TEST in a browser:
 *   <Web app URL>?token=<TOKEN>&action=info
 *   -> { ok: true, rowCount: ..., headers: [...], sample: [...], timing: {...} }
 *   Add &fresh=1 to read the sheet again instead of the ready rows.
 *
 * AFTER EDITING THIS FILE: Deploy -> Manage deployments -> pencil icon ->
 * Version: New version -> Deploy. The URL stays the same.
 *
 * WHAT IT SENDS (JSON)
 *   { ok: true, sheet, tab, rowCount, builtAt, fromCache,
 *     encoding: "gzip-base64", data: <base64 of gzip of {"headers":[...],"rows":[[...]]}> }
 *   { ok: false, error: "..." }
 *   - Row 1 of the tab is the header row. Rows end at the last filled cell in
 *     column A (PO Number); fully empty rows are skipped.
 *   - Dates are sent as yyyy-MM-dd; numbers as stored in the sheet (not as
 *     formatted for display).
 * ============================================================
 */

// Same value as GSHEET_BLINKIT_TOKEN in the website's .env
const TOKEN = 'PASTE_GSHEET_BLINKIT_TOKEN_HERE';

// The tab with the clean PO rows
const TAB_NAME = 'Data';

// How long the ready rows are kept (an edit in the sheet clears them sooner)
const CACHE_MINUTES = 60;
const CACHE_PREFIX = 'blinkit_feed_v1_';
const CHUNK_CHARS = 90000; // Apps Script cache values are limited to 100 KB each

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (!TOKEN || TOKEN === 'PASTE_GSHEET_BLINKIT_TOKEN_HERE') {
    return json_({ ok: false, error: 'Set TOKEN in Code.gs (same value as GSHEET_BLINKIT_TOKEN in the website .env), then deploy a new version.' });
  }
  if (p.token !== TOKEN) {
    return json_({ ok: false, error: 'Wrong or missing token.' });
  }

  try {
    let feed = p.fresh === '1' ? null : readCache_();
    const fromCache = !!feed;
    if (!feed) feed = buildFeed_();
    const meta = feed.meta;

    if (p.action === 'info') {
      return json_({
        ok: true, sheet: meta.sheet, tab: TAB_NAME, headers: meta.headers, rowCount: meta.rowCount,
        sheetRows: meta.sheetRows, sheetColumns: meta.sheetColumns, builtAt: meta.builtAt,
        fromCache: fromCache, timing: meta.timing, sample: meta.sample,
      });
    }
    return json_({
      ok: true, sheet: meta.sheet, tab: TAB_NAME, rowCount: meta.rowCount, builtAt: meta.builtAt,
      fromCache: fromCache, encoding: 'gzip-base64', data: feed.data,
    });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

/** Reads the tab, keeps the rows ready in the cache and returns { meta, data }. */
function buildFeed_() {
  const t0 = Date.now();
  const timing = {};
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('This script is not attached to the Blinkit sheet. Create it from the sheet itself: Extensions -> Apps Script.');
  const sheet = ss.getSheetByName(TAB_NAME);
  if (!sheet) throw new Error('Tab "' + TAB_NAME + '" not found in ' + ss.getName() + '.');
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  timing.openMs = Date.now() - t0;
  if (lastRow < 2 || lastCol < 1) throw new Error('Tab "' + TAB_NAME + '" has no data rows.');

  // Header row; columns after the last named header are left out
  const headerCells = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
  let width = headerCells.length;
  while (width > 0 && !headerCells[width - 1]) width--;
  if (!width) throw new Error('Row 1 of "' + TAB_NAME + '" has no column names.');
  const headers = headerCells.slice(0, width);

  // Rows end at the last filled PO Number (column A): formulas dragged further down are left out
  const colA = sheet.getRange(1, 1, lastRow, 1).getValues();
  let n = colA.length;
  while (n > 1 && isBlank_(colA[n - 1][0])) n--;
  timing.scanMs = Date.now() - t0;

  const values = n > 1 ? sheet.getRange(2, 1, n - 1, width).getValues() : [];
  timing.readMs = Date.now() - t0;

  const rows = formatRows_(values, ss.getSpreadsheetTimeZone());
  timing.rowsMs = Date.now() - t0;

  const packed = Utilities.newBlob(JSON.stringify({ headers: headers, rows: rows }), 'application/json');
  const data = Utilities.base64Encode(Utilities.gzip(packed).getBytes());
  timing.packMs = Date.now() - t0;

  const meta = {
    sheet: ss.getName(), headers: headers, rowCount: rows.length,
    sheetRows: lastRow, sheetColumns: lastCol, builtAt: new Date().toISOString(),
    timing: timing, sample: rows.slice(0, 3),
  };
  writeCache_(meta, data);
  return { meta: meta, data: data };
}

/**
 * Drops fully blank rows and writes Date cells as yyyy-MM-dd.
 * Every Utilities.formatDate call is slow (about 0.7 ms) and the tab has ~100,000 date cells but
 * only a few hundred different dates, so each distinct date is formatted once and reused. Doing it
 * cell by cell took ~75 s of a ~95 s rebuild, longer than the website waits (45 s) for the feed.
 */
function formatRows_(values, tz) {
  const dateText = {};
  const rows = [];
  for (let i = 0; i < values.length; i++) {
    const r = values[i];
    if (r.every(isBlank_)) continue;
    const out = new Array(r.length);
    for (let j = 0; j < r.length; j++) {
      const v = r[j];
      if (v instanceof Date) {
        const key = v.getTime();
        if (dateText[key] === undefined) dateText[key] = Utilities.formatDate(v, tz, 'yyyy-MM-dd');
        out[j] = dateText[key];
      } else {
        out[j] = v;
      }
    }
    rows.push(out);
  }
  return rows;
}

function writeCache_(meta, data) {
  const items = {};
  let chunks = 0;
  for (let pos = 0; pos < data.length; pos += CHUNK_CHARS) {
    items[CACHE_PREFIX + chunks] = data.slice(pos, pos + CHUNK_CHARS);
    chunks++;
  }
  meta.chunks = chunks;
  items[CACHE_PREFIX + 'meta'] = JSON.stringify(meta);
  try {
    CacheService.getScriptCache().putAll(items, CACHE_MINUTES * 60);
  } catch (err) {
    // Too big for the cache: the rows are still sent, just read fresh each time
  }
}

function readCache_() {
  const cache = CacheService.getScriptCache();
  const metaText = cache.get(CACHE_PREFIX + 'meta');
  if (!metaText) return null;
  const meta = JSON.parse(metaText);
  const keys = [];
  for (let i = 0; i < meta.chunks; i++) keys.push(CACHE_PREFIX + i);
  const got = cache.getAll(keys);
  const parts = [];
  for (let i = 0; i < keys.length; i++) {
    if (got[keys[i]] == null) return null; // a piece expired: read the sheet again
    parts.push(got[keys[i]]);
  }
  return { meta: meta, data: parts.join('') };
}

function clearCache_() {
  CacheService.getScriptCache().remove(CACHE_PREFIX + 'meta');
}

function isBlank_(v) {
  return v === '' || v === null;
}

/** Runs by itself on every edit in the sheet: the next request reads the sheet again. */
function onEdit(e) {
  try { clearCache_(); } catch (err) { /* the 60-minute limit still applies */ }
}

/** Re-reads the sheet and refreshes the ready rows (used by installAutoRefresh). */
function refreshFeed() {
  buildFeed_();
}

/**
 * Optional, run once from the editor: re-reads the sheet every 10 minutes in the
 * background, so the website always gets the ready rows straight away.
 */
function installAutoRefresh() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'refreshFeed') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('refreshFeed').timeBased().everyMinutes(10).create();
  refreshFeed();
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
