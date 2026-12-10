/* ============================================================
   Connected (cascading) filters, shared by every dashboard page.

   Each filter lists only the values that still have rows once all the
   OTHER filters are applied: pick Category = Paneer and the SKU list holds
   only Paneer SKUs; pick Trade = Blinkit and the City list holds only
   Blinkit cities. A filter's own picks don't shrink its own list (so more
   values can still be ticked), and values already ticked always stay
   listed so they can be unticked.

   Rows use the dataset layout from dataset.ts:
   [month, trade, region, city, category, status, sku, poQty, poVal,
    grnQty, grnVal, dateYMD, poId, expiryYMD]
   ============================================================ */

import { mmdGroup } from "./mmd-mapping";
import { OWN_STATUS_TRADES } from "./po-status";

export type FacetDim = "month" | "trade" | "region" | "city" | "category" | "status" | "sku";

const COL: Record<FacetDim, number> = {
  month: 0, trade: 1, region: 2, city: 3, category: 4, status: 5, sku: 6,
};
const DIMS = Object.keys(COL) as FacetDim[];

// Any page's dataset shape: { dims: { month: [...], ... }, rows: [[...], ...] }
type DatasetLike = { dims?: unknown; rows?: unknown };

/** Per dimension: the picked values (list or set), or one value where "All" / "" means no filter. */
export type FacetSelection = Partial<
  Record<FacetDim, readonly string[] | ReadonlySet<string> | string | null | undefined>
>;

const NO_FILTER = new Set(["", "all", "All", "ALL"]);

/**
 * PO statuses the PO Status filter always offers for Swiggy / Zepto, even when no line has them
 * in the current view (Swiggy has no GRN_DONE lines at all; Zepto's are only in some months):
 * the core statuses plus the two outcomes of the D-2 rule (expiry <= today - 2 -> EXPIRED,
 * later -> OPEN). Picking one with no matching POs simply shows 0 POs.
 */
export const ALWAYS_LISTED_STATUSES = ["COMPLETED", "GRN_DONE", "EXPIRED", "OPEN"] as const;
const ALWAYS_STATUS = new Set<string>(ALWAYS_LISTED_STATUSES);

function toSet(v: FacetSelection[FacetDim]): ReadonlySet<string> | null {
  if (v === null || v === undefined) return null;
  if (typeof v === "string") return NO_FILTER.has(v) ? null : new Set([v]);
  const s = v instanceof Set ? (v as ReadonlySet<string>) : new Set(v as readonly string[]);
  return s.size ? s : null;
}

/**
 * The values each filter should list. `sel` holds the page's picks per dimension;
 * `rowFilter` holds the page's other filters (date range, urgency...), which narrow every list.
 * Lists keep the dataset's own order.
 */
export function facetOptions(
  d: DatasetLike | null | undefined,
  sel: FacetSelection,
  rowFilter?: (r: number[]) => boolean
): Record<FacetDim, string[]> {
  const out = {} as Record<FacetDim, string[]>;
  if (!d || !d.dims || !Array.isArray(d.rows)) {
    DIMS.forEach((k) => (out[k] = []));
    return out;
  }
  const dims = d.dims as Partial<Record<string, string[]>>;
  const rows = d.rows as number[][];

  const active: FacetDim[] = [];
  const allowed = {} as Record<FacetDim, Uint8Array>;
  const picked = {} as Record<FacetDim, ReadonlySet<string> | null>;
  const seen = {} as Record<FacetDim, Uint8Array>;
  for (const k of DIMS) {
    const names = dims[k] || [];
    seen[k] = new Uint8Array(names.length);
    picked[k] = toSet(sel[k]);
    if (!picked[k]) continue;
    const a = new Uint8Array(names.length);
    names.forEach((n, i) => {
      if (picked[k]!.has(n)) a[i] = 1;
    });
    allowed[k] = a;
    active.push(k);
  }

  for (const r of rows) {
    if (rowFilter && !rowFilter(r)) continue;
    // Which of the picked filters does this row miss? Rows missing none count for every list;
    // rows missing exactly one count for that one list (it is the only thing hiding them).
    let misses = 0;
    let missed: FacetDim | null = null;
    for (const k of active) {
      if (!allowed[k][r[COL[k]]]) {
        misses++;
        missed = k;
        if (misses > 1) break;
      }
    }
    if (misses === 0) {
      for (const k of DIMS) seen[k][r[COL[k]]] = 1;
    } else if (misses === 1) {
      seen[missed!][r[COL[missed!]]] = 1;
    }
  }

  // The core statuses are always offered, except when only trades with their own status names
  // (Blinkit) are picked: their list holds just their own names
  const tradePick = picked.trade;
  const alwaysStatus = !(tradePick && Array.from(tradePick).every((t) => OWN_STATUS_TRADES.has(t)));
  for (const k of DIMS) {
    const names = dims[k] || [];
    const p = picked[k];
    out[k] = names.filter(
      (n, i) => seen[k][i] === 1 || (!!p && p.has(n)) || (k === "status" && alwaysStatus && ALWAYS_STATUS.has(n))
    );
  }
  return out;
}

/** Row test for every pick in `sel`: the rows the page itself keeps on these filters. */
export function selectionFilter(d: DatasetLike | null | undefined, sel: FacetSelection): (r: number[]) => boolean {
  const dims = ((d && d.dims) || {}) as Partial<Record<string, string[]>>;
  const checks: [number, Uint8Array][] = [];
  for (const k of DIMS) {
    const p = toSet(sel[k]);
    if (!p) continue;
    const names = dims[k] || [];
    const a = new Uint8Array(names.length);
    names.forEach((n, i) => {
      if (p.has(n)) a[i] = 1;
    });
    checks.push([COL[k], a]);
  }
  return (r) => checks.every(([c, a]) => a[r[c]] === 1);
}

/** Keeps a page's own (e.g. sorted) list of values, minus the ones the other filters rule out. */
export function onlyAvailable<T extends string | { key: string }>(list: readonly T[], available: readonly string[]): T[] {
  const ok = new Set(available);
  return list.filter((v) => ok.has(typeof v === "string" ? v : v.key));
}

export type SkuOption = { key: string; label: string; subLabel?: string; code?: string };

/**
 * A SKU filter entry, mapped like the Daily PO page: MMD SKU name as the label, MMD Item Code as
 * the badge and the trade's own SKU name underneath (unmapped SKUs show their own name).
 */
export function skuOption(rawSku: string): SkuOption {
  const g = mmdGroup(rawSku);
  return {
    key: rawSku,
    label: g.name || rawSku,
    subLabel: g.name && g.name !== rawSku ? rawSku : undefined,
    code: g.code || undefined,
  };
}

/** "YYYY-MM-DD" -> 20261207 (0 when empty), for date-range row filters. */
export const ymdOf = (s: string | null | undefined): number => (s ? +String(s).replace(/-/g, "").slice(0, 8) : 0);

/**
 * Row filter for a PO-date range given as "YYYY-MM-DD" strings (either end may be empty).
 * keepUndated: rows without a PO date pass (as most pages' own date filters do).
 */
export function dateRangeFilter(
  from?: string | null,
  to?: string | null,
  keepUndated = false
): ((r: number[]) => boolean) | undefined {
  const a = ymdOf(from);
  const b = ymdOf(to);
  if (!a && !b) return undefined;
  return (r) => {
    const dt = r[11] || 0;
    if (!dt) return keepUndated;
    return (!a || dt >= a) && (!b || dt <= b);
  };
}
