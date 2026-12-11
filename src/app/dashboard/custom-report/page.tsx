"use client";
import { fmtIN } from "@/lib/format";
import { loadDataset } from "@/lib/use-dataset";
import { facetOptions, skuOption, dateRangeFilter } from "@/lib/filter-cascade";
import { FilterOptionLabel, optionMatches, type FilterOption } from "../filter-option-label";

import { useEffect, useMemo, useState, useRef, useDeferredValue } from "react";
import Link from "next/link";
import UploadButton from "../upload-button";
import SyncStatus from "../sync-status";
import { mmdGroup } from "@/lib/mmd-mapping";
import { lookupDepoByCity } from "@/lib/depo-mapping";
import { matchSkuIcon } from "@/lib/sku-icon";
import SkuImagePopup from "../sku-image-popup";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";

/* ── Types & Interfaces ── */
type Data = {
  meta: any;
  dims: Record<string, string[]>;
  rows: number[][];
};

type ReportMode = "detailed" | "grouped" | "matrix";

interface FieldDef {
  id: string;
  label: string;
  shortLabel: string;
  group: "Dimensions" | "Product Info" | "Quantities" | "Financials" | "Performance";
  defaultSelectedDetailed: boolean;
  defaultSelectedGrouped: boolean;
  align: "left" | "center" | "right";
  isNumeric?: boolean;
}

const ALL_FIELDS: FieldDef[] = [
  // Dimensions
  { id: "poNumber", label: "PO Number", shortLabel: "PO #", group: "Dimensions", defaultSelectedDetailed: true, defaultSelectedGrouped: false, align: "left" },
  { id: "date", label: "PO Date (YYYY-MM-DD)", shortLabel: "PO Date", group: "Dimensions", defaultSelectedDetailed: true, defaultSelectedGrouped: false, align: "center" },
  { id: "month", label: "Month", shortLabel: "Month", group: "Dimensions", defaultSelectedDetailed: true, defaultSelectedGrouped: false, align: "left" },
  { id: "trade", label: "Trade / Platform", shortLabel: "Trade", group: "Dimensions", defaultSelectedDetailed: true, defaultSelectedGrouped: false, align: "left" },
  { id: "region", label: "Region", shortLabel: "Region", group: "Dimensions", defaultSelectedDetailed: true, defaultSelectedGrouped: false, align: "left" },
  { id: "city", label: "City", shortLabel: "City", group: "Dimensions", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "left" },
  { id: "depo", label: "Depo / Hub", shortLabel: "Depo", group: "Dimensions", defaultSelectedDetailed: false, defaultSelectedGrouped: false, align: "left" },
  { id: "state", label: "State", shortLabel: "State", group: "Dimensions", defaultSelectedDetailed: false, defaultSelectedGrouped: false, align: "left" },
  { id: "category", label: "Category", shortLabel: "Category", group: "Dimensions", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "left" },
  { id: "status", label: "PO Status", shortLabel: "Status", group: "Dimensions", defaultSelectedDetailed: true, defaultSelectedGrouped: false, align: "center" },
  { id: "expiryDate", label: "PO Expiry Date", shortLabel: "Expiry Date", group: "Dimensions", defaultSelectedDetailed: false, defaultSelectedGrouped: false, align: "center" },

  // Product Info
  { id: "rawSku", label: "Original Raw SKU Name", shortLabel: "Raw SKU", group: "Product Info", defaultSelectedDetailed: true, defaultSelectedGrouped: false, align: "left" },
  { id: "mmdCode", label: "MMD Item Code", shortLabel: "MMD Code", group: "Product Info", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "center" },
  { id: "mmdName", label: "Standard MMD SKU Name", shortLabel: "MMD SKU Name", group: "Product Info", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "left" },

  // Quantities
  { id: "poQty", label: "PO Quantity (Cases)", shortLabel: "PO Qty", group: "Quantities", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "right", isNumeric: true },
  { id: "grnQty", label: "GRN Received Qty (Cases)", shortLabel: "GRN Qty", group: "Quantities", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "right", isNumeric: true },
  { id: "gapQty", label: "Gap / Shortfall Qty (Cases)", shortLabel: "Gap Qty", group: "Quantities", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "right", isNumeric: true },
  { id: "qtyFr", label: "Quantity Fill Rate (%)", shortLabel: "Qty FR %", group: "Quantities", defaultSelectedDetailed: false, defaultSelectedGrouped: false, align: "right", isNumeric: true },

  // Financials
  { id: "poValLakh", label: "PO Value (₹ Lakhs)", shortLabel: "PO Val (₹L)", group: "Financials", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "right", isNumeric: true },
  { id: "poValRs", label: "PO Value (Actual ₹)", shortLabel: "PO Val (₹)", group: "Financials", defaultSelectedDetailed: false, defaultSelectedGrouped: false, align: "right", isNumeric: true },
  { id: "grnValLakh", label: "GRN Value (₹ Lakhs)", shortLabel: "GRN Val (₹L)", group: "Financials", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "right", isNumeric: true },
  { id: "grnValRs", label: "GRN Value (Actual ₹)", shortLabel: "GRN Val (₹)", group: "Financials", defaultSelectedDetailed: false, defaultSelectedGrouped: false, align: "right", isNumeric: true },
  { id: "gapValLakh", label: "Gap Value (₹ Lakhs)", shortLabel: "Gap Val (₹L)", group: "Financials", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "right", isNumeric: true },
  { id: "gapValRs", label: "Gap Value (Actual ₹)", shortLabel: "Gap Val (₹)", group: "Financials", defaultSelectedDetailed: false, defaultSelectedGrouped: false, align: "right", isNumeric: true },
  { id: "valFr", label: "Value Fill Rate (%)", shortLabel: "Value FR %", group: "Financials", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "right", isNumeric: true },

  // Performance
  { id: "frBadge", label: "FR Health Status", shortLabel: "FR Health", group: "Performance", defaultSelectedDetailed: true, defaultSelectedGrouped: true, align: "center" },
  { id: "supplyStatus", label: "Supply Category", shortLabel: "Supply Category", group: "Performance", defaultSelectedDetailed: false, defaultSelectedGrouped: false, align: "center" },
  { id: "linesCount", label: "PO / Line Count", shortLabel: "Lines Count", group: "Performance", defaultSelectedDetailed: false, defaultSelectedGrouped: true, align: "right", isNumeric: true },
];

const GROUP_DIMENSION_OPTIONS = [
  { key: "sku", label: "SKU (MMD Code & Name)" },
  { key: "city", label: "City" },
  { key: "category", label: "Category" },
  { key: "trade", label: "Trade / Platform" },
  { key: "region", label: "Region" },
  { key: "date", label: "PO Date" },
  { key: "month", label: "Month" },
  { key: "status", label: "PO Status" },
  { key: "depo", label: "Depo / Hub" },
  { key: "state", label: "State" },
];

const MATRIX_METRICS = [
  { key: "valFr", label: "Value FR % (Fill Rate)", unit: "%" },
  { key: "gapValLakh", label: "Gap Value (₹ Lakhs)", unit: "₹L" },
  { key: "poValLakh", label: "PO Value (₹ Lakhs)", unit: "₹L" },
  { key: "grnValLakh", label: "GRN Value (₹ Lakhs)", unit: "₹L" },
  { key: "poQty", label: "PO Quantity (Cases)", unit: "cs" },
  { key: "gapQty", label: "Gap Quantity (Cases)", unit: "cs" },
];

/* Helper formatters */
const L = (n: number, d = 1) =>
  fmtIN(n, 0, d);
const L2 = (n: number) =>
  fmtIN(n, 2, 2);
const LRs = (n: number) =>
  "₹" + Math.round(n).toLocaleString("en-IN");

const ymdToDate = (n: number) => {
  const s = String(n);
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : "";
};
const dateToYmd = (s: string) => (s ? +s.replaceAll("-", "") : 0);

/* Reusable Multi-Select Dropdown */
interface MultiSelectProps {
  label: string;
  options: FilterOption[];
  selected: string[];
  onChange: (selected: string[]) => void;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  badgeColor?: string;
}

function MultiSelectDropdown({
  label,
  options,
  selected,
  onChange,
  open,
  onToggle,
  onClose,
  badgeColor = "border-orange-500 bg-orange-50/70 text-orange-950",
}: MultiSelectProps) {
  const [q, setQ] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);
  const selSet = useMemo(() => new Set(selected), [selected]);

  const filteredOptions = useMemo(() => {
    if (!q.trim()) return options;
    const lower = q.toLowerCase();
    return options.filter(
      (o) => optionMatches(o, lower));
  }, [options, q]);

  const toggleItem = (key: string) => {
    if (selSet.has(key)) {
      onChange(selected.filter((k) => k !== key));
    } else {
      onChange([...selected, key]);
    }
  };

  const isFiltered = selected.length > 0 && selected.length < options.length;
  let buttonLabel = `All (${options.length})`;
  if (selected.length > 0 && selected.length < options.length) {
    if (selected.length === 1) {
      const found = options.find((o) => o.key === selected[0]);
      buttonLabel = found ? found.label : selected[0];
    } else {
      buttonLabel = `${selected.length} of ${options.length} selected`;
    }
  }

  return (
    <div className="relative" ref={dropdownRef}>
      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
        {label}
      </label>
      <button
        type="button"
        onClick={onToggle}
        className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-semibold text-left transition-all cursor-pointer ${isFiltered
            ? `${badgeColor} ring-1 ring-orange-400`
            : "border-white/10 bg-white/5 text-slate-200 hover:bg-white/10"
          }`}
      >
        <span className="truncate">{buttonLabel}</span>
        <span className="text-xs text-slate-400 shrink-0">▾</span>
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={onClose} />
          <div
            className="absolute left-0 top-full mt-1.5 z-50 w-72 max-w-[92vw] bg-[#0c163b] border border-white/20 rounded-2xl shadow-2xl p-3 space-y-2 text-white animate-in fade-in zoom-in-95 duration-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative">
              <input
                autoFocus
                type="text"
                placeholder={`Search ${label.toLowerCase()}...`}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="w-full pl-8 pr-2.5 py-1.5 rounded-xl border border-white/15 bg-white/10 text-xs text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
              <span className="absolute left-2.5 top-1.5 text-xs text-slate-400">🔍</span>
              {q && (
                <button
                  type="button"
                  onClick={() => setQ("")}
                  className="absolute right-2.5 top-1.5 text-xs text-slate-400 hover:text-white font-bold cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="flex items-center justify-between text-[11px] px-1 text-slate-400 font-semibold border-b border-white/10 pb-1.5">
              <span>{filteredOptions.length} options</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => onChange(options.map((o) => o.key))}
                  className="text-orange-400 hover:underline cursor-pointer"
                >
                  Select All
                </button>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => onChange([])}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  Clear
                </button>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto space-y-1 custom-scrollbar pr-1">
              {filteredOptions.map((opt) => {
                const checked = selSet.has(opt.key);
                return (
                  <label
                    key={opt.key}
                    onClick={() => toggleItem(opt.key)}
                    className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs cursor-pointer select-none transition ${checked
                        ? "bg-orange-500/20 text-orange-300 font-bold"
                        : "hover:bg-white/10 text-slate-300"
                      }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => { }}
                      className="rounded border-white/30 text-orange-500 focus:ring-orange-400"
                    />
                    <FilterOptionLabel opt={opt} />
                  </label>
                );
              })}
              {filteredOptions.length === 0 && (
                <div className="text-xs text-slate-400 text-center py-4">No matches found</div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/* ── PRESETS ── */
interface QuickPreset {
  id: string;
  name: string;
  description: string;
  icon: string;
  mode: ReportMode;
  groupedDims?: string[];
  columns: string[];
  frFilter?: string;
  minGapVal?: number;
}

const BUILT_IN_PRESETS: QuickPreset[] = [
  {
    id: "full-dump",
    name: "Complete Raw PO Dump",
    description: "Every transactional line-item with PO#, SKU, City, Qty, Values, Status and MMD mappings",
    icon: "📦",
    mode: "detailed",
    columns: ["poNumber", "date", "month", "trade", "region", "city", "category", "status", "mmdCode", "mmdName", "poQty", "grnQty", "gapQty", "poValLakh", "grnValLakh", "gapValLakh", "valFr", "frBadge"],
  },
  {
    id: "sku-gap-perf",
    name: "SKU Gap & Fill Rate Performance",
    description: "Aggregated SKU-level totals for PO Qty, GRN Qty, Gap Value, and Value FR %",
    icon: "🥛",
    mode: "grouped",
    groupedDims: ["sku"],
    columns: ["category", "mmdCode", "mmdName", "poQty", "grnQty", "gapQty", "poValLakh", "grnValLakh", "gapValLakh", "valFr", "frBadge", "linesCount"],
  },
  {
    id: "city-depo-audit",
    name: "City & Depo Supply Audit",
    description: "Supply performance grouped by City, State, and Hub with total orders and fulfilment",
    icon: "🏙️",
    mode: "grouped",
    groupedDims: ["city", "depo", "state"],
    columns: ["region", "city", "depo", "state", "linesCount", "poValLakh", "grnValLakh", "gapValLakh", "valFr", "frBadge"],
  },
  {
    id: "critical-shortfall",
    name: "Critical Loss & Zero-Supply Items",
    description: "Filtered directly to PO line items with FR < 75% or Zero Supply to expedite dispatch",
    icon: "🚨",
    mode: "detailed",
    frFilter: "critical",
    columns: ["poNumber", "date", "city", "category", "mmdCode", "mmdName", "poQty", "grnQty", "gapQty", "gapValLakh", "valFr", "status", "frBadge"],
  },
  {
    id: "daily-po-tracker",
    name: "Daily PO Fulfillment Tracker",
    description: "Day-by-day PO volume and fulfilment tracking grouped by PO Date & City",
    icon: "📅",
    mode: "grouped",
    groupedDims: ["date", "city"],
    columns: ["date", "city", "linesCount", "poQty", "grnQty", "gapQty", "poValLakh", "grnValLakh", "gapValLakh", "valFr", "frBadge"],
  },
  {
    id: "category-summary",
    name: "Category Executive Overview",
    description: "High-level snapshot of Paneer, Curd, Butter, Yogurt, Ice Cream, Cheese volumes and values",
    icon: "🧀",
    mode: "grouped",
    groupedDims: ["category"],
    columns: ["category", "linesCount", "poQty", "grnQty", "gapQty", "poValLakh", "grnValLakh", "gapValLakh", "valFr", "frBadge"],
  },
  {
    id: "sku-city-matrix",
    name: "SKU × City Matrix (Fill Rate %)",
    description: "2D Cross-tab matrix showing Value FR % for each SKU across all operating cities",
    icon: "🧮",
    mode: "matrix",
    columns: [],
  },
];

/* ── Main Component ── */
export default function CustomReportStudioPage() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Mode & Grouping
  const [mode, setMode] = useState<ReportMode>("detailed");
  const [groupedDims, setGroupedDims] = useState<string[]>(["sku"]);
  const [matrixRowDim, setMatrixRowDim] = useState<string>("sku");
  const [matrixColDim, setMatrixColDim] = useState<string>("city");
  const [matrixMetric, setMatrixMetric] = useState<string>("valFr");

  // Selected Columns
  const [selectedColumns, setSelectedColumns] = useState<string[]>(() =>
    ALL_FIELDS.filter((f) => f.defaultSelectedDetailed).map((f) => f.id)
  );

  // Filter States
  const [datePreset, setDatePreset] = useState<string>("all");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [selTrades, setSelTrades] = useState<string[]>([]);
  const [selRegions, setSelRegions] = useState<string[]>([]);
  const [selCities, setSelCities] = useState<string[]>([]);
  const [selCategories, setSelCategories] = useState<string[]>([]);
  const [selStatuses, setSelStatuses] = useState<string[]>([]);
  const [selSkus, setSelSkus] = useState<string[]>([]);
  const [frFilter, setFrFilter] = useState<string>("all");
  const [minGapVal, setMinGapVal] = useState<number>(0);
  const [minPoVal, setMinPoVal] = useState<number>(0);

  // Dropdown open states
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);

  // Preview table state
  const [tableSearch, setTableSearch] = useState<string>("");
  // Heavy recomputes read the deferred copy so typing stays responsive.
  const deferredTableSearch = useDeferredValue(tableSearch);
  const [sortField, setSortField] = useState<string>("gapValLakh");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(25);

  // Export states & feedback
  const [exporting, setExporting] = useState<boolean>(false);
  const [exportFeedback, setExportFeedback] = useState<string | null>(null);

  // SKU popup state
  const [skuPopup, setSkuPopup] = useState<{ rawSku: string; mmdName: string; mmdCode: string } | null>(null);

  // Saved Custom Presets in LocalStorage
  const [savedPresets, setSavedPresets] = useState<{ id: string; name: string; mode: ReportMode; groupedDims?: string[]; columns: string[]; frFilter?: string; minGapVal?: number }[]>([]);
  const [customPresetName, setCustomPresetName] = useState("");
  const [showSaveModal, setShowSaveModal] = useState(false);

  // Load Initial Data
  const loadData = () => {
    setLoading(true);
    loadDataset()
      .then((d) => {
        setData(d);
        setLoading(false);
      })
      .catch((e) => {
        setError(e.message);
        setLoading(false);
      });
  };

  useEffect(() => {
    loadData();
    // Load custom presets
    try {
      const stored = localStorage.getItem("mm_custom_report_presets");
      if (stored) setSavedPresets(JSON.parse(stored));
    } catch { }
  }, []);

  // Sync date bounds when data arrives
  const dateBounds = useMemo(() => {
    if (!data?.rows || data.rows.length === 0) return { min: 0, max: 0, minStr: "", maxStr: "" };
    let min = Infinity;
    let max = -Infinity;
    for (const r of data.rows) {
      const d = r[11];
      if (d > 0) {
        if (d < min) min = d;
        if (d > max) max = d;
      }
    }
    return { min, max, minStr: ymdToDate(min), maxStr: ymdToDate(max) };
  }, [data]);

  // Handle Preset Date selection
  const handleDatePreset = (preset: string) => {
    setDatePreset(preset);
    if (!dateBounds.max) return;
    if (preset === "all") {
      setStartDate("");
      setEndDate("");
    } else if (preset === "today") {
      setStartDate(dateBounds.maxStr);
      setEndDate(dateBounds.maxStr);
    } else if (preset === "yesterday") {
      const yDate = new Date(dateBounds.maxStr);
      yDate.setDate(yDate.getDate() - 1);
      const yStr = yDate.toISOString().slice(0, 10);
      setStartDate(yStr);
      setEndDate(yStr);
    } else if (preset === "7d" || preset === "14d" || preset === "30d") {
      const days = preset === "7d" ? 7 : preset === "14d" ? 14 : 30;
      const d = new Date(dateBounds.maxStr);
      d.setDate(d.getDate() - (days - 1));
      setStartDate(d.toISOString().slice(0, 10));
      setEndDate(dateBounds.maxStr);
    } else if (preset === "mtd") {
      const maxStr = dateBounds.maxStr;
      const mtdStart = `${maxStr.slice(0, 7)}-01`;
      setStartDate(mtdStart);
      setEndDate(maxStr);
    }
  };

  // Dimension Option Lists, connected: each list holds only the values left by the other
  // filters (Category = Paneer -> only Paneer SKUs in the SKU list)
  const filterOptions = useMemo(() => {
    const f = facetOptions(
      data,
      {
        trade: selTrades,
        region: selRegions,
        city: selCities,
        category: selCategories,
        status: selStatuses,
        sku: selSkus,
      },
      dateRangeFilter(startDate, endDate, true)
    );
    const plain = (list: string[]) => list.map((v) => ({ key: v, label: v }));
    return {
      trades: plain(f.trade),
      regions: plain(f.region),
      cities: plain(f.city),
      categories: plain(f.category),
      statuses: plain(f.status),
      skus: f.sku.map(skuOption),
    };
  }, [data, startDate, endDate, selTrades, selRegions, selCities, selCategories, selStatuses, selSkus]);

  // Apply Filters to Raw Data Rows
  const filteredRows = useMemo(() => {
    if (!data?.rows || !data.dims) return [];
    const dims = data.dims;
    const startYmd = startDate ? dateToYmd(startDate) : 0;
    const endYmd = endDate ? dateToYmd(endDate) : 99999999;

    const tradeSet = selTrades.length > 0 ? new Set(selTrades) : null;
    const regionSet = selRegions.length > 0 ? new Set(selRegions) : null;
    const citySet = selCities.length > 0 ? new Set(selCities) : null;
    const catSet = selCategories.length > 0 ? new Set(selCategories) : null;
    const statusSet = selStatuses.length > 0 ? new Set(selStatuses) : null;
    const skuSet = selSkus.length > 0 ? new Set(selSkus) : null;

    return data.rows.filter((r) => {
      const dt = r[11];
      if (dt > 0 && (dt < startYmd || dt > endYmd)) return false;

      const trade = dims.trade?.[r[1]] || "";
      if (tradeSet && !tradeSet.has(trade)) return false;

      const region = dims.region?.[r[2]] || "";
      if (regionSet && !regionSet.has(region)) return false;

      const city = dims.city?.[r[3]] || "";
      if (citySet && !citySet.has(city)) return false;

      const category = dims.category?.[r[4]] || "";
      if (catSet && !catSet.has(category)) return false;

      const status = dims.status?.[r[5]] || "";
      if (statusSet && !statusSet.has(status)) return false;

      const rawSku = dims.sku?.[r[6]] || "";
      if (skuSet && !skuSet.has(rawSku)) return false;

      const poVal = r[8] || 0;
      const grnVal = r[10] || 0;
      const gapVal = Math.max(0, poVal - grnVal);
      const fr = poVal > 0 ? (grnVal / poVal) * 100 : 0;

      // Threshold filters
      if (minPoVal > 0 && poVal < minPoVal) return false;
      if (minGapVal > 0 && gapVal < minGapVal) return false;

      // FR Filter
      if (frFilter === "critical" && fr >= 75) return false;
      if (frFilter === "low" && (fr < 75 || fr >= 90)) return false;
      if (frFilter === "healthy" && fr < 90) return false;
      if (frFilter === "zero" && (fr > 0 || poVal === 0)) return false;
      if (frFilter === "full" && fr < 99.9) return false;

      return true;
    });
  }, [data, startDate, endDate, selTrades, selRegions, selCities, selCategories, selStatuses, selSkus, frFilter, minPoVal, minGapVal]);

  // Transform Rows into Normalized Line Item Objects
  const lineItemRecords = useMemo(() => {
    if (!data?.dims || filteredRows.length === 0) return [];
    const dims = data.dims;

    return filteredRows.map((r, idx) => {
      const month = dims.month?.[r[0]] || "";
      const trade = dims.trade?.[r[1]] || "";
      const region = dims.region?.[r[2]] || "";
      const city = dims.city?.[r[3]] || "";
      const category = dims.category?.[r[4]] || "";
      const status = dims.status?.[r[5]] || "";
      const rawSku = dims.sku?.[r[6]] || "";
      const poQty = r[7] || 0;
      const poValLakh = r[8] || 0;
      const grnQty = r[9] || 0;
      const grnValLakh = r[10] || 0;
      const dtYmd = r[11] || 0;
      const poNumber = dims.po?.[r[12]] || `PO-${idx + 1}`;
      const expiryYmd = r[13] || 0;

      const gapQty = Math.max(0, poQty - grnQty);
      const gapValLakh = Math.max(0, poValLakh - grnValLakh);
      const poValRs = poValLakh * 100000;
      const grnValRs = grnValLakh * 100000;
      const gapValRs = gapValLakh * 100000;
      const valFr = poValLakh > 0 ? (grnValLakh / poValLakh) * 100 : 0;
      const qtyFr = poQty > 0 ? (grnQty / poQty) * 100 : 0;

      const mg = mmdGroup(rawSku);
      const depoEntry = lookupDepoByCity(city);

      let frBadge = "🟢 Healthy";
      if (valFr < 0.1 && poValLakh > 0) frBadge = "⛔ Zero Supply";
      else if (valFr < 75) frBadge = "🔴 Critical";
      else if (valFr < 90) frBadge = "🟡 Moderate";

      let supplyStatus = "Fully Supplied";
      if (grnQty === 0 && poQty > 0) supplyStatus = "Zero Supply";
      else if (grnQty < poQty) supplyStatus = "Partially Supplied";

      return {
        _id: `${poNumber}-${idx}`,
        poNumber,
        date: ymdToDate(dtYmd),
        dtYmd,
        month,
        trade,
        region,
        city,
        depo: depoEntry?.depo || "Unassigned",
        state: depoEntry?.state || "Unassigned",
        category,
        status,
        expiryDate: ymdToDate(expiryYmd),
        rawSku,
        mmdCode: mg.code,
        mmdName: mg.name,
        poQty,
        grnQty,
        gapQty,
        qtyFr,
        poValLakh,
        poValRs,
        grnValLakh,
        grnValRs,
        gapValLakh,
        gapValRs,
        valFr,
        frBadge,
        supplyStatus,
        linesCount: 1,
      };
    });
  }, [data, filteredRows]);

  // Aggregate for Grouped Mode
  const groupedRecords = useMemo(() => {
    if (mode !== "grouped" || lineItemRecords.length === 0) return [];
    const map = new Map<string, any>();

    for (const r of lineItemRecords) {
      // Build group key based on selected group dimensions
      const keyParts = groupedDims.map((dim) => {
        if (dim === "sku") return r.mmdCode || r.rawSku;
        return (r as any)[dim] || "Unknown";
      });
      const groupKey = keyParts.join("||");

      if (!map.has(groupKey)) {
        map.set(groupKey, {
          _id: groupKey,
          poNumber: "—",
          date: groupedDims.includes("date") ? r.date : "Multiple Dates",
          month: groupedDims.includes("month") ? r.month : "Multiple Months",
          trade: groupedDims.includes("trade") ? r.trade : "All Trades",
          region: groupedDims.includes("region") ? r.region : "All Regions",
          city: groupedDims.includes("city") ? r.city : "All Cities",
          depo: groupedDims.includes("depo") ? r.depo : "All Depos",
          state: groupedDims.includes("state") ? r.state : "All States",
          category: groupedDims.includes("category") ? r.category : r.category,
          status: groupedDims.includes("status") ? r.status : "Mixed",
          expiryDate: "—",
          rawSku: groupedDims.includes("sku") ? r.rawSku : "—",
          mmdCode: groupedDims.includes("sku") ? r.mmdCode : "—",
          mmdName: groupedDims.includes("sku") ? r.mmdName : "—",
          poQty: 0,
          grnQty: 0,
          gapQty: 0,
          poValLakh: 0,
          poValRs: 0,
          grnValLakh: 0,
          grnValRs: 0,
          gapValLakh: 0,
          gapValRs: 0,
          linesCount: 0,
        });
      }

      const acc = map.get(groupKey)!;
      acc.poQty += r.poQty;
      acc.grnQty += r.grnQty;
      acc.gapQty += r.gapQty;
      acc.poValLakh += r.poValLakh;
      acc.poValRs += r.poValRs;
      acc.grnValLakh += r.grnValLakh;
      acc.grnValRs += r.grnValRs;
      acc.gapValLakh += r.gapValLakh;
      acc.gapValRs += r.gapValRs;
      acc.linesCount += 1;
    }

    // Finalize ratios
    return Array.from(map.values()).map((acc) => {
      const valFr = acc.poValLakh > 0 ? (acc.grnValLakh / acc.poValLakh) * 100 : 0;
      const qtyFr = acc.poQty > 0 ? (acc.grnQty / acc.poQty) * 100 : 0;

      let frBadge = "🟢 Healthy";
      if (valFr < 0.1 && acc.poValLakh > 0) frBadge = "⛔ Zero Supply";
      else if (valFr < 75) frBadge = "🔴 Critical";
      else if (valFr < 90) frBadge = "🟡 Moderate";

      let supplyStatus = "Fully Supplied";
      if (acc.grnQty === 0 && acc.poQty > 0) supplyStatus = "Zero Supply";
      else if (acc.grnQty < acc.poQty) supplyStatus = "Partially Supplied";

      return {
        ...acc,
        valFr,
        qtyFr,
        frBadge,
        supplyStatus,
      };
    });
  }, [mode, lineItemRecords, groupedDims]);

  // Matrix View Data Preparation
  const matrixData = useMemo(() => {
    if (mode !== "matrix" || lineItemRecords.length === 0) return { rows: [], cols: [], cells: new Map() };

    const rowsSet = new Set<string>();
    const colsSet = new Set<string>();
    const cells = new Map<string, { poVal: number; grnVal: number; gapVal: number; poQty: number; grnQty: number; count: number }>();

    for (const r of lineItemRecords) {
      const rowKey = matrixRowDim === "sku" ? r.mmdName : String((r as any)[matrixRowDim] || "Unknown");
      const colKey = matrixColDim === "sku" ? r.mmdName : String((r as any)[matrixColDim] || "Unknown");
      rowsSet.add(rowKey);
      colsSet.add(colKey);

      const cellKey = `${rowKey}|||${colKey}`;
      if (!cells.has(cellKey)) {
        cells.set(cellKey, { poVal: 0, grnVal: 0, gapVal: 0, poQty: 0, grnQty: 0, count: 0 });
      }
      const c = cells.get(cellKey)!;
      c.poVal += r.poValLakh;
      c.grnVal += r.grnValLakh;
      c.gapVal += r.gapValLakh;
      c.poQty += r.poQty;
      c.grnQty += r.grnQty;
      c.count += 1;
    }

    const rows = Array.from(rowsSet).sort();
    const cols = Array.from(colsSet).sort();
    return { rows, cols, cells };
  }, [mode, lineItemRecords, matrixRowDim, matrixColDim]);

  // Active records to display and export based on mode
  const currentRecords = useMemo(() => {
    if (mode === "detailed") return lineItemRecords;
    if (mode === "grouped") return groupedRecords;
    return [];
  }, [mode, lineItemRecords, groupedRecords]);

  // KPI Overall Summary Totals
  const summaryTotals = useMemo(() => {
    let poVal = 0;
    let grnVal = 0;
    let gapVal = 0;
    let poQty = 0;
    let grnQty = 0;
    let gapQty = 0;
    let zeroCount = 0;
    let criticalCount = 0;

    for (const r of lineItemRecords) {
      poVal += r.poValLakh;
      grnVal += r.grnValLakh;
      gapVal += r.gapValLakh;
      poQty += r.poQty;
      grnQty += r.grnQty;
      gapQty += r.gapQty;
      if (r.valFr < 0.1 && r.poValLakh > 0) zeroCount++;
      else if (r.valFr < 75) criticalCount++;
    }

    const valFr = poVal > 0 ? (grnVal / poVal) * 100 : 0;
    const qtyFr = poQty > 0 ? (grnQty / poQty) * 100 : 0;

    return {
      recordsCount: lineItemRecords.length,
      poVal,
      grnVal,
      gapVal,
      poQty,
      grnQty,
      gapQty,
      valFr,
      qtyFr,
      zeroCount,
      criticalCount,
    };
  }, [lineItemRecords]);

  // Filter & Sort for the Preview Table
  const displayRecords = useMemo(() => {
    if (mode === "matrix") return [];
    let recs = [...currentRecords];

    // Search filter
    if (deferredTableSearch.trim()) {
      const q = deferredTableSearch.toLowerCase();
      recs = recs.filter((r) =>
        Object.values(r).some((v) => String(v).toLowerCase().includes(q))
      );
    }

    // Sort
    recs.sort((a, b) => {
      let va = (a as any)[sortField];
      let vb = (b as any)[sortField];
      if (typeof va === "number" && typeof vb === "number") {
        return sortDir === "asc" ? va - vb : vb - va;
      }
      va = String(va ?? "").toLowerCase();
      vb = String(vb ?? "").toLowerCase();
      return sortDir === "asc" ? va.localeCompare(vb) : vb.localeCompare(va);
    });

    return recs;
  }, [mode, currentRecords, deferredTableSearch, sortField, sortDir]);

  // Paginated records
  const paginatedRecords = useMemo(() => {
    const start = (page - 1) * pageSize;
    return displayRecords.slice(start, start + pageSize);
  }, [displayRecords, page, pageSize]);

  const totalPages = Math.max(1, Math.ceil(displayRecords.length / pageSize));

  // Switch mode helper
  const handleModeChange = (newMode: ReportMode) => {
    setMode(newMode);
    setPage(1);
    if (newMode === "detailed") {
      setSelectedColumns(ALL_FIELDS.filter((f) => f.defaultSelectedDetailed).map((f) => f.id));
    } else if (newMode === "grouped") {
      setSelectedColumns(ALL_FIELDS.filter((f) => f.defaultSelectedGrouped).map((f) => f.id));
    }
  };

  // Toggle field in selectedColumns
  const toggleColumn = (id: string) => {
    if (selectedColumns.includes(id)) {
      if (selectedColumns.length <= 1) return; // keep at least 1 column
      setSelectedColumns(selectedColumns.filter((c) => c !== id));
    } else {
      setSelectedColumns([...selectedColumns, id]);
    }
  };

  const selectAllColumns = () => {
    setSelectedColumns(ALL_FIELDS.map((f) => f.id));
  };

  const resetDefaultColumns = () => {
    if (mode === "detailed") {
      setSelectedColumns(ALL_FIELDS.filter((f) => f.defaultSelectedDetailed).map((f) => f.id));
    } else {
      setSelectedColumns(ALL_FIELDS.filter((f) => f.defaultSelectedGrouped).map((f) => f.id));
    }
  };

  // Apply a Preset
  const applyPreset = (preset: QuickPreset) => {
    setMode(preset.mode);
    if (preset.groupedDims) setGroupedDims(preset.groupedDims);
    if (preset.columns && preset.columns.length > 0) setSelectedColumns(preset.columns);
    if (preset.frFilter) setFrFilter(preset.frFilter);
    else setFrFilter("all");
    if (preset.minGapVal !== undefined) setMinGapVal(preset.minGapVal);
    setPage(1);
    setExportFeedback(`⚡ Applied Preset: ${preset.name}`);
    setTimeout(() => setExportFeedback(null), 3000);
  };

  // Save current preset to localStorage
  const handleSaveCustomPreset = () => {
    if (!customPresetName.trim()) return;
    const newPreset = {
      id: `custom-${Date.now()}`,
      name: customPresetName.trim(),
      mode,
      groupedDims: mode === "grouped" ? groupedDims : undefined,
      columns: selectedColumns,
      frFilter,
      minGapVal,
    };
    const updated = [...savedPresets, newPreset];
    setSavedPresets(updated);
    localStorage.setItem("mm_custom_report_presets", JSON.stringify(updated));
    setCustomPresetName("");
    setShowSaveModal(false);
    setExportFeedback(`💾 Custom Preset "${newPreset.name}" saved!`);
    setTimeout(() => setExportFeedback(null), 3000);
  };

  const handleDeleteCustomPreset = (id: string) => {
    const updated = savedPresets.filter((p) => p.id !== id);
    setSavedPresets(updated);
    localStorage.setItem("mm_custom_report_presets", JSON.stringify(updated));
  };

  // Sort handler
  const handleSort = (fieldId: string) => {
    if (sortField === fieldId) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortField(fieldId);
      setSortDir("desc");
    }
  };

  /* ── Export Handlers ── */

  // Prepare Clean Export Array of Objects
  const getExportData = () => {
    const activeFieldDefs = ALL_FIELDS.filter((f) => selectedColumns.includes(f.id));
    return currentRecords.map((r) => {
      const rowObj: Record<string, any> = {};
      for (const f of activeFieldDefs) {
        let val = (r as any)[f.id];
        if (f.id === "valFr" || f.id === "qtyFr") {
          rowObj[f.label] = +Number(val || 0).toFixed(1);
        } else if (f.id === "poValLakh" || f.id === "grnValLakh" || f.id === "gapValLakh") {
          rowObj[f.label] = +Number(val || 0).toFixed(2);
        } else if (f.id === "poValRs" || f.id === "grnValRs" || f.id === "gapValRs") {
          rowObj[f.label] = Math.round(val || 0);
        } else {
          rowObj[f.label] = val ?? "";
        }
      }
      return rowObj;
    });
  };

  // 1. Download Excel (.xlsx)
  const handleDownloadExcel = async () => {
    setExporting(true);
    setExportFeedback("📊 Generating styled Excel workbook…");
    try {
      const XLSX = await import("xlsx");
      const exportRows = getExportData();
      const wb = XLSX.utils.book_new();

      // Main Data Sheet
      const wsData = XLSX.utils.json_to_sheet(exportRows);

      // Auto-fit column widths
      const colWidths = Object.keys(exportRows[0] || {}).map((k) => {
        const maxLen = Math.max(
          k.length,
          ...exportRows.slice(0, 100).map((r) => String(r[k] ?? "").length)
        );
        return { wch: Math.min(Math.max(maxLen + 3, 12), 45) };
      });
      wsData["!cols"] = colWidths;

      XLSX.utils.book_append_sheet(wb, wsData, mode === "detailed" ? "PO_Line_Items" : "Grouped_Summary");

      // Metadata / Summary Sheet
      const metaSheetData = [
        { Parameter: "Report Name", Value: "Milky Mist Trade FR Custom Report" },
        { Parameter: "Report Mode", Value: mode.toUpperCase() },
        { Parameter: "Generated At", Value: new Date().toLocaleString("en-IN") },
        { Parameter: "Date Range Applied", Value: startDate && endDate ? `${startDate} to ${endDate}` : "All Available Dates" },
        { Parameter: "Total Line Items", Value: summaryTotals.recordsCount },
        { Parameter: "Total PO Value (₹ Lakhs)", Value: +summaryTotals.poVal.toFixed(2) },
        { Parameter: "Total GRN Value (₹ Lakhs)", Value: +summaryTotals.grnVal.toFixed(2) },
        { Parameter: "Total Gap Value (₹ Lakhs)", Value: +summaryTotals.gapVal.toFixed(2) },
        { Parameter: "Overall Value Fill Rate %", Value: +summaryTotals.valFr.toFixed(1) },
        { Parameter: "Total PO Quantity", Value: summaryTotals.poQty },
        { Parameter: "Total GRN Quantity", Value: summaryTotals.grnQty },
        { Parameter: "Total Gap Quantity", Value: summaryTotals.gapQty },
        { Parameter: "Selected Columns Count", Value: selectedColumns.length },
      ];
      const wsMeta = XLSX.utils.json_to_sheet(metaSheetData);
      wsMeta["!cols"] = [{ wch: 30 }, { wch: 45 }];
      XLSX.utils.book_append_sheet(wb, wsMeta, "Report_Metadata");

      const timestamp = new Date().toISOString().slice(0, 10);
      XLSX.writeFile(wb, `MilkyMist_Custom_Report_${mode}_${timestamp}.xlsx`);
      setExportFeedback("✅ Excel file downloaded successfully!");
    } catch (e: any) {
      setExportFeedback(`❌ Excel export failed: ${e.message}`);
    } finally {
      setExporting(false);
      setTimeout(() => setExportFeedback(null), 4000);
    }
  };

  // 2. Download CSV (.csv)
  const handleDownloadCsv = () => {
    setExporting(true);
    try {
      const exportRows = getExportData();
      if (exportRows.length === 0) throw new Error("No data records to export");

      const headers = Object.keys(exportRows[0]);
      const csvLines = [
        headers.map((h) => `"${h.replace(/"/g, '""')}"`).join(","),
        ...exportRows.map((r) =>
          headers
            .map((h) => {
              const val = r[h];
              return `"${String(val ?? "").replace(/"/g, '""')}"`;
            })
            .join(",")
        ),
      ];

      const csvContent = "\uFEFF" + csvLines.join("\r\n");
      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const timestamp = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.setAttribute("download", `MilkyMist_Custom_Report_${mode}_${timestamp}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setExportFeedback("✅ CSV downloaded successfully!");
    } catch (e: any) {
      setExportFeedback(`❌ CSV export failed: ${e.message}`);
    } finally {
      setExporting(false);
      setTimeout(() => setExportFeedback(null), 4000);
    }
  };

  // 3. Download Executive PDF (.pdf)
  const handleDownloadPdf = () => {
    setExporting(true);
    setExportFeedback("📄 Rendering Executive PDF report…");
    try {
      const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
      const activeFieldDefs = ALL_FIELDS.filter((f) => selectedColumns.includes(f.id));

      // Brand Header Banner
      doc.setFillColor(0, 7, 45); // Deep Navy #00072D
      doc.rect(0, 0, 842, 65, "F");

      doc.setFillColor(252, 128, 25); // Swiggy Orange #FC8019
      doc.rect(0, 65, 842, 4, "F");

      // Title & Subtitle
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.setTextColor(255, 255, 255);
      doc.text("MILKY MIST · TRADE FULFILLMENT CUSTOM REPORT", 30, 32);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(9);
      doc.setTextColor(200, 215, 240);
      const dateText = startDate && endDate ? `Date Range: ${startDate} to ${endDate}` : "All Available Dates";
      doc.text(`Generated: ${new Date().toLocaleString("en-IN")} | Mode: ${mode.toUpperCase()} | ${dateText}`, 30, 48);

      // KPI Strip Background
      doc.setFillColor(245, 247, 250);
      doc.roundedRect(30, 80, 782, 45, 6, 6, "F");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(100, 116, 139);
      doc.text("TOTAL PO VALUE", 50, 96);
      doc.text("GRN DELIVERED", 200, 96);
      doc.text("GAP / LOSS VALUE", 350, 96);
      doc.text("VALUE FILL RATE", 500, 96);
      doc.text("TOTAL ORDERS / LINES", 650, 96);

      doc.setFontSize(12);
      doc.setTextColor(15, 23, 42);
      doc.text(`₹${L2(summaryTotals.poVal)} L`, 50, 114);
      doc.setTextColor(16, 185, 129); // Emerald
      doc.text(`₹${L2(summaryTotals.grnVal)} L`, 200, 114);
      doc.setTextColor(239, 68, 68); // Rose
      doc.text(`₹${L2(summaryTotals.gapVal)} L`, 350, 114);
      doc.setTextColor(summaryTotals.valFr >= 90 ? 16 : summaryTotals.valFr >= 75 ? 217 : 225, summaryTotals.valFr >= 90 ? 185 : summaryTotals.valFr >= 75 ? 119 : 29, summaryTotals.valFr >= 90 ? 129 : summaryTotals.valFr >= 75 ? 6 : 72);
      doc.text(`${summaryTotals.valFr.toFixed(1)}%`, 500, 114);
      doc.setTextColor(15, 23, 42);
      doc.text(`${L(summaryTotals.recordsCount)} records`, 650, 114);

      // Table Headers & Rows
      const tableHeaders = activeFieldDefs.map((f) => f.shortLabel || f.label);
      const tableBody = currentRecords.slice(0, 300).map((r) =>
        activeFieldDefs.map((f) => {
          const val = (r as any)[f.id];
          if (f.id === "valFr" || f.id === "qtyFr") return `${Number(val || 0).toFixed(1)}%`;
          if (f.id === "poValLakh" || f.id === "grnValLakh" || f.id === "gapValLakh") return L2(val || 0);
          if (f.id === "poQty" || f.id === "grnQty" || f.id === "gapQty" || f.id === "linesCount") return L(val || 0);
          return String(val ?? "");
        })
      );

      autoTable(doc, {
        head: [tableHeaders],
        body: tableBody,
        startY: 135,
        theme: "grid",
        styles: {
          fontSize: 7.5,
          cellPadding: 4,
          textColor: [30, 41, 59],
          lineColor: [226, 232, 240],
          lineWidth: 0.5,
        },
        headStyles: {
          fillColor: [0, 7, 45],
          textColor: [255, 255, 255],
          fontStyle: "bold",
          fontSize: 8,
          halign: "center",
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252],
        },
        margin: { left: 30, right: 30, bottom: 35 },
        didDrawPage: (data) => {
          // Footer
          const pageStr = `Page ${data.pageNumber} of ${doc.internal.pages.length - 1}`;
          doc.setFontSize(8);
          doc.setTextColor(148, 163, 184);
          doc.text(pageStr, 842 / 2, 575, { align: "center" });
          doc.text("Milky Mist Portal · Confidential Internal Trade Report", 30, 575);
        },
      });

      const timestamp = new Date().toISOString().slice(0, 10);
      doc.save(`MilkyMist_Executive_Report_${mode}_${timestamp}.pdf`);
      setExportFeedback("✅ Executive PDF downloaded successfully!");
    } catch (e: any) {
      setExportFeedback(`❌ PDF export failed: ${e.message}`);
    } finally {
      setExporting(false);
      setTimeout(() => setExportFeedback(null), 4000);
    }
  };

  // 4. Copy to Clipboard (TSV)
  const handleCopyToClipboard = () => {
    try {
      const exportRows = getExportData();
      if (exportRows.length === 0) throw new Error("No data records to copy");
      const headers = Object.keys(exportRows[0]);
      const tsvContent = [
        headers.join("\t"),
        ...exportRows.map((r) => headers.map((h) => String(r[h] ?? "")).join("\t")),
      ].join("\n");

      navigator.clipboard.writeText(tsvContent);
      setExportFeedback("📋 Table copied to clipboard (ready to paste in Excel / Google Sheets)!");
      setTimeout(() => setExportFeedback(null), 3500);
    } catch (e: any) {
      setExportFeedback(`❌ Copy failed: ${e.message}`);
      setTimeout(() => setExportFeedback(null), 3500);
    }
  };

  // 5. Download JSON (.json)
  const handleDownloadJson = () => {
    try {
      const exportRows = getExportData();
      const jsonStr = JSON.stringify({ metadata: summaryTotals, data: exportRows }, null, 2);
      const blob = new Blob([jsonStr], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const timestamp = new Date().toISOString().slice(0, 10);
      link.href = url;
      link.setAttribute("download", `MilkyMist_Report_${mode}_${timestamp}.json`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      setExportFeedback("✅ JSON data file downloaded!");
      setTimeout(() => setExportFeedback(null), 3500);
    } catch (e: any) {
      setExportFeedback(`❌ JSON export failed: ${e.message}`);
      setTimeout(() => setExportFeedback(null), 3500);
    }
  };

  // Reset all filters
  const handleResetFilters = () => {
    setDatePreset("all");
    setStartDate("");
    setEndDate("");
    setSelTrades([]);
    setSelRegions([]);
    setSelCities([]);
    setSelCategories([]);
    setSelStatuses([]);
    setSelSkus([]);
    setFrFilter("all");
    setMinGapVal(0);
    setMinPoVal(0);
    setTableSearch("");
    setPage(1);
    setExportFeedback("🔄 All filters reset to default");
    setTimeout(() => setExportFeedback(null), 3000);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#00072D] text-white flex flex-col items-center justify-center p-6 space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-orange-500/20 border border-orange-500/30 flex items-center justify-center animate-spin text-2xl">
          ⚙️
        </div>
        <div className="text-base font-bold text-slate-200">Loading Report Studio & Analytics Data…</div>
        <div className="text-xs text-slate-400">Indexing transactional records, mappings, and city dimensions</div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-[#00072D] text-white flex flex-col items-center justify-center p-6 space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-2xl">
          ⚠️
        </div>
        <div className="text-base font-bold text-rose-400">Failed to load dataset</div>
        <div className="text-xs text-slate-400">{error || "No data available"}</div>
        <button
          onClick={loadData}
          className="px-4 py-2 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-xs cursor-pointer shadow-lg shadow-orange-500/20 transition"
        >
          Retry Connection
        </button>
      </div>
    );
  }

  const activeFieldDefs = ALL_FIELDS.filter((f) => selectedColumns.includes(f.id));

  return (
    <div className="min-h-screen bg-[#00072D] text-slate-100 p-4 md:p-6 space-y-6">
      {/* ── Top Header & Action Controls ── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-[#0a1238] border border-white/10 rounded-2xl p-4 md:p-5 shadow-xl">
        <div>
          <div className="flex items-center gap-2.5 text-xs text-slate-400 font-semibold mb-1">
            <Link href="/dashboard/fry-summary" className="hover:text-white transition">Dashboard</Link>
            <span>/</span>
            <span className="text-orange-400">Report Download Studio</span>
            <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-[10px] font-black tracking-wider uppercase">
              LIVE EXPORTER
            </span>
          </div>
          <h1 className="text-xl md:text-2xl font-black text-white flex items-center gap-3">
            <span>📥</span> Custom Report &amp; Export Studio
          </h1>
          <p className="text-xs text-slate-400 mt-1 max-w-2xl">
            Select what data you need: choose your report structure, apply multi-dimensional filters, pick custom columns, and download in formatted Excel, CSV, PDF, or JSON.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <SyncStatus />
          <UploadButton variant="dark" />
          <button
            onClick={handleResetFilters}
            title="Clear all active filters"
            className="px-3 py-2 rounded-xl border border-white/15 bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 transition cursor-pointer flex items-center gap-1.5"
          >
            <span>🔄</span> Reset Filters
          </button>
        </div>
      </div>

      {/* ── Export Feedback Alert ── */}
      {exportFeedback && (
        <div className="bg-gradient-to-r from-orange-500/20 to-indigo-500/20 border border-orange-500/40 rounded-xl p-3 text-xs font-bold text-white flex items-center justify-between animate-in fade-in slide-in-from-top-2">
          <div className="flex items-center gap-2">
            <span>⚡</span>
            <span>{exportFeedback}</span>
          </div>
          <button
            onClick={() => setExportFeedback(null)}
            className="text-slate-400 hover:text-white font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* ── Quick Report Presets Strip ── */}
      <div className="bg-[#0a1238] border border-white/10 rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="text-base">⚡</span>
            <span className="text-xs font-black uppercase tracking-wider text-slate-300">
              Instant Report Presets
            </span>
            <span className="text-[10px] text-slate-400 font-medium hidden sm:inline">
              (Click to configure all fields &amp; filters in 1 click)
            </span>
          </div>
          <button
            onClick={() => setShowSaveModal(true)}
            className="text-xs font-bold text-orange-400 hover:text-orange-300 flex items-center gap-1 cursor-pointer"
          >
            <span>💾</span> Save Current as Custom Preset
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
          {BUILT_IN_PRESETS.map((p) => (
            <button
              key={p.id}
              onClick={() => applyPreset(p)}
              className="flex flex-col text-left p-2.5 rounded-xl border border-white/10 bg-white/5 hover:bg-orange-500/10 hover:border-orange-500/30 transition group cursor-pointer"
            >
              <div className="flex items-center gap-1.5 font-bold text-xs text-white group-hover:text-orange-300">
                <span>{p.icon}</span>
                <span className="truncate">{p.name}</span>
              </div>
              <div className="text-[10px] text-slate-400 line-clamp-1 mt-0.5">{p.description}</div>
            </button>
          ))}
        </div>

        {/* User-Saved Custom Presets */}
        {savedPresets.length > 0 && (
          <div className="pt-2 border-t border-white/5 flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              My Saved Presets:
            </span>
            {savedPresets.map((sp) => (
              <div
                key={sp.id}
                className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-500/20 border border-indigo-500/30 text-indigo-200 text-xs font-semibold"
              >
                <button
                  onClick={() => applyPreset(sp as any)}
                  className="hover:underline cursor-pointer flex items-center gap-1"
                >
                  <span>📌</span>
                  <span>{sp.name}</span>
                </button>
                <button
                  onClick={() => handleDeleteCustomPreset(sp.id)}
                  title="Delete preset"
                  className="text-slate-400 hover:text-rose-400 text-xs ml-1 cursor-pointer font-bold"
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* ── Save Custom Preset Modal ── */}
      {showSaveModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-[#0c163b] border border-white/20 rounded-2xl max-w-md w-full p-5 space-y-4 shadow-2xl animate-in zoom-in-95">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-base font-black text-white flex items-center gap-2">
                <span>💾</span> Save Custom Report Template
              </h3>
              <button
                onClick={() => setShowSaveModal(false)}
                className="text-slate-400 hover:text-white font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>
            <p className="text-xs text-slate-300">
              Save your currently selected report mode ({mode}), filters, and {selectedColumns.length} selected columns for quick access anytime.
            </p>
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                Template Name
              </label>
              <input
                autoFocus
                type="text"
                placeholder="e.g., Weekly South SKU Audit, Paneer Gap Tracker"
                value={customPresetName}
                onChange={(e) => setCustomPresetName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                onClick={() => setShowSaveModal(false)}
                className="px-3 py-1.5 rounded-xl border border-white/15 text-xs text-slate-300 hover:bg-white/10 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveCustomPreset}
                disabled={!customPresetName.trim()}
                className="px-4 py-1.5 rounded-xl bg-orange-500 hover:bg-orange-600 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-orange-500/20 cursor-pointer"
              >
                Save Template
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Step 1: Report Structure & Mode Selector ── */}
      <div className="bg-[#0a1238] border border-white/10 rounded-2xl p-4 md:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-orange-400">
              Step 1
            </div>
            <h2 className="text-base font-black text-white">Choose Report Format &amp; Aggregation</h2>
          </div>
          <div className="flex items-center bg-black/30 p-1 rounded-xl border border-white/10">
            <button
              onClick={() => handleModeChange("detailed")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${mode === "detailed"
                  ? "bg-orange-500 text-white shadow-md shadow-orange-500/30"
                  : "text-slate-400 hover:text-white"
                }`}
            >
              📄 Raw PO Line-Items
            </button>
            <button
              onClick={() => handleModeChange("grouped")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${mode === "grouped"
                  ? "bg-orange-500 text-white shadow-md shadow-orange-500/30"
                  : "text-slate-400 hover:text-white"
                }`}
            >
              📊 Grouped Summary
            </button>
            <button
              onClick={() => handleModeChange("matrix")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${mode === "matrix"
                  ? "bg-orange-500 text-white shadow-md shadow-orange-500/30"
                  : "text-slate-400 hover:text-white"
                }`}
            >
              🧮 Matrix / Cross-Tab
            </button>
          </div>
        </div>

        {/* Mode Explanations & Grouping Pickers */}
        {mode === "detailed" && (
          <div className="text-xs text-slate-300 flex items-center gap-2">
            <span className="text-emerald-400 font-bold">✓ Full Line-Item Level:</span>
            <span>Every single Purchase Order item is preserved row-by-row with PO ID, SKU, Date, Qty, Values, and Status.</span>
          </div>
        )}

        {mode === "grouped" && (
          <div className="space-y-3">
            <div className="text-xs text-slate-300">
              <span className="text-orange-400 font-bold">Group Data By Dimensions:</span> Select one or more dimensions to roll up totals and calculate aggregate Fill Rates.
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {GROUP_DIMENSION_OPTIONS.map((dim) => {
                const active = groupedDims.includes(dim.key);
                return (
                  <button
                    key={dim.key}
                    onClick={() => {
                      if (active) {
                        if (groupedDims.length > 1) setGroupedDims(groupedDims.filter((d) => d !== dim.key));
                      } else {
                        setGroupedDims([...groupedDims, dim.key]);
                      }
                    }}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${active
                        ? "bg-orange-500/20 border-orange-500/40 text-orange-300 shadow-sm"
                        : "bg-white/5 border-white/10 text-slate-400 hover:text-slate-200"
                      }`}
                  >
                    <span>{active ? "✓" : "+"}</span>
                    <span>{dim.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {mode === "matrix" && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                Row Dimension (Left Vertical Axis)
              </label>
              <select
                value={matrixRowDim}
                onChange={(e) => setMatrixRowDim(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs focus:outline-none focus:ring-2 focus:ring-orange-500 cursor-pointer"
              >
                {GROUP_DIMENSION_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key} className="bg-[#0c163b] text-white">
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                Column Dimension (Top Horizontal Axis)
              </label>
              <select
                value={matrixColDim}
                onChange={(e) => setMatrixColDim(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs focus:outline-none focus:ring-2 focus:ring-orange-500 cursor-pointer"
              >
                {GROUP_DIMENSION_OPTIONS.filter((o) => o.key !== matrixRowDim).map((opt) => (
                  <option key={opt.key} value={opt.key} className="bg-[#0c163b] text-white">
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
                Metric in Cells
              </label>
              <select
                value={matrixMetric}
                onChange={(e) => setMatrixMetric(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs focus:outline-none focus:ring-2 focus:ring-orange-500 cursor-pointer"
              >
                {MATRIX_METRICS.map((opt) => (
                  <option key={opt.key} value={opt.key} className="bg-[#0c163b] text-white">
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </div>

      {/* ── Step 2: Multi-Dimensional Filter Bar ── */}
      <div className="bg-[#0a1238] border border-white/10 rounded-2xl p-4 md:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-orange-400">
              Step 2
            </div>
            <h2 className="text-base font-black text-white">Filter The Data (Manual Selection)</h2>
          </div>
          <div className="text-xs text-slate-400">
            Matching <span className="text-orange-400 font-bold">{L(lineItemRecords.length)}</span> records (from {L(data.rows.length)} total)
          </div>
        </div>

        {/* Date Filters */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold uppercase text-slate-400">PO Date Range:</span>
              <div className="flex flex-wrap items-center gap-1">
                {["all", "today", "yesterday", "7d", "14d", "30d", "mtd"].map((preset) => (
                  <button
                    key={preset}
                    onClick={() => handleDatePreset(preset)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-bold transition cursor-pointer ${datePreset === preset
                        ? "bg-orange-500 text-white shadow-sm"
                        : "bg-white/5 border border-white/10 text-slate-300 hover:bg-white/10"
                      }`}
                  >
                    {preset === "all" ? "All Time" : preset.toUpperCase()}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setDatePreset("custom");
                }}
                className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-white text-xs focus:outline-none focus:ring-1 focus:ring-orange-500 cursor-pointer"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setDatePreset("custom");
                }}
                className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-white text-xs focus:outline-none focus:ring-1 focus:ring-orange-500 cursor-pointer"
              />
            </div>
          </div>
        </div>

        {/* Multi-Select Dimension Filters */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <MultiSelectDropdown
            label="Trade / Platform"
            options={filterOptions.trades}
            selected={selTrades}
            onChange={setSelTrades}
            open={openDropdown === "trade"}
            onToggle={() => setOpenDropdown(openDropdown === "trade" ? null : "trade")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="Region"
            options={filterOptions.regions}
            selected={selRegions}
            onChange={setSelRegions}
            open={openDropdown === "region"}
            onToggle={() => setOpenDropdown(openDropdown === "region" ? null : "region")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="City"
            options={filterOptions.cities}
            selected={selCities}
            onChange={setSelCities}
            open={openDropdown === "city"}
            onToggle={() => setOpenDropdown(openDropdown === "city" ? null : "city")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="Category"
            options={filterOptions.categories}
            selected={selCategories}
            onChange={setSelCategories}
            open={openDropdown === "category"}
            onToggle={() => setOpenDropdown(openDropdown === "category" ? null : "category")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="PO Status"
            options={filterOptions.statuses}
            selected={selStatuses}
            onChange={setSelStatuses}
            open={openDropdown === "status"}
            onToggle={() => setOpenDropdown(openDropdown === "status" ? null : "status")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="SKU / Product"
            options={filterOptions.skus}
            selected={selSkus}
            onChange={setSelSkus}
            open={openDropdown === "sku"}
            onToggle={() => setOpenDropdown(openDropdown === "sku" ? null : "sku")}
            onClose={() => setOpenDropdown(null)}
          />
        </div>

        {/* Fulfillment & Threshold Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-white/5">
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
              Fulfillment Health (FR %) Filter
            </label>
            <select
              value={frFilter}
              onChange={(e) => setFrFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs focus:outline-none focus:ring-2 focus:ring-orange-500 cursor-pointer"
            >
              <option value="all" className="bg-[#0c163b]">All Fulfillment Rates (0% - 100%)</option>
              <option value="critical" className="bg-[#0c163b]">🔴 Critical Shortfall (FR &lt; 75%)</option>
              <option value="low" className="bg-[#0c163b]">🟡 Moderate Gap (FR 75% - 89%)</option>
              <option value="healthy" className="bg-[#0c163b]">🟢 Healthy Supply (FR ≥ 90%)</option>
              <option value="zero" className="bg-[#0c163b]">⛔ Zero Supply Orders Only (FR = 0%)</option>
              <option value="full" className="bg-[#0c163b]">✅ 100% Fully Fulfilled Orders Only</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
              Minimum Gap Value Threshold (₹ Lakhs)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.05"
                min="0"
                placeholder="0 (Show all)"
                value={minGapVal || ""}
                onChange={(e) => setMinGapVal(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
              {minGapVal > 0 && (
                <button
                  onClick={() => setMinGapVal(0)}
                  className="text-xs text-slate-400 hover:text-white font-bold cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-400 mb-1">
              Minimum PO Value Threshold (₹ Lakhs)
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.05"
                min="0"
                placeholder="0 (Show all)"
                value={minPoVal || ""}
                onChange={(e) => setMinPoVal(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-xl bg-white/10 border border-white/20 text-white text-xs focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
              {minPoVal > 0 && (
                <button
                  onClick={() => setMinPoVal(0)}
                  className="text-xs text-slate-400 hover:text-white font-bold cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Step 3: Column & Metric Picker (Only in Detailed & Grouped Modes) ── */}
      {mode !== "matrix" && (
        <div className="bg-[#0a1238] border border-white/10 rounded-2xl p-4 md:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <div className="text-[10px] font-extrabold uppercase tracking-wider text-orange-400">
                Step 3
              </div>
              <h2 className="text-base font-black text-white">Select Columns &amp; Metrics To Export</h2>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">
                <span className="text-orange-400 font-bold">{selectedColumns.length}</span> of {ALL_FIELDS.length} columns active
              </span>
              <button
                onClick={selectAllColumns}
                className="text-xs text-orange-400 hover:text-orange-300 font-semibold cursor-pointer underline"
              >
                Select All
              </button>
              <span>·</span>
              <button
                onClick={resetDefaultColumns}
                className="text-xs text-slate-400 hover:text-white font-semibold cursor-pointer"
              >
                Reset Default
              </button>
            </div>
          </div>

          {/* Grouped Field Chips */}
          <div className="space-y-3">
            {["Dimensions", "Product Info", "Quantities", "Financials", "Performance"].map((grp) => {
              const grpFields = ALL_FIELDS.filter((f) => f.group === grp);
              return (
                <div key={grp} className="space-y-1.5">
                  <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                    {grp}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {grpFields.map((field) => {
                      const isSelected = selectedColumns.includes(field.id);
                      return (
                        <button
                          key={field.id}
                          onClick={() => toggleColumn(field.id)}
                          className={`px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer select-none flex items-center gap-1.5 ${isSelected
                              ? "bg-orange-500/20 border-orange-500/40 text-white shadow-sm"
                              : "bg-white/5 border-white/10 text-slate-400 hover:text-slate-200"
                            }`}
                        >
                          <span className={isSelected ? "text-orange-400 font-bold" : "text-slate-500"}>
                            {isSelected ? "✓" : "+"}
                          </span>
                          <span>{field.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── KPI Summary Cards Strip ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <div className="bg-[#0a1238] border border-white/10 rounded-2xl p-4 space-y-1">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            Total Records / POs
          </div>
          <div className="text-xl font-black text-white">{L(summaryTotals.recordsCount)}</div>
          <div className="text-[10px] text-slate-400">Lines filtered</div>
        </div>

        <div className="bg-[#0a1238] border border-white/10 rounded-2xl p-4 space-y-1">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
            Total PO Value
          </div>
          <div className="text-xl font-black text-white">₹{L2(summaryTotals.poVal)} L</div>
          <div className="text-[10px] text-slate-400">{LRs(summaryTotals.poVal * 100000)}</div>
        </div>

        <div className="bg-[#0a1238] border border-white/10 rounded-2xl p-4 space-y-1">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-400">
            GRN Delivered Value
          </div>
          <div className="text-xl font-black text-emerald-300">₹{L2(summaryTotals.grnVal)} L</div>
          <div className="text-[10px] text-slate-400">{LRs(summaryTotals.grnVal * 100000)}</div>
        </div>

        <div className="bg-[#0a1238] border border-white/10 rounded-2xl p-4 space-y-1">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-rose-400">
            Gap / Shortfall Value
          </div>
          <div className="text-xl font-black text-rose-300">₹{L2(summaryTotals.gapVal)} L</div>
          <div className="text-[10px] text-slate-400">{LRs(summaryTotals.gapVal * 100000)}</div>
        </div>

        <div className="bg-[#0a1238] border border-white/10 rounded-2xl p-4 space-y-1">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-orange-400">
            Overall Value Fill Rate
          </div>
          <div className="text-xl font-black text-orange-300">
            {summaryTotals.valFr.toFixed(1)}%
          </div>
          <div className="text-[10px] text-slate-400">Qty FR: {summaryTotals.qtyFr.toFixed(1)}%</div>
        </div>

        <div className="bg-[#0a1238] border border-white/10 rounded-2xl p-4 space-y-1">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-rose-400">
            Zero Supply &amp; Critical
          </div>
          <div className="text-xl font-black text-rose-400">
            {summaryTotals.zeroCount} <span className="text-xs font-normal text-slate-400">zero</span>
          </div>
          <div className="text-[10px] text-slate-400">{summaryTotals.criticalCount} critical &lt;75%</div>
        </div>
      </div>

      {/* ── Step 4: Live Data Preview & Download Actions ── */}
      <div className="bg-[#0a1238] border border-white/10 rounded-2xl p-4 md:p-5 space-y-4 shadow-2xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div>
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-orange-400">
              Step 4
            </div>
            <h2 className="text-base font-black text-white flex items-center gap-2">
              <span>👀</span> Live Data Preview &amp; Export Center
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Showing {displayRecords.length > 0 ? (page - 1) * pageSize + 1 : 0} to{" "}
              {Math.min(page * pageSize, displayRecords.length)} of {L(displayRecords.length)} rows
            </p>
          </div>

          {/* Download Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleDownloadExcel}
              disabled={exporting || currentRecords.length === 0}
              className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs shadow-lg shadow-emerald-600/20 transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
            >
              <span>📊</span> Download Excel (.xlsx)
            </button>

            <button
              onClick={handleDownloadCsv}
              disabled={exporting || currentRecords.length === 0}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-white font-bold text-xs transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
            >
              <span>📄</span> Download CSV
            </button>

            <button
              onClick={handleDownloadPdf}
              disabled={exporting || currentRecords.length === 0}
              className="px-3 py-2 rounded-xl bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white font-bold text-xs shadow-lg shadow-rose-600/20 transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
            >
              <span>📑</span> Executive PDF
            </button>

            <button
              onClick={handleCopyToClipboard}
              disabled={exporting || currentRecords.length === 0}
              className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-white/20 text-slate-200 font-bold text-xs transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
              title="Copy formatted table to clipboard for pasting into Excel or Google Sheets"
            >
              <span>📋</span> Copy TSV
            </button>

            <button
              onClick={handleDownloadJson}
              disabled={exporting || currentRecords.length === 0}
              className="px-2.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 text-xs font-semibold transition cursor-pointer"
              title="Download structured JSON"
            >
              JSON
            </button>
          </div>
        </div>

        {/* Search inside table & Page Size */}
        {mode !== "matrix" && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative max-w-sm w-full">
              <input
                type="text"
                placeholder="Search anything in current preview table…"
                value={tableSearch}
                onChange={(e) => {
                  setTableSearch(e.target.value);
                  setPage(1);
                }}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl bg-white/5 border border-white/15 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-orange-500"
              />
              <span className="absolute left-2.5 top-2 text-xs text-slate-400">🔍</span>
              {tableSearch && (
                <button
                  onClick={() => setTableSearch("")}
                  className="absolute right-2.5 top-1.5 text-xs text-slate-400 hover:text-white font-bold cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>Rows per page:</span>
              {[15, 25, 50, 100].map((size) => (
                <button
                  key={size}
                  onClick={() => {
                    setPageSize(size);
                    setPage(1);
                  }}
                  className={`px-2 py-1 rounded-lg text-xs font-semibold cursor-pointer ${pageSize === size
                      ? "bg-orange-500 text-white"
                      : "bg-white/5 text-slate-300 hover:bg-white/10"
                    }`}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ── PREVIEW TABLE (Detailed & Grouped Modes) ── */}
        {mode !== "matrix" && (
          <div className="overflow-x-auto rounded-xl border border-white/10 custom-scrollbar">
            <table className="w-full text-xs text-left text-slate-200">
              <thead className="bg-[#00072D] text-slate-300 uppercase tracking-wider font-extrabold border-b border-white/10 text-[11px] select-none sticky top-0">
                <tr>
                  <th className="py-3 px-3 text-center w-10 text-slate-500">#</th>
                  {activeFieldDefs.map((col) => {
                    const isSorted = sortField === col.id;
                    return (
                      <th
                        key={col.id}
                        onClick={() => handleSort(col.id)}
                        className={`py-3 px-3.5 transition cursor-pointer hover:bg-white/5 ${col.align === "right"
                            ? "text-right"
                            : col.align === "center"
                              ? "text-center"
                              : "text-left"
                          } ${isSorted ? "text-orange-400 font-black" : ""}`}
                      >
                        <div className={`inline-flex items-center gap-1 ${col.align === "right" ? "justify-end" : ""}`}>
                          <span>{col.label}</span>
                          <span className="text-[10px] text-slate-400">
                            {isSorted ? (sortDir === "asc" ? "▲" : "▼") : "⇅"}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {paginatedRecords.map((row, idx) => {
                  const globalIdx = (page - 1) * pageSize + idx + 1;
                  return (
                    <tr
                      key={row._id || globalIdx}
                      className="hover:bg-white/5 transition group"
                    >
                      <td className="py-2.5 px-3 text-center text-slate-500 font-mono text-[10px]">
                        {globalIdx}
                      </td>
                      {activeFieldDefs.map((col) => {
                        const val = (row as any)[col.id];

                        // Special rendering for badges and product popups
                        if (col.id === "frBadge") {
                          const isZero = String(val).includes("Zero");
                          const isCrit = String(val).includes("Critical");
                          const isMod = String(val).includes("Moderate");
                          return (
                            <td key={col.id} className="py-2.5 px-3.5 text-center">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${isZero
                                    ? "bg-slate-800 text-rose-300 border-rose-500/40"
                                    : isCrit
                                      ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                                      : isMod
                                        ? "bg-amber-500/20 text-amber-300 border-amber-500/40"
                                        : "bg-emerald-500/20 text-emerald-300 border-emerald-500/40"
                                  }`}
                              >
                                {val}
                              </span>
                            </td>
                          );
                        }

                        if (col.id === "valFr" || col.id === "qtyFr") {
                          const fr = Number(val || 0);
                          const color =
                            fr >= 90
                              ? "text-emerald-400"
                              : fr >= 75
                                ? "text-amber-400"
                                : fr > 0
                                  ? "text-rose-400"
                                  : "text-slate-500";
                          return (
                            <td key={col.id} className={`py-2.5 px-3.5 text-right font-bold ${color}`}>
                              {fr.toFixed(1)}%
                            </td>
                          );
                        }

                        if (col.id === "gapValLakh" || col.id === "gapValRs") {
                          const gap = Number(val || 0);
                          return (
                            <td key={col.id} className={`py-2.5 px-3.5 text-right font-semibold ${gap > 0 ? "text-rose-400" : "text-slate-400"}`}>
                              {col.id === "gapValLakh" ? `₹${L2(gap)} L` : LRs(gap)}
                            </td>
                          );
                        }

                        if (col.id === "poValLakh" || col.id === "grnValLakh") {
                          return (
                            <td key={col.id} className="py-2.5 px-3.5 text-right font-medium text-slate-200">
                              ₹{L2(Number(val || 0))} L
                            </td>
                          );
                        }

                        if (col.id === "poValRs" || col.id === "grnValRs") {
                          return (
                            <td key={col.id} className="py-2.5 px-3.5 text-right font-medium text-slate-200">
                              {LRs(Number(val || 0))}
                            </td>
                          );
                        }

                        if (col.id === "poQty" || col.id === "grnQty" || col.id === "gapQty" || col.id === "linesCount") {
                          return (
                            <td key={col.id} className="py-2.5 px-3.5 text-right font-mono">
                              {L(Number(val || 0))}
                            </td>
                          );
                        }

                        if (col.id === "mmdName" || col.id === "rawSku") {
                          const icon = matchSkuIcon(row.rawSku || row.mmdName || "");
                          return (
                            <td key={col.id} className="py-2.5 px-3.5">
                              <div className="flex items-center gap-2">
                                <span className="text-sm shrink-0">{icon}</span>
                                <span
                                  onClick={() =>
                                    setSkuPopup({
                                      rawSku: row.rawSku,
                                      mmdName: row.mmdName,
                                      mmdCode: row.mmdCode,
                                    })
                                  }
                                  className="font-medium hover:text-orange-400 cursor-pointer transition truncate max-w-xs"
                                  title="Click to view SKU details"
                                >
                                  {val}
                                </span>
                              </div>
                            </td>
                          );
                        }

                        return (
                          <td
                            key={col.id}
                            className={`py-2.5 px-3.5 ${col.align === "right"
                                ? "text-right"
                                : col.align === "center"
                                  ? "text-center"
                                  : "text-left"
                              }`}
                          >
                            {val || "—"}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}

                {paginatedRecords.length === 0 && (
                  <tr>
                    <td colSpan={activeFieldDefs.length + 1} className="py-12 text-center text-slate-400">
                      <div className="text-2xl mb-1">🔍</div>
                      <div className="text-sm font-bold text-slate-300">No records match your filters</div>
                      <div className="text-xs text-slate-500 mt-1">Try resetting search or relaxing thresholds</div>
                    </td>
                  </tr>
                )}
              </tbody>

              {/* Totals Footer */}
              {displayRecords.length > 0 && (
                <tfoot className="bg-[#00072D] font-bold text-slate-200 border-t-2 border-white/20 text-xs">
                  <tr>
                    <td className="py-3 px-3 text-center text-orange-400 font-black">∑</td>
                    {activeFieldDefs.map((col) => {
                      if (col.id === "poNumber" || col.id === "date" || col.id === "month" || col.id === "rawSku" || col.id === "mmdName") {
                        return <td key={col.id} className="py-3 px-3.5 text-orange-400 font-black">TOTAL SUMMARY</td>;
                      }
                      if (col.id === "poValLakh") return <td key={col.id} className="py-3 px-3.5 text-right text-white">₹{L2(summaryTotals.poVal)} L</td>;
                      if (col.id === "grnValLakh") return <td key={col.id} className="py-3 px-3.5 text-right text-emerald-400">₹{L2(summaryTotals.grnVal)} L</td>;
                      if (col.id === "gapValLakh") return <td key={col.id} className="py-3 px-3.5 text-right text-rose-400">₹{L2(summaryTotals.gapVal)} L</td>;
                      if (col.id === "poValRs") return <td key={col.id} className="py-3 px-3.5 text-right text-white">{LRs(summaryTotals.poVal * 100000)}</td>;
                      if (col.id === "grnValRs") return <td key={col.id} className="py-3 px-3.5 text-right text-emerald-400">{LRs(summaryTotals.grnVal * 100000)}</td>;
                      if (col.id === "gapValRs") return <td key={col.id} className="py-3 px-3.5 text-right text-rose-400">{LRs(summaryTotals.gapVal * 100000)}</td>;
                      if (col.id === "poQty") return <td key={col.id} className="py-3 px-3.5 text-right">{L(summaryTotals.poQty)}</td>;
                      if (col.id === "grnQty") return <td key={col.id} className="py-3 px-3.5 text-right">{L(summaryTotals.grnQty)}</td>;
                      if (col.id === "gapQty") return <td key={col.id} className="py-3 px-3.5 text-right">{L(summaryTotals.gapQty)}</td>;
                      if (col.id === "valFr") return <td key={col.id} className="py-3 px-3.5 text-right text-orange-300">{summaryTotals.valFr.toFixed(1)}%</td>;
                      if (col.id === "qtyFr") return <td key={col.id} className="py-3 px-3.5 text-right text-orange-300">{summaryTotals.qtyFr.toFixed(1)}%</td>;
                      if (col.id === "linesCount") return <td key={col.id} className="py-3 px-3.5 text-right">{L(summaryTotals.recordsCount)}</td>;
                      return <td key={col.id} className="py-3 px-3.5 text-center text-slate-500">—</td>;
                    })}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {/* ── MATRIX VIEW TABLE ── */}
        {mode === "matrix" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <div>
                Displaying 2D Matrix of <span className="text-orange-400 font-bold">{matrixData.rows.length}</span> rows × <span className="text-orange-400 font-bold">{matrixData.cols.length}</span> columns.
              </div>
              <div className="text-xs text-slate-400">
                Metric: <span className="text-white font-bold">{MATRIX_METRICS.find((m) => m.key === matrixMetric)?.label}</span>
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border border-white/10 custom-scrollbar max-h-[600px]">
              <table className="w-full text-xs text-left text-slate-200">
                <thead className="bg-[#00072D] text-slate-300 uppercase tracking-wider font-extrabold border-b border-white/10 text-[11px] sticky top-0 z-20">
                  <tr>
                    <th className="py-3 px-3 sticky left-0 bg-[#00072D] z-30 border-r border-white/10">
                      {GROUP_DIMENSION_OPTIONS.find((o) => o.key === matrixRowDim)?.label}
                    </th>
                    {matrixData.cols.map((c) => (
                      <th key={c} className="py-3 px-3 text-center min-w-[90px]">
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {matrixData.rows.map((rName) => (
                    <tr key={rName} className="hover:bg-white/5 transition">
                      <td className="py-2.5 px-3 font-semibold text-white sticky left-0 bg-[#0a1238] z-10 border-r border-white/10 truncate max-w-[200px]">
                        {rName}
                      </td>
                      {matrixData.cols.map((cName) => {
                        const cellKey = `${rName}|||${cName}`;
                        const cell = matrixData.cells.get(cellKey);
                        if (!cell) {
                          return (
                            <td key={cName} className="py-2.5 px-3 text-center text-slate-600">
                              —
                            </td>
                          );
                        }

                        let valStr = "";
                        let color = "text-slate-300";
                        if (matrixMetric === "valFr") {
                          const fr = cell.poVal > 0 ? (cell.grnVal / cell.poVal) * 100 : 0;
                          valStr = `${fr.toFixed(1)}%`;
                          color = fr >= 90 ? "text-emerald-400 font-bold" : fr >= 75 ? "text-amber-400 font-bold" : fr > 0 ? "text-rose-400 font-bold" : "text-slate-500";
                        } else if (matrixMetric === "gapValLakh") {
                          valStr = `₹${L2(cell.gapVal)}L`;
                          color = cell.gapVal > 0 ? "text-rose-400 font-bold" : "text-slate-400";
                        } else if (matrixMetric === "poValLakh") {
                          valStr = `₹${L2(cell.poVal)}L`;
                        } else if (matrixMetric === "grnValLakh") {
                          valStr = `₹${L2(cell.grnVal)}L`;
                          color = "text-emerald-400 font-bold";
                        } else if (matrixMetric === "poQty") {
                          valStr = L(cell.poQty);
                        } else if (matrixMetric === "gapQty") {
                          valStr = L(cell.gapQty);
                          color = cell.gapQty > 0 ? "text-rose-400" : "text-slate-400";
                        }

                        return (
                          <td key={cName} className={`py-2.5 px-3 text-center font-mono ${color}`}>
                            {valStr}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Pagination Bar (Detailed & Grouped Modes) */}
        {mode !== "matrix" && displayRecords.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-white/5 text-xs text-slate-400">
            <div>
              Showing page <span className="text-white font-bold">{page}</span> of{" "}
              <span className="text-white font-bold">{totalPages}</span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setPage(1)}
                disabled={page <= 1}
                className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed text-xs cursor-pointer font-bold"
              >
                « First
              </button>
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={page <= 1}
                className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed text-xs cursor-pointer"
              >
                ‹ Prev
              </button>

              <div className="px-2 font-mono text-white font-bold">
                {page} / {totalPages}
              </div>

              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={page >= totalPages}
                className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed text-xs cursor-pointer"
              >
                Next ›
              </button>
              <button
                onClick={() => setPage(totalPages)}
                disabled={page >= totalPages}
                className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 hover:bg-white/10 disabled:opacity-40 disabled:cursor-not-allowed text-xs cursor-pointer font-bold"
              >
                Last »
              </button>
            </div>
          </div>
        )}
      </div>

      {/* SKU Image Popup */}
      {skuPopup && (
        <SkuImagePopup
          icon={matchSkuIcon(skuPopup.rawSku)}
          name={skuPopup.mmdName || skuPopup.rawSku}
          stats={[
            { label: "MMD Item Code", value: skuPopup.mmdCode },
            { label: "Standard SKU Name", value: skuPopup.mmdName },
            { label: "Raw Platform SKU", value: skuPopup.rawSku },
          ]}
          onClose={() => setSkuPopup(null)}
        />
      )}
    </div>
  );
}
