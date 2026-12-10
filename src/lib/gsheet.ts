import * as XLSX from "xlsx";
import zlib from "zlib";
import { loadMappings } from "./cleaning-mappings";
import { MONTHS } from "./dump-cleaner-core";
import {
  cleanDumpData,
  type DuplicateLine,
  type IssueGroup,
  type IssueRow,
} from "./dump-cleaner";

export type DumpKind = "swiggy" | "zepto";

export interface SheetTarget {
  name: string;
  defaultTrade: string;
  url: string;
  /** Set when the tab is a raw "Dump_Data" tab: it is cleaned here with the
      trade's Data_Source rules (dump-cleaner.ts) and the mapping files in
      Data_Cleaning_Script/mappings, instead of reading the sheet's
      formula-built "Data_Source" tab. */
  dump?: { kind: DumpKind; sheetId: string; gid: string };
  /** "json": an Apps Script web app feed ({ ok, headers, rows }) instead of a CSV export. */
  format?: "csv" | "json";
  /** A failure here doesn't stop the sync: the trade's last rows that loaded on this server
      are used (or it is left out), and the problem is reported. Used for the hand-filled
      Blinkit sheet, so it can never hold up the automated Swiggy and Zepto updates. */
  optional?: boolean;
  /** Time allowed for one download (default 35 s). */
  timeoutMs?: number;
  /** Repair dates the sheet stored with day and month swapped (see repairSwappedDates). */
  fixSwappedDates?: boolean;
}

/**
 * Per trade: the sheet's tab gids. .env overrides, with PREFIX = GSHEET_SWIGGY or GSHEET_ZEPTO:
 *   PREFIX_SOURCE="data_source"   read the old Data_Source tab (PREFIX_GID) instead of Dump_Data
 *   PREFIX_DUMP_GID               the Dump_Data tab
 */
const DUMP_SOURCES: Record<DumpKind, { label: string; envPrefix: string; dumpGid: string; dataSourceGid: string }> = {
  swiggy: { label: "Swiggy", envPrefix: "GSHEET_SWIGGY", dumpGid: "1729934727", dataSourceGid: "1829164313" },
  zepto: { label: "Zepto", envPrefix: "GSHEET_ZEPTO", dumpGid: "943219720", dataSourceGid: "292654735" },
};

/* ---------------- Cleaning report (Mapping Check page) ----------------
   Every sync that cleans a Dump_Data tab keeps its findings here: what did
   not map, which PO lines are affected, which repeated lines were dropped.
   /api/data-quality serves it. */

const MAX_ISSUE_ROWS = 5000;
const MAX_DUPLICATES = 2000;

export type CleaningReport = {
  kind: DumpKind;
  trade: string;
  checkedAt: string;
  /** Set when the last attempt failed; the numbers are then from the last good check (if any). */
  error?: string;
  /** Link to the Dump_Data tab in Google Sheets. */
  sheetUrl: string;
  dumpRows: number;
  rows: number;
  duplicatesRemoved: number;
  issueRowCount: number;
  groups: IssueGroup[];
  issueRows: IssueRow[];
  duplicates: DuplicateLine[];
  files: Record<string, string>;
  /** "file" = read from Data_Cleaning_Script now; "bundled" = copy built into the site. */
  mappingSource: Record<string, string>;
  mappingErrors: string[];
};

const cleaningReports: Partial<Record<DumpKind, CleaningReport>> = {};

/** Findings of the last cleaning run per trade (this server instance). */
export function getCleaningReports(): Partial<Record<DumpKind, CleaningReport>> {
  return cleaningReports;
}

function recordCleaningFailure(target: SheetTarget, err: any) {
  if (!target.dump) return;
  const { kind, sheetId, gid } = target.dump;
  const prev = cleaningReports[kind];
  cleaningReports[kind] = {
    ...(prev || {
      kind, trade: DUMP_SOURCES[kind].label, sheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${gid}`,
      dumpRows: 0, rows: 0, duplicatesRemoved: 0, issueRowCount: 0, groups: [], issueRows: [], duplicates: [],
      files: {}, mappingSource: {}, mappingErrors: [],
    }),
    checkedAt: new Date().toISOString(),
    error: String(err?.message || err),
  };
}

/** A trade is read from its raw Dump_Data tab unless GSHEET_<TRADE>_SOURCE=data_source. */
export function readsDumpData(kind: DumpKind): boolean {
  const mode = String(process.env[`${DUMP_SOURCES[kind].envPrefix}_SOURCE`] || "dump_data")
    .trim().toLowerCase().replace(/[\s-]+/g, "_");
  return mode !== "data_source";
}

function tradeTarget(kind: DumpKind, sheetId: string, name: string): SheetTarget {
  const src = DUMP_SOURCES[kind];
  const useDump = readsDumpData(kind);
  const gid = useDump
    ? process.env[`${src.envPrefix}_DUMP_GID`] || src.dumpGid
    : process.env[`${src.envPrefix}_GID`] || src.dataSourceGid;
  return {
    name: useDump ? `${name} (Dump_Data)` : name,
    defaultTrade: src.label,
    url: `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`,
    ...(useDump ? { dump: { kind, sheetId, gid } } : {}),
  };
}

/**
 * Blinkit_Automation sheet. Its "Data" tab already holds clean rows (uploaded by hand),
 * so they are used as they are, with no cleaning step. The sheet is private, so it is read
 * through its Apps Script web app (Blinkit_Script_File/Code.gs). .env:
 *   GSHEET_BLINKIT_SCRIPT_URL   the web app's /exec URL
 *   GSHEET_BLINKIT_TOKEN        the TOKEN set in that Code.gs
 *   GSHEET_BLINKIT_ID (+ _GID)  instead: the sheet's CSV export, only if it is shared
 *                               "Anyone with the link" (display-rounded values)
 * With none of these set, Blinkit is not synced. If its feed fails, Swiggy and Zepto still
 * sync (see SheetTarget.optional).
 */
function blinkitTarget(): SheetTarget | null {
  const scriptUrl = (process.env.GSHEET_BLINKIT_SCRIPT_URL || "").trim();
  if (scriptUrl) {
    const token = (process.env.GSHEET_BLINKIT_TOKEN || "").trim();
    const sep = scriptUrl.includes("?") ? "&" : "?";
    return {
      name: "Blinkit_Automation",
      defaultTrade: "Blinkit",
      url: `${scriptUrl}${sep}token=${encodeURIComponent(token)}`,
      format: "json",
      optional: true,
      // The script answers from its ready rows in a few seconds; reading the sheet itself
      // takes it 30-60 s (first request after an edit). Kept under Vercel's 60 s limit.
      timeoutMs: 45_000,
      fixSwappedDates: true,
    };
  }
  const id = (process.env.GSHEET_BLINKIT_ID || "").trim();
  if (id) {
    const gid = (process.env.GSHEET_BLINKIT_GID || "374339691").trim();
    return {
      name: "Blinkit_Automation",
      defaultTrade: "Blinkit",
      url: `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`,
      optional: true,
    };
  }
  return null;
}

/** Whether the Blinkit sheet is set up in .env (it is synced only then). */
export const blinkitConfigured = () => blinkitTarget() !== null;

/**
 * Records from a sheet's Apps Script feed: { ok: true, headers: [...], rows: [[...]] }.
 * Error messages leave out the sheet name: the sync puts it in front of them.
 */
function parseAppsScriptFeed(text: string): Record<string, any>[] {
  if (/^\s*</.test(text)) {
    throw new Error(
      `the Apps Script web app sent a web page instead of data. Deploy it as a Web app with ` +
        `"Execute as: Me" and "Who has access: Anyone", and use its /exec URL in GSHEET_BLINKIT_SCRIPT_URL.`
    );
  }
  let data: any;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(`the Apps Script web app did not send JSON`);
  }
  if (!data || data.ok !== true) {
    throw new Error(`Apps Script web app: ${data?.error || "it reported an error"}`);
  }
  if (data.encoding === "gzip-base64") {
    // { headers, rows } sent compressed
    try {
      data = { ...data, ...JSON.parse(zlib.gunzipSync(Buffer.from(String(data.data || ""), "base64")).toString("utf8")) };
    } catch {
      throw new Error(`the Apps Script feed could not be unpacked`);
    }
  }
  const headers: string[] = Array.isArray(data.headers) ? data.headers.map((h: any) => String(h ?? "").trim()) : [];
  if (!headers.length || !Array.isArray(data.rows)) throw new Error(`the Apps Script feed has no headers or rows`);
  return data.rows.map((r: any[]) => {
    const o: Record<string, any> = {};
    headers.forEach((h, i) => {
      if (h) o[h] = Array.isArray(r) && r[i] !== null && r[i] !== undefined ? r[i] : "";
    });
    return o;
  });
}

/**
 * Dates that were pasted day-first ("02-11-2026", 2 Nov) into a sheet with US date settings
 * were stored month-first (11 Feb) whenever the day was 12 or less; later days stayed as text
 * ("26-10-2026"). A row comes from such a paste if it holds a day-first text date, or if its
 * Po Date only agrees with its own Month column once day and month are swapped. In those rows
 * the real date cells (yyyy-mm-dd from the feed) get day and month swapped back.
 * Checked on the Blinkit sheet (Dec 2026): afterwards every Po Date agrees with Month, no
 * expiry is before its PO date, and expiries fall 2-15 days after the PO date.
 * Returns how many date cells were repaired.
 */
export function repairSwappedDates(recs: Record<string, any>[]): number {
  const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;
  const DMY = /^\d{1,2}-\d{1,2}-\d{4}$/;
  const monthName = (n: number) => (MONTHS[n - 1] || "").toLowerCase();
  let repaired = 0;
  for (const r of recs) {
    const po = String(r["Po Date"] ?? "").trim();
    const ex = String(r["Po Expiry Date"] ?? "").trim();
    const month = String(r["Month"] ?? "").trim().toLowerCase();
    const m = po.match(ISO);
    const fromSwappedPaste =
      DMY.test(po) ||
      DMY.test(ex) ||
      (!!m && monthName(+m[2]) !== month && +m[3] <= 12 && monthName(+m[3]) === month);
    if (!fromSwappedPaste) continue;
    for (const k of ["Po Date", "Po Expiry Date"]) {
      const x = String(r[k] ?? "").trim().match(ISO);
      if (x && +x[3] <= 12 && x[2] !== x[3]) {
        r[k] = `${x[1]}-${x[3]}-${x[2]}`;
        repaired++;
      }
    }
  }
  return repaired;
}

export function getSheetTargets(): SheetTarget[] {
  const targets: SheetTarget[] = [];

  // 1. Swiggy Trade Automation sheet. Default: the raw "Dump_Data" tab,
  //    cleaned on the server by dump-cleaner.ts (the sheet's Data_Source
  //    formulas). GSHEET_SWIGGY_SOURCE=data_source reads the sheet's own
  //    Data_Source tab instead.
  const swiggyId = process.env.GSHEET_SWIGGY_ID || "13QX1hkm1-MePcPYocFzU-27T2DSZHCW9Ae0BWsVmlZA";
  if (swiggyId) targets.push(tradeTarget("swiggy", swiggyId, "Swiggy Trade Automation"));

  // 2. Zepto Direct-Trade-Automation sheet. Default: the raw "Dump_Data" tab,
  //    cleaned on the server by dump-cleaner.ts (the sheet's Data_Source
  //    formulas). GSHEET_ZEPTO_SOURCE=data_source reads the sheet's own
  //    Data_Source tab instead.
  const zeptoId = process.env.GSHEET_ZEPTO_ID || "1dXEg6SYvpADRy6xWFQuULfFelEsJe3bkQeSCZNHtNFw";
  if (zeptoId) targets.push(tradeTarget("zepto", zeptoId, "Zepto Trade Automation"));

  // 3. Blinkit_Automation sheet (already clean, read as it is), once set up in .env.
  const blinkit = blinkitTarget();
  if (blinkit) targets.push(blinkit);

  // 3. Fallback or additional from GSHEET_ID / GSHEET_GID if not already added
  const gsheetId = process.env.GSHEET_ID;
  const gsheetGid = process.env.GSHEET_GID || "0";
  if (gsheetId && !targets.length) {
    const ids = gsheetId.split(",").map((s) => s.trim()).filter(Boolean);
    const gids = gsheetGid.split(",").map((s) => s.trim()).filter(Boolean);
    ids.forEach((id, idx) => {
      const gid = gids[idx] || gids[0] || "0";
      const isZepto = id === zeptoId || id === "1dXEg6SYvpADRy6xWFQuULfFelEsJe3bkQeSCZNHtNFw";
      targets.push({
        name: isZepto ? "Zepto Trade Automation" : `Google Sheet ${idx + 1}`,
        defaultTrade: isZepto ? "Zepto" : "Swiggy",
        url: `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`,
      });
    });
  }

  // 4. Custom GSHEET_CSV_URL override
  const customUrl = process.env.GSHEET_CSV_URL;
  if (customUrl) {
    const urls = customUrl.split(",").map((s) => s.trim()).filter(Boolean);
    urls.forEach((u, idx) => {
      targets.push({
        name: `Custom CSV Export ${idx + 1}`,
        defaultTrade: /zepto/i.test(u) ? "Zepto" : "Swiggy",
        url: u,
      });
    });
  }

  return targets;
}

/** CSV text -> rows of raw cell text (blank lines dropped). */
export function parseCsvRows(text: string): string[][] {
  const lines: string[][] = [];
  let row: string[] = [];
  let inQuotes = false;
  let curr = "";
  const len = text.length;

  for (let i = 0; i < len; i++) {
    const c = text[i];
    if (c === '"') {
      if (inQuotes && text[i + 1] === '"') {
        curr += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === "," && !inQuotes) {
      row.push(curr);
      curr = "";
    } else if ((c === "\r" || c === "\n") && !inQuotes) {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(curr);
      curr = "";
      if (row.length > 1 || (row.length === 1 && row[0].trim() !== "")) {
        lines.push(row);
      }
      row = [];
    } else {
      curr += c;
    }
  }
  if (curr.length > 0 || row.length > 0) {
    row.push(curr);
    if (row.length > 1 || (row.length === 1 && row[0].trim() !== "")) {
      lines.push(row);
    }
  }
  return lines;
}

function fastParseCsv(text: string): Record<string, any>[] {
  const lines = parseCsvRows(text);
  if (lines.length < 2) return [];

  const headers = lines[0].map((h) => h.trim());
  const records: Record<string, any>[] = [];

  for (let i = 1; i < lines.length; i++) {
    const r = lines[i];
    const obj: Record<string, any> = {};
    for (let j = 0; j < headers.length; j++) {
      const val = r[j] !== undefined ? r[j].trim() : "";
      if (val !== "" && !isNaN(+val) && !/^0\d+/.test(val)) {
        obj[headers[j]] = +val;
      } else {
        obj[headers[j]] = val;
      }
    }
    records.push(obj);
  }

  return records;
}

async function fetchSingleSheet(target: SheetTarget): Promise<any[]> {
  let lastError: any = null;

  // Retry up to 2 attempts with short delay to overcome intermittent network blips.
  // An optional sheet gets one attempt: it must not hold up the sync.
  const attempts = target.optional ? 1 : 2;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      const res = await fetch(target.url, {
        cache: "no-store",
        signal: AbortSignal.timeout(target.timeoutMs ?? 35000), // 35s default for Google Sheet exports
      });

      if (!res.ok) {
        throw new Error(
          `Could not read ${target.name} (HTTP ${res.status}). Make sure it's shared as "Anyone with the link — Viewer".`
        );
      }

      const csv = await res.text();
      const fromFeed = target.format === "json" ? parseAppsScriptFeed(csv) : null;
      if (!fromFeed && /^\s*<!DOCTYPE html/i.test(csv)) {
        throw new Error(
          `Got a Google sign-in page for ${target.name} — the Google Sheet is private. Please open Google Sheets -> Share -> General Access -> set to "Anyone with the link (Viewer)".`
        );
      }

      let recs: any[] = fromFeed || [];
      if (!fromFeed) try {
        recs = fastParseCsv(csv);
      } catch {
        // Fallback to SheetJS if custom CSV parser encounters unexpected format
        const wb = XLSX.read(csv, { type: "string" });
        const sheetName = wb.SheetNames[0];
        const sheet = wb.Sheets[sheetName];
        recs = XLSX.utils.sheet_to_json(sheet, { defval: "", raw: true }) as any[];
      }

      if (target.dump) {
        // Raw Dump_Data -> Data_Source rows, cleaned with the trade's rules
        const { kind, sheetId, gid } = target.dump;
        const t0 = Date.now();
        const mappings = loadMappings(kind);
        const cleaned = cleanDumpData(kind, recs, mappings);
        const toMap = cleaned.groups.filter((g) => g.kind === "unmapped").length;
        console.log(
          `[GSheet] ${target.name}: cleaned ${cleaned.dumpRows} Dump_Data rows -> ${cleaned.rows.length} ` +
          `Data_Source rows in ${Date.now() - t0}ms` +
          (cleaned.duplicates.length ? `, ${cleaned.duplicates.length} repeated PO+SKU lines removed` : "") +
          `, ${cleaned.issueRows.length} lines with issues (${toMap} values to map)` +
          (mappings.errors.length ? ` | MAPPING FILE ERRORS: ${mappings.errors.join("; ")}` : "")
        );
        cleaningReports[kind] = {
          kind,
          trade: cleaned.trade,
          checkedAt: new Date().toISOString(),
          sheetUrl: `https://docs.google.com/spreadsheets/d/${sheetId}/edit#gid=${gid}`,
          dumpRows: cleaned.dumpRows,
          rows: cleaned.rows.length,
          duplicatesRemoved: cleaned.duplicates.length,
          issueRowCount: cleaned.issueRows.length,
          groups: cleaned.groups,
          issueRows: cleaned.issueRows.slice(0, MAX_ISSUE_ROWS),
          duplicates: cleaned.duplicates.slice(0, MAX_DUPLICATES),
          files: cleaned.files,
          mappingSource: mappings.source,
          mappingErrors: mappings.errors,
        };
        recs = cleaned.rows;
      }

      if (!recs.length) {
        throw new Error(`${target.name} has no data rows`);
      }

      if (target.fixSwappedDates) {
        const repaired = repairSwappedDates(recs);
        if (repaired) {
          console.log(`[GSheet] ${target.name}: ${recs.length} rows; ${repaired} date cells had day and month swapped by the sheet and were corrected`);
        }
      }

      // Tag & normalize trade name on every record
      return recs.map((r) => {
        const existingTrade = String(r.Trade || r.trade || "").trim();
        let trade = existingTrade;
        if (!trade) {
          trade = target.defaultTrade;
        } else if (/zepto/i.test(trade)) {
          trade = "Zepto";
        } else if (/swiggy/i.test(trade)) {
          trade = "Swiggy";
        } else if (/blinkit/i.test(trade)) {
          trade = "Blinkit";
        }
        return {
          ...r,
          Trade: trade,
        };
      });
    } catch (err: any) {
      lastError = err;
      if (attempt < attempts) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  }

  recordCleaningFailure(target, lastError);
  throw lastError;
}

/* Optional sheets (Blinkit): their last rows that loaded, and the latest sync's problems. */
const lastGoodOptional = new Map<string, { recs: any[]; at: number }>();
let syncWarnings: string[] = [];

/** Problems with optional sheets in the latest sync, e.g. the Blinkit feed. */
export const getSyncWarnings = () => syncWarnings.slice();

const istTime = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" });

export async function fetchGsheetRecords(): Promise<any[]> {
  const targets = getSheetTargets();
  if (!targets.length) {
    throw new Error("No Google Sheet connection configured in .env");
  }

  // Fetch all configured targets in parallel
  const results = await Promise.allSettled(targets.map((t) => fetchSingleSheet(t)));

  const successfulRecords: any[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];

  results.forEach((res, i) => {
    const t = targets[i];
    if (res.status === "fulfilled") {
      successfulRecords.push(...res.value);
      if (t.optional) lastGoodOptional.set(t.name, { recs: res.value, at: Date.now() });
      return;
    }
    const msg = `${t.name}: ${res.reason?.message || res.reason}`;
    if (!t.optional) {
      errors.push(msg);
      return;
    }
    // Optional sheet: keep its last rows that loaded, or leave it out, but never block the others
    const prev = lastGoodOptional.get(t.name);
    if (prev) {
      successfulRecords.push(...prev.recs);
      warnings.push(`${msg} (showing its rows from ${istTime(prev.at)})`);
    } else {
      warnings.push(`${msg} (${t.defaultTrade} left out of this sync)`);
    }
  });
  syncWarnings = warnings;
  if (warnings.length) console.warn(`[GSheet Sync Warning] ${warnings.join("\n")}`);

  if (errors.length > 0) {
    console.warn(`[GSheet Sync Warning] Partial failure:\n${errors.join("\n")}`);
    // If any configured trade sheet failed, do not return partial data that silently drops a trade platform.
    // Throw an error so getDataset falls back to the database copy which has both Swiggy & Zepto.
    throw new Error(
      `Google Sheet sync incomplete — one or more sheets failed:\n${errors.join("\n")}`
    );
  }

  return successfulRecords;
}
