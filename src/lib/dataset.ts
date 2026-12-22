import fs from "fs";
import path from "path";
import zlib from "zlib";
import { prisma } from "./prisma";
import { fetchGsheetRecords } from "./gsheet";
import { lookupDepoByCity } from "./depo-mapping";
import { ALWAYS_LISTED_STATUSES } from "./filter-cascade";
import { BLINKIT_FULLY, BLINKIT_OPEN, blinkitStatusName } from "./po-status";

/* ============================================================
   Dataset shape used everywhere:
   { meta, dims:{month,trade,region,city,category,status,sku,po}, rows }
   Row: [month,trade,region,city,category,status,sku,
         poQty,poVal,grnQty,grnVal,dateYYYYMMDD,poId,expiryYMD]
   dims.po[poId] is the raw PO Number string (e.g. "P5123533").
   expiryYMD is the "Po Expiry Date" column, 0 if missing/unparseable.
   Depo/State are not stored here — they're derived from City on the fly
   (see depo-mapping.ts) since the Trade FR raw data has no Depo field.
   Source of truth: Neon (Dataset table, single JSON row).
   Fallback: public/app/data.json file (first run, before any upload).
   ============================================================ */

export type Dataset = {
  meta: {
    rows: number; generated: string; value_unit: string;
    po_count: number; date_min: string; date_max: string;
  };
  dims: Record<string, string[]>;
  rows: number[][];
};

const MONTH_ORDER = ["January","February","March","April","May","June","July",
  "August","September","October","November","December"];
const STATUS_MAP: Record<string, string> = {
  "Fully Supplied": "Fully Supplied", "Fully Supplied Po": "Fully Supplied",
  "Po Fully Supplied": "Fully Supplied", "COMPLETED": "Completed",
  "GRN_DONE": "Fully Supplied", "GRN_COMP": "Fully Supplied", "Grn_Comp": "Fully Supplied",
  "Po Partially Supplied": "Partially Supplied", "Partially Supplied": "Partially Supplied",
  "Zero Supply": "Zero Supply", "EXPIRED": "Expired",
};
const titleCase = (s: any) =>
  String(s ?? "").trim().toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
const MONTH_ABBR: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const toYMD = (v: any): number => {
  // Excel serial number (preferred: we read the sheet with raw:true, so dates arrive as numbers)
  if (typeof v === "number" && v > 20000 && v < 60000) {
    const days = Math.floor(v);
    const dt = new Date(Date.UTC(1899, 11, 30 + days));
    return dt.getUTCFullYear() * 10000 + (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate();
  }
  // Real Date object: convert using Indian Standard Time (IST, Asia/Kolkata)
  if (v instanceof Date && !isNaN(+v)) {
    const istStr = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(v);
    return +istStr.replace(/-/g, "");
  }
  const s = String(v ?? "").trim();
  if (!s) return 0;
  // yyyy-mm-dd / yyyy/mm/dd (with optional time)
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return +m[1] * 10000 + +m[2] * 100 + +m[3];
  // dd-mm-yyyy / dd/mm/yyyy (Indian format, day first, with optional time)
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m) return +m[3] * 10000 + +m[2] * 100 + +m[1];
  // dd-Mon-yyyy (e.g. "19-Apr-2026" or "19-April-2026")
  m = s.match(/^(\d{1,2})[- ]([A-Za-z]{3,9})[- ](\d{4})/);
  if (m) {
    const mon = MONTH_ABBR[m[2].slice(0, 3).toLowerCase()];
    if (mon) return +m[3] * 10000 + mon * 100 + +m[1];
  }
  const d = new Date(s);
  if (isNaN(+d)) return 0;
  const istStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  return +istStr.replace(/-/g, "");
};
const fmtYMD = (n: number) => {
  const s = String(n);
  return s.length === 8 ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : "";
};

const shiftYmd = (ymd: number, dayDelta: number): number => {
  if (!ymd || ymd < 19000101) return 0;
  const y = Math.floor(ymd / 10000);
  const m = Math.floor((ymd % 10000) / 100) - 1;
  const d = ymd % 100;
  const dt = new Date(Date.UTC(y, m, d));
  dt.setUTCDate(dt.getUTCDate() + dayDelta);
  return dt.getUTCFullYear() * 10000 + (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate();
};

const getTodayYmd = () => {
  const t = new Date();
  const istStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(t);
  return +istStr.replace(/-/g, "");
};

const standardizeStatus = (rawStatus: string, poQty: number, grnQty: number, expiryYmd: number, d2Cutoff: number): string => {
  const s = rawStatus.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (s === "GRN_DONE" || s === "GRN_COMP" || s.includes("GRN_DONE") || s.includes("GRN_COMP")) {
    return "GRN_DONE";
  }
  if (
    s === "COMPLETED" || s.includes("FULLY") ||
    (poQty > 0 && grnQty >= poQty)
  ) {
    return "COMPLETED";
  }
  if (s === "CANCELLED" || s.includes("CANCEL")) return "CANCELLED";
  if (s === "INVALID") return "INVALID";
  if (s === "CONFIRMED") return "CONFIRMED";
  if (s === "ASN_CREATED") return "ASN_CREATED";
  if (s === "PENDING_ACKNOWLEDGEMENT") return "PENDING_ACKNOWLEDGEMENT";
  if (s === "PENDING_GRN") return "PENDING_GRN";

  // D-2 Rule: Expiry Date <= (Current day - 2) is calculated as "EXPIRED"
  if (expiryYmd > 0 && expiryYmd <= d2Cutoff) {
    return "EXPIRED";
  }
  // After (Current day - 2) -> "OPEN"
  return "OPEN";
};

function getVal(o: Record<string, any>, ...keys: string[]): any {
  if (!o) return undefined;
  for (const k of keys) {
    if (o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  }
  const objKeys = Object.keys(o);
  for (const target of keys) {
    const cleanTarget = target.toLowerCase().replace(/[\s_-]+/g, "");
    const foundKey = objKeys.find((k) => k.toLowerCase().replace(/[\s_-]+/g, "") === cleanTarget);
    if (foundKey && o[foundKey] !== undefined && o[foundKey] !== null && o[foundKey] !== "") {
      return o[foundKey];
    }
  }
  return undefined;
}

/** Same transforms as the dashboard's own parser (script.js buildFromObjects). */
export function buildFromRecords(recs: any[]): Dataset {
  const dims: Record<string, string[]> =
    { month: [], trade: [], region: [], city: [], category: [], status: [], sku: [], po: [] };
  const maps: Record<string, Record<string, number>> =
    { month: {}, trade: {}, region: {}, city: {}, category: {}, status: {}, sku: {} };
  const id = (dim: string, val: string) => {
    const m = maps[dim];
    if (!(val in m)) { m[val] = dims[dim].length; dims[dim].push(val); }
    return m[val];
  };
  const poMap: Record<string, number> = {};
  let poN = 0;
  const poId = (v: any) => {
    const k = String(v ?? "").trim();
    if (!(k in poMap)) { poMap[k] = poN++; dims.po.push(k); }
    return poMap[k];
  };
  const firstRec = recs[0] || {};
  const allKeys = Object.keys(firstRec);
  const explicitPoKey = allKeys.find((k) => /po\s*num/i.test(k) || /po_num/i.test(k) || /po\s*no/i.test(k) || /^po$/i.test(k)) || allKeys[0] || "";

  // Mandatory D-2 rule: Formula = (Current day - 2)
  // Expiry <= (Current day - 2) -> EXPIRED
  // Expiry > (Current day - 2) -> OPEN
  const currentDay = getTodayYmd();
  const d2Cutoff = shiftYmd(currentDay, -2);

  const rows: number[][] = [];
  for (const o of recs) {
    const sku = String(getVal(o, "SKU Name", "SKU_Name", "sku_name", "SkuName", "SKU Code", "SkuCode", "Item Name", "Product Name") ?? "").trim();
    const poNum = getVal(o, "PO Number", "PO_Number", "po_number", "PoNumber", "PO No", "PoNo", "PONumber") ?? (explicitPoKey ? o[explicitPoKey] : "") ?? "";
    const cleanPo = String(poNum ?? "").trim();

    // Skip empty formula rows from Google Sheets (e.g. Zepto sheet formula dragging)
    if ((!cleanPo || cleanPo === "#N/A") && (!sku || sku === "#N/A" || sku.toLowerCase() === "unknown sku")) {
      continue;
    }

    const rawStatus = String(getVal(o, "PO Status", "po_status", "POStatus", "Status", "status", "OrderStatus") ?? "").trim();
    const rawCity = String(getVal(o, "City", "city", "Facility", "facility", "Location", "Destination") ?? "General").trim();
    const city = rawCity === "#N/A" ? "General" : titleCase(rawCity);
    const rawRegion = getVal(o, "Region", "region", "State", "state", "Zone");
    const region = rawRegion && rawRegion !== "#N/A"
      ? titleCase(rawRegion)
      : (lookupDepoByCity(city)?.state || "General");
    const rawTrade = String(getVal(o, "Trade", "trade", "Platform", "platform", "Channel", "Entity", "Customer") || "Swiggy").trim();
    let trade = rawTrade;
    if (/zepto/i.test(trade)) trade = "Zepto";
    else if (/swiggy/i.test(trade)) trade = "Swiggy";
    else if (/blinkit/i.test(trade)) trade = "Blinkit";
    else trade = titleCase(trade);

    // Month fallback: if Month column is empty or #N/A, extract from Po Date
    let month = String(getVal(o, "Month", "month") ?? "").trim();
    if (month === "#N/A" || month.toLowerCase() === "n/a") month = "";
    const poDateVal = getVal(o, "Po Date", "PO Date", "po_date", "PoDate", "PoCreatedAt", "po_created_at", "PoCreatedDate", "Date", "CreatedAt", "Created Date");
    const poDateYmd = toYMD(poDateVal);
    if (!month && poDateYmd > 0) {
      const monIdx = Math.floor((poDateYmd % 10000) / 100) - 1;
      if (monIdx >= 0 && monIdx < MONTH_ORDER.length) {
        month = MONTH_ORDER[monIdx];
      }
    }
    if (!month) {
      if (poDateYmd === 0) continue;
      month = "General";
    }

    const expiryDateVal = getVal(
      o,
      "Po Expiry Date",
      "PO Expiry Date",
      "PoExpiryDate",
      "po_expiry_date",
      "Expiry Date",
      "ExpiryDate",
      "expiry_date",
      "PO Expiry",
      "PoExpiry",
      "Expiry",
      "Exp Date"
    );
    const expiryYmd = toYMD(expiryDateVal);
    const poQty = Math.round(+getVal(o, "PO Qty", "PO_Qty", "po_qty", "PoQty", "OrderQty", "OrderedQty", "Quantity", "Qty") || 0);
    const poVal = +(+getVal(o, "Po Value", "PO Value", "PO_Value", "po_value", "PoValue", "PolineValue", "PoLineValue", "PoAmount", "PO Amount", "Amount") || 0).toFixed(4);
    const grnQty = Math.round(+getVal(o, "GRN Qty", "GRN_Qty", "grn_qty", "GrnQty", "ReceivedQty", "DeliveredQty") || 0);
    const grnVal = +(+getVal(o, "GRN Value", "GRN_Value", "grn_value", "GrnValue", "ReceivedValue", "DeliveredValue") || 0).toFixed(4);
    const rawCat = String(getVal(o, "Category", "category", "Category Name", "Item Category") ?? "").trim();
    const category = (!rawCat || rawCat === "#N/A") ? "General" : rawCat;

    // Standardize status with D-2 rule
    // Blinkit keeps its own sheet names (PO Fully Serviced / PO Partially Serviced / Zero Fill PO)
    const status =
      (trade === "Blinkit" && blinkitStatusName(rawStatus)) ||
      standardizeStatus(rawStatus, poQty, grnQty, expiryYmd, d2Cutoff);

    rows.push([
      id("month", month),
      id("trade", trade),
      id("region", region),
      id("city", city),
      id("category", category),
      id("status", status),
      id("sku", sku),
      poQty,
      poVal,
      grnQty,
      grnVal,
      poDateYmd,
      poId(cleanPo || "PO-UNASSIGNED"),
      expiryYmd,
    ]);
  }
  // Blinkit only: a line whose expiry is after the latest Blinkit PO date in the data (e.g. data
  // up to 18 Dec -> expiry 19 Dec or later) is still open, so it is shown as "Open PO". Lines the
  // sheet already has as Fully Serviced stay as they are, and lines with no expiry date are skipped
  // (expiry 0). The cutoff is Blinkit's own latest PO date, not the other trades'.
  const blinkitTrade = maps.trade["Blinkit"];
  if (blinkitTrade !== undefined) {
    let cutoff = 0;
    for (const r of rows) if (r[1] === blinkitTrade && r[11] > cutoff) cutoff = r[11];
    let openStatus = -1;
    // No Blinkit PO date at all (cutoff 0) means there is nothing to compare against
    for (const r of rows) {
      if (cutoff === 0 || r[1] !== blinkitTrade || r[13] <= cutoff || dims.status[r[5]] === BLINKIT_FULLY) continue;
      if (openStatus < 0) openStatus = id("status", BLINKIT_OPEN);
      r[5] = openStatus;
    }
  }

  // calendar-order the month dim
  const order = dims.month.map((m) => {
    const idx = MONTH_ORDER.indexOf(m);
    return idx === -1 ? 99 : idx;
  });
  const perm = dims.month.map((_, i) => i).sort((a, b) => order[a] - order[b]);
  const remap: Record<number, number> = {};
  perm.forEach((oldI, newI) => { remap[oldI] = newI; });
  dims.month = perm.map((oldI) => dims.month[oldI]);
  rows.forEach((r) => { r[0] = remap[r[0]]; });

  // The core statuses (COMPLETED, GRN_DONE, EXPIRED, OPEN) are always in the PO Status list, even
  // when no line has them right now, so every status filter can offer them
  for (const s of ALWAYS_LISTED_STATUSES) if (!dims.status.includes(s)) dims.status.push(s);

  const ymds = rows.map((r) => r[11]).filter((y) => y > 0);
  let dmin = ymds.length ? ymds[0] : 0;
  let dmax = ymds.length ? ymds[0] : 0;
  for (let i = 1; i < ymds.length; i++) {
    if (ymds[i] < dmin) dmin = ymds[i];
    if (ymds[i] > dmax) dmax = ymds[i];
  }
  return {
    meta: {
      rows: rows.length,
      generated: new Date().toISOString().slice(0, 19).replace("T", " "),
      value_unit: "lakh",
      po_count: poN,
      date_min: fmtYMD(dmin) || "2000-01-01",
      date_max: fmtYMD(dmax) || "2099-12-31",
    },
    dims, rows,
  };
}

/* ---------------- Google Sheet-first loader with in-memory cache ----------
   When GSHEET_ID (or GSHEET_CSV_URL) is configured, the live sheet is
   normally the source of truth: re-fetched at most once per GSHEET_TTL_MS so
   the site stays current as the sheet is edited, without hitting Google on
   every request. Neon still gets a copy of every successful fetch
   (saveDataset) purely as a durability fallback if the sheet is briefly
   unreachable.

   A manually-uploaded file (/api/upload) is the one exception: it's tagged
   with source "upload" inside the stored JSON, and while that tag is in
   place the automatic gsheet refresh is skipped entirely — otherwise the
   very next request (or the next hourly refresh) would silently pull the
   sheet again and the upload would never actually be visible. Clicking
   "Sync from Sheet" re-tags the stored row "gsheet" and resumes the normal
   auto-refresh. ---------------------------------------------------------- */

const GSHEET_TTL_MS = Number(process.env.GSHEET_TTL_MS) || 3 * 60_000; // 3 minutes default for live sync with GSheets
let liveCache: { data: Dataset; fetchedAt: number; source: "gsheet" | "upload" } | null = null;
let inflightSyncPromise: Promise<Dataset> | null = null;

/** Lets /api/sync-gsheet push a freshly-fetched dataset in immediately,
    instead of waiting for the next TTL expiry. */
export function setLiveCache(data: Dataset, source: "gsheet" | "upload" = "gsheet") {
  liveCache = { data, fetchedAt: Date.now(), source };
}

/* The dataset is ~8 MB of JSON; serializing it on every /api/data request
   blocked the server for ~70ms each time. Keep the last serialized body
   (keyed by the Dataset object it came from) plus an ETag so unchanged
   polls can be answered with 304. */
let serialized: { data: Dataset; json: string; etag: string; gzip?: Buffer } | null = null;

export function datasetEtag(data: Dataset): string {
  const m = data.meta;
  return `"${m.generated}|${m.rows}|${m.po_count}"`.replace(/\s/g, "_");
}

export async function getDatasetJson(forceRefresh = false) {
  const data = await getDataset(forceRefresh);
  if (!serialized || serialized.data !== data) {
    serialized = { data, json: JSON.stringify(data), etag: datasetEtag(data) };
  }
  return serialized;
}

/** Gzipped body (~8 MB → ~1 MB), compressed once per dataset version.
    `next start` doesn't compress route-handler responses itself. */
export async function getDatasetGzip(entry: NonNullable<typeof serialized>): Promise<Buffer> {
  if (!entry.gzip) {
    entry.gzip = await new Promise<Buffer>((resolve, reject) =>
      zlib.gzip(entry.json, { level: 6 }, (err, buf) => (err ? reject(err) : resolve(buf)))
    );
  }
  return entry.gzip;
}

/** Clears the in-memory gsheet cache — used after an upload so a stale
    sheet fetch already sitting in memory can't shadow the new data. */
export function clearLiveCache() {
  liveCache = null;
}

type StoredDataset = Dataset & { _source?: "gsheet" | "upload" };
let cache: { stamp: string; data: Dataset; source: "gsheet" | "upload" } | null = null;

async function loadStored(): Promise<{ data: Dataset; stamp: string; source: "gsheet" | "upload" } | null> {
  try {
    const timeoutPromise = new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000));
    // Check the timestamp first so an unchanged row isn't re-downloaded (~8 MB).
    const head = await Promise.race([
      prisma.dataset.findUnique({ where: { id: 1 }, select: { updatedAt: true } }),
      timeoutPromise,
    ]);
    if (!head) return null;
    if (cache && cache.stamp === head.updatedAt.toISOString()) return cache;
    const rec = await Promise.race([prisma.dataset.findUnique({ where: { id: 1 } }), timeoutPromise]);
    if (!rec) return null;
    const stamp = rec.updatedAt.toISOString();
    const parsed = JSON.parse(rec.json) as StoredDataset;
    const { _source, ...data } = parsed;
    const entry = { data: data as Dataset, stamp, source: _source ?? ("gsheet" as const) };
    cache = entry;
    return entry;
  } catch {
    return null; // table may not exist yet or connection error — fall through to file
  }
}

function loadFileFallback(): Dataset | null {
  try {
    const file = path.join(process.cwd(), "public", "app", "data.json");
    if (!fs.existsSync(file)) return null;
    const stamp = "file:" + fs.statSync(file).mtimeMs;
    if (cache && cache.stamp === stamp && cache.source === "gsheet") return cache.data;
    const data = JSON.parse(fs.readFileSync(file, "utf8")) as Dataset;
    cache = { stamp, data, source: "gsheet" };
    return data;
  } catch (err) {
    console.error("[File fallback read error]", err);
    return null;
  }
}

async function syncFromGSheet(): Promise<Dataset> {
  if (inflightSyncPromise) return inflightSyncPromise;
  inflightSyncPromise = (async () => {
    try {
      console.log("[Dataset] Starting background Google Sheets sync...");
      const t0 = Date.now();
      const recs = await fetchGsheetRecords();
      const data = buildFromRecords(recs);
      setLiveCache(data);
      console.log(`[Dataset] Google Sheets sync completed in ${Date.now() - t0}ms (${data.meta.rows} rows)`);
      saveDataset(data, "gsheet").catch((err) => {
        console.error("[Dataset save error]", err?.message || err);
      });
      return data;
    } catch (err: any) {
      console.warn("[GSheet fetch/build error]", err?.message || err);
      throw err;
    } finally {
      inflightSyncPromise = null;
    }
  })();
  return inflightSyncPromise;
}

export async function getDataset(forceRefresh = false): Promise<Dataset> {
  const hasGsheetConfig = Boolean(
    process.env.GSHEET_ID ||
    process.env.GSHEET_CSV_URL ||
    process.env.GSHEET_SWIGGY_ID ||
    process.env.GSHEET_ZEPTO_ID
  );

  // 1. Force refresh explicitly requested (e.g. user clicked "Sync from Sheet")
  if (forceRefresh && hasGsheetConfig) {
    try {
      return await syncFromGSheet();
    } catch (err) {
      console.warn("[Force refresh failed, falling back to cache]", err);
    }
  }

  // 2. Memory cache check: if fresh within TTL, return immediately (<1ms)
  if (liveCache && Date.now() - liveCache.fetchedAt < GSHEET_TTL_MS) {
    return liveCache.data;
  }

  // 3. Stale memory cache exists: return immediately and trigger background refresh (stale-while-revalidate)
  //    A manual upload is never auto-replaced by the sheet (see note above) —
  //    it falls through to the stored copy instead.
  if (liveCache && hasGsheetConfig && liveCache.source !== "upload") {
    // Revalidate in background without blocking the caller
    syncFromGSheet().catch(() => {});
    // On serverless the background sync above may never finish, so a warm
    // instance would keep serving its old copy forever. Prefer the stored
    // copy when another instance (or a local sync) has saved newer data.
    // loadStored only re-downloads the row when its timestamp changed.
    const stored = await loadStored();
    if (
      stored &&
      stored.data !== liveCache.data &&
      String(stored.data.meta.generated) > String(liveCache.data.meta.generated)
    ) {
      setLiveCache(stored.data, stored.source);
      return stored.data;
    }
    return liveCache.data;
  }

  // 4. Check database storage
  const stored = await loadStored();
  if (stored) {
    setLiveCache(stored.data, stored.source);
    // If from manual upload, don't overwrite with gsheet
    if (stored.source === "upload") {
      return stored.data;
    }
    // If gsheet configured, trigger background refresh so data stays up-to-date
    if (hasGsheetConfig) {
      syncFromGSheet().catch(() => {});
    }
    return stored.data;
  }

  // 5. Check local file fallback (instant)
  const fileData = loadFileFallback();
  if (fileData) {
    setLiveCache(fileData);
    if (hasGsheetConfig) {
      syncFromGSheet().catch(() => {});
    }
    return fileData;
  }

  // 6. Cold start with no DB and no file: must await gsheet fetch
  if (hasGsheetConfig) {
    return await syncFromGSheet();
  }

  throw new Error("No dataset available: database, local file, and Google Sheets are all unconfigured or empty.");
}

export async function saveDataset(data: Dataset, source: "gsheet" | "upload" = "gsheet") {
  const stored: StoredDataset = { ...data, _source: source };
  const json = JSON.stringify(stored);
  await prisma.dataset.upsert({
    where: { id: 1 },
    update: { json },
    create: { id: 1, json },
  });
  cache = null;
  if (source === "upload") clearLiveCache();
}
