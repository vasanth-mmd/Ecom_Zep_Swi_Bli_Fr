"use client";
import { fillRatePct } from "@/lib/fr-formula";
import { fmtIN } from "@/lib/format";
import { loadDataset } from "@/lib/use-dataset";
import { facetOptions, skuOption, dateRangeFilter } from "@/lib/filter-cascade";

import { useEffect, useMemo, useState, useRef, useDeferredValue } from "react";
import UploadButton from "../upload-button";
import SyncStatus from "../sync-status";
import { mmdGroup, lookupMmd } from "@/lib/mmd-mapping";
import { matchSkuIcon } from "@/lib/sku-icon";
import { lookupDepoByCity } from "@/lib/depo-mapping";
import { lookupBoxQty, formatBoxQty, calculateBoxCount } from "@/lib/box-mapping";
import SkuImagePopup from "../sku-image-popup";
import { broadcastTickerSync } from "@/lib/ticker-sync";

/* Row shape:
   [month, trade, region, city, category, status, sku,
    poQty, poVal, grnQty, grnVal, dateYYYYMMDD, poId, expiryYYYYMMDD] */

type Data = {
  meta: any;
  dims: Record<string, string[]>;
  rows: number[][];
};

const L = (n: number, d = 1) =>
  fmtIN(n, 0, d);
const L2 = (n: number) =>
  fmtIN(n, 2, 2);

const frPill = (fr: number) => {
  if (fr >= 90) return "bg-emerald-100 text-emerald-800 border-emerald-200";
  if (fr >= 75) return "bg-amber-100 text-amber-800 border-amber-200";
  if (fr > 0) return "bg-orange-100 text-orange-800 border-orange-200";
  return "bg-rose-100 text-rose-800 border-rose-200 font-bold";
};

const DATE_PRESETS = [
  { label: "Today", days: 1 },
  { label: "7 Days", days: 7 },
  { label: "14 Days", days: 14 },
  { label: "30 Days", days: 30 },
  { label: "MTD", days: 0 },
  { label: "All Dates", days: -1 },
];

const dateToYmd = (s: string) => (s ? +s.replaceAll("-", "") : 0);

/* ── Reusable Multi-Select Checkbox Dropdown ── */
interface MultiSelectProps {
  label: string;
  options: { key: string; label: string }[];
  selected: string[];
  onChange: (selected: string[]) => void;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
}

function MultiSelectDropdown({
  label,
  options,
  selected,
  onChange,
  open,
  onToggle,
  onClose,
}: MultiSelectProps) {
  const [q, setQ] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);
  const selSet = useMemo(() => new Set(selected), [selected]);

  const filteredOptions = useMemo(() => {
    if (!q.trim()) return options;
    const lower = q.toLowerCase();
    return options.filter((o) => o.label.toLowerCase().includes(lower));
  }, [options, q]);

  const toggleItem = (key: string) => {
    if (selSet.has(key)) {
      onChange(selected.filter((k) => k !== key));
    } else {
      onChange([...selected, key]);
    }
  };

  let buttonLabel = `All (${options.length})`;
  if (selected.length > 0 && selected.length < options.length) {
    if (selected.length === 1) {
      const found = options.find((o) => o.key === selected[0]);
      buttonLabel = found ? found.label : selected[0];
    } else {
      buttonLabel = `${selected.length} selected`;
    }
  }

  const isFiltered = selected.length > 0 && selected.length < options.length;

  return (
    <div className="relative" ref={dropdownRef}>
      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
        {label}
      </label>
      <button
        type="button"
        onClick={onToggle}
        className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-semibold text-left transition-all cursor-pointer ${isFiltered
          ? "border-purple-500 bg-purple-50/70 text-purple-900 ring-1 ring-purple-400"
          : "border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100"
          }`}
      >
        <span className="truncate">{buttonLabel}</span>
        <span className="text-xs text-slate-400 shrink-0">▾</span>
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={onClose} />
          <div
            className="absolute left-0 top-full mt-1.5 z-50 w-72 max-w-[90vw] bg-white border border-purple-200 rounded-2xl shadow-2xl p-3 space-y-2 animate-in fade-in zoom-in-95 duration-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative">
              <input
                autoFocus
                type="text"
                placeholder={`Search ${label.toLowerCase()}...`}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
              <span className="absolute left-2.5 top-1.5 text-xs text-slate-400">🔍</span>
              {q && (
                <button
                  type="button"
                  onClick={() => setQ("")}
                  className="absolute right-2.5 top-1.5 text-xs text-slate-400 hover:text-slate-600 font-bold cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="flex items-center justify-between px-1 text-[11px] font-bold text-slate-500 border-b border-slate-100 pb-1.5">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onChange(options.map((o) => o.key))}
                  className="text-purple-600 hover:text-purple-800 hover:underline cursor-pointer"
                >
                  Select All
                </button>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="text-rose-600 hover:text-rose-800 hover:underline cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <span className="text-slate-400">
                {selected.length}/{options.length}
              </span>
            </div>

            <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
              {filteredOptions.length === 0 ? (
                <div className="text-center py-4 text-xs text-slate-400 font-medium">
                  No matches found
                </div>
              ) : (
                filteredOptions.map((opt) => {
                  const isChecked = selSet.has(opt.key);
                  return (
                    <label
                      key={opt.key}
                      className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${isChecked
                        ? "bg-purple-50 text-purple-900 font-bold"
                        : "text-slate-700 hover:bg-slate-100"
                        }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleItem(opt.key)}
                        className="rounded border-slate-300 text-purple-600 focus:ring-purple-500 h-4 w-4 accent-purple-600 cursor-pointer shrink-0"
                      />
                      <span className="truncate flex-1" title={opt.label}>
                        {opt.label}
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

type SkuRow = {
  skuKey: string;
  skuName: string;
  category: string;
  mmdCode: string;
  mmdName: string;
  icon: string | null;
  poQty: number;
  poVal: number;
  grnQty: number;
  grnVal: number;
  gapQty: number;
  gapVal: number;
  frVal: number;
  frQty: number;
  poCount: number;
  unitsPerBox: number | null;
  boxQty: number | null;
  grnBoxQty: number | null;
  gapBoxQty: number | null;
};

type CityGroup = {
  city: string;
  region: string;
  depo: string;
  state: string;
  delLocation: string;
  poCount: number;
  poQty: number;
  poVal: number;
  grnQty: number;
  grnVal: number;
  gapQty: number;
  gapVal: number;
  frVal: number;
  frQty: number;
  skus: SkuRow[];
};

type SkuSortKey =
  | "skuName"
  | "category"
  | "poQty"
  | "poVal"
  | "grnQty"
  | "grnVal"
  | "gapQty"
  | "gapVal"
  | "frVal"
  | "frQty";

type CitySortKey = "city" | "poVal" | "grnVal" | "gapVal" | "frVal" | "skuCount" | "poCount";

export default function CitySkuDashboardPage() {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");

  // Global filters
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [selMonths, setSelMonths] = useState<string[]>([]);
  const [selTrades, setSelTrades] = useState<string[]>([]);
  const [selRegions, setSelRegions] = useState<string[]>([]);
  const [selCities, setSelCities] = useState<string[]>([]);
  const [selCategories, setSelCategories] = useState<string[]>([]);
  const [selStatuses, setSelStatuses] = useState<string[]>([]);
  const [globalSearch, setGlobalSearch] = useState("");
  // Heavy recomputes read the deferred copy so typing stays responsive.
  const deferredGlobalSearch = useDeferredValue(globalSearch);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);

  // View Controls
  const [citySortBy, setCitySortBy] = useState<CitySortKey>("gapVal");
  const [citySortDir, setCitySortDir] = useState<"asc" | "desc">("desc");
  const [collapsedCities, setCollapsedCities] = useState<Record<string, boolean>>({});
  const [citySkuLimits, setCitySkuLimits] = useState<Record<string, number>>({});
  const [citySearchQueries, setCitySearchQueries] = useState<Record<string, string>>({});
  const [citySkuSorts, setCitySkuSorts] = useState<
    Record<string, { key: SkuSortKey; dir: "asc" | "desc" }>
  >({});
  const [focusedCity, setFocusedCity] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadingOne, setDownloadingOne] = useState(false);

  // Tab Switcher
  const [activeTab, setActiveTab] = useState<"tables" | "linechart">("tables");

  // Multi-Metric Line Chart State
  const [chartViewMode, setChartViewMode] = useState<"all" | "value" | "qty" | "fr" | "mom">("all");
  const [showPoVal, setShowPoVal] = useState<boolean>(true);
  const [showGrnVal, setShowGrnVal] = useState<boolean>(true);
  const [showGapVal, setShowGapVal] = useState<boolean>(true);
  const [showPoQty, setShowPoQty] = useState<boolean>(true);
  const [showGrnQty, setShowGrnQty] = useState<boolean>(true);
  const [showGapQty, setShowGapQty] = useState<boolean>(true);
  const [showFrLine, setShowFrLine] = useState<boolean>(true);
  const [showLastMonthBaseline, setShowLastMonthBaseline] = useState<boolean>(true);
  const [hoveredDayIdx, setHoveredDayIdx] = useState<number | null>(null);
  const lineChartSvgRef = useRef<SVGSVGElement | null>(null);

  // Sku Lightbox popup
  const [skuPopup, setSkuPopup] = useState<{
    icon: string | null;
    name: string;
    stats: { label: string; value: string; cls?: string }[];
  } | null>(null);

  const POLL_MS = 30_000;

  const loadData = () => {
    loadDataset()
      .then((data) => {
        setD(data);
        setErr("");
        if (data?.meta?.date_max) {
          const max = data.meta.date_max as string;
          setFFrom((prev) => prev || max.slice(0, 7) + "-01");
          setFTo((prev) => prev || max);
        }
        // Support all canonical statuses in dropdown
        if (data?.dims?.status) {
          // All statuses available in filter dropdown
        }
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
      return;
    }
    if (days === 0) {
      setFFrom(max.slice(0, 7) + "-01");
      setFTo(max);
      return;
    }
    const dt = new Date(max + "T00:00:00Z");
    dt.setUTCDate(dt.getUTCDate() - (days - 1));
    setFFrom(dt.toISOString().slice(0, 10));
    setFTo(max);
  }

  function resetAllFilters() {
    setSelMonths([]);
    setSelTrades([]);
    setSelRegions([]);
    setSelCities([]);
    setSelCategories([]);
    setSelStatuses([]);
    setGlobalSearch("");
    setFocusedCity(null);
    if (d?.meta?.date_max) {
      const max = d.meta.date_max as string;
      setFFrom(max.slice(0, 7) + "-01");
      setFTo(max);
    } else {
      setFFrom("");
      setFTo("");
    }
  }

  // Filter raw rows
  // Connected filters: each list holds only the values left by the other filters
  // (Category = Paneer -> only Paneer SKUs in the SKU list)
  const facets = useMemo(
    () => facetOptions(d, { month: selMonths, trade: selTrades, region: selRegions, city: selCities, category: selCategories, status: selStatuses }, dateRangeFilter(fFrom, fTo, true)),
    [d, fFrom, fTo, selMonths, selTrades, selRegions, selCities, selCategories, selStatuses]
  );

  const filteredRows = useMemo(() => {
    if (!d || !d.rows) return [];
    const fromYmd = dateToYmd(fFrom);
    const toYmd = dateToYmd(fTo);

    const monthSet = new Set(selMonths);
    const tradeSet = new Set(selTrades);
    const regionSet = new Set(selRegions);
    const citySet = new Set(selCities);
    const categorySet = new Set(selCategories);
    const statusSet = new Set(selStatuses);

    return d.rows.filter((r) => {
      const rowMonth = d.dims.month?.[r[0]] || "";
      const rowTrade = d.dims.trade?.[r[1]] || "";
      const rowRegion = d.dims.region?.[r[2]] || "";
      const rowCity = d.dims.city?.[r[3]] || "";
      const rowCategory = d.dims.category?.[r[4]] || "";
      const rowStatus = d.dims.status?.[r[5]] || "";
      const rowSku = d.dims.sku?.[r[6]] || "";
      const rowPoDate = r[11] || 0;
      const rowPoNum = d.dims.po?.[r[12]] || "";

      if (monthSet.size > 0 && !monthSet.has(rowMonth)) return false;
      if (tradeSet.size > 0 && !tradeSet.has(rowTrade)) return false;
      if (regionSet.size > 0 && !regionSet.has(rowRegion)) return false;
      if (citySet.size > 0 && !citySet.has(rowCity)) return false;
      if (categorySet.size > 0 && !categorySet.has(rowCategory)) return false;
      if (statusSet.size > 0 && !statusSet.has(rowStatus)) return false;

      if (fromYmd && rowPoDate > 0 && rowPoDate < fromYmd) return false;
      if (toYmd && rowPoDate > 0 && rowPoDate > toYmd) return false;

      if (deferredGlobalSearch.trim()) {
        const q = deferredGlobalSearch.toLowerCase();
        const mmd = lookupMmd(rowSku);
        const matches =
          rowCity.toLowerCase().includes(q) ||
          rowSku.toLowerCase().includes(q) ||
          (mmd && (mmd.name.toLowerCase().includes(q) || mmd.code.toLowerCase().includes(q))) ||
          rowCategory.toLowerCase().includes(q) ||
          rowPoNum.toLowerCase().includes(q);
        if (!matches) return false;
      }

      return true;
    });
  }, [d, fFrom, fTo, selMonths, selTrades, selRegions, selCities, selCategories, selStatuses, deferredGlobalSearch]);

  // Aggregate into City Groups with their respective SKU Performance tables
  const cityGroups = useMemo<CityGroup[]>(() => {
    if (!d) return [];

    type SkuBag = {
      skuKey: string;
      skuName: string;
      category: string;
      mmdCode: string;
      mmdName: string;
      poQty: number;
      poVal: number;
      grnQty: number;
      grnVal: number;
      pos: Set<number>;
    };

    type CityBag = {
      city: string;
      region: string;
      poQty: number;
      poVal: number;
      grnQty: number;
      grnVal: number;
      pos: Set<number>;
      skuMap: Map<string, SkuBag>;
    };

    const cityMap = new Map<string, CityBag>();

    for (const r of filteredRows) {
      const cityName = d.dims.city?.[r[3]] || "Unknown";
      const regionName = d.dims.region?.[r[2]] || "Unknown";
      const rawSku = d.dims.sku?.[r[6]] || "Unknown";
      const categoryName = d.dims.category?.[r[4]] || "General";
      const poQty = r[7] || 0;
      const poVal = r[8] || 0;
      const grnQty = r[9] || 0;
      const grnVal = r[10] || 0;
      const poId = r[12];

      const g = mmdGroup(rawSku);
      const skuKey = g.key || `sku:${rawSku}`;
      const skuName = g.name || rawSku;
      const mmdCode = g.code || "—";
      const mmdName = g.name || rawSku;

      let cb = cityMap.get(cityName);
      if (!cb) {
        cb = {
          city: cityName,
          region: regionName,
          poQty: 0,
          poVal: 0,
          grnQty: 0,
          grnVal: 0,
          pos: new Set<number>(),
          skuMap: new Map<string, SkuBag>(),
        };
        cityMap.set(cityName, cb);
      }

      cb.poQty += poQty;
      cb.poVal += poVal;
      cb.grnQty += grnQty;
      cb.grnVal += grnVal;
      cb.pos.add(poId);

      let sb = cb.skuMap.get(skuKey);
      if (!sb) {
        sb = {
          skuKey,
          skuName,
          category: categoryName,
          mmdCode,
          mmdName,
          poQty: 0,
          poVal: 0,
          grnQty: 0,
          grnVal: 0,
          pos: new Set<number>(),
        };
        cb.skuMap.set(skuKey, sb);
      }

      sb.poQty += poQty;
      sb.poVal += poVal;
      sb.grnQty += grnQty;
      sb.grnVal += grnVal;
      sb.pos.add(poId);
    }

    const groups: CityGroup[] = Array.from(cityMap.values()).map((cb) => {
      const depoInfo = lookupDepoByCity(cb.city);
      const skus: SkuRow[] = Array.from(cb.skuMap.values()).map((sb) => {
        const gapQty = Math.max(0, sb.poQty - sb.grnQty);
        const gapVal = Math.max(0, sb.poVal - sb.grnVal);
        // Fill Rate % = GRN qty / PO qty (frVal is the old field name, kept for the places that read it)
        const frQty = fillRatePct(sb.grnQty, sb.poQty);
        const frVal = frQty;
        const icon = matchSkuIcon(sb.skuName);
        const boxInfo = lookupBoxQty(sb.mmdCode) || lookupBoxQty(sb.skuName);
        const unitsPerBox = boxInfo?.unitsPerBox || null;
        const boxQty = unitsPerBox ? calculateBoxCount(sb.poQty, unitsPerBox) : null;
        const grnBoxQty = unitsPerBox ? calculateBoxCount(sb.grnQty, unitsPerBox) : null;
        const gapBoxQty = unitsPerBox ? calculateBoxCount(gapQty, unitsPerBox) : null;

        return {
          skuKey: sb.skuKey,
          skuName: sb.skuName,
          category: sb.category,
          mmdCode: sb.mmdCode,
          mmdName: sb.mmdName,
          icon,
          poQty: sb.poQty,
          poVal: sb.poVal,
          grnQty: sb.grnQty,
          grnVal: sb.grnVal,
          gapQty,
          gapVal,
          frVal,
          frQty,
          poCount: sb.pos.size,
          unitsPerBox,
          boxQty,
          grnBoxQty,
          gapBoxQty,
        };
      });

      const gapQty = Math.max(0, cb.poQty - cb.grnQty);
      const gapVal = Math.max(0, cb.poVal - cb.grnVal);
      // Fill Rate % = GRN qty / PO qty (frVal is the old field name, kept for the places that read it)
      const frQty = fillRatePct(cb.grnQty, cb.poQty);
      const frVal = frQty;

      return {
        city: cb.city,
        region: cb.region,
        depo: depoInfo?.depo || "—",
        state: depoInfo?.state || cb.region,
        delLocation: depoInfo?.delLocation || "—",
        poCount: cb.pos.size,
        poQty: cb.poQty,
        poVal: cb.poVal,
        grnQty: cb.grnQty,
        grnVal: cb.grnVal,
        gapQty,
        gapVal,
        frVal,
        frQty,
        skus,
      };
    });

    // Sort city groups based on chosen city sort criteria
    groups.sort((a, b) => {
      let diff = 0;
      if (citySortBy === "city") {
        diff = a.city.localeCompare(b.city);
      } else if (citySortBy === "poVal") {
        diff = a.poVal - b.poVal;
      } else if (citySortBy === "grnVal") {
        diff = a.grnVal - b.grnVal;
      } else if (citySortBy === "gapVal") {
        diff = a.gapVal - b.gapVal;
      } else if (citySortBy === "frVal") {
        diff = a.frVal - b.frVal;
      } else if (citySortBy === "skuCount") {
        diff = a.skus.length - b.skus.length;
      } else if (citySortBy === "poCount") {
        diff = a.poCount - b.poCount;
      }
      return citySortDir === "desc" ? -diff : diff;
    });

    return groups;
  }, [d, filteredRows, citySortBy, citySortDir]);

  // Overall KPIs
  const overallKpis = useMemo(() => {
    let poVal = 0,
      grnVal = 0,
      poQty = 0,
      grnQty = 0,
      poCount = 0;
    const poSet = new Set<number>();

    for (const r of filteredRows) {
      poQty += r[7];
      poVal += r[8];
      grnQty += r[9];
      grnVal += r[10];
      poSet.add(r[12]);
    }

    const gapVal = Math.max(0, poVal - grnVal);
    const gapQty = Math.max(0, poQty - grnQty);
    // Fill Rate % = GRN qty / PO qty (frVal is the old field name, kept for the places that read it)
    const frQty = fillRatePct(grnQty, poQty);
    const frVal = frQty;

    // Highest deficit city
    const worstCity =
      cityGroups.length > 0
        ? [...cityGroups].sort((a, b) => b.gapVal - a.gapVal)[0]
        : null;

    return {
      cityCount: cityGroups.length,
      poCount: poSet.size,
      rowCount: filteredRows.length,
      poQty,
      poVal,
      grnQty,
      grnVal,
      gapQty,
      gapVal,
      frVal,
      frQty,
      worstCity,
    };
  }, [filteredRows, cityGroups]);

  // Ticker broadcast sync
  useEffect(() => {
    if (!d) return;
    const byStatus = new Map<string, { poQty: number; grnQty: number; poVal: number; grnVal: number; gapVal: number; poCount: Set<number> }>();
    const byTrade = new Map<string, { poQty: number; grnQty: number; poVal: number; grnVal: number; gapVal: number }>();
    const byCity = new Map<string, { poQty: number; grnQty: number; poVal: number; grnVal: number; gapVal: number }>();

    for (const r of filteredRows) {
      const sName = d.dims.status[r[5]] || "Unknown";
      const tName = d.dims.trade[r[1]] || "Unknown";
      const cName = d.dims.city[r[3]] || "Unknown";

      const sb = byStatus.get(sName) || { poQty: 0, grnQty: 0, poVal: 0, grnVal: 0, gapVal: 0, poCount: new Set<number>() };
      sb.poQty += r[7];
      sb.grnQty += r[9];
      sb.poVal += r[8];
      sb.grnVal += r[10];
      sb.gapVal += Math.max(0, r[8] - r[10]);
      sb.poCount.add(r[12]);
      byStatus.set(sName, sb);

      const tb = byTrade.get(tName) || { poQty: 0, grnQty: 0, poVal: 0, grnVal: 0, gapVal: 0 };
      tb.poQty += r[7];
      tb.grnQty += r[9];
      tb.poVal += r[8];
      tb.grnVal += r[10];
      tb.gapVal += Math.max(0, r[8] - r[10]);
      byTrade.set(tName, tb);

      const cb = byCity.get(cName) || { poQty: 0, grnQty: 0, poVal: 0, grnVal: 0, gapVal: 0 };
      cb.poQty += r[7];
      cb.grnQty += r[9];
      cb.poVal += r[8];
      cb.grnVal += r[10];
      cb.gapVal += Math.max(0, r[8] - r[10]);
      byCity.set(cName, cb);
    }

    const statusBreakdown = Array.from(byStatus.entries()).map(([status, val]) => ({
      status,
      poVal: val.poVal,
      grnVal: val.grnVal,
      gapVal: val.gapVal,
      frVal: fillRatePct(val.grnQty, val.poQty), // FR % = GRN qty / PO qty
      poCount: val.poCount.size,
    }));

    const trades = Array.from(byTrade.entries())
      .filter(([, val]) => val.poVal > 0)
      .map(([name, val]) => ({
        name,
        poVal: val.poVal,
        grnVal: val.grnVal,
        gapVal: val.gapVal,
        frVal: fillRatePct(val.grnQty, val.poQty),
      }))
      .sort((a, b) => b.poVal - a.poVal);

    const cities = Array.from(byCity.entries())
      .filter(([, val]) => val.gapVal > 0)
      .map(([name, val]) => ({
        name,
        poVal: val.poVal,
        grnVal: val.grnVal,
        gapVal: val.gapVal,
        frVal: fillRatePct(val.grnQty, val.poQty),
      }))
      .sort((a, b) => b.gapVal - a.gapVal);

    broadcastTickerSync({
      activeViewTitle: focusedCity ? `CITY: ${focusedCity.toUpperCase()}` : "CITY SKU PERFORMANCE",
      selectedStatuses: selStatuses,
      poVal: overallKpis.poVal,
      poQty: overallKpis.poQty,
      grnVal: overallKpis.grnVal,
      grnQty: overallKpis.grnQty,
      gapVal: overallKpis.gapVal,
      frVal: overallKpis.frVal,
      frQty: overallKpis.frQty,
      poCount: overallKpis.poCount,
      statusBreakdown,
      trades,
      cities,
    });
  }, [d, filteredRows, overallKpis, focusedCity, selStatuses]);

  // Toggle Collapse / Expand
  const isCityCollapsed = (city: string, idx: number) => {
    if (collapsedCities[city] !== undefined) return collapsedCities[city];
    if (focusedCity) return focusedCity !== city;
    return idx >= 2;
  };

  const toggleCollapse = (city: string, idx: number) => {
    setCollapsedCities((prev) => {
      const current = prev[city] !== undefined ? prev[city] : (focusedCity ? focusedCity !== city : idx >= 2);
      return {
        ...prev,
        [city]: !current,
      };
    });
  };

  const collapseAll = () => {
    const allCollapsed: Record<string, boolean> = {};
    cityGroups.forEach((cg) => {
      allCollapsed[cg.city] = true;
    });
    setCollapsedCities(allCollapsed);
  };

  const expandAll = () => {
    const allExpanded: Record<string, boolean> = {};
    cityGroups.forEach((cg) => {
      allExpanded[cg.city] = false;
    });
    setCollapsedCities(allExpanded);
  };

  // Toggle sort for SKU columns within a city table
  const toggleCitySkuSort = (city: string, key: SkuSortKey) => {
    setCitySkuSorts((prev) => {
      const cur = prev[city] || { key: "gapVal", dir: "desc" };
      if (cur.key === key) {
        return {
          ...prev,
          [city]: { key, dir: cur.dir === "asc" ? "desc" : "asc" },
        };
      }
      const defaultAsc = ["skuName", "category"].includes(key);
      return {
        ...prev,
        [city]: { key, dir: defaultAsc ? "asc" : "desc" },
      };
    });
  };

  // Export to Excel (All City Sheets + Consolidated Summary)
  async function downloadCitySkuExcel() {
    if (!d || cityGroups.length === 0) return;
    setDownloading(true);
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.utils.book_new();

      // Summary sheet across all cities
      const summaryRows = cityGroups.map((cg, idx) => ({
        "S.No": idx + 1,
        City: cg.city,
        State: cg.state,
        Depo: cg.depo,
        "Total SKUs": cg.skus.length,
        "Total POs": cg.poCount,
        "PO Value (₹L)": +cg.poVal.toFixed(2),
        "GRN Value (₹L)": +cg.grnVal.toFixed(2),
        "Gap Value (₹L)": +cg.gapVal.toFixed(2),
        "PO Qty": cg.poQty,
        "GRN Qty": cg.grnQty,
        "Gap Qty": cg.gapQty,
        "Fill Rate %": +cg.frQty.toFixed(1),
      }));

      summaryRows.push({
        "S.No": 0,
        City: "TOTAL OVERALL",
        State: "ALL",
        Depo: "ALL",
        "Total SKUs": cityGroups.reduce((acc, c) => acc + c.skus.length, 0),
        "Total POs": overallKpis.poCount,
        "PO Value (₹L)": +overallKpis.poVal.toFixed(2),
        "GRN Value (₹L)": +overallKpis.grnVal.toFixed(2),
        "Gap Value (₹L)": +overallKpis.gapVal.toFixed(2),
        "PO Qty": overallKpis.poQty,
        "GRN Qty": overallKpis.grnQty,
        "Gap Qty": overallKpis.gapQty,
        "Fill Rate %": +overallKpis.frQty.toFixed(1),
      });

      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), "City Summary");

      // Per-city individual sheets
      for (const cg of cityGroups) {
        const sanitizedSheetName = cg.city.slice(0, 30).replace(/[:\\\/\?\*\[\]]/g, "-");
        const sheetRows = cg.skus.map((s, i) => ({
          "S.No": i + 1,
          "SKU Name": s.skuName,
          Category: s.category,
          "MMD Code": s.mmdCode || "—",
          "MMD SKU Name": s.mmdName || s.skuName,
          "PO Qty": s.poQty,
          "PO Value (₹L)": +s.poVal.toFixed(2),
          "GRN Qty": s.grnQty,
          "GRN Value (₹L)": +s.grnVal.toFixed(2),
          "Gap Qty": s.gapQty,
          "Gap Value (₹L)": +s.gapVal.toFixed(2),
          "Fill Rate %": +s.frQty.toFixed(1),
          "Active POs": s.poCount,
        }));

        sheetRows.push({
          "S.No": 0,
          "SKU Name": `TOTAL (${cg.city.toUpperCase()})`,
          Category: "ALL",
          "MMD Code": "—",
          "MMD SKU Name": "—",
          "PO Qty": cg.poQty,
          "PO Value (₹L)": +cg.poVal.toFixed(2),
          "GRN Qty": cg.grnQty,
          "GRN Value (₹L)": +cg.grnVal.toFixed(2),
          "Gap Qty": cg.gapQty,
          "Gap Value (₹L)": +cg.gapVal.toFixed(2),
          "Fill Rate %": +cg.frQty.toFixed(1),
          "Active POs": cg.poCount,
        });

        XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheetRows), sanitizedSheetName);
      }

      XLSX.writeFile(wb, "City_Wise_SKU_Performance_Full.xlsx");
    } finally {
      setDownloading(false);
    }
  }

  // Export to Single Sheet Consolidated Excel
  async function downloadSingleSheetExcel() {
    if (!d || cityGroups.length === 0) return;
    setDownloadingOne(true);
    try {
      const XLSX = await import("xlsx");
      const rowsOut: any[] = [];

      for (const cg of cityGroups) {
        for (const s of cg.skus) {
          rowsOut.push({
            City: cg.city,
            Region: cg.region,
            Depot: cg.depo,
            "SKU Name": s.skuName,
            Category: s.category,
            "MMD Code": s.mmdCode || "—",
            "PO Qty": s.poQty,
            "PO Value (₹L)": +s.poVal.toFixed(2),
            "GRN Qty": s.grnQty,
            "GRN Value (₹L)": +s.grnVal.toFixed(2),
            "Gap Qty": s.gapQty,
            "Gap Value (₹L)": +s.gapVal.toFixed(2),
            "Fill Rate %": +s.frQty.toFixed(1),
            "PO Count": s.poCount,
          });
        }

        // Subtotal row for city
        rowsOut.push({
          City: `${cg.city.toUpperCase()} SUBTOTAL`,
          Region: cg.region,
          Depot: cg.depo,
          "SKU Name": `Total (${cg.skus.length} SKUs)`,
          Category: "—",
          "MMD Code": "—",
          "PO Qty": cg.poQty,
          "PO Value (₹L)": +cg.poVal.toFixed(2),
          "GRN Qty": cg.grnQty,
          "GRN Value (₹L)": +cg.grnVal.toFixed(2),
          "Gap Qty": cg.gapQty,
          "Gap Value (₹L)": +cg.gapVal.toFixed(2),
          "Fill Rate %": +cg.frQty.toFixed(1),
          "PO Count": cg.poCount,
        });
        rowsOut.push({}); // blank line
      }

      // Grand Total
      rowsOut.push({
        City: "GRAND TOTAL (ALL CITIES)",
        Region: "ALL",
        Depot: "ALL",
        "SKU Name": `All Cities Combined`,
        Category: "ALL",
        "MMD Code": "—",
        "PO Qty": overallKpis.poQty,
        "PO Value (₹L)": +overallKpis.poVal.toFixed(2),
        "GRN Qty": overallKpis.grnQty,
        "GRN Value (₹L)": +overallKpis.grnVal.toFixed(2),
        "Gap Qty": overallKpis.gapQty,
        "Gap Value (₹L)": +overallKpis.gapVal.toFixed(2),
        "Fill Rate %": +overallKpis.frQty.toFixed(1),
        "PO Count": overallKpis.poCount,
      });

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rowsOut), "City SKU Consolidated");
      XLSX.writeFile(wb, "City_Wise_SKU_Performance_Consolidated.xlsx");
    } finally {
      setDownloadingOne(false);
    }
  }

  // Display groups: if user selected a focused city, show that, otherwise all
  const displayedCityGroups = useMemo(() => {
    if (focusedCity) {
      return cityGroups.filter((cg) => cg.city.toLowerCase() === focusedCity.toLowerCase());
    }
    return cityGroups;
  }, [cityGroups, focusedCity]);

  // Month Detection for Trend Chart
  const { monthB, monthA } = useMemo(() => {
    if (!d || !d.dims?.month || d.dims.month.length === 0) {
      return { monthB: "", monthA: "" };
    }
    const mList = d.dims.month;
    if (selMonths.length === 1) {
      const bIdx = mList.indexOf(selMonths[0]);
      const mB = selMonths[0];
      const mA = bIdx > 0 ? mList[bIdx - 1] : mList[0];
      return { monthB: mB, monthA: mA };
    }
    if (mList.length >= 2) {
      return { monthB: mList[mList.length - 1], monthA: mList[mList.length - 2] };
    }
    return { monthB: mList[0], monthA: mList[0] };
  }, [d, selMonths]);

  // Day-wise Trend Data for City-SKU with Last Month Comparison
  const chartDays = useMemo(() => {
    if (!d || !monthB) return [];

    type DayAcc = {
      key: string;
      dayNum: number;
      dateB: string;
      dateA: string;
      bPoVal: number;
      bPoQty: number;
      bGrnVal: number;
      bGrnQty: number;
      bGapVal: number;
      bGapQty: number;
      bFr: number;
      bPoCount: number;
      aPoVal: number;
      aPoQty: number;
      aGrnVal: number;
      aGrnQty: number;
      aGapVal: number;
      aGapQty: number;
      aFr: number;
      aPoCount: number;
      deltaGapVal: number;
      deltaFR: number;
    };

    const daysMap = new Map<number, DayAcc>();
    for (let day = 1; day <= 31; day++) {
      daysMap.set(day, {
        key: `day-${day}`,
        dayNum: day,
        dateB: "",
        dateA: "",
        bPoVal: 0,
        bPoQty: 0,
        bGrnVal: 0,
        bGrnQty: 0,
        bGapVal: 0,
        bGapQty: 0,
        bFr: 0,
        bPoCount: 0,
        aPoVal: 0,
        aPoQty: 0,
        aGrnVal: 0,
        aGrnQty: 0,
        aGapVal: 0,
        aGapQty: 0,
        aFr: 0,
        aPoCount: 0,
        deltaGapVal: 0,
        deltaFR: 0,
      });
    }

    const tradeSet = new Set(selTrades);
    const regionSet = new Set(selRegions);
    const citySet = new Set(selCities);
    const categorySet = new Set(selCategories);
    const statusSet = new Set(selStatuses);

    for (const r of d.rows) {
      const rowMonth = d.dims.month?.[r[0]] || "";
      const isB = rowMonth === monthB;
      const isA = rowMonth === monthA;
      if (!isB && !isA) continue;

      const rowTrade = d.dims.trade?.[r[1]] || "";
      const rowRegion = d.dims.region?.[r[2]] || "";
      const rowCity = d.dims.city?.[r[3]] || "";
      const rowCategory = d.dims.category?.[r[4]] || "";
      const rowStatus = d.dims.status?.[r[5]] || "";
      const rowSku = d.dims.sku?.[r[6]] || "";
      const poQty = r[7] || 0;
      const poVal = r[8] || 0;
      const grnQty = r[9] || 0;
      const grnVal = r[10] || 0;
      const rowPoDate = r[11] || 0;
      const rowPoNum = d.dims.po?.[r[12]] || "";

      // Match city filter / focusedCity
      if (focusedCity && rowCity.toLowerCase() !== focusedCity.toLowerCase()) continue;
      if (citySet.size > 0 && !citySet.has(rowCity)) continue;
      if (tradeSet.size > 0 && !tradeSet.has(rowTrade)) continue;
      if (regionSet.size > 0 && !regionSet.has(rowRegion)) continue;
      if (categorySet.size > 0 && !categorySet.has(rowCategory)) continue;
      if (statusSet.size > 0 && !statusSet.has(rowStatus)) continue;

      if (deferredGlobalSearch.trim()) {
        const q = deferredGlobalSearch.toLowerCase();
        const matches =
          rowCity.toLowerCase().includes(q) ||
          rowSku.toLowerCase().includes(q) ||
          rowCategory.toLowerCase().includes(q) ||
          rowPoNum.toLowerCase().includes(q);
        if (!matches) continue;
      }

      if (rowPoDate < 19000101) continue;
      const dayNum = rowPoDate % 100;
      if (dayNum < 1 || dayNum > 31) continue;

      const entry = daysMap.get(dayNum)!;
      if (isB) {
        entry.bPoQty += poQty;
        entry.bPoVal += poVal;
        entry.bGrnQty += grnQty;
        entry.bGrnVal += grnVal;
        entry.bPoCount++;
        if (!entry.dateB) {
          const y = Math.floor(rowPoDate / 10000);
          const m = String(Math.floor((rowPoDate % 10000) / 100)).padStart(2, "0");
          const day = String(rowPoDate % 100).padStart(2, "0");
          entry.dateB = `${y}-${m}-${day}`;
        }
      } else if (isA) {
        entry.aPoQty += poQty;
        entry.aPoVal += poVal;
        entry.aGrnQty += grnQty;
        entry.aGrnVal += grnVal;
        entry.aPoCount++;
        if (!entry.dateA) {
          const y = Math.floor(rowPoDate / 10000);
          const m = String(Math.floor((rowPoDate % 10000) / 100)).padStart(2, "0");
          const day = String(rowPoDate % 100).padStart(2, "0");
          entry.dateA = `${y}-${m}-${day}`;
        }
      }
    }

    const list: DayAcc[] = [];
    daysMap.forEach((acc) => {
      acc.bGapVal = Math.max(0, acc.bPoVal - acc.bGrnVal);
      acc.bGapQty = Math.max(0, acc.bPoQty - acc.bGrnQty);
      acc.bFr = fillRatePct(acc.bGrnQty, acc.bPoQty);

      acc.aGapVal = Math.max(0, acc.aPoVal - acc.aGrnVal);
      acc.aGapQty = Math.max(0, acc.aPoQty - acc.aGrnQty);
      acc.aFr = fillRatePct(acc.aGrnQty, acc.aPoQty);

      acc.deltaGapVal = acc.bGapVal - acc.aGapVal;
      acc.deltaFR = acc.bFr - acc.aFr;

      if (acc.bPoVal > 0 || acc.aPoVal > 0) {
        list.push(acc);
      }
    });

    return list.sort((a, b) => a.dayNum - b.dayNum);
  }, [d, monthB, monthA, focusedCity, selCities, selTrades, selRegions, selCategories, selStatuses, deferredGlobalSearch]);

  // Max values for chart axes & highlight days
  const { maxChartVal, maxChartQty, peakPoDay, peakGrnDay, maxGapDay, bestFrDay } = useMemo<{
    maxChartVal: number;
    maxChartQty: number;
    peakPoDay: (typeof chartDays)[0] | null;
    peakGrnDay: (typeof chartDays)[0] | null;
    maxGapDay: (typeof chartDays)[0] | null;
    bestFrDay: (typeof chartDays)[0] | null;
  }>(() => {
    let maxV = 1;
    let maxQ = 1;
    let pPoDay: (typeof chartDays)[0] | null = null;
    let pGrnDay: (typeof chartDays)[0] | null = null;
    let mGapDay: (typeof chartDays)[0] | null = null;
    let bFrDay: (typeof chartDays)[0] | null = null;

    for (const cd of chartDays) {
      if (cd.bPoVal > maxV) maxV = cd.bPoVal;
      if (cd.bGrnVal > maxV) maxV = cd.bGrnVal;
      if (cd.bGapVal > maxV) maxV = cd.bGapVal;
      if (cd.aPoVal > maxV) maxV = cd.aPoVal;
      if (cd.aGrnVal > maxV) maxV = cd.aGrnVal;

      if (cd.bPoQty > maxQ) maxQ = cd.bPoQty;
      if (cd.bGrnQty > maxQ) maxQ = cd.bGrnQty;
      if (cd.bGapQty > maxQ) maxQ = cd.bGapQty;
      if (cd.aPoQty > maxQ) maxQ = cd.aPoQty;
      if (cd.aGrnQty > maxQ) maxQ = cd.aGrnQty;

      if (!pPoDay || cd.bPoVal > pPoDay.bPoVal) pPoDay = cd;
      if (!pGrnDay || cd.bGrnVal > pGrnDay.bGrnVal) pGrnDay = cd;
      if (!mGapDay || cd.bGapVal > mGapDay.bGapVal) mGapDay = cd;
      if (!bFrDay || (cd.bPoVal > 0 && cd.bFr > bFrDay.bFr)) bFrDay = cd;
    }

    return {
      maxChartVal: Math.max(1, maxV * 1.15),
      maxChartQty: Math.max(10, maxQ * 1.15),
      peakPoDay: pPoDay,
      peakGrnDay: pGrnDay,
      maxGapDay: mGapDay,
      bestFrDay: bFrDay,
    };
  }, [chartDays]);

  // Chart coordinate geometry
  const chartWidth = 1000;
  const chartHeight = 390;
  const chartPad = { top: 35, right: 65, bottom: 45, left: 65 };
  const innerW = chartWidth - chartPad.left - chartPad.right;
  const innerH = chartHeight - chartPad.top - chartPad.bottom;

  const chartPoints = useMemo(() => {
    if (chartDays.length === 0) return [];
    const stepX = chartDays.length > 1 ? innerW / (chartDays.length - 1) : innerW / 2;

    return chartDays.map((cd, i) => {
      const x = chartPad.left + i * stepX;
      const yPoVal = chartPad.top + innerH - (cd.bPoVal / maxChartVal) * innerH;
      const yGrnVal = chartPad.top + innerH - (cd.bGrnVal / maxChartVal) * innerH;
      const yGapVal = chartPad.top + innerH - (cd.bGapVal / maxChartVal) * innerH;
      const yLastPoVal = chartPad.top + innerH - (cd.aPoVal / maxChartVal) * innerH;
      const yLastGrnVal = chartPad.top + innerH - (cd.aGrnVal / maxChartVal) * innerH;
      const yLastGapVal = chartPad.top + innerH - (cd.aGapVal / maxChartVal) * innerH;

      const yPoQty = chartPad.top + innerH - (cd.bPoQty / maxChartQty) * innerH;
      const yGrnQty = chartPad.top + innerH - (cd.bGrnQty / maxChartQty) * innerH;
      const yGapQty = chartPad.top + innerH - (cd.bGapQty / maxChartQty) * innerH;

      const yFr = chartPad.top + innerH - (Math.min(100, Math.max(0, cd.bFr)) / 100) * innerH;
      const yLastFr = chartPad.top + innerH - (Math.min(100, Math.max(0, cd.aFr)) / 100) * innerH;

      return {
        ...cd,
        x,
        yPoVal,
        yGrnVal,
        yGapVal,
        yLastPoVal,
        yLastGrnVal,
        yLastGapVal,
        yPoQty,
        yGrnQty,
        yGapQty,
        yFr,
        yLastFr,
      };
    });
  }, [chartDays, maxChartVal, maxChartQty, innerW, innerH, chartPad.left, chartPad.top]);

  const makeLinePath = (key: keyof (typeof chartPoints)[0]) => {
    if (chartPoints.length === 0) return "";
    if (chartPoints.length === 1) return `M ${chartPoints[0].x} ${chartPoints[0][key]}`;

    let path = `M ${chartPoints[0].x} ${chartPoints[0][key]}`;
    for (let i = 0; i < chartPoints.length - 1; i++) {
      const curr = chartPoints[i];
      const next = chartPoints[i + 1];
      const cpX1 = curr.x + (next.x - curr.x) / 2;
      const cpY1 = curr[key] as number;
      const cpX2 = curr.x + (next.x - curr.x) / 2;
      const cpY2 = next[key] as number;
      path += ` C ${cpX1} ${cpY1}, ${cpX2} ${cpY2}, ${next.x} ${next[key]}`;
    }
    return path;
  };

  const makeAreaPath = (key: keyof (typeof chartPoints)[0]) => {
    if (chartPoints.length === 0) return "";
    const linePath = makeLinePath(key);
    const bottomY = chartPad.top + innerH;
    const firstX = chartPoints[0].x;
    const lastX = chartPoints[chartPoints.length - 1].x;
    return `${linePath} L ${lastX} ${bottomY} L ${firstX} ${bottomY} Z`;
  };

  const handleChartMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!lineChartSvgRef.current || chartPoints.length === 0) return;
    const rect = lineChartSvgRef.current.getBoundingClientRect();
    const mouseX = ((e.clientX - rect.left) / rect.width) * chartWidth;

    let closestIdx = 0;
    let minDiff = Infinity;
    chartPoints.forEach((p, idx) => {
      const diff = Math.abs(p.x - mouseX);
      if (diff < minDiff) {
        minDiff = diff;
        closestIdx = idx;
      }
    });

    setHoveredDayIdx(closestIdx);
  };

  const exportLineChartCsv = () => {
    const headers = `Day,Date (${monthB}),PO Value (₹ Lakhs),PO Quantity (Units),GRN Value (₹ Lakhs),GRN Quantity (Units),Gap Value (₹ Lakhs),Gap Quantity (Units),Fill Rate %,Last Mo PO Val (₹L),Last Mo GRN Val (₹L),Last Mo Gap Val (₹L),Last Mo FR %\n`;
    const rowsCsv = chartDays
      .map(
        (cd) =>
          `"Day ${cd.dayNum}","${cd.dateB || ""}",${cd.bPoVal.toFixed(2)},${cd.bPoQty},${cd.bGrnVal.toFixed(2)},${cd.bGrnQty},${cd.bGapVal.toFixed(2)},${cd.bGapQty},${cd.bFr.toFixed(1)},${cd.aPoVal.toFixed(2)},${cd.aGrnVal.toFixed(2)},${cd.aGapVal.toFixed(2)},${cd.aFr.toFixed(1)}`
      )
      .join("\n");
    const blob = new Blob([headers + rowsCsv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `City_SKU_Trend_Line_Chart_${focusedCity || "All_Cities"}_${monthB}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (err) {
    return (
      <div className="p-8 text-sm text-rose-600 bg-rose-50 rounded-2xl border border-rose-200">
        Could not load data: {err}
      </div>
    );
  }

  if (!d) {
    return (
      <div className="p-12 text-center text-slate-500 font-semibold flex items-center justify-center gap-3">
        <span className="w-5 h-5 border-2 border-purple-600 border-t-transparent rounded-full animate-spin" />
        Loading City-wise SKU Performance…
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-[1600px] mx-auto space-y-6">
      {/* ── Top Header Banner ── */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-sm">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <span className="px-3 py-1 rounded-xl bg-purple-100 text-purple-900 font-black text-xs uppercase tracking-wider">
              City × SKU Intelligence
            </span>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              City-wise SKU Performance
            </h1>
            <SyncStatus />
          </div>
          <p className="text-xs font-medium text-slate-500 mt-1">
            Dedicated separate tables for all {cityGroups.length} cities · Full PO, GRN, Gap & Fill Rate analytics
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <UploadButton variant="light" />
          <button
            onClick={downloadSingleSheetExcel}
            disabled={downloadingOne}
            className="px-3.5 py-2 rounded-xl bg-purple-900 hover:bg-purple-950 text-white font-bold text-xs shadow-md transition active:scale-95 disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
          >
            <span>📊</span>
            {downloadingOne ? "Exporting…" : "Export Consolidated (1 Sheet)"}
          </button>
          <button
            onClick={downloadCitySkuExcel}
            disabled={downloading}
            className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-md transition active:scale-95 disabled:opacity-50 cursor-pointer flex items-center gap-1.5"
          >
            <span>📑</span>
            {downloading ? "Exporting…" : "Export Multi-Sheet Excel"}
          </button>
        </div>
      </div>

      {/* ── Global KPI Strip ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Cities Active</div>
          <div className="text-2xl font-black text-purple-950 mt-1">{overallKpis.cityCount}</div>
          <div className="text-[11px] font-semibold text-slate-500 mt-0.5">{overallKpis.poCount} Total POs</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Total PO Value</div>
          <div className="text-2xl font-black text-slate-900 mt-1">₹{L2(overallKpis.poVal)}L</div>
          <div className="text-[11px] font-semibold text-slate-500 mt-0.5">{L(overallKpis.poQty, 0)} Units</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-600">Supplied (GRN)</div>
          <div className="text-2xl font-black text-emerald-700 mt-1">₹{L2(overallKpis.grnVal)}L</div>
          <div className="text-[11px] font-semibold text-emerald-600 mt-0.5">{L(overallKpis.grnQty, 0)} Units</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-rose-200 bg-rose-50/30 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-rose-600">Supply Gap (Deficit)</div>
          <div className="text-2xl font-black text-rose-700 mt-1">₹{L2(overallKpis.gapVal)}L</div>
          <div className="text-[11px] font-semibold text-rose-600 mt-0.5">-{L(overallKpis.gapQty, 0)} Units</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-slate-200 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">Overall Fill Rate</div>
          <div className="flex items-center gap-2 mt-1">
            <span className="text-2xl font-black text-slate-900">{overallKpis.frVal.toFixed(1)}%</span>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${frPill(overallKpis.frVal)}`}>
              {overallKpis.frVal >= 90 ? "Good" : overallKpis.frVal >= 75 ? "Medium" : "Critical"}
            </span>
          </div>
          <div className="text-[11px] font-semibold text-slate-500 mt-0.5">GRN qty ÷ PO qty</div>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-purple-200 bg-purple-50/40 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-purple-800">Top Deficit City</div>
          <div className="text-base font-black text-purple-950 truncate mt-1">
            {overallKpis.worstCity ? overallKpis.worstCity.city : "—"}
          </div>
          <div className="text-[11px] font-bold text-rose-600 mt-0.5">
            {overallKpis.worstCity ? `₹${L2(overallKpis.worstCity.gapVal)}L Gap (${overallKpis.worstCity.frVal.toFixed(1)}%)` : "—"}
          </div>
        </div>
      </div>

      {/* ── Comprehensive Filter Bar ── */}
      <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-sm space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
          {/* PO Date Range */}
          <div className="sm:col-span-2 md:col-span-2 lg:col-span-2">
            <div className="flex items-center justify-between mb-1">
              <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                PO Date Range
              </label>
              <div className="flex items-center gap-1">
                {DATE_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    onClick={() => applyPreset(p.days)}
                    className="px-1.5 py-0.5 rounded text-[10px] font-bold border border-slate-200 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 hover:text-purple-800 transition cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={fFrom}
                onChange={(e) => setFFrom(e.target.value)}
                min={d.meta.date_min}
                max={d.meta.date_max}
                className="w-1/2 border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-semibold bg-slate-50 focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
              <span className="text-slate-400 text-xs font-bold">→</span>
              <input
                type="date"
                value={fTo}
                onChange={(e) => setFTo(e.target.value)}
                min={d.meta.date_min}
                max={d.meta.date_max}
                className="w-1/2 border border-slate-300 rounded-xl px-2.5 py-2 text-xs font-semibold bg-slate-50 focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
            </div>
          </div>

          {/* Multi-Select Filters */}
          <MultiSelectDropdown
            label="Month"
            options={facets.month.map((m) => ({ key: m, label: m }))}
            selected={selMonths}
            onChange={setSelMonths}
            open={openDropdown === "month"}
            onToggle={() => setOpenDropdown(openDropdown === "month" ? null : "month")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="Trade / Platform"
            options={facets.trade.map((t) => ({ key: t, label: t }))}
            selected={selTrades}
            onChange={setSelTrades}
            open={openDropdown === "trade"}
            onToggle={() => setOpenDropdown(openDropdown === "trade" ? null : "trade")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="Region / State"
            options={facets.region.map((r) => ({ key: r, label: r }))}
            selected={selRegions}
            onChange={setSelRegions}
            open={openDropdown === "region"}
            onToggle={() => setOpenDropdown(openDropdown === "region" ? null : "region")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="City"
            options={facets.city.map((c) => ({ key: c, label: c }))}
            selected={selCities}
            onChange={setSelCities}
            open={openDropdown === "city"}
            onToggle={() => setOpenDropdown(openDropdown === "city" ? null : "city")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="Category"
            options={facets.category.map((c) => ({ key: c, label: c }))}
            selected={selCategories}
            onChange={setSelCategories}
            open={openDropdown === "category"}
            onToggle={() => setOpenDropdown(openDropdown === "category" ? null : "category")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="PO Status"
            options={facets.status.map((s) => ({ key: s, label: s }))}
            selected={selStatuses}
            onChange={setSelStatuses}
            open={openDropdown === "status"}
            onToggle={() => setOpenDropdown(openDropdown === "status" ? null : "status")}
            onClose={() => setOpenDropdown(null)}
          />
        </div>

        {/* Search Bar & Reset Actions */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="relative w-full sm:w-96">
            <input
              type="text"
              placeholder="Search by SKU name, MMD item code, or city..."
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-300 bg-slate-50 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
            <span className="absolute left-3 top-2 text-slate-400 text-xs">🔍</span>
            {globalSearch && (
              <button
                onClick={() => setGlobalSearch("")}
                className="absolute right-3 top-2 text-xs font-bold text-slate-400 hover:text-slate-600"
              >
                ✕
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center">
            <button
              onClick={resetAllFilters}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-rose-50 hover:border-rose-300 hover:text-rose-700 text-slate-600 font-bold text-xs transition cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        </div>
      </div>

      {/* ── VIEW TABS: CITY TABLES VS MULTI-METRIC LINE CHART ── */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          onClick={() => setActiveTab("tables")}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition cursor-pointer flex items-center gap-2 ${activeTab === "tables"
            ? "bg-purple-900 text-white shadow-md"
            : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-200"
            }`}
        >
          <span>📋 City × SKU Tables</span>
          <span
            className={`px-1.5 py-0.2 rounded-full text-[10px] ${activeTab === "tables" ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
              }`}
          >
            {cityGroups.length} Cities
          </span>
        </button>

        <button
          onClick={() => setActiveTab("linechart")}
          className={`px-4 py-2 text-xs font-bold rounded-xl transition cursor-pointer flex items-center gap-2 ${activeTab === "linechart"
            ? "bg-purple-900 text-white shadow-md"
            : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-200"
            }`}
        >
          <span>📈 Multi-Metric Line Chart &amp; MoM Trend</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-purple-100 text-purple-900 font-extrabold">
            {monthB} vs {monthA}
          </span>
        </button>
      </div>

      {/* ── TAB CONTENT 2: MULTI-METRIC LINE CHART (WITH LAST MONTH COMPARISON) ── */}
      {activeTab === "linechart" && (
        <div className="bg-white border border-slate-200 rounded-3xl p-5 shadow-sm space-y-5">
          {/* Chart Top Header & View Switcher */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xl">📈</span>
                <h2 className="text-base font-black text-slate-900 tracking-tight">
                  City Trend Line Chart &amp; MoM Comparison
                </h2>
                <span className="text-[11px] px-2.5 py-0.5 rounded-full font-bold bg-purple-100 text-purple-900 border border-purple-200">
                  {focusedCity ? `📍 ${focusedCity.toUpperCase()}` : "🌐 All Cities Combined"} ({monthB} vs {monthA})
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Day-by-day trajectory for PO Demand, GRN Fulfillment, and Unmet Deficit across Values (₹L) &amp; Quantities (Units) with {monthA} baseline overlay.
              </p>
            </div>

            {/* View Mode Controls & Export */}
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
                <button
                  onClick={() => {
                    setChartViewMode("all");
                    setShowPoVal(true);
                    setShowGrnVal(true);
                    setShowGapVal(true);
                    setShowPoQty(true);
                    setShowGrnQty(true);
                    setShowGapQty(true);
                    setShowFrLine(true);
                  }}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${chartViewMode === "all"
                    ? "bg-purple-900 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                    }`}
                >
                  📊 All Combined
                </button>
                <button
                  onClick={() => {
                    setChartViewMode("value");
                    setShowPoVal(true);
                    setShowGrnVal(true);
                    setShowGapVal(true);
                    setShowPoQty(false);
                    setShowGrnQty(false);
                    setShowGapQty(false);
                    setShowFrLine(false);
                  }}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${chartViewMode === "value"
                    ? "bg-purple-900 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                    }`}
                >
                  💰 Values (₹L)
                </button>
                <button
                  onClick={() => {
                    setChartViewMode("qty");
                    setShowPoVal(false);
                    setShowGrnVal(false);
                    setShowGapVal(false);
                    setShowPoQty(true);
                    setShowGrnQty(true);
                    setShowGapQty(true);
                    setShowFrLine(false);
                  }}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${chartViewMode === "qty"
                    ? "bg-purple-900 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                    }`}
                >
                  📦 Quantities (Units)
                </button>
                <button
                  onClick={() => {
                    setChartViewMode("fr");
                    setShowPoVal(false);
                    setShowGrnVal(false);
                    setShowGapVal(false);
                    setShowPoQty(false);
                    setShowGrnQty(false);
                    setShowGapQty(false);
                    setShowFrLine(true);
                  }}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${chartViewMode === "fr"
                    ? "bg-purple-900 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                    }`}
                >
                  🎯 Fill Rate %
                </button>
                <button
                  onClick={() => {
                    setChartViewMode("mom");
                    setShowPoVal(true);
                    setShowGrnVal(true);
                    setShowGapVal(true);
                    setShowPoQty(false);
                    setShowGrnQty(false);
                    setShowGapQty(false);
                    setShowFrLine(true);
                    setShowLastMonthBaseline(true);
                  }}
                  className={`px-3 py-1 rounded-lg transition cursor-pointer ${chartViewMode === "mom"
                    ? "bg-purple-900 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                    }`}
                >
                  ⚡ MoM Baseline
                </button>
              </div>

              <button
                onClick={exportLineChartCsv}
                className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 border border-slate-200 transition cursor-pointer flex items-center gap-1.5"
                title="Export Line Chart Data as CSV"
              >
                <span>Export CSV</span>
                <span>📥</span>
              </button>
            </div>
          </div>

          {/* City Quick Filter Selector Inside Chart */}
          <div className="space-y-1.5 bg-slate-50/70 p-3 rounded-2xl border border-slate-200/60">
            <div className="flex items-center justify-between text-xs font-bold text-slate-600">
              <span className="flex items-center gap-1.5">
                <span>📍</span>
                <span>Focus City for Line Chart:</span>
              </span>
              <span className="text-[11px] text-slate-400 font-normal">
                Click any city to switch chart telemetry instantly
              </span>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 custom-scrollbar">
              <button
                onClick={() => setFocusedCity(null)}
                className={`px-3 py-1 rounded-xl text-xs font-bold shrink-0 transition cursor-pointer ${focusedCity === null
                  ? "bg-purple-900 text-white shadow-xs"
                  : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-200"
                  }`}
              >
                🌐 All Cities ({cityGroups.length})
              </button>
              {cityGroups.map((cg) => {
                const isSelected = focusedCity === cg.city;
                return (
                  <button
                    key={cg.city}
                    onClick={() => setFocusedCity(isSelected ? null : cg.city)}
                    className={`px-2.5 py-1 rounded-xl text-xs font-bold shrink-0 transition cursor-pointer flex items-center gap-1.5 ${isSelected
                      ? "bg-purple-900 text-white shadow-xs"
                      : "bg-white text-slate-700 hover:bg-slate-100 border border-slate-200"
                      }`}
                  >
                    <span>{cg.city}</span>
                    <span
                      className={`text-[10px] px-1 rounded font-black ${isSelected ? "bg-white/20 text-white" : frPill(cg.frVal)
                        }`}
                    >
                      {cg.frVal.toFixed(0)}%
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Key Day Highlights Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl bg-blue-50/60 border border-blue-200/60">
              <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider block">
                📋 Peak PO Demand Day
              </span>
              <div className="text-sm font-black text-slate-900 mt-1">
                {peakPoDay ? `Day ${peakPoDay.dayNum}` : "N/A"}
              </div>
              <div className="text-[11px] text-blue-700 font-bold mt-0.5">
                {peakPoDay ? `₹${L2(peakPoDay.bPoVal)}L • ${L(peakPoDay.bPoQty, 0)} units` : "0"}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200/60">
              <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider block">
                🚚 Peak GRN Supply Day
              </span>
              <div className="text-sm font-black text-slate-900 mt-1">
                {peakGrnDay ? `Day ${peakGrnDay.dayNum}` : "N/A"}
              </div>
              <div className="text-[11px] text-emerald-700 font-bold mt-0.5">
                {peakGrnDay ? `₹${L2(peakGrnDay.bGrnVal)}L • ${L(peakGrnDay.bGrnQty, 0)} units` : "0"}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-rose-50/60 border border-rose-200/60">
              <span className="text-[10px] font-bold text-rose-700 uppercase tracking-wider block">
                ⚠️ Worst Deficit (Gap) Day
              </span>
              <div className="text-sm font-black text-slate-900 mt-1">
                {maxGapDay ? `Day ${maxGapDay.dayNum}` : "N/A"}
              </div>
              <div className="text-[11px] text-rose-700 font-bold mt-0.5">
                {maxGapDay ? `₹${L2(maxGapDay.bGapVal)}L • ${L(maxGapDay.bGapQty, 0)} units` : "0"}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-purple-50/60 border border-purple-200/60">
              <span className="text-[10px] font-bold text-purple-700 uppercase tracking-wider block">
                🎯 Best Fill Rate Day
              </span>
              <div className="text-sm font-black text-slate-900 mt-1">
                {bestFrDay ? `Day ${bestFrDay.dayNum}` : "N/A"}
              </div>
              <div className="text-[11px] text-purple-700 font-bold mt-0.5">
                {bestFrDay ? `${bestFrDay.bFr.toFixed(1)}% FR` : "0%"}
              </div>
            </div>
          </div>

          {/* Interactive Metric Series Toggle Pills */}
          <div className="flex flex-wrap items-center gap-2 pt-1 pb-1 border-y border-slate-100">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider mr-1">
              Toggle Series:
            </span>

            {/* PO Value */}
            <button
              onClick={() => setShowPoVal((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showPoVal
                ? "bg-blue-100 text-blue-700 border border-blue-300 shadow-xs"
                : "bg-slate-100 text-slate-400 border border-transparent opacity-60 hover:opacity-100"
                }`}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-blue-500 inline-block" />
              <span>PO Value (₹L)</span>
            </button>

            {/* PO Qty */}
            <button
              onClick={() => setShowPoQty((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showPoQty
                ? "bg-sky-100 text-sky-700 border border-sky-300 shadow-xs"
                : "bg-slate-100 text-slate-400 border border-transparent opacity-60 hover:opacity-100"
                }`}
            >
              <span className="w-2.5 h-1 border-t-2 border-dashed border-sky-500 inline-block" />
              <span>PO Qty (Units)</span>
            </button>

            {/* GRN Value */}
            <button
              onClick={() => setShowGrnVal((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showGrnVal
                ? "bg-emerald-100 text-emerald-700 border border-emerald-300 shadow-xs"
                : "bg-slate-100 text-slate-400 border border-transparent opacity-60 hover:opacity-100"
                }`}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
              <span>GRN Value (₹L)</span>
            </button>

            {/* GRN Qty */}
            <button
              onClick={() => setShowGrnQty((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showGrnQty
                ? "bg-teal-100 text-teal-700 border border-teal-300 shadow-xs"
                : "bg-slate-100 text-slate-400 border border-transparent opacity-60 hover:opacity-100"
                }`}
            >
              <span className="w-2.5 h-1 border-t-2 border-dashed border-teal-500 inline-block" />
              <span>GRN Qty (Units)</span>
            </button>

            {/* Gap Value */}
            <button
              onClick={() => setShowGapVal((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showGapVal
                ? "bg-rose-100 text-rose-700 border border-rose-300 shadow-xs"
                : "bg-slate-100 text-slate-400 border border-transparent opacity-60 hover:opacity-100"
                }`}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" />
              <span>Gap Value (₹L)</span>
            </button>

            {/* Gap Qty */}
            <button
              onClick={() => setShowGapQty((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showGapQty
                ? "bg-amber-100 text-amber-700 border border-amber-300 shadow-xs"
                : "bg-slate-100 text-slate-400 border border-transparent opacity-60 hover:opacity-100"
                }`}
            >
              <span className="w-2.5 h-1 border-t-2 border-dashed border-amber-500 inline-block" />
              <span>Gap Qty (Units)</span>
            </button>

            {/* Fill Rate % */}
            <button
              onClick={() => setShowFrLine((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showFrLine
                ? "bg-purple-100 text-purple-700 border border-purple-300 shadow-xs"
                : "bg-slate-100 text-slate-400 border border-transparent opacity-60 hover:opacity-100"
                }`}
            >
              <span className="w-2.5 h-2.5 rounded-full bg-purple-500 inline-block" />
              <span>Fill Rate %</span>
            </button>

            {/* Last Month Baseline */}
            <button
              onClick={() => setShowLastMonthBaseline((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${showLastMonthBaseline
                ? "bg-slate-200 text-slate-800 border border-slate-400 shadow-xs"
                : "bg-slate-100 text-slate-400 border border-transparent opacity-60 hover:opacity-100"
                }`}
            >
              <span className="w-2.5 h-1 border-t-2 border-dashed border-slate-500 inline-block" />
              <span>{monthA} Baseline (MoM)</span>
            </button>
          </div>

          {/* SVG Interactive Line Chart Container */}
          <div className="relative bg-slate-50/50 rounded-2xl p-4 border border-slate-200/80 overflow-hidden">
            {chartPoints.length === 0 ? (
              <div className="h-64 flex flex-col items-center justify-center text-slate-400 space-y-2">
                <span className="text-3xl">📭</span>
                <span className="text-xs font-bold">No day trend data available for current selection</span>
              </div>
            ) : (
              <div className="w-full">
                <svg
                  ref={lineChartSvgRef}
                  viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                  className="w-full h-auto overflow-visible select-none cursor-crosshair"
                  onMouseMove={handleChartMouseMove}
                  onMouseLeave={() => setHoveredDayIdx(null)}
                >
                  <defs>
                    {/* Gradients */}
                    <linearGradient id="poValGradCity" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.25" />
                      <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.0" />
                    </linearGradient>
                    <linearGradient id="grnValGradCity" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity="0.25" />
                      <stop offset="100%" stopColor="#10b981" stopOpacity="0.0" />
                    </linearGradient>
                    <linearGradient id="gapValGradCity" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#f43f5e" stopOpacity="0.2" />
                      <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.0" />
                    </linearGradient>
                  </defs>

                  {/* Horizontal Grid Lines & Y-Axis Labels */}
                  {[0, 0.25, 0.5, 0.75, 1].map((pct, idx) => {
                    const y = chartPad.top + innerH - pct * innerH;
                    const valLakhs = (pct * maxChartVal).toFixed(1);
                    const qtyUnits = Math.round(pct * maxChartQty);
                    const frPct = Math.round(pct * 100);

                    return (
                      <g key={idx}>
                        <line
                          x1={chartPad.left}
                          y1={y}
                          x2={chartPad.left + innerW}
                          y2={y}
                          stroke="currentColor"
                          className="text-slate-200"
                          strokeDasharray="3 3"
                        />
                        {/* Left Y-Axis: Value (₹ Lakhs) */}
                        <text
                          x={chartPad.left - 10}
                          y={y + 4}
                          textAnchor="end"
                          className="text-[10px] font-bold fill-slate-400"
                        >
                          ₹{valLakhs}L
                        </text>

                        {/* Right Y-Axis: Quantity (Units) / FR % */}
                        <text
                          x={chartPad.left + innerW + 10}
                          y={y + 4}
                          textAnchor="start"
                          className="text-[10px] font-bold fill-slate-400"
                        >
                          {chartViewMode === "fr" ? `${frPct}%` : `${qtyUnits}`}
                        </text>
                      </g>
                    );
                  })}

                  {/* X-Axis Vertical Day Grid & Labels */}
                  {chartPoints.map((p, idx) => {
                    const isEveryFifth = p.dayNum === 1 || p.dayNum % 5 === 0 || p.dayNum === 31 || idx === chartPoints.length - 1;
                    return (
                      <g key={p.key}>
                        {isEveryFifth && (
                          <line
                            x1={p.x}
                            y1={chartPad.top}
                            x2={p.x}
                            y2={chartPad.top + innerH}
                            stroke="currentColor"
                            className="text-slate-200/60"
                            strokeDasharray="2 4"
                          />
                        )}
                        {isEveryFifth && (
                          <text
                            x={p.x}
                            y={chartPad.top + innerH + 18}
                            textAnchor="middle"
                            className={`text-[10px] font-bold ${hoveredDayIdx === idx
                              ? "fill-purple-900 font-black text-xs"
                              : "fill-slate-400"
                              }`}
                          >
                            D{p.dayNum}
                          </text>
                        )}
                      </g>
                    );
                  })}

                  {/* Area Under Curves */}
                  {showPoVal && (
                    <path d={makeAreaPath("yPoVal")} fill="url(#poValGradCity)" />
                  )}
                  {showGrnVal && (
                    <path d={makeAreaPath("yGrnVal")} fill="url(#grnValGradCity)" />
                  )}
                  {showGapVal && (
                    <path d={makeAreaPath("yGapVal")} fill="url(#gapValGradCity)" />
                  )}

                  {/* Last Month Baseline Lines (MoM Comparison) */}
                  {showLastMonthBaseline && (
                    <>
                      <path
                        d={makeLinePath("yLastPoVal")}
                        fill="none"
                        stroke="#64748b"
                        strokeWidth="2"
                        strokeDasharray="6 4"
                        opacity="0.7"
                      />
                      <path
                        d={makeLinePath("yLastGrnVal")}
                        fill="none"
                        stroke="#059669"
                        strokeWidth="1.5"
                        strokeDasharray="4 4"
                        opacity="0.6"
                      />
                      <path
                        d={makeLinePath("yLastFr")}
                        fill="none"
                        stroke="#a855f7"
                        strokeWidth="1.5"
                        strokeDasharray="3 3"
                        opacity="0.6"
                      />
                    </>
                  )}

                  {/* Series Stroke Lines */}
                  {/* 1. PO Value (Solid Blue) */}
                  {showPoVal && (
                    <path
                      d={makeLinePath("yPoVal")}
                      fill="none"
                      stroke="#3b82f6"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  {/* 2. PO Qty (Dashed Sky) */}
                  {showPoQty && (
                    <path
                      d={makeLinePath("yPoQty")}
                      fill="none"
                      stroke="#0284c7"
                      strokeWidth="2"
                      strokeDasharray="5 3"
                      strokeLinecap="round"
                    />
                  )}

                  {/* 3. GRN Value (Solid Emerald) */}
                  {showGrnVal && (
                    <path
                      d={makeLinePath("yGrnVal")}
                      fill="none"
                      stroke="#10b981"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  {/* 4. GRN Qty (Dashed Teal) */}
                  {showGrnQty && (
                    <path
                      d={makeLinePath("yGrnQty")}
                      fill="none"
                      stroke="#0d9488"
                      strokeWidth="2"
                      strokeDasharray="5 3"
                      strokeLinecap="round"
                    />
                  )}

                  {/* 5. Gap Value (Solid Rose) */}
                  {showGapVal && (
                    <path
                      d={makeLinePath("yGapVal")}
                      fill="none"
                      stroke="#f43f5e"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  {/* 6. Gap Qty (Dashed Amber) */}
                  {showGapQty && (
                    <path
                      d={makeLinePath("yGapQty")}
                      fill="none"
                      stroke="#d97706"
                      strokeWidth="2"
                      strokeDasharray="5 3"
                      strokeLinecap="round"
                    />
                  )}

                  {/* 7. Fill Rate % (Solid Purple) */}
                  {showFrLine && (
                    <path
                      d={makeLinePath("yFr")}
                      fill="none"
                      stroke="#8b5cf6"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  )}

                  {/* Data Points on Line Chart */}
                  {chartPoints.map((p, idx) => {
                    const isHovered = hoveredDayIdx === idx;
                    return (
                      <g key={p.key}>
                        {/* PO Value Point */}
                        {showPoVal && (
                          <circle
                            cx={p.x}
                            cy={p.yPoVal}
                            r={isHovered ? 6 : 3}
                            fill="#3b82f6"
                            stroke="#ffffff"
                            strokeWidth={isHovered ? 2.5 : 1}
                            className="transition-all duration-150"
                          />
                        )}

                        {/* GRN Value Point */}
                        {showGrnVal && (
                          <circle
                            cx={p.x}
                            cy={p.yGrnVal}
                            r={isHovered ? 6 : 3}
                            fill="#10b981"
                            stroke="#ffffff"
                            strokeWidth={isHovered ? 2.5 : 1}
                            className="transition-all duration-150"
                          />
                        )}

                        {/* Gap Value Point */}
                        {showGapVal && (
                          <circle
                            cx={p.x}
                            cy={p.yGapVal}
                            r={isHovered ? 6 : 3}
                            fill="#f43f5e"
                            stroke="#ffffff"
                            strokeWidth={isHovered ? 2.5 : 1}
                            className="transition-all duration-150"
                          />
                        )}

                        {/* Fill Rate Point */}
                        {showFrLine && (
                          <circle
                            cx={p.x}
                            cy={p.yFr}
                            r={isHovered ? 6.5 : 3.5}
                            fill="#8b5cf6"
                            stroke="#ffffff"
                            strokeWidth={isHovered ? 2.5 : 1}
                            className="transition-all duration-150"
                          />
                        )}
                      </g>
                    );
                  })}

                  {/* Active Hover Crosshair Line */}
                  {hoveredDayIdx !== null && chartPoints[hoveredDayIdx] && (
                    <g pointerEvents="none">
                      <line
                        x1={chartPoints[hoveredDayIdx].x}
                        y1={chartPad.top}
                        x2={chartPoints[hoveredDayIdx].x}
                        y2={chartPad.top + innerH}
                        stroke="#7e22ce"
                        strokeWidth="2"
                        strokeDasharray="4 3"
                      />
                      <circle
                        cx={chartPoints[hoveredDayIdx].x}
                        cy={chartPad.top + innerH}
                        r="4"
                        fill="#7e22ce"
                      />
                    </g>
                  )}
                </svg>

                {/* Floating Interactive Day Tooltip Card */}
                {hoveredDayIdx !== null && chartPoints[hoveredDayIdx] && (
                  <div className="mt-3 p-4 rounded-2xl bg-white border-2 border-purple-300 shadow-xl space-y-3 animate-in fade-in zoom-in-95 duration-150">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <div className="flex items-center gap-2">
                        <span className="w-7 h-7 rounded-lg bg-purple-100 text-purple-900 font-black text-xs grid place-items-center">
                          D{chartPoints[hoveredDayIdx].dayNum}
                        </span>
                        <div>
                          <div className="text-xs font-black text-slate-900">
                            Day {chartPoints[hoveredDayIdx].dayNum} Performance ({focusedCity || "All Cities"})
                          </div>
                          <div className="text-[10px] text-slate-400 font-semibold">
                            Date: {chartPoints[hoveredDayIdx].dateB || `${monthB} Day ${chartPoints[hoveredDayIdx].dayNum}`} • {chartPoints[hoveredDayIdx].bPoCount || 0} Orders
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className={`text-xs px-2.5 py-0.5 rounded-full font-black border ${frPill(chartPoints[hoveredDayIdx].bFr)}`}>
                          {chartPoints[hoveredDayIdx].bFr.toFixed(1)}% FR
                        </span>
                      </div>
                    </div>

                    {/* Metrics Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      {/* PO Demand */}
                      <div className="p-2.5 rounded-xl bg-blue-50/50 border border-blue-100">
                        <span className="text-[10px] font-bold text-blue-700 block">
                          📋 PO Demand
                        </span>
                        <div className="text-sm font-black text-blue-700 mt-0.5">
                          ₹{L2(chartPoints[hoveredDayIdx].bPoVal)}L
                        </div>
                        <div className="text-[10px] text-slate-500 font-medium">
                          {L(chartPoints[hoveredDayIdx].bPoQty, 0)} units
                        </div>
                      </div>

                      {/* GRN Supplied */}
                      <div className="p-2.5 rounded-xl bg-emerald-50/50 border border-emerald-100">
                        <span className="text-[10px] font-bold text-emerald-700 block">
                          🚚 GRN Supplied
                        </span>
                        <div className="text-sm font-black text-emerald-700 mt-0.5">
                          ₹{L2(chartPoints[hoveredDayIdx].bGrnVal)}L
                        </div>
                        <div className="text-[10px] text-slate-500 font-medium">
                          {L(chartPoints[hoveredDayIdx].bGrnQty, 0)} units
                        </div>
                      </div>

                      {/* Unmet Gap */}
                      <div className="p-2.5 rounded-xl bg-rose-50/50 border border-rose-100">
                        <span className="text-[10px] font-bold text-rose-700 block">
                          ⚠️ Unmet Gap
                        </span>
                        <div className="text-sm font-black text-rose-700 mt-0.5">
                          ₹{L2(chartPoints[hoveredDayIdx].bGapVal)}L
                        </div>
                        <div className="text-[10px] text-slate-500 font-medium">
                          {L(chartPoints[hoveredDayIdx].bGapQty, 0)} units
                        </div>
                      </div>

                      {/* Last Month MoM Comparison */}
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                        <span className="text-[10px] font-bold text-slate-500 block">
                          📅 {monthA} Baseline
                        </span>
                        <div className="text-[11px] font-bold text-slate-800 mt-0.5">
                          PO ₹{L2(chartPoints[hoveredDayIdx].aPoVal)}L • {chartPoints[hoveredDayIdx].aFr.toFixed(1)}% FR
                        </div>
                        <div className="text-[10px] text-slate-500 font-medium mt-0.5">
                          MoM Δ Gap: ₹{L2(chartPoints[hoveredDayIdx].deltaGapVal)}L
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Daily Quick Summary Scroller */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-slate-500">
              <span>📅 Quick Daily Timeline (Days 1–31)</span>
              <span className="text-[11px] font-normal text-slate-400">Hover or click to view Day metrics</span>
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-2 custom-scrollbar">
              {chartDays.map((cd, idx) => (
                <button
                  key={cd.key}
                  onMouseEnter={() => setHoveredDayIdx(idx)}
                  className={`p-2 rounded-xl text-left shrink-0 min-w-[90px] border transition cursor-pointer ${hoveredDayIdx === idx
                    ? "border-purple-500 bg-purple-50 shadow-xs"
                    : "border-slate-200 bg-slate-50/70 hover:border-slate-300"
                    }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-bold text-slate-800">
                    <span>Day {cd.dayNum}</span>
                    <span className={`text-[9px] px-1 rounded font-black ${frPill(cd.bFr)}`}>
                      {cd.bFr.toFixed(0)}%
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 mt-1">
                    PO: <strong className="text-slate-700">₹{L2(cd.bPoVal)}L</strong>
                  </div>
                  <div className="text-[10px] text-rose-600 font-semibold">
                    Gap: <strong>₹{L2(cd.bGapVal)}L</strong>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ── TAB CONTENT 1: CITY × SKU TABLES ── */}
      {activeTab === "tables" && (
        <>
          {/* ── City Quick Navigation Jump Pills & Sorting Controls ── */}
          <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-sm space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-black uppercase tracking-wider text-slate-700">
                  City Navigation & Quick Switcher:
                </span>
                <button
                  onClick={() => setFocusedCity(null)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold transition cursor-pointer ${focusedCity === null
                    ? "bg-purple-900 text-white shadow-sm"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                >
                  Show All Cities ({cityGroups.length})
                </button>
                <div className="flex items-center gap-1.5 ml-2">
                  <button
                    onClick={expandAll}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-slate-200 text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                  >
                    Expand All
                  </button>
                  <button
                    onClick={collapseAll}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-bold border border-slate-200 text-slate-600 hover:bg-slate-100 transition cursor-pointer"
                  >
                    Collapse All
                  </button>
                </div>
              </div>

              {/* City Table Sort By Controls */}
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Sort Cities By:
                </span>
                <select
                  value={citySortBy}
                  onChange={(e) => setCitySortBy(e.target.value as CitySortKey)}
                  className="border border-slate-300 rounded-xl px-2.5 py-1.5 text-xs font-bold bg-slate-50 focus:outline-none focus:ring-2 focus:ring-purple-500 cursor-pointer"
                >
                  <option value="gapVal">Highest Gap / Deficit (₹L)</option>
                  <option value="frVal">Fill Rate % (Lowest/Highest)</option>
                  <option value="poVal">Total PO Value (₹L)</option>
                  <option value="grnVal">Total Supplied Value (₹L)</option>
                  <option value="city">City Name (Alphabetical)</option>
                  <option value="skuCount">Total SKU Count</option>
                  <option value="poCount">Total PO Count</option>
                </select>

                <button
                  onClick={() => setCitySortDir((d) => (d === "asc" ? "desc" : "asc"))}
                  className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-purple-50 hover:border-purple-300 font-bold text-xs text-purple-900 transition cursor-pointer"
                  title="Toggle Sort Direction"
                >
                  {citySortDir === "desc" ? "↓ High to Low" : "↑ Low to High"}
                </button>

                <div className="flex items-center gap-1 ml-auto sm:ml-2">
                  <button
                    onClick={expandAll}
                    className="px-2.5 py-1.5 rounded-xl border border-purple-200 bg-purple-50 hover:bg-purple-100 font-bold text-xs text-purple-900 transition cursor-pointer"
                  >
                    Expand All
                  </button>
                  <button
                    onClick={collapseAll}
                    className="px-2.5 py-1.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 font-bold text-xs text-slate-700 transition cursor-pointer"
                  >
                    Collapse All
                  </button>
                </div>
              </div>
            </div>

            {/* Scrollable City Pills Strip */}
            <div className="flex items-center gap-2 overflow-x-auto pb-1 custom-scrollbar">
              {cityGroups.map((cg) => {
                const isSelected = focusedCity === cg.city;
                return (
                  <button
                    key={cg.city}
                    onClick={() => {
                      if (focusedCity === cg.city) {
                        setFocusedCity(null);
                      } else {
                        setFocusedCity(cg.city);
                        // Ensure it is expanded
                        setCollapsedCities((prev) => ({ ...prev, [cg.city]: false }));
                      }
                    }}
                    className={`shrink-0 flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold border transition cursor-pointer ${isSelected
                      ? "bg-purple-900 text-white border-purple-900 shadow-md"
                      : "bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800"
                      }`}
                  >
                    <span>📍 {cg.city}</span>
                    <span
                      className={`px-1.5 py-0.2 rounded text-[10px] font-extrabold ${isSelected ? "bg-white/20 text-white" : frPill(cg.frVal)
                        }`}
                    >
                      {cg.frVal.toFixed(0)}%
                    </span>
                    <span
                      className={`text-[10px] font-bold ${isSelected ? "text-rose-200" : "text-rose-600"
                        }`}
                    >
                      {cg.gapVal > 0 ? `₹${L2(cg.gapVal)}L` : "0 Gap"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}

      {/* ── Separate City Tables ── */}
      <div className="space-y-6">
        {displayedCityGroups.length === 0 ? (
          <div className="bg-white rounded-3xl p-12 text-center text-slate-400 border border-slate-200 shadow-sm">
            <span className="text-4xl block mb-2">🏙️</span>
            <p className="text-base font-bold text-slate-700">No City Data Matching Selection</p>
            <p className="text-xs text-slate-400 mt-1">Try resetting or adjusting the filter criteria above.</p>
          </div>
        ) : (
          displayedCityGroups.map((cg, cityIdx) => {
            const isCollapsed = isCityCollapsed(cg.city, cityIdx);
            const citySearch = citySearchQueries[cg.city] || "";
            const skuSort = citySkuSorts[cg.city] || { key: "gapVal", dir: "desc" };
            const limit = citySkuLimits[cg.city] || 25;

            // Filter & sort SKUs for this city
            let citySkus = [...cg.skus];
            if (citySearch.trim()) {
              const q = citySearch.toLowerCase();
              citySkus = citySkus.filter(
                (s) =>
                  s.skuName.toLowerCase().includes(q) ||
                  s.category.toLowerCase().includes(q) ||
                  s.mmdCode.toLowerCase().includes(q)
              );
            }

            citySkus.sort((a, b) => {
              let diff = 0;
              if (skuSort.key === "skuName") {
                diff = a.skuName.localeCompare(b.skuName);
              } else if (skuSort.key === "category") {
                diff = a.category.localeCompare(b.category);
              } else {
                diff = (a[skuSort.key] as number) - (b[skuSort.key] as number);
              }
              return skuSort.dir === "desc" ? -diff : diff;
            });

            return (
              <div
                key={cg.city}
                id={`city-table-${cg.city}`}
                className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden transition-all"
              >
                {/* ── City Card Header ── */}
                <div className="p-4 sm:p-5 border-b border-slate-100 bg-gradient-to-r from-slate-50 via-white to-purple-50/30">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    {/* City Title & Depo Info */}
                    <div className="flex items-start sm:items-center gap-3">
                      <div className="w-11 h-11 rounded-2xl bg-purple-100 border border-purple-200 grid place-items-center text-xl shrink-0">
                        📍
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h2 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
                            {cg.city}
                          </h2>
                          <span className="px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-bold text-xs">
                            {cg.region}
                          </span>
                          {cg.depo && cg.depo !== "—" && (
                            <span className="px-2 py-0.5 rounded-lg bg-purple-50 text-purple-900 border border-purple-200 font-semibold text-xs">
                              🏢 {cg.depo}
                            </span>
                          )}
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-xs font-black border ${frPill(
                              cg.frVal
                            )}`}
                          >
                            Fill Rate: {cg.frVal.toFixed(1)}%
                          </span>
                        </div>
                        <p className="text-[11px] font-semibold text-slate-400 mt-0.5">
                          {cg.skus.length} Active SKUs · {cg.poCount} Orders (POs) · Del: {cg.delLocation}
                        </p>
                      </div>
                    </div>

                    {/* City KPI Badges */}
                    <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
                      <div className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-right">
                        <div className="text-[10px] font-extrabold uppercase text-slate-400">PO Value</div>
                        <div className="text-xs sm:text-sm font-black text-purple-950">₹{L2(cg.poVal)}L</div>
                        <div className="text-[10px] font-semibold text-slate-500">{L(cg.poQty, 0)} Units</div>
                      </div>

                      <div className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-right">
                        <div className="text-[10px] font-extrabold uppercase text-emerald-600">Supplied</div>
                        <div className="text-xs sm:text-sm font-black text-emerald-700">₹{L2(cg.grnVal)}L</div>
                        <div className="text-[10px] font-semibold text-emerald-600">{L(cg.grnQty, 0)} Units</div>
                      </div>

                      <div className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-right">
                        <div className="text-[10px] font-extrabold uppercase text-rose-600">Gap (Deficit)</div>
                        <div className="text-xs sm:text-sm font-black text-rose-700">₹{L2(cg.gapVal)}L</div>
                        <div className="text-[10px] font-bold text-rose-600">-{L(cg.gapQty, 0)} Units</div>
                      </div>

                      <button
                        onClick={() => toggleCollapse(cg.city, cityIdx)}
                        className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs transition cursor-pointer flex items-center gap-1 shrink-0"
                      >
                        <span>{isCollapsed ? "▼ Expand" : "▲ Collapse"}</span>
                      </button>
                    </div>
                  </div>

                  {/* Search within this City table */}
                  {!isCollapsed && (
                    <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between gap-3 flex-wrap">
                      <div className="relative w-full sm:w-72">
                        <input
                          type="text"
                          placeholder={`Search SKUs in ${cg.city}...`}
                          value={citySearch}
                          onChange={(e) =>
                            setCitySearchQueries((prev) => ({
                              ...prev,
                              [cg.city]: e.target.value,
                            }))
                          }
                          className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-purple-500"
                        />
                        <span className="absolute left-2.5 top-1.5 text-xs text-slate-400">🔍</span>
                        {citySearch && (
                          <button
                            onClick={() =>
                              setCitySearchQueries((prev) => ({
                                ...prev,
                                [cg.city]: "",
                              }))
                            }
                            className="absolute right-2.5 top-1.5 text-xs font-bold text-slate-400 hover:text-slate-600"
                          >
                            ✕
                          </button>
                        )}
                      </div>

                      <div className="text-[11px] font-semibold text-slate-500">
                        Showing {citySkus.length} of {cg.skus.length} SKUs for {cg.city}
                      </div>
                    </div>
                  )}
                </div>

                {/* ── City SKU Table Content ── */}
                {!isCollapsed && (
                  <>
                    <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse min-w-[900px]">
                      <thead>
                        <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-black uppercase tracking-wider text-slate-500">
                          <th className="py-3 px-3 w-10 text-center">#</th>
                          <th
                            className="py-3 px-4 cursor-pointer hover:text-purple-700 transition"
                            onClick={() => toggleCitySkuSort(cg.city, "skuName")}
                          >
                            <div className="flex items-center gap-1">
                              <span>SKU Name / Product</span>
                              {skuSort.key === "skuName" && (
                                <span>{skuSort.dir === "asc" ? "▲" : "▼"}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="py-3 px-3 cursor-pointer hover:text-purple-700 transition"
                            onClick={() => toggleCitySkuSort(cg.city, "category")}
                          >
                            <div className="flex items-center gap-1">
                              <span>Category</span>
                              {skuSort.key === "category" && (
                                <span>{skuSort.dir === "asc" ? "▲" : "▼"}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="py-3 px-3 text-right cursor-pointer hover:text-purple-700 transition"
                            onClick={() => toggleCitySkuSort(cg.city, "poQty")}
                          >
                            <div className="flex items-center justify-end gap-1">
                              <span>PO Qty</span>
                              {skuSort.key === "poQty" && (
                                <span>{skuSort.dir === "asc" ? "▲" : "▼"}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="py-3 px-3 text-right cursor-pointer hover:text-purple-700 transition"
                            onClick={() => toggleCitySkuSort(cg.city, "poVal")}
                          >
                            <div className="flex items-center justify-end gap-1">
                              <span>PO Val (₹L)</span>
                              {skuSort.key === "poVal" && (
                                <span>{skuSort.dir === "asc" ? "▲" : "▼"}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="py-3 px-3 text-right cursor-pointer hover:text-emerald-700 transition"
                            onClick={() => toggleCitySkuSort(cg.city, "grnQty")}
                          >
                            <div className="flex items-center justify-end gap-1">
                              <span>GRN Qty</span>
                              {skuSort.key === "grnQty" && (
                                <span>{skuSort.dir === "asc" ? "▲" : "▼"}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="py-3 px-3 text-right cursor-pointer hover:text-emerald-700 transition"
                            onClick={() => toggleCitySkuSort(cg.city, "grnVal")}
                          >
                            <div className="flex items-center justify-end gap-1">
                              <span>GRN Val (₹L)</span>
                              {skuSort.key === "grnVal" && (
                                <span>{skuSort.dir === "asc" ? "▲" : "▼"}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="py-3 px-3 text-right cursor-pointer hover:text-rose-700 transition"
                            onClick={() => toggleCitySkuSort(cg.city, "gapQty")}
                          >
                            <div className="flex items-center justify-end gap-1 text-rose-600">
                              <span>Gap Qty</span>
                              {skuSort.key === "gapQty" && (
                                <span>{skuSort.dir === "asc" ? "▲" : "▼"}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="py-3 px-3 text-right cursor-pointer hover:text-rose-700 transition"
                            onClick={() => toggleCitySkuSort(cg.city, "gapVal")}
                          >
                            <div className="flex items-center justify-end gap-1 text-rose-600">
                              <span>Gap Val (₹L)</span>
                              {skuSort.key === "gapVal" && (
                                <span>{skuSort.dir === "asc" ? "▲" : "▼"}</span>
                              )}
                            </div>
                          </th>
                          <th
                            className="py-3 px-4 text-center cursor-pointer hover:text-purple-700 transition"
                            onClick={() => toggleCitySkuSort(cg.city, "frVal")}
                          >
                            <div className="flex items-center justify-center gap-1">
                              <span>Fill Rate %</span>
                              {skuSort.key === "frVal" && (
                                <span>{skuSort.dir === "asc" ? "▲" : "▼"}</span>
                              )}
                            </div>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {citySkus.length === 0 ? (
                          <tr>
                            <td colSpan={10} className="py-8 text-center text-slate-400 font-semibold">
                              No matching SKUs in this city
                            </td>
                          </tr>
                        ) : (
                          citySkus.slice(0, limit).map((s, idx) => {
                            const hasGap = s.gapVal > 0;
                            return (
                              <tr
                                key={s.skuKey}
                                className={`hover:bg-purple-50/40 transition-colors ${hasGap ? "" : "opacity-90"
                                  }`}
                              >
                                <td className="py-2.5 px-3 text-center text-slate-400 font-mono text-[11px]">
                                  {idx + 1}
                                </td>

                                {/* SKU Name & Icon */}
                                <td className="py-2.5 px-4 font-semibold text-slate-900">
                                  <div className="flex items-center gap-2.5">
                                    <div
                                      onClick={() =>
                                        setSkuPopup({
                                          icon: s.icon,
                                          name: s.skuName,
                                          stats: [
                                            { label: "City", value: cg.city },
                                            { label: "Category", value: s.category },
                                            { label: "MMD Code", value: s.mmdCode || "—" },
                                            { label: "PO Qty", value: `${L(s.poQty, 0)} units${s.unitsPerBox ? ` (${formatBoxQty(s.poQty, s.unitsPerBox)})` : ""}` },
                                            { label: "PO Value", value: `₹${L2(s.poVal)}L` },
                                            { label: "GRN Qty", value: `${L(s.grnQty, 0)} units${s.unitsPerBox && s.grnQty > 0 ? ` (${formatBoxQty(s.grnQty, s.unitsPerBox)})` : ""}` },
                                            { label: "Units Per Box", value: s.unitsPerBox ? `${s.unitsPerBox} units/box` : "—", cls: s.unitsPerBox ? "text-indigo-600 font-bold" : undefined },
                                            { label: "GRN Value", value: `₹${L2(s.grnVal)}L` },
                                            {
                                              label: "Gap (Deficit)",
                                              value: `-${L(s.gapQty, 0)} (₹${L2(s.gapVal)}L)`,
                                              cls: "text-rose-600 font-bold",
                                            },
                                            { label: "Fill Rate", value: `${s.frVal.toFixed(1)}%` },
                                          ],
                                        })
                                      }
                                      className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 grid place-items-center shrink-0 overflow-hidden cursor-pointer hover:scale-110 transition-transform"
                                    >
                                      {s.icon ? (
                                        // eslint-disable-next-line @next/next/no-img-element
                                        <img src={s.icon} alt="" className="max-w-full max-h-full object-contain" />
                                      ) : (
                                        <span className="text-sm">🥛</span>
                                      )}
                                    </div>
                                    <div className="min-w-0">
                                      <div
                                        onClick={() =>
                                          setSkuPopup({
                                            icon: s.icon,
                                            name: s.skuName,
                                            stats: [
                                              { label: "City", value: cg.city },
                                              { label: "Category", value: s.category },
                                              { label: "MMD Code", value: s.mmdCode || "—" },
                                              { label: "PO Qty", value: `${L(s.poQty, 0)} units${s.unitsPerBox ? ` (${formatBoxQty(s.poQty, s.unitsPerBox)})` : ""}` },
                                              { label: "PO Value", value: `₹${L2(s.poVal)}L` },
                                              { label: "GRN Qty", value: `${L(s.grnQty, 0)} units${s.unitsPerBox && s.grnQty > 0 ? ` (${formatBoxQty(s.grnQty, s.unitsPerBox)})` : ""}` },
                                              { label: "Units Per Box", value: s.unitsPerBox ? `${s.unitsPerBox} units/box` : "—", cls: s.unitsPerBox ? "text-indigo-600 font-bold" : undefined },
                                              { label: "GRN Value", value: `₹${L2(s.grnVal)}L` },
                                              {
                                                label: "Gap (Deficit)",
                                                value: `-${L(s.gapQty, 0)} (₹${L2(s.gapVal)}L)`,
                                                cls: "text-rose-600 font-bold",
                                              },
                                              { label: "Fill Rate", value: `${s.frVal.toFixed(1)}%` },
                                            ],
                                          })
                                        }
                                        className="hover:text-purple-700 transition cursor-pointer font-bold truncate max-w-xs"
                                        title={s.skuName}
                                      >
                                        {s.skuName}
                                      </div>
                                      {s.mmdCode && (
                                        <div className="text-[10px] font-mono text-slate-400">
                                          #{s.mmdCode}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                </td>

                                {/* Category */}
                                <td className="py-2.5 px-3 text-slate-600 font-medium">
                                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-[11px] font-semibold">
                                    {s.category}
                                  </span>
                                </td>

                                {/* PO Qty */}
                                <td className="py-2.5 px-3 text-right">
                                  <div className="font-medium text-slate-700">{L(s.poQty, 0)}</div>
                                  {s.unitsPerBox ? (
                                    <div className="text-[10px] text-indigo-600 font-medium whitespace-nowrap" title={`${s.unitsPerBox} units per box`}>
                                      📦 {formatBoxQty(s.poQty, s.unitsPerBox)}
                                      <span className="text-slate-400 font-normal"> ({s.unitsPerBox}/bx)</span>
                                    </div>
                                  ) : (
                                    <div className="text-[10px] text-slate-400">units</div>
                                  )}
                                </td>

                                {/* PO Value */}
                                <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                                  ₹{L2(s.poVal)}
                                </td>

                                {/* GRN Qty */}
                                <td className="py-2.5 px-3 text-right">
                                  <div className="font-medium text-emerald-700">{L(s.grnQty, 0)}</div>
                                  {s.unitsPerBox && s.grnQty > 0 ? (
                                    <div className="text-[10px] text-emerald-600 font-medium whitespace-nowrap">
                                      📦 {formatBoxQty(s.grnQty, s.unitsPerBox)}
                                    </div>
                                  ) : null}
                                </td>

                                {/* GRN Value */}
                                <td className="py-2.5 px-3 text-right font-bold text-emerald-700">
                                  ₹{L2(s.grnVal)}
                                </td>

                                {/* Gap Qty */}
                                <td className="py-2.5 px-3 text-right font-bold text-rose-600">
                                  {s.gapQty > 0 ? `-${L(s.gapQty, 0)}` : "0"}
                                </td>

                                {/* Gap Value */}
                                <td className="py-2.5 px-3 text-right font-black text-rose-700">
                                  {s.gapVal > 0 ? `₹${L2(s.gapVal)}L` : "₹0.00"}
                                </td>

                                {/* Fill Rate % Badge */}
                                <td className="py-2.5 px-4 text-center">
                                  <span
                                    className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-extrabold border ${frPill(
                                      s.frVal
                                    )}`}
                                  >
                                    {s.frVal.toFixed(1)}%
                                  </span>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>

                      {/* City Table Subtotal Row */}
                      <tfoot>
                        <tr className="bg-slate-100/90 font-black border-t-2 border-slate-300 text-xs">
                          <td className="py-3 px-3 text-center text-slate-400">Σ</td>
                          <td className="py-3 px-4 text-purple-950 font-black" colSpan={2}>
                            {cg.city.toUpperCase()} TOTAL ({cg.skus.length} SKUs)
                          </td>
                          <td className="py-3 px-3 text-right text-slate-900 font-black">
                            {L(cg.poQty, 0)}
                          </td>
                          <td className="py-3 px-3 text-right text-purple-950 font-black">
                            ₹{L2(cg.poVal)}L
                          </td>
                          <td className="py-3 px-3 text-right text-emerald-800 font-black">
                            {L(cg.grnQty, 0)}
                          </td>
                          <td className="py-3 px-3 text-right text-emerald-800 font-black">
                            ₹{L2(cg.grnVal)}L
                          </td>
                          <td className="py-3 px-3 text-right text-rose-700 font-black">
                            {cg.gapQty > 0 ? `-${L(cg.gapQty, 0)}` : "0"}
                          </td>
                          <td className="py-3 px-3 text-right text-rose-800 font-black">
                            ₹{L2(cg.gapVal)}L
                          </td>
                          <td className="py-3 px-4 text-center font-black">
                            <span
                              className={`inline-block px-3 py-1 rounded-full text-xs font-black border shadow-sm ${frPill(
                                cg.frVal
                              )}`}
                            >
                              {cg.frVal.toFixed(1)}%
                            </span>
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>

                  {citySkus.length > 25 && (
                    <div className="p-3 bg-purple-50/50 border-t border-purple-100 flex items-center justify-between text-xs">
                      <span className="text-slate-600 font-semibold">
                        Showing top {Math.min(limit, citySkus.length)} of {citySkus.length} SKUs in {cg.city}
                      </span>
                      {limit < citySkus.length ? (
                        <button
                          type="button"
                          onClick={() => setCitySkuLimits((prev) => ({ ...prev, [cg.city]: citySkus.length }))}
                          className="px-3 py-1 bg-purple-900 hover:bg-purple-950 text-white font-bold rounded-lg transition cursor-pointer"
                        >
                          Show All {citySkus.length} SKUs
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setCitySkuLimits((prev) => ({ ...prev, [cg.city]: 25 }))}
                          className="px-3 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold rounded-lg transition cursor-pointer"
                        >
                          Show Less (Top 25)
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
            );
          })
        )}
      </div>

      {/* ── Lightbox Sku Image Popup ── */}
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
