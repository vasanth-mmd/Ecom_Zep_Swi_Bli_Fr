/* ============================================================
   Shared helpers for the Dump_Data cleaner (dump-cleaner.ts).

   Each trade's Google Sheet has a raw "Dump_Data" tab (written by the
   portal automation) and a formula-built "Data_Source" tab. The site reads
   Dump_Data and rebuilds the Data_Source rows itself, so these helpers
   reproduce spreadsheet lookup semantics:
   - VLOOKUP exact match: case-insensitive, the FIRST match wins, a match on
     an empty cell gives 0, a missing key gives "#N/A".
   - Every cell arrives as CSV text, so a number and its text form are the
     same key.
   ============================================================ */

export type Cell = string | number | null | undefined;
export type Ymd = { y: number; m: number; d: number };
export type Row = Record<string, any>;

export const NA = "#N/A";
export const DIV0 = "#DIV/0!";

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"];
const MONTH_ABBR: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

/* ---------------------------------------------------------------- spreadsheet semantics */

export const isEmpty = (v: Cell) =>
  v === null || v === undefined || (typeof v === "string" && v.trim() === "");

/** Exact-match key: case-insensitive, outer spaces ignored. */
const lookupKey = (v: Cell): string => String(v ?? "").trim().toLowerCase();

/** A reference that lands on an empty cell returns 0. */
export const cellValue = (v: Cell): string | number => (isEmpty(v) ? 0 : (v as string | number));

/** How CONCATENATE renders a value. */
export const asText = (v: Cell): string => (typeof v === "number" ? String(v) : String(v ?? "").trim());

/** VLOOKUP(x, range, col, 0): first match wins, missing -> #N/A. */
export class Lookup {
  private map = new Map<string, Cell>();

  constructor(rows: Cell[][], keyCol: number, valueCol: number) {
    for (const r of rows) {
      if (!r || r.length <= Math.max(keyCol, valueCol) || isEmpty(r[keyCol])) continue;
      const k = lookupKey(r[keyCol]);
      if (!this.map.has(k)) this.map.set(k, r[valueCol]);
    }
  }

  get(v: Cell): string | number {
    if (isEmpty(v) || v === NA) return NA;
    const k = lookupKey(v);
    return this.map.has(k) ? cellValue(this.map.get(k)) : NA;
  }
}

/** Lookup over two columns of the dump rows (e.g. PO No. -> PO Date). */
export const dumpLookup = (rows: Row[], keyCol: string, valueCol: string) =>
  new Lookup(rows.map((r) => [r[keyCol], r[valueCol]]), 0, 1);

/** Number from a sheet cell ("1,150", 1150, "" -> 0). Text that is not a number counts as 0. */
export function toNumber(v: Cell): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const s = String(v ?? "").trim().replace(/,/g, "");
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

/** Data_Source "GRN Value" = Po Value / PO Qty * GRN Qty. */
export const grnValueOf = (value: number, qty: number, grn: number): number | string =>
  qty ? (value / qty) * grn : DIV0;

/* ---------------------------------------------------------------- dates */

const validYmd = (y: number, m: number, d: number): Ymd | null =>
  y >= 1900 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? { y, m, d } : null;

const NUMERIC_DATE = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/;

/**
 * Whether "NN-NN-YYYY" dates in a column are month-first.
 *
 * The Google Sheet export shows real date cells in the sheet's own locale
 * (e.g. "07-16-2026 6:47:00", month first), while raw portal CSVs are day
 * first. A part above 12 can only be a day, so the column's unambiguous
 * values decide; with no evidence month-first is assumed.
 */
export function detectMonthFirst(values: Cell[]): boolean {
  let monthFirst = 0;
  let dayFirst = 0;
  for (const v of values) {
    if (typeof v !== "string") continue;
    const m = v.trim().match(NUMERIC_DATE);
    if (!m) continue;
    const a = +m[1];
    const b = +m[2];
    if (a > 12 && b <= 12) dayFirst++;
    else if (b > 12 && a <= 12) monthFirst++;
  }
  return monthFirst >= dayFirst;
}

/** Calendar date of a date cell (wall-clock, no time-zone shift), or null. */
export function parseDate(v: Cell, monthFirst: boolean): Ymd | null {
  if (typeof v === "number") {
    // Spreadsheet serial day number
    if (v > 20000 && v < 80000) {
      const dt = new Date(Date.UTC(1899, 11, 30 + Math.floor(v)));
      return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
    }
    return null;
  }
  const s = String(v ?? "").trim();
  if (!s) return null;

  // yyyy-mm-dd (optionally with time)
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/);
  if (m) return validYmd(+m[1], +m[2], +m[3]);

  // "16 Jul 2026 06:47 AM" / "16-Jul-2026" / "16 July 2026"
  m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s,]+(\d{4})\b/);
  if (m) {
    const mon = MONTH_ABBR[m[2].slice(0, 3).toLowerCase()];
    return mon ? validYmd(+m[3], mon, +m[1]) : null;
  }

  // "Jul 16, 2026"
  m = s.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})\b/);
  if (m) {
    const mon = MONTH_ABBR[m[1].slice(0, 3).toLowerCase()];
    return mon ? validYmd(+m[3], mon, +m[2]) : null;
  }

  // "07-16-2026 6:47:00" (month first) or "16-07-2026 06:47:00" (day first)
  m = s.match(NUMERIC_DATE);
  if (m) {
    const a = +m[1];
    const b = +m[2];
    const y = +m[3];
    if (a > 12) return validYmd(y, b, a);
    if (b > 12) return validYmd(y, a, b);
    return monthFirst ? validYmd(y, a, b) : validYmd(y, b, a);
  }
  return null;
}

const pad2 = (n: number) => (n < 10 ? "0" + n : String(n));

/** A looked-up date as "YYYY-MM-DD" (unparseable values pass through unchanged). */
export function dateCell(raw: string | number, monthFirst: boolean): { text: string | number; ymd: Ymd | null } {
  if (raw === NA) return { text: NA, ymd: null };
  const ymd = parseDate(raw, monthFirst);
  return { text: ymd ? `${ymd.y}-${pad2(ymd.m)}-${pad2(ymd.d)}` : raw, ymd };
}

/** TEXT(date, "mmmm"). */
export const monthOf = (d: { ymd: Ymd | null }) => (d.ymd ? MONTHS[d.ymd.m - 1] : NA);

/* ---------------------------------------------------------------- columns & rows */

const normHeader = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Real header name for each needed column; throws if the sheet is missing any. */
export function resolveColumns<K extends string>(
  records: Row[],
  wanted: Record<K, string>,
  label: string
): Record<K, string> {
  const headers = new Set<string>();
  for (const r of records.slice(0, 50)) Object.keys(r).forEach((k) => headers.add(k));
  const byNorm = new Map<string, string>();
  headers.forEach((h) => {
    const n = normHeader(h);
    if (!byNorm.has(n)) byNorm.set(n, h);
  });

  const out = {} as Record<K, string>;
  const missing: string[] = [];
  (Object.keys(wanted) as K[]).forEach((k) => {
    const want = wanted[k];
    const found = headers.has(want) ? want : byNorm.get(normHeader(want));
    if (found) out[k] = found;
    else missing.push(want);
  });
  if (missing.length) throw new Error(`${label} is missing column(s): ${missing.join(", ")}`);
  return out;
}
