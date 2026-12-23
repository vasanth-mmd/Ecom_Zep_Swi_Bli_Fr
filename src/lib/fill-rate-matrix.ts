import { mmdGroup } from "./mmd-mapping";
import { BLINKIT_STATUSES } from "./po-status";
import { resolveSkuIdentity } from "./whatsapp-formatter";

/* ============================================================
   Fill-rate heatmap matrix.

   A grid like the "YTD State-wise Product Performance" board: rows are one
   breakdown (SKU, City, Region, or Day), columns are the trade channels
   (Swiggy, Zepto, …) plus an Overall column, and each cell is the change in
   fill rate between this month-to-date and the same 1st→day range of last
   month, in percentage points. Blue = improved, red = dropped.

   Fill rate here is always by quantity: GRN qty ÷ PO qty (see fr-formula.ts).

   Row layout: [month, trade, region, city, category, status, sku, poQty,
   poVal, grnQty, grnVal, dateYMD, poId, expiryYMD].
   ============================================================ */

export type FrBreakdown = "sku" | "city" | "region" | "day";
/** The column axis of the grid: trade channels, or product categories (like the board). */
export type FrColDim = "channel" | "category";
/** Fill rate is always GRN qty ÷ PO qty. (There used to be a "value" basis; it was removed.) */
export type FrBasis = "qty";
/** "delta" = change vs last period (points); "fillrate" = the fill rate % itself. */
export type FrMetric = "delta" | "fillrate";

export type FrCellState = "up" | "down" | "flat" | "new" | "gone" | "empty" | "value";

export interface FrCell {
  // "delta" metric: current FR% − last FR% (points). "fillrate" metric: the fill rate % itself.
  deltaPts: number | null;
  curFr: number | null; // 0..1
  lastFr: number | null; // 0..1
  curPo: number;
  lastPo: number;
  state: FrCellState;
  metric: FrMetric;
}

export interface FrRow {
  label: string;
  cells: FrCell[]; // one per column
  overall: FrCell; // all columns combined
  score: number; // for sorting; more negative = worse
  belowCount: number; // columns below last month
  activeCount: number; // columns with data (not empty)
}

export interface FillRateMatrix {
  basis: FrBasis;
  breakdown: FrBreakdown;
  colDim: FrColDim;
  metric: FrMetric;
  columns: string[]; // column labels (channels or categories)
  rows: FrRow[];
  totalRow: FrRow; // "ALL" aggregate across every row
  periods: { curLabel: string; lastLabel: string; curStart: number; curEnd: number; lastStart: number; lastEnd: number };
  summary: { belowCount: number; totalCount: number; rowsBelow: number };
  scopeLabel: string;
}

/** The 3 finalised statuses fill rate is calculated on, matching the dashboard default. */
// Statuses fill rate is counted on by default: the closed Swiggy / Zepto statuses and all of
// Blinkit's own names (Blinkit's sheet has no separate open / expired split)
export const FR_STATUSES = ["COMPLETED", "GRN_DONE", "EXPIRED", ...BLINKIT_STATUSES];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const daysInMonth = (y: number, m1to12: number) => new Date(Date.UTC(y, m1to12, 0)).getUTCDate();
const ymdToUTC = (ymd: number) => Date.UTC(Math.floor(ymd / 10000), Math.floor((ymd % 10000) / 100) - 1, ymd % 100);
const utcToYmd = (ms: number) => {
  const d = new Date(ms);
  return d.getUTCFullYear() * 10000 + (d.getUTCMonth() + 1) * 100 + d.getUTCDate();
};
const addDays = (ymd: number, n: number) => utcToYmd(ymdToUTC(ymd) + n * 86400000);
const daysBetween = (a: number, b: number) => Math.round((ymdToUTC(b) - ymdToUTC(a)) / 86400000);
const shortDate = (ymd: number) => `${MONTHS[Math.floor((ymd % 10000) / 100) - 1]} ${ymd % 100}`;

function parseAnchor(s?: string, fallbackMax?: string): number {
  const clean = String(s || fallbackMax || "").replace(/[^0-9]/g, "");
  return clean.length === 8 ? parseInt(clean, 10) : 0;
}

/** Fill rate 0..1 from accumulated po/grn, or null when there was no PO. */
const fr = (po: number, grn: number): number | null => (po > 0 ? grn / po : null);

function makeCell(curPo: number, curGrn: number, lastPo: number, lastGrn: number, metric: FrMetric): FrCell {
  const curFr = fr(curPo, curGrn);
  const lastFr = fr(lastPo, lastGrn);
  if (metric === "fillrate") {
    // Absolute fill rate % for the period; no comparison.
    return { deltaPts: curFr === null ? null : +(curFr * 100).toFixed(1), curFr, lastFr, curPo, lastPo, state: curFr === null ? "empty" : "value", metric };
  }
  let state: FrCellState;
  let deltaPts: number | null = null;
  if (curFr === null && lastFr === null) state = "empty";
  else if (curFr === null) state = "gone"; // had POs last period, none now
  else if (lastFr === null) state = "new"; // new this period
  else {
    deltaPts = (curFr - lastFr) * 100;
    state = deltaPts > 0.05 ? "up" : deltaPts < -0.05 ? "down" : "flat";
  }
  return { deltaPts, curFr, lastFr, curPo, lastPo, state, metric };
}

type Acc = { curPo: number; curGrn: number; lastPo: number; lastGrn: number };
const zero = (): Acc => ({ curPo: 0, curGrn: 0, lastPo: 0, lastGrn: 0 });

export function buildFillRateMatrix(
  data: any,
  opts: {
    basis?: FrBasis;
    breakdown: FrBreakdown;
    colDim?: FrColDim;
    metric?: FrMetric; // "delta" (default) vs last period, or "fillrate" (absolute %)
    anchorDate?: string;
    fromDate?: string; // custom window start (with toDate); overrides the month-to-date default
    toDate?: string; // custom window end
    selectedTrade?: string;
    selectedCity?: string;
    selectedRegion?: string;
    selectedCategory?: string;
    selectedSku?: string; // restrict to one raw SKU name
    onlyChannels?: string[]; // restrict to these trade channels (e.g. Swiggy + Zepto)
    onlyStatuses?: string[]; // restrict to these PO statuses (defaults to the 3 core fill-rate statuses)
  }
): FillRateMatrix | null {
  if (!data?.rows || !data.dims) return null;
  const basis: FrBasis = opts.basis || "qty";
  const breakdown = opts.breakdown;
  // SKU rows pair naturally with channels; otherwise default to product categories (the board layout).
  const colDim: FrColDim = opts.colDim || (breakdown === "sku" ? "channel" : "category");
  const metric: FrMetric = opts.metric || "delta";
  const dims = data.dims;

  const fromYmd = parseAnchor(opts.fromDate);
  const toYmd = parseAnchor(opts.toDate);
  const anchor = parseAnchor(opts.anchorDate, data.meta?.date_max);

  let curStart: number, curEnd: number, lastStart: number, lastEnd: number, curLabel: string, lastLabel: string;
  if (fromYmd && toYmd && fromYmd <= toYmd) {
    // Custom date range: current = [from, to]; previous = the equal-length window just before it.
    curStart = fromYmd;
    curEnd = toYmd;
    const len = daysBetween(fromYmd, toYmd) + 1;
    lastEnd = addDays(fromYmd, -1);
    lastStart = addDays(lastEnd, -(len - 1));
    curLabel = `${shortDate(fromYmd)}–${shortDate(toYmd)}`;
    lastLabel = `prev ${len}d`;
  } else {
    if (!anchor) return null;
    let yr = Math.floor(anchor / 10000);
    let mo = Math.floor((anchor % 10000) / 100);
    let day = anchor % 100;
    // Very early in a month the month-to-date window is too short to compare
    // (POs are placed but their GRN has not been received yet, so every fill
    // rate reads ~0%). In that case fall back to the last COMPLETE month vs the
    // month before it, which is the meaningful month-on-month view.
    if (day <= 5) {
      const bYr = mo === 1 ? yr - 1 : yr;
      const bMo = mo === 1 ? 12 : mo - 1;
      yr = bYr;
      mo = bMo;
      day = daysInMonth(bYr, bMo);
    }
    curStart = yr * 10000 + mo * 100 + 1;
    curEnd = yr * 10000 + mo * 100 + day;
    const pmYr = mo === 1 ? yr - 1 : yr;
    const pmMo = mo === 1 ? 12 : mo - 1;
    lastStart = pmYr * 10000 + pmMo * 100 + 1;
    lastEnd = pmYr * 10000 + pmMo * 100 + Math.min(day, daysInMonth(pmYr, pmMo));
    curLabel = `${MONTHS[mo - 1]} 1–${day}`;
    lastLabel = `${MONTHS[pmMo - 1]} 1–${lastEnd % 100}`;
  }
  const periods = { curStart, curEnd, lastStart, lastEnd, curLabel, lastLabel };

  // PO Qty and GRN Qty columns of the dataset row
  const poIdx = 7;
  const grnIdx = 9;

  // rowKey -> columnKey -> Acc ; also track row display labels
  const rowMap = new Map<string, Map<string, Acc>>();
  const rowLabel = new Map<string, string>();
  const colTotals = new Map<string, number>(); // current PO per column, to order columns

  const scopeTrade = opts.selectedTrade && opts.selectedTrade !== "All" ? opts.selectedTrade : null;
  const onlyChannels = opts.onlyChannels && opts.onlyChannels.length ? new Set(opts.onlyChannels) : null;
  // Fill rate is calculated strictly on the 3 finalised statuses, matching the
  // dashboard's default (COMPLETED, GRN_DONE, EXPIRED); callers can override.
  const statusSet = new Set(opts.onlyStatuses && opts.onlyStatuses.length ? opts.onlyStatuses : FR_STATUSES);
  const scopeCity = opts.selectedCity && opts.selectedCity !== "All" ? opts.selectedCity : null;
  const scopeRegion = opts.selectedRegion && opts.selectedRegion !== "All" ? opts.selectedRegion : null;
  const scopeCat = opts.selectedCategory && opts.selectedCategory !== "All" ? opts.selectedCategory.toLowerCase() : null;
  const scopeSku = opts.selectedSku && opts.selectedSku !== "All" ? opts.selectedSku : null;

  for (const r of data.rows) {
    const ymd = r[11];
    if (!ymd) continue;
    const inCur = ymd >= curStart && ymd <= curEnd;
    const inLast = ymd >= lastStart && ymd <= lastEnd;
    if (!inCur && !inLast) continue;

    const status = dims.status?.[r[5]] || "";
    if (!statusSet.has(status)) continue;

    const trade = dims.trade?.[r[1]] || "—";
    const region = dims.region?.[r[2]] || "—";
    const city = dims.city?.[r[3]] || "—";
    const cat = dims.category?.[r[4]] || "";
    if (scopeTrade && trade !== scopeTrade) continue;
    if (onlyChannels && !onlyChannels.has(trade)) continue;
    if (scopeCity && city !== scopeCity) continue;
    if (scopeRegion && region !== scopeRegion) continue;
    if (scopeCat && cat.toLowerCase() !== scopeCat) continue;
    if (scopeSku && (dims.sku?.[r[6]] || "") !== scopeSku) continue;

    const po = r[poIdx] || 0;
    const grn = r[grnIdx] || 0;
    if (po <= 0 && grn <= 0) continue;

    const colKey = colDim === "category" ? cat || "—" : trade;

    let key: string;
    let label: string;
    if (breakdown === "sku") {
      const g = mmdGroup(dims.sku?.[r[6]] || "");
      const id = resolveSkuIdentity(g.name, g.code);
      key = id.key;
      label = id.label;
    } else if (breakdown === "city") {
      key = city;
      label = city;
    } else if (breakdown === "region") {
      key = region;
      label = region;
    } else {
      // day: group by day-of-month so current day-d compares with last month day-d
      const d = ymd % 100;
      key = String(d).padStart(2, "0");
      label = `Day ${d}`;
    }

    let chMap = rowMap.get(key);
    if (!chMap) {
      chMap = new Map();
      rowMap.set(key, chMap);
      rowLabel.set(key, label);
    } else if (breakdown === "sku") {
      // keep the tidiest label if several names share a key
      const prev = rowLabel.get(key)!;
      if (label && label.length < prev.length) rowLabel.set(key, label);
    }
    let acc = chMap.get(colKey);
    if (!acc) {
      acc = zero();
      chMap.set(colKey, acc);
    }
    if (inCur) {
      acc.curPo += po;
      acc.curGrn += grn;
      colTotals.set(colKey, (colTotals.get(colKey) || 0) + po);
    } else {
      acc.lastPo += po;
      acc.lastGrn += grn;
    }
  }

  if (rowMap.size === 0) return null;

  // Columns ordered by current PO volume (busiest first).
  const columns = [...colTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([t]) => t)
    .filter((t) => t !== "—");
  // Make sure a column that only had last-month POs still shows.
  for (const chMap of rowMap.values()) for (const t of chMap.keys()) if (t !== "—" && !columns.includes(t)) columns.push(t);

  // In "fillrate" mode a cell is "below" if the fill rate is under 90%.
  const isBelow = (c: FrCell) => (metric === "fillrate" ? c.state === "value" && (c.curFr ?? 1) < 0.9 : c.state === "down" || c.state === "gone");
  const buildRow = (label: string, chMap: Map<string, Acc>): FrRow => {
    const cells = columns.map((ch) => {
      const a = chMap.get(ch) || zero();
      return makeCell(a.curPo, a.curGrn, a.lastPo, a.lastGrn, metric);
    });
    let curPo = 0,
      curGrn = 0,
      lastPo = 0,
      lastGrn = 0;
    for (const a of chMap.values()) {
      curPo += a.curPo;
      curGrn += a.curGrn;
      lastPo += a.lastPo;
      lastGrn += a.lastGrn;
    }
    const overall = makeCell(curPo, curGrn, lastPo, lastGrn, metric);
    const belowCount = cells.filter(isBelow).length;
    const activeCount = cells.filter((c) => c.state !== "empty").length;
    // Lead with the worst (biggest drop, or lowest fill rate); no-data rows fall last.
    const score =
      overall.deltaPts !== null ? overall.deltaPts : overall.state === "new" ? 1000 : overall.state === "gone" ? 2000 : 3000;
    return { label, cells, overall, score, belowCount, activeCount };
  };

  const rows: FrRow[] = [];
  for (const [key, chMap] of rowMap) {
    const row = buildRow(rowLabel.get(key)!, chMap);
    if (row.overall.state === "empty") continue; // no data either period
    rows.push(row);
  }

  // Day view reads best chronologically; others worst-first like the sample board.
  if (breakdown === "day") rows.sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  else rows.sort((a, b) => a.score - b.score);

  // Total row across everything.
  const totalMap = new Map<string, Acc>();
  for (const chMap of rowMap.values())
    for (const [ch, a] of chMap) {
      let t = totalMap.get(ch);
      if (!t) totalMap.set(ch, (t = zero()));
      t.curPo += a.curPo;
      t.curGrn += a.curGrn;
      t.lastPo += a.lastPo;
      t.lastGrn += a.lastGrn;
    }
  const totalRow = buildRow("ALL", totalMap);

  const rowsBelow = rows.filter((r) => isBelow(r.overall)).length;

  const channelLabel = scopeTrade || (onlyChannels ? opts.onlyChannels!.join(" + ") : null);
  const scopeBits = [channelLabel, scopeRegion, scopeCity, scopeCat ? opts.selectedCategory : null, scopeSku].filter(Boolean);
  const scopeLabel = scopeBits.length ? scopeBits.join(" · ") : "All channels · Pan-India";

  return {
    basis,
    breakdown,
    colDim,
    metric,
    columns,
    rows,
    totalRow,
    periods,
    summary: { belowCount: totalRow.belowCount, totalCount: columns.length, rowsBelow },
    scopeLabel,
  };
}

/** Formats a cell for display. delta: "+4.2"/"-6.5"/"NEW"/"—". fillrate: "97.6%". Empty (no orders) shows an underscore placeholder. */
export function frCellText(c: FrCell): string {
  if (c.state === "empty") return "_";
  if (c.metric === "fillrate") return c.curFr === null ? "" : `${(c.curFr * 100).toFixed(1)}%`;
  if (c.state === "new") return "NEW";
  if (c.state === "gone") return "—";
  if (c.deltaPts === null) return "";
  const v = c.deltaPts;
  return (v > 0 ? "+" : "") + v.toFixed(1);
}
