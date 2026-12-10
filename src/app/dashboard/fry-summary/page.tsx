"use client";
import { fmtIN } from "@/lib/format";
import { loadDataset } from "@/lib/use-dataset";
import { FilterOptionLabel, optionMatches, type FilterOption } from "../filter-option-label";
import { facetOptions, skuOption, dateRangeFilter } from "@/lib/filter-cascade";

import { useEffect, useMemo, useState } from "react";
import UploadButton from "../upload-button";
import SyncStatus from "../sync-status";
import { mmdGroup } from "@/lib/mmd-mapping";
import { lookupDepoByCity } from "@/lib/depo-mapping";
import { matchSkuIcon } from "@/lib/sku-icon";
import SkuImagePopup from "../sku-image-popup";

/*
  Row:
  [month, trade, region, city, category, status, sku,
   poQty, poVal, grnQty, grnVal, dateYYYYMMDD, poId]
*/

type Data = {
  meta: any;
  dims: Record<string, string[]>;
  rows: number[][];
};

const L = (n: number, d = 1) =>
  fmtIN(n, 0, d);

const L2 = (n: number) =>
  fmtIN(n, 2, 2);

const frPill = (fr: number) =>
  "px-1.5 py-0.5 rounded-md text-[11px] font-bold inline-block min-w-[36px] text-center " +
  (fr >= 90
    ? "bg-emerald-100 text-emerald-800 border border-emerald-200"
    : fr >= 75
      ? "bg-amber-100 text-amber-800 border border-amber-200"
      : "bg-rose-100 text-rose-800 border border-rose-200");

const DATE_PRESETS = [
  { label: "7D", days: 7 },
  { label: "30D", days: 30 },
  { label: "MTD", days: 0 },
  { label: "All", days: -1 },
];

const dateToYmd = (s: string) => (s ? +s.replaceAll("-", "") : 0);

const TABLES = [
  {
    key: "city",
    rowIdx: 3,
    title: "City-wise Fill Rate",
    nameCol: "City",
  },
  {
    key: "sku",
    rowIdx: 6,
    title: "SKU-wise Fill Rate",
    nameCol: "SKU",
  },
  {
    key: "trade",
    rowIdx: 1,
    title: "Trade-wise Fill Rate",
    nameCol: "TRADE",
  },
  {
    key: "region",
    rowIdx: 2,
    title: "Region-wise Fill Rate",
    nameCol: "Region",
  },
  {
    key: "category",
    rowIdx: 4,
    title: "Category-wise Fill Rate",
    nameCol: "Category",
  },
  {
    key: "depo",
    rowIdx: 3,
    title: "Depo-wise Fill Rate",
    nameCol: "City",
  },
] as const;

type TableKey = (typeof TABLES)[number]["key"];

type ClickSel = {
  city: number | null;
  region: number | null;
  trade: number | null;
  sku: string | null;
  category: number | null;
  depo: number | null;
};

type SortCol =
  | "name"
  | "mmdCode"
  | "mmdName"
  | "delLocation"
  | "poCount"
  | "poQty"
  | "poVal"
  | "grnQty"
  | "grnVal"
  | "gapQty"
  | "gap"
  | "fr";

type SortState = {
  col: SortCol;
  dir: 1 | -1;
};

const DEFAULT_SORT: Record<TableKey, SortState> = {
  city: { col: "poVal", dir: -1 },
  sku: { col: "poVal", dir: -1 },
  trade: { col: "poVal", dir: -1 },
  region: { col: "poVal", dir: -1 },
  category: { col: "poVal", dir: -1 },
  depo: { col: "poVal", dir: -1 },
};

/*
 * IMPORTANT:
 *
 * STATUS is intentionally included here.
 *
 * The actual values come from:
 *
 *     d.dims.status
 *
 * which must be populated from the Google Sheet PO Status column
 * by dataset.ts.
 *
 * Do NOT hardcode:
 *     Expired
 *     Fully Supplied
 *     Other
 *
 * here.
 */
const FILTER_DIMS = [
  "month",
  "trade",
  "region",
  "city",
  "category",
  "status",
  "sku",
] as const;

export default function FrySummaryPage() {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");

  /*
   * Multi-select filters.
   *
   * status is included and uses d.dims.status directly.
   */
  const [sel, setSel] = useState<Record<string, number[]>>(
    Object.fromEntries(FILTER_DIMS.map((k) => [k, []]))
  );

  const [openF, setOpenF] = useState<string | null>(null);
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [activePreset, setActivePreset] = useState<string | null>("All");

  const toggleSel = (dim: string, i: number) =>
    setSel((p) => ({
      ...p,
      [dim]: p[dim].includes(i)
        ? p[dim].filter((x) => x !== i)
        : [...p[dim], i],
    }));

  const setAll = (dim: string, idxs: number[]) =>
    setSel((p) => ({
      ...p,
      [dim]: idxs,
    }));

  const [click, setClick] = useState<ClickSel>({
    city: null,
    region: null,
    sku: null,
    trade: null,
    category: null,
    depo: null,
  });

  const [skuPopup, setSkuPopup] = useState<{
    icon: string | null;
    name: string;
    stats: {
      label: string;
      value: string;
      cls?: string;
    }[];
  } | null>(null);

  const [expanded, setExpanded] = useState<Record<TableKey, boolean>>({
    city: false,
    sku: false,
    trade: false,
    region: false,
    category: false,
    depo: false,
  });

  const toggleExpanded = (key: TableKey) =>
    setExpanded((e) => ({
      ...e,
      [key]: !e[key],
    }));


  // 0 means Auto-Fit to card container width (no horizontal scrolling by default!)
  const [tableMinW, setTableMinW] = useState<Record<TableKey, number>>({
    city: 0,
    sku: 0,
    trade: 0,
    region: 0,
    category: 0,
    depo: 0,
  });

  const [fullWidthCards, setFullWidthCards] = useState<Record<TableKey, boolean>>({
    city: false,
    sku: false,
    trade: false,
    region: false,
    category: false,
    depo: true, // Depo has 11 columns, default to full width so all columns show cleanly!
  });

  const [layoutMode, setLayoutMode] = useState<"grid" | "stacked">("grid");

  const toggleCardWidth = (key: TableKey) =>
    setFullWidthCards((s) => ({
      ...s,
      [key]: !s[key],
    }));

  const TABLE_W_STEP = 60;
  const TABLE_W_MIN = 450;
  const TABLE_W_MAX = 2000;

  const adjustWidth = (key: TableKey, delta: number) =>
    setTableMinW((w) => {
      const cur = w[key];
      if (cur === 0) {
        return { ...w, [key]: delta > 0 ? 640 : 0 };
      }
      const next = cur + delta;
      if (next < TABLE_W_MIN) {
        return { ...w, [key]: 0 }; // snap back to Auto Fit
      }
      return {
        ...w,
        [key]: Math.min(TABLE_W_MAX, next),
      };
    });

  const [depoPlatform, setDepoPlatform] = useState<number | null>(null);

  useEffect(() => {
    if (!d || depoPlatform !== null) return;

    const zeptoIdx = d.dims.trade.findIndex(
      (t) => t.toLowerCase() === "zepto"
    );

    setDepoPlatform(zeptoIdx !== -1 ? zeptoIdx : 0);
  }, [d, depoPlatform]);

  const [sortState, setSortState] =
    useState<Record<TableKey, SortState>>(DEFAULT_SORT);

  function toggleSort(key: TableKey, col: SortCol) {
    setSortState((s) => {
      const cur = s[key];

      const dir: 1 | -1 =
        cur.col === col
          ? cur.dir === 1
            ? -1
            : 1
          : col === "name" ||
            col === "mmdCode" ||
            col === "mmdName" ||
            col === "delLocation"
            ? 1
            : -1;

      return {
        ...s,
        [key]: {
          col,
          dir,
        },
      };
    });
  }

  const POLL_MS = 30_000;
  /*
   * Load dashboard data with polling.
   */
  const loadData = () => {
    loadDataset()
      .then((data) => {
        setD(data);
        setErr("");
      })
      .catch((e) => setErr(String(e.message || e)));
  };

  useEffect(() => {
    loadData();
    const id = setInterval(loadData, POLL_MS);
    return () => clearInterval(id);
  }, []);

  function applyPreset(days: number) {
    if (!d) return;

    const max = d.meta.date_max as string;

    if (days === -1) {
      setFFrom("");
      setFTo("");
      setActivePreset("All");
      return;
    }

    if (days === 0) {
      setFFrom(max.slice(0, 7) + "-01");
      setFTo(max);
      setActivePreset("MTD");
      return;
    }

    const dt = new Date(max + "T00:00:00Z");

    dt.setUTCDate(dt.getUTCDate() - (days - 1));

    setFFrom(dt.toISOString().slice(0, 10));
    setFTo(max);
    setActivePreset(days === 7 ? "7D" : "30D");
  }

  function resetFilters() {
    setSel(
      Object.fromEntries(FILTER_DIMS.map((k) => [k, []]))
    );

    setFFrom("");
    setFTo("");
    setActivePreset("All");
    setOpenF(null);
  }

  /*
   * Apply dropdown filters.
   *
   * STATUS filtering happens here using:
   *
   *     r[5]
   *
   * because row index 5 is PO Status.
   */
  const baseRows = useMemo(() => {
    if (!d) return [];

    const from = dateToYmd(fFrom);
    const to = dateToYmd(fTo);

    const S: Record<string, Set<number>> =
      Object.fromEntries(
        Object.entries(sel).map(([k, v]) => [
          k,
          new Set(v),
        ])
      );

    const pass = (
      set: Set<number>,
      v: number
    ) => set.size === 0 || set.has(v);

    return d.rows.filter(
      (r) =>
        pass(S.month, r[0]) &&
        pass(S.trade, r[1]) &&
        pass(S.region, r[2]) &&
        pass(S.city, r[3]) &&
        pass(S.category, r[4]) &&
        pass(S.status, r[5]) &&
        pass(S.sku, r[6]) &&
        (!from || r[11] === 0 || r[11] >= from) &&
        (!to || r[11] === 0 || r[11] <= to)
    );
  }, [d, sel, fFrom, fTo]);

  // Connected filters: each list holds only the values left by the other filters
  // (Category = Paneer -> only Paneer SKUs). Selections hold indexes; the lists work on names.
  const facetIdx = useMemo(() => {
    const out: Record<string, Set<number>> = {};
    if (!d) return out;
    const dims = d.dims as unknown as Record<string, string[]>;
    const names: Record<string, string[]> = {};
    for (const k of FILTER_DIMS) names[k] = (sel[k] || []).map((i) => dims[k]?.[i]).filter((n) => n !== undefined);
    const f = facetOptions(d, names, dateRangeFilter(fFrom, fTo, true));
    for (const k of FILTER_DIMS) {
      const ok = new Set(f[k]);
      out[k] = new Set((dims[k] || []).map((n, i) => (ok.has(n) ? i : -1)).filter((i) => i >= 0));
    }
    return out;
  }, [d, sel, fFrom, fTo]);

  const skuGroupKey = useMemo(
    () =>
      d
        ? d.dims.sku.map((s) => mmdGroup(s).key)
        : [],
    [d]
  );

  const skuGroupName = useMemo(
    () =>
      d
        ? d.dims.sku.map((s) => mmdGroup(s).name)
        : [],
    [d]
  );

  const skuGroupCode = useMemo(
    () =>
      d
        ? d.dims.sku.map((s) => mmdGroup(s).code)
        : [],
    [d]
  );

  function crossRows(exceptKey: TableKey) {
    return baseRows.filter(
      (r) =>
        (exceptKey === "city" ||
          click.city === null ||
          r[3] === click.city) &&
        (exceptKey === "region" ||
          click.region === null ||
          r[2] === click.region) &&
        (exceptKey === "sku" ||
          click.sku === null ||
          skuGroupKey[r[6]] === click.sku) &&
        (exceptKey === "trade" ||
          click.trade === null ||
          r[1] === click.trade) &&
        (exceptKey === "category" ||
          click.category === null ||
          r[4] === click.category) &&
        (exceptKey === "depo" ||
          click.depo === null ||
          r[3] === click.depo)
    );
  }

  const allCrossRows = useMemo(
    () =>
      baseRows.filter(
        (r) =>
          (click.city === null ||
            r[3] === click.city) &&
          (click.region === null ||
            r[2] === click.region) &&
          (click.sku === null ||
            skuGroupKey[r[6]] === click.sku) &&
          (click.trade === null ||
            r[1] === click.trade) &&
          (click.category === null ||
            r[4] === click.category) &&
          (click.depo === null ||
            r[3] === click.depo)
      ),
    [baseRows, click, skuGroupKey]
  );

  function toggleClick(
    key: TableKey,
    idx: number | string
  ) {
    setClick(
      (c) =>
        ({
          ...c,
          [key]: c[key] === idx ? null : idx,
        }) as ClickSel
    );
  }

  const tables = useMemo(() => {
    if (!d) return null;

    return TABLES.map((t) => {
      let rows = crossRows(t.key);

      if (
        t.key === "depo" &&
        depoPlatform !== null
      ) {
        rows = rows.filter(
          (r) => r[1] === depoPlatform
        );
      }

      const names =
        t.key === "depo"
          ? d.dims.city
          : d.dims[t.key];

      type A = {
        name: string;
        idx: number | string;
        mmdCode: string;
        mmdName: string;
        delLocation: string;
        poQty: number;
        poVal: number;
        grnQty: number;
        grnVal: number;
        pos: Set<number>;
      };

      const bag = new Map<number | string, A>();

      for (const r of rows) {
        const i: number | string =
          t.key === "sku"
            ? skuGroupKey[r[t.rowIdx]]
            : r[t.rowIdx];

        let a = bag.get(i);

        if (!a) {
          const name =
            t.key === "sku"
              ? skuGroupName[r[t.rowIdx]]
              : names[r[t.rowIdx]];

          let code =
            t.key === "sku"
              ? skuGroupCode[r[t.rowIdx]]
              : "";

          let mmdName = name;
          let delLocation = "";

          if (t.key === "depo") {
            const dep = lookupDepoByCity(name);

            code = dep?.depo || "—";
            mmdName = dep?.state || "—";
            delLocation =
              dep?.delLocation || "—";
          }

          a = {
            name,
            idx: i,
            mmdCode: code,
            mmdName,
            delLocation,
            poQty: 0,
            poVal: 0,
            grnQty: 0,
            grnVal: 0,
            pos: new Set(),
          };

          bag.set(i, a);
        }

        a.poQty += r[7];
        a.poVal += r[8];
        a.grnQty += r[9];
        a.grnVal += r[10];
        a.pos.add(r[12]);
      }

      const agg = Array.from(bag.values())
        .map((a) => ({
          name: a.name,
          idx: a.idx,
          mmdCode: a.mmdCode,
          mmdName: a.mmdName,
          delLocation: a.delLocation,
          poCount: a.pos.size,
          poQty: a.poQty,
          poVal: a.poVal,
          grnQty: a.grnQty,
          grnVal: a.grnVal,
          gapQty: a.poQty - a.grnQty,
          gap: a.poVal - a.grnVal,
          fr: a.poQty
            ? (a.grnQty / a.poQty) * 100
            : 0,
        }));

      const ss = sortState[t.key];

      agg.sort((x, y) => {
        const xv = x[ss.col];
        const yv = y[ss.col];

        return typeof xv === "string"
          ? xv.localeCompare(yv as string) *
          ss.dir
          : ((xv as number) -
            (yv as number)) *
          ss.dir;
      });

      const tot = agg.reduce(
        (acc, a) => ({
          poCount:
            acc.poCount + a.poCount,
          poQty:
            acc.poQty + a.poQty,
          poVal:
            acc.poVal + a.poVal,
          grnQty:
            acc.grnQty + a.grnQty,
          grnVal:
            acc.grnVal + a.grnVal,
          gapQty:
            acc.gapQty + a.gapQty,
          gap:
            acc.gap + a.gap,
        }),
        {
          poCount: 0,
          poQty: 0,
          poVal: 0,
          grnQty: 0,
          grnVal: 0,
          gapQty: 0,
          gap: 0,
        }
      );

      return {
        ...t,
        rows: agg,
        total: {
          ...tot,
          fr: tot.poQty
            ? (tot.grnQty / tot.poQty) * 100
            : 0,
        },
      };
    });
  }, [
    d,
    baseRows,
    click,
    skuGroupKey,
    skuGroupName,
    skuGroupCode,
    sortState,
    depoPlatform,
  ]);

  if (err) {
    return (
      <div className="p-8 text-sm text-red-600">
        Could not load data: {err}
      </div>
    );
  }

  if (!d || !tables) {
    return (
      <div className="p-8 text-sm text-slate-500">
        Loading FR % summary…
      </div>
    );
  }

  const activeChips = tables
    .filter((t) => click[t.key] !== null)
    .map((t) => {
      const row = t.rows.find(
        (r) => r.idx === click[t.key]
      );

      return {
        key: t.key,
        label: t.nameCol,
        value: row
          ? row.name
          : String(click[t.key]),
      };
    });

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-7xl">
      <div className="flex items-end justify-between flex-wrap gap-3">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl font-bold text-slate-900">
              FR Summary
            </h1>

            <SyncStatus />
          </div>

          <div className="text-xs text-slate-500 mt-1">
            State / SKU / Trade fill-rate summary ·
            values in ₹ Lakh ·{" "}
            {L(allCrossRows.length, 0)} lines in selection
          </div>
        </div>

        <div className="flex items-center gap-2">
          <UploadButton variant="light" />
        </div>
      </div>

      {/* FILTER BAR */}
      <div className="mt-4 bg-white border border-slate-200 rounded-xl p-3.5 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">

          {/* DATE RANGE */}
          <div className="text-xs w-full sm:w-auto">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-700">
                PO DATE RANGE
              </span>
              {(fFrom || fTo) && (
                <span className="text-[10px] font-black text-indigo-700 bg-indigo-50 border border-indigo-200 px-1.5 py-0.2 rounded">
                  {fFrom || d.meta.date_min} → {fTo || d.meta.date_max}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={fFrom}
                onChange={(e) => {
                  setFFrom(e.target.value);
                  setActivePreset(null);
                }}
                min={d.meta.date_min}
                max={d.meta.date_max}
                style={{ color: "#0f172a" }}
                className="flex-1 min-w-[130px] sm:flex-none border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900 bg-white [color-scheme:light] shadow-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 transition"
              />

              <span className="text-slate-500 font-bold shrink-0">
                →
              </span>

              <input
                type="date"
                value={fTo}
                onChange={(e) => {
                  setFTo(e.target.value);
                  setActivePreset(null);
                }}
                min={d.meta.date_min}
                max={d.meta.date_max}
                style={{ color: "#0f172a" }}
                className="flex-1 min-w-[130px] sm:flex-none border border-slate-300 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900 bg-white [color-scheme:light] shadow-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-600 transition"
              />

              {(fFrom || fTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setFFrom("");
                    setFTo("");
                    setActivePreset("All");
                  }}
                  className="px-1.5 py-1 text-xs font-bold text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition cursor-pointer"
                  title="Clear date filter"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* DATE PRESETS */}
          <div className="flex gap-1 sm:pb-0.5">
            {DATE_PRESETS.map((p) => {
              const isSelected = activePreset === p.label;
              return (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyPreset(p.days)}
                  className={`flex-1 sm:flex-none px-2.5 py-1.5 rounded-lg border text-xs sm:text-[11px] font-bold transition-all cursor-pointer ${isSelected
                      ? "bg-indigo-600 text-white border-indigo-600 shadow-sm"
                      : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-3 w-full sm:contents">

            <MultiSel
              label="MONTH"
              opts={d.dims.month}
              only={facetIdx.month}
              selected={sel.month}
              open={openF === "month"}
              onOpen={() =>
                setOpenF(
                  openF === "month"
                    ? null
                    : "month"
                )
              }
              onToggle={(i: number) =>
                toggleSel("month", i)
              }
              onAll={() =>
                setAll(
                  "month",
                  d.dims.month.map(
                    (_, i) => i
                  )
                )
              }
              onClear={() =>
                setAll("month", [])
              }
            />

            <MultiSel
              label="TRADE"
              opts={d.dims.trade}
              only={facetIdx.trade}
              selected={sel.trade}
              open={openF === "trade"}
              onOpen={() =>
                setOpenF(
                  openF === "trade"
                    ? null
                    : "trade"
                )
              }
              onToggle={(i: number) =>
                toggleSel("trade", i)
              }
              onAll={() =>
                setAll(
                  "trade",
                  d.dims.trade.map(
                    (_, i) => i
                  )
                )
              }
              onClear={() =>
                setAll("trade", [])
              }
            />

            <MultiSel
              label="STATE (REGION)"
              opts={d.dims.region}
              only={facetIdx.region}
              selected={sel.region}
              open={openF === "region"}
              onOpen={() =>
                setOpenF(
                  openF === "region"
                    ? null
                    : "region"
                )
              }
              onToggle={(i: number) =>
                toggleSel("region", i)
              }
              onAll={() =>
                setAll(
                  "region",
                  d.dims.region.map(
                    (_, i) => i
                  )
                )
              }
              onClear={() =>
                setAll("region", [])
              }
            />

            <MultiSel
              label="CITY"
              opts={d.dims.city}
              only={facetIdx.city}
              selected={sel.city}
              open={openF === "city"}
              onOpen={() =>
                setOpenF(
                  openF === "city"
                    ? null
                    : "city"
                )
              }
              onToggle={(i: number) =>
                toggleSel("city", i)
              }
              onAll={() =>
                setAll(
                  "city",
                  d.dims.city.map(
                    (_, i) => i
                  )
                )
              }
              onClear={() =>
                setAll("city", [])
              }
            />

            <MultiSel
              label="CATEGORY"
              opts={d.dims.category}
              only={facetIdx.category}
              selected={sel.category}
              open={openF === "category"}
              onOpen={() =>
                setOpenF(
                  openF === "category"
                    ? null
                    : "category"
                )
              }
              onToggle={(i: number) =>
                toggleSel("category", i)
              }
              onAll={() =>
                setAll(
                  "category",
                  d.dims.category.map(
                    (_, i) => i
                  )
                )
              }
              onClear={() =>
                setAll("category", [])
              }
            />

            {/* =====================================================
                STATUS FILTER
                =====================================================

                IMPORTANT:
                This uses the actual Google Sheet status dimension.

                Example values:

                ASN_CREATED
                CANCELLED
                COMPLETED
                EXPIRED
                GRN_DONE
                PENDING_ACKNOWLEDGEMENT
                PENDING_GRN

                No conversion to:
                Fully Supplied
                Partially Supplied
                Other
            */}
            <MultiSel
              label="STATUS"
              opts={d.dims.status}
              only={facetIdx.status}
              selected={sel.status}
              open={openF === "status"}
              onOpen={() =>
                setOpenF(
                  openF === "status"
                    ? null
                    : "status"
                )
              }
              onToggle={(i: number) =>
                toggleSel("status", i)
              }
              onAll={() =>
                setAll(
                  "status",
                  d.dims.status.map(
                    (_, i) => i
                  )
                )
              }
              onClear={() =>
                setAll("status", [])
              }
            />

            <MultiSel
              label="SKU"
              opts={d.dims.sku}
              only={facetIdx.sku}
              fmt={skuOption}
              selected={sel.sku}
              open={openF === "sku"}
              onOpen={() =>
                setOpenF(
                  openF === "sku"
                    ? null
                    : "sku"
                )
              }
              onToggle={(i: number) =>
                toggleSel("sku", i)
              }
              onAll={() =>
                setAll(
                  "sku",
                  d.dims.sku.map(
                    (_, i) => i
                  )
                )
              }
              onClear={() =>
                setAll("sku", [])
              }
            />
          </div>

          <button
            onClick={resetFilters}
            className="w-full sm:w-auto sm:ml-auto px-3 py-2 sm:py-1.5 rounded-lg border border-rose-300 text-rose-600 text-sm sm:text-xs font-semibold hover:bg-rose-50"
          >
            Reset filters
          </button>
        </div>
      </div>

      {openF && (
        <div
          className="fixed inset-0 z-30"
          onClick={() => setOpenF(null)}
        />
      )}

      {/* CROSS FILTER STATUS & GLOBAL LAYOUT SWITCHER */}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-500">
            Tip: click any row to cross-filter other tables · click again to clear.
          </span>

          {activeChips.map((c) => (
            <span
              key={c.key}
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200 text-xs font-semibold text-indigo-700"
            >
              {c.label}: {c.value}

              <button
                onClick={() =>
                  setClick((s) => ({
                    ...s,
                    [c.key]: null,
                  }))
                }
                className="hover:text-indigo-900 cursor-pointer"
              >
                ✕
              </button>
            </span>
          ))}

          {activeChips.length > 0 && (
            <button
              onClick={() =>
                setClick({
                  city: null,
                  region: null,
                  sku: null,
                  trade: null,
                  category: null,
                  depo: null,
                })
              }
              className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
            >
              Clear all cross-filters
            </button>
          )}
        </div>

        {/* Global Layout Switcher */}
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 shrink-0">
          <span className="text-[11px] font-bold text-slate-500 px-1.5">View Layout:</span>
          <button
            type="button"
            onClick={() => setLayoutMode("grid")}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${layoutMode === "grid"
                ? "bg-white text-indigo-700 shadow-xs border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
              }`}
            title="Side-by-side 2-column view with auto-fitted columns"
          >
            <span>⊞</span>
            <span>Side-by-Side (2-Cols)</span>
          </button>
          <button
            type="button"
            onClick={() => setLayoutMode("stacked")}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${layoutMode === "stacked"
                ? "bg-white text-indigo-700 shadow-xs border border-slate-200"
                : "text-slate-600 hover:text-slate-900"
              }`}
            title="Full-width stacked view for maximum column spacing"
          >
            <span>☰</span>
            <span>Full-Width (1-Col)</span>
          </button>
        </div>
      </div>

      {/* TABLES */}
      <div
        className={
          "mt-4 grid gap-5 " +
          (layoutMode === "stacked"
            ? "grid-cols-1"
            : "grid-cols-1 lg:grid-cols-2")
        }
      >
        {tables.map((t, ti) => {
          const isExpanded = expanded[t.key];
          const isCardFull =
            layoutMode === "stacked" ||
            fullWidthCards[t.key] ||
            (t.key === "depo" && layoutMode === "grid" && fullWidthCards[t.key]);

          return (
            <div
              key={t.key}
              className={
                "bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden " +
                (isCardFull && layoutMode !== "stacked"
                  ? "lg:col-span-2"
                  : "")
              }
            >
              <div className="px-3 sm:px-4 py-2.5 border-b border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-bold text-slate-800">
                    {t.title}
                  </h2>

                  <span className="text-[11px] text-slate-400 font-medium">
                    ({L(t.rows.length, 0)}{" "}
                    {t.key === "depo"
                      ? "cities"
                      : t.nameCol.toLowerCase() + "s"})
                  </span>
                </div>

                <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                  {t.key === "depo" && (
                    <select
                      value={depoPlatform ?? ""}
                      onChange={(e) =>
                        setDepoPlatform(
                          +e.target.value
                        )
                      }
                      title="Depo mapping is platform-specific"
                      className="border border-slate-300 rounded-md px-1.5 py-1 text-[11px] font-semibold text-slate-700 bg-white"
                    >
                      {d.dims.trade.map(
                        (tr, i) => (
                          <option
                            key={i}
                            value={i}
                          >
                            {tr}
                          </option>
                        )
                      )}
                    </select>
                  )}

                  {/* Manual width +/- controls */}
                  <span className="inline-flex items-center rounded-md border border-slate-300 overflow-hidden text-[11px] font-semibold">
                    <button
                      type="button"
                      onClick={() => adjustWidth(t.key, -TABLE_W_STEP)}
                      title="Decrease width / Auto-fit"
                      className="px-1.5 py-1 text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                    >
                      −
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setTableMinW((w) => ({
                          ...w,
                          [t.key]: w[t.key] === 0 ? 640 : 0,
                        }))
                      }
                      title="Toggle between Auto-Fit and custom width"
                      className="px-1.5 py-1 border-x border-slate-300 text-slate-700 select-none tabular-nums hover:bg-slate-50 cursor-pointer"
                    >
                      {tableMinW[t.key] === 0
                        ? "Fit"
                        : `${tableMinW[t.key]}px`}
                    </button>
                    <button
                      type="button"
                      onClick={() => adjustWidth(t.key, TABLE_W_STEP)}
                      disabled={tableMinW[t.key] >= TABLE_W_MAX}
                      title="Increase table width"
                      className="px-1.5 py-1 text-slate-600 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
                    >
                      +
                    </button>
                  </span>

                  {/* Card Full-Width Toggle */}
                  {layoutMode !== "stacked" && (
                    <button
                      type="button"
                      onClick={() => toggleCardWidth(t.key)}
                      title={
                        fullWidthCards[t.key]
                          ? "Collapse card to half width (2 columns)"
                          : "Expand card to full width (1 column)"
                      }
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-semibold transition cursor-pointer ${fullWidthCards[t.key]
                          ? "bg-indigo-50 border-indigo-300 text-indigo-700 font-bold"
                          : "border-slate-300 text-slate-600 hover:bg-slate-50"
                        }`}
                    >
                      {fullWidthCards[t.key] ? "⤡ Half" : "⤢ Full"}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() =>
                      toggleExpanded(t.key)
                    }
                    title={
                      isExpanded
                        ? "Collapse to scrollable view"
                        : "Expand to show all rows"
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 text-[11px] font-semibold text-slate-600 hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700 transition cursor-pointer"
                  >
                    {isExpanded
                      ? "Collapse"
                      : "Expand all"}
                  </button>
                </div>
              </div>

              <div
                className={
                  isExpanded
                    ? "overflow-x-auto"
                    : "max-h-[46vh] overflow-y-auto overflow-x-auto"
                }
              >
                <table
                  className="w-full text-xs border-collapse"
                  style={
                    tableMinW[t.key] > 0
                      ? { minWidth: `${tableMinW[t.key]}px` }
                      : undefined
                  }
                >
                  <thead className="sticky top-0 z-10 bg-slate-100 shadow-xs">
                    <tr className="text-left text-[10px] sm:text-[10.5px] text-slate-700 bg-slate-100 border-b border-slate-200">
                      {t.key === "sku" ? (
                        <SortTh
                          edge
                          label="MMD SKU NAME"
                          col="mmdName"
                          sort={sortState[t.key]}
                          onSort={(c) =>
                            toggleSort(
                              t.key,
                              c
                            )
                          }
                          className="min-w-[110px] max-w-[145px]"
                        />
                      ) : t.key === "depo" ? (
                        <>
                          <SortTh
                            edge
                            label="Del Location"
                            col="delLocation"
                            sort={sortState[t.key]}
                            onSort={(c) =>
                              toggleSort(
                                t.key,
                                c
                              )
                            }
                            className="min-w-[85px]"
                          />

                          <SortTh
                            label="City"
                            col="name"
                            sort={sortState[t.key]}
                            onSort={(c) =>
                              toggleSort(
                                t.key,
                                c
                              )
                            }
                            className="min-w-[70px]"
                          />

                          <SortTh
                            label="Depo"
                            col="mmdCode"
                            sort={sortState[t.key]}
                            onSort={(c) =>
                              toggleSort(
                                t.key,
                                c
                              )
                            }
                            className="min-w-[55px]"
                          />

                          <SortTh
                            label="State"
                            col="mmdName"
                            sort={sortState[t.key]}
                            onSort={(c) =>
                              toggleSort(
                                t.key,
                                c
                              )
                            }
                            className="min-w-[70px]"
                          />
                        </>
                      ) : (
                        <SortTh
                          edge
                          label={t.nameCol}
                          col="name"
                          sort={sortState[t.key]}
                          onSort={(c) =>
                            toggleSort(
                              t.key,
                              c
                            )
                          }
                          className="min-w-[85px] max-w-[125px]"
                        />
                      )}

                      <SortTh
                        align="right"
                        label="PO COUNT"
                        col="poCount"
                        sort={sortState[t.key]}
                        onSort={(c) =>
                          toggleSort(t.key, c)
                        }
                      />

                      <SortTh
                        align="right"
                        label="PO QTY"
                        col="poQty"
                        sort={sortState[t.key]}
                        onSort={(c) =>
                          toggleSort(t.key, c)
                        }
                      />

                      <SortTh
                        align="right"
                        label="PO ₹L"
                        col="poVal"
                        sort={sortState[t.key]}
                        onSort={(c) =>
                          toggleSort(t.key, c)
                        }
                      />

                      <SortTh
                        align="right"
                        label="GRN QTY"
                        col="grnQty"
                        sort={sortState[t.key]}
                        onSort={(c) =>
                          toggleSort(t.key, c)
                        }
                      />

                      <SortTh
                        align="right"
                        label="GRN ₹L"
                        col="grnVal"
                        sort={sortState[t.key]}
                        onSort={(c) =>
                          toggleSort(t.key, c)
                        }
                      />

                      <SortTh
                        align="right"
                        label="GAP QTY"
                        col="gapQty"
                        sort={sortState[t.key]}
                        onSort={(c) =>
                          toggleSort(t.key, c)
                        }
                      />

                      <SortTh
                        align="right"
                        label="GAP ₹L"
                        col="gap"
                        sort={sortState[t.key]}
                        onSort={(c) =>
                          toggleSort(t.key, c)
                        }
                      />

                      <SortTh
                        align="right"
                        edge
                        label="FR %"
                        col="fr"
                        sort={sortState[t.key]}
                        onSort={(c) =>
                          toggleSort(t.key, c)
                        }
                      />
                    </tr>

                    <tr className="bg-indigo-50/90 border-b-2 border-indigo-200 text-black font-extrabold text-[11px] sticky top-[28px] z-10">
                      <td className="py-2 px-2 text-black font-black text-left whitespace-nowrap">
                        TOTAL
                      </td>

                      {t.key === "depo" && (
                        <>
                          <td className="py-2 px-1 text-slate-400 font-normal text-left">—</td>
                          <td className="py-2 px-1 text-slate-400 font-normal text-left">—</td>
                          <td className="py-2 px-1 text-slate-400 font-normal text-left">—</td>
                        </>
                      )}

                      <td className="py-2 px-1 sm:px-1.5 text-right font-black text-black tabular-nums whitespace-nowrap">
                        {L(t.total.poCount, 0)}
                      </td>

                      <td className="py-2 px-1 sm:px-1.5 text-right font-black text-black tabular-nums whitespace-nowrap">
                        {L(t.total.poQty, 0)}
                      </td>

                      <td className="py-2 px-1 sm:px-1.5 text-right font-black text-black tabular-nums whitespace-nowrap">
                        {L2(t.total.poVal)}
                      </td>

                      <td className="py-2 px-1 sm:px-1.5 text-right font-black text-black tabular-nums whitespace-nowrap">
                        {L(t.total.grnQty, 0)}
                      </td>

                      <td className="py-2 px-1 sm:px-1.5 text-right font-black text-black tabular-nums whitespace-nowrap">
                        {L2(t.total.grnVal)}
                      </td>

                      <td className="py-2 px-1 sm:px-1.5 text-right font-black text-rose-700 tabular-nums whitespace-nowrap">
                        {L(t.total.gapQty, 0)}
                      </td>

                      <td className="py-2 px-1 sm:px-1.5 text-right font-black text-rose-700 tabular-nums whitespace-nowrap">
                        {L2(t.total.gap)}
                      </td>

                      <td className="py-2 px-2 text-right whitespace-nowrap">
                        <span
                          className={frPill(
                            t.total.fr
                          )}
                        >
                          {L(t.total.fr, 0)}%
                        </span>
                      </td>
                    </tr>
                  </thead>

                  <tbody className="text-black divide-y divide-slate-100">
                    {t.rows.map((r, i) => {
                      const selected =
                        click[t.key] === r.idx;

                      return (
                        <tr
                          key={r.name + i}
                          onClick={() =>
                            toggleClick(
                              t.key,
                              r.idx
                            )
                          }
                          className={
                            "cursor-pointer transition text-black " +
                            (selected
                              ? "bg-indigo-100 hover:bg-indigo-100 font-bold"
                              : i % 2
                                ? "bg-slate-50/70 hover:bg-indigo-50"
                                : "bg-white hover:bg-indigo-50")
                          }
                          title="Click to cross-filter the other tables"
                        >
                          {t.key === "sku" ? (
                            <td className="py-1.5 px-2 font-bold text-black text-left">
                              {(() => {
                                const icon =
                                  matchSkuIcon(
                                    r.mmdName
                                  );

                                return icon ? (
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();

                                        setSkuPopup({
                                          icon,
                                          name: r.mmdName,
                                          stats: [
                                            {
                                              label:
                                                "PO COUNT",
                                              value:
                                                L(
                                                  r.poCount,
                                                  0
                                                ),
                                            },
                                            {
                                              label:
                                                "PO QTY",
                                              value:
                                                L(
                                                  r.poQty,
                                                  0
                                                ),
                                            },
                                            {
                                              label:
                                                "PO ₹L",
                                              value:
                                                L2(
                                                  r.poVal
                                                ),
                                            },
                                            {
                                              label:
                                                "GRN QTY",
                                              value:
                                                L(
                                                  r.grnQty,
                                                  0
                                                ),
                                            },
                                            {
                                              label:
                                                "GRN ₹L",
                                              value:
                                                L2(
                                                  r.grnVal
                                                ),
                                            },
                                            {
                                              label:
                                                "GAP QTY",
                                              value:
                                                L(
                                                  r.gapQty,
                                                  0
                                                ),
                                              cls:
                                                "text-rose-700 font-black",
                                            },
                                            {
                                              label:
                                                "GAP ₹L",
                                              value:
                                                L2(
                                                  r.gap
                                                ),
                                              cls:
                                                "text-rose-700 font-black",
                                            },
                                            {
                                              label:
                                                "FR %",
                                              value:
                                                L(
                                                  r.fr,
                                                  0
                                                ) +
                                                "%",
                                            },
                                          ],
                                        });
                                      }}
                                      className="shrink-0 w-5 h-5 rounded bg-slate-50 border border-slate-200 grid place-items-center overflow-hidden hover:border-indigo-400 hover:ring-2 hover:ring-indigo-100 transition"
                                      title="Click to enlarge"
                                    >
                                      {/* eslint-disable-next-line @next/next/no-img-element */}
                                      <img
                                        src={icon}
                                        alt=""
                                        className="max-w-full max-h-full object-contain"
                                      />
                                    </button>

                                    <span
                                      className="text-black font-bold text-[11px] truncate block max-w-[110px] sm:max-w-[130px] xl:max-w-[170px]"
                                      title={r.mmdName}
                                    >
                                      {r.mmdName}
                                    </span>
                                  </span>
                                ) : (
                                  <span
                                    className="text-black font-bold text-[11px] truncate block max-w-[125px] sm:max-w-[145px] xl:max-w-[190px]"
                                    title={r.mmdName}
                                  >
                                    {r.mmdName}
                                  </span>
                                );
                              })()}
                            </td>
                          ) : t.key === "depo" ? (
                            <>
                              <td
                                className="py-1.5 px-2 font-bold text-black text-left text-[11px] truncate max-w-[100px]"
                                title={r.delLocation}
                              >
                                {r.delLocation}
                              </td>

                              <td
                                className="py-1.5 px-1 font-bold text-black text-left text-[11px] truncate max-w-[80px]"
                                title={r.name}
                              >
                                {r.name}
                              </td>

                              <td className="py-1.5 px-1 font-bold text-black text-left text-[11px] font-mono whitespace-nowrap">
                                {r.mmdCode}
                              </td>

                              <td
                                className="py-1.5 px-1 font-bold text-black text-left text-[11px] truncate max-w-[75px]"
                                title={r.mmdName}
                              >
                                {r.mmdName}
                              </td>
                            </>
                          ) : (
                            <td
                              className="py-1.5 px-2 font-bold text-black text-left text-[11px] truncate max-w-[100px] sm:max-w-[125px]"
                              title={r.name}
                            >
                              {r.name}
                            </td>
                          )}

                          <td className="py-1.5 px-1 sm:px-1.5 text-right font-bold text-black text-[11px] tabular-nums whitespace-nowrap">
                            {L(r.poCount, 0)}
                          </td>

                          <td className="py-1.5 px-1 sm:px-1.5 text-right font-bold text-black text-[11px] tabular-nums whitespace-nowrap">
                            {L(r.poQty, 0)}
                          </td>

                          <td className="py-1.5 px-1 sm:px-1.5 text-right font-bold text-black text-[11px] tabular-nums whitespace-nowrap">
                            {L2(r.poVal)}
                          </td>

                          <td className="py-1.5 px-1 sm:px-1.5 text-right font-bold text-black text-[11px] tabular-nums whitespace-nowrap">
                            {L(r.grnQty, 0)}
                          </td>

                          <td className="py-1.5 px-1 sm:px-1.5 text-right font-bold text-black text-[11px] tabular-nums whitespace-nowrap">
                            {L2(r.grnVal)}
                          </td>

                          <td className="py-1.5 px-1 sm:px-1.5 text-right font-black text-rose-700 text-[11px] tabular-nums whitespace-nowrap">
                            {L(r.gapQty, 0)}
                          </td>

                          <td className="py-1.5 px-1 sm:px-1.5 text-right font-black text-rose-700 text-[11px] tabular-nums whitespace-nowrap">
                            {L2(r.gap)}
                          </td>

                          <td className="py-1.5 px-2 text-right whitespace-nowrap">
                            <span
                              className={frPill(
                                r.fr
                              )}
                            >
                              {L(r.fr, 0)}%
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-3 text-xs text-slate-400">
        Colors:{" "}
        <span className="text-emerald-600 font-semibold">
          green ≥ 90%
        </span>{" "}
        ·{" "}
        <span className="text-amber-600 font-semibold">
          yellow 75–90%
        </span>{" "}
        ·{" "}
        <span className="text-rose-600 font-semibold">
          red &lt; 75%
        </span>
        . "State" uses the Region field from the
        uploaded data. PO Count is the number of
        distinct PO numbers in each row.
      </div>

      {skuPopup && (
        <SkuImagePopup
          icon={skuPopup.icon}
          name={skuPopup.name}
          stats={skuPopup.stats}
          onClose={() => setSkuPopup(null)}
        />
      )}
    </div>
  );
}

/* Sortable table header */
function SortTh({
  label,
  col,
  sort,
  onSort,
  align = "left",
  edge,
  className,
}: {
  label: string;
  col: SortCol;
  sort: SortState;
  onSort: (c: SortCol) => void;
  align?: "left" | "right" | "center";
  edge?: boolean;
  className?: string;
}) {
  const active = sort.col === col;

  return (
    <th
      onClick={() => onSort(col)}
      className={
        "py-2 " +
        (edge ? "px-2" : "px-1 sm:px-1.5") +
        (align === "right"
          ? " text-right"
          : align === "center"
            ? " text-center"
            : " text-left") +
        " font-bold text-slate-700 text-[10px] sm:text-[10.5px] uppercase tracking-tight cursor-pointer select-none hover:text-indigo-700 transition whitespace-nowrap " +
        (active ? "text-indigo-700 font-black" : "") +
        (className ? " " + className : "")
      }
    >
      <span
        className={`inline-flex items-center gap-0.5 ${align === "right"
            ? "justify-end"
            : align === "center"
              ? "justify-center"
              : "justify-start"
          }`}
      >
        {label}
        {active && (
          <span className="text-indigo-600 font-black text-[9px] ml-0.5">
            {sort.dir === 1 ? "▲" : "▼"}
          </span>
        )}
      </span>
    </th>
  );
}

/*
 * Generic checkbox multi-select.
 *
 * STATUS is NOT hardcoded here.
 * Whatever exists in d.dims.status is displayed.
 */
function MultiSel({
  label,
  opts,
  selected,
  open,
  onOpen,
  onToggle,
  onAll,
  onClear,
  only,
  fmt,
}: any) {
  const [q, setQ] = useState("");

  const selSet = new Set<number>(selected);
  const lower = q.toLowerCase();

  const shown = opts
    .map((o: string, i: number) => ({
      o,
      i,
      f: fmt ? (fmt(o) as FilterOption) : null,
    }))
    .filter(
      (x: any) =>
        (!only || only.has(x.i) || selSet.has(x.i)) &&
        (!q || (x.f ? optionMatches(x.f, lower) : x.o.toLowerCase().includes(lower)))
    );

  return (
    <div className="relative text-xs z-40 w-full sm:w-auto">
      <div className="text-[10px] font-semibold text-slate-500 tracking-wider mb-0.5">
        {label}
      </div>

      <button
        onClick={onOpen}
        className={
          "w-full sm:w-auto bg-white border rounded-lg px-2.5 py-2 sm:py-1.5 text-sm sm:text-xs sm:min-w-[110px] sm:max-w-[180px] text-left truncate " +
          (selSet.size
            ? "border-indigo-400 text-indigo-700 font-semibold"
            : "border-slate-300 text-slate-700")
        }
      >
        {selSet.size === 0
          ? "All"
          : selSet.size === 1
            ? fmt
              ? fmt(opts[selected[0]]).label
              : opts[selected[0]]
            : selSet.size + " selected"}{" "}
        ▾
      </button>

      {open && (
        <div
          className="absolute z-50 mt-1 w-64 bg-slate-50 border border-indigo-200 rounded-xl shadow-xl p-2"
          onClick={(e) =>
            e.stopPropagation()
          }
        >
          <input
            autoFocus
            value={q}
            onChange={(e) =>
              setQ(e.target.value)
            }
            placeholder={
              "Search " +
              label.toLowerCase() +
              "…"
            }
            className="w-full bg-white border border-slate-300 text-slate-700 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-indigo-400"
          />

          <div className="flex gap-2 mt-1.5 px-0.5">
            <button
              onClick={onAll}
              className="text-[11px] text-indigo-600 hover:underline"
            >
              Select all
            </button>

            <button
              onClick={onClear}
              className="text-[11px] text-rose-600 hover:underline"
            >
              Clear
            </button>

            <span className="ml-auto text-[11px] text-slate-500">
              {selSet.size}/{only ? only.size : opts.length}
            </span>
          </div>

          <div className="mt-1 max-h-56 overflow-y-auto pr-1">
            {shown.map(
              ({ o, i, f }: any) => (
                <label
                  key={i}
                  className="flex items-center gap-2 px-1.5 py-1 rounded-md hover:bg-slate-100 cursor-pointer text-slate-700"
                >
                  <input
                    type="checkbox"
                    checked={selSet.has(i)}
                    onChange={() =>
                      onToggle(i)
                    }
                    className="accent-indigo-500"
                  />

                  {f ? (
                    <FilterOptionLabel opt={f} />
                  ) : (
                    <span
                      className="truncate"
                      title={o}
                    >
                      {o}
                    </span>
                  )}
                </label>
              )
            )}

            {!shown.length && (
              <div className="text-slate-500 text-[11px] px-1.5 py-2">
                No matches
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}