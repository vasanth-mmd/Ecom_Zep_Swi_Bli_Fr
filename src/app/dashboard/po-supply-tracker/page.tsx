"use client";
import { fillRatePct } from "@/lib/fr-formula";
import { fmtIN } from "@/lib/format";
import { loadDataset } from "@/lib/use-dataset";
import { facetOptions, onlyAvailable } from "@/lib/filter-cascade";

import { useEffect, useMemo, useState, useRef } from "react";
import UploadButton from "../upload-button";
import SyncStatus from "../sync-status";
import { matchSkuIcon } from "@/lib/sku-icon";
import SkuImagePopup from "../sku-image-popup";
import { lookupDepoByCity } from "@/lib/depo-mapping";
import { lookupMmd } from "@/lib/mmd-mapping";
import { lookupBoxQty, formatBoxQty, calculateBoxCount } from "@/lib/box-mapping";

/* Row shape from /api/data:
   [month, trade, region, city, category, status, sku,
    poQty, poVal, grnQty, grnVal, dateYYYYMMDD, poId, expiryYYYYMMDD] */

type Data = { meta: any; dims: Record<string, string[]>; rows: number[][] };

// Helpers for number & date formatting
const L = (n: number, d = 1) =>
  fmtIN(n, 0, d);
const L2 = (n: number) =>
  fmtIN(n, 2, 2);
const LVal = (n: number) =>
  `₹${fmtIN(n, 2, 2)} L`;

const ymdToDate = (n: number) => {
  const s = String(n);
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : "—";
};

const ymdToDisplayDate = (n: number): { dateStr: string; dayName: string } => {
  const s = String(n);
  if (s.length !== 8) return { dateStr: "—", dayName: "" };
  const y = +s.slice(0, 4);
  const m = +s.slice(4, 6) - 1;
  const d = +s.slice(6, 8);
  const dt = new Date(Date.UTC(y, m, d));
  const dayName = dt.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  const monName = dt.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return { dateStr: `${d.toString().padStart(2, "0")} ${monName} ${y}`, dayName };
};

const ymdToUTC = (n: number) => {
  const s = String(n);
  return s.length === 8 ? Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) : null;
};

const diffDays = (fromYmd: number, toYmd: number) => {
  const a = ymdToUTC(fromYmd);
  const b = ymdToUTC(toYmd);
  if (a == null || b == null) return null;
  return Math.round((b - a) / 86400000);
};

const todayYmd = () => {
  const t = new Date();
  const istStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(t);
  return +istStr.replace(/-/g, "");
};

const dateToYmd = (s: string) => (s ? +s.replaceAll("-", "") : 0);

const DATE_PRESETS = [
  { label: "Today", days: 1 },
  { label: "7D", days: 7 },
  { label: "14D", days: 14 },
  { label: "30D", days: 30 },
  { label: "MTD", days: 0 },
  { label: "All Dates", days: -1 },
];

type DateFieldType = "raising" | "supplying" | "either";

/* ── Reusable Multi-Select Checkbox Dropdown Component ── */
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

  const selectAll = () => {
    onChange(options.map((o) => o.key));
  };

  const clearAll = () => {
    onChange([]);
  };

  // Label display logic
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
        className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold text-left transition-all ${
          isFiltered
            ? "border-purple-500 bg-purple-50/70 text-purple-900 ring-1 ring-purple-400"
            : "border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100/80"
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
                className="w-full pl-8 pr-6 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
              <span className="absolute left-2.5 top-2 text-xs text-slate-400">🔍</span>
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
                  onClick={selectAll}
                  className="text-purple-600 hover:text-purple-800 hover:underline cursor-pointer"
                >
                  Select All
                </button>
                <span>·</span>
                <button
                  type="button"
                  onClick={clearAll}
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
                      className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${
                        isChecked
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

export interface SkuItemDetail {
  id: string;
  skuName: string;
  mmdCode: string;
  mmdName: string;
  skuIcon: string | null;
  category: string;
  poQty: number;
  grnQty: number;
  gapQty: number;
  poVal: number;
  grnVal: number;
  gapVal: number;
  fillRateQty: number;
  fillRateVal: number;
  status: string;
  unitsPerBox: number | null;
  boxQty: number | null;
  grnBoxQty: number | null;
  gapBoxQty: number | null;
}

export interface PoSummaryRow {
  poNumber: string;
  raisingYmd: number;
  supplyYmd: number;
  leadDays: number | null;
  trade: string;
  city: string;
  depo: string;
  region: string;
  status: string;
  skusCount: number;
  poQty: number;
  grnQty: number;
  gapQty: number;
  totalBoxes: number;
  totalGrnBoxes: number;
  totalGapBoxes: number;
  poVal: number;
  grnVal: number;
  gapVal: number;
  fillRateQty: number;
  fillRateVal: number;
  items: SkuItemDetail[];
}

export default function PoSupplyTrackerPage() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);

  // Single Unified Date Filter
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [dateField, setDateField] = useState<DateFieldType>("raising");
  const [isSingleDateMode, setIsSingleDateMode] = useState(false);

  // Dropdown Filters
  const [selectedTrade, setSelectedTrade] = useState("all");
  const [selectedCategory, setSelectedCategory] = useState("all");
  const [selectedCity, setSelectedCity] = useState("all");
  const [selStatuses, setSelStatuses] = useState<string[]>([]);
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);
  const [selectedLeadTime, setSelectedLeadTime] = useState("all");
  const [skuSearch, setSkuSearch] = useState("");
  const [poSearch, setPoSearch] = useState("");

  // Table options & Expanded POs
  const [expandedPoMap, setExpandedPoMap] = useState<Record<string, boolean>>({});
  const [showSkuImages, setShowSkuImages] = useState(true);
  const [showMmdCodes, setShowMmdCodes] = useState(true);
  const [showBoxQty, setShowBoxQty] = useState(true);
  const [metricMode, setMetricMode] = useState<"both" | "value" | "qty">("both");

  // Pagination & Sorting
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const [sortField, setSortField] = useState<string>("raisingYmd");
  const [sortAsc, setSortAsc] = useState(false);

  // Modals
  const [activeSkuImage, setActiveSkuImage] = useState<{
    icon: string | null;
    name: string;
    stats: { label: string; value: string; cls?: string }[];
  } | null>(null);

  const [activePoModal, setActivePoModal] = useState<PoSummaryRow | null>(null);

  // Load Data
  useEffect(() => {
    loadDataset()
      .then((d) => {
        setData(d);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const statusOptions = useMemo(() => {
    return (data?.dims?.status || []).map((s) => ({ key: s, label: s }));
  }, [data]);

  // Connected filters: each list holds only the values left by the other filters
  const facets = useMemo(
    () =>
      facetOptions(data, {
        trade: selectedTrade,
        category: selectedCategory,
        city: selectedCity,
        status: selStatuses.length < statusOptions.length ? selStatuses : null,
      }),
    [data, selectedTrade, selectedCategory, selectedCity, selStatuses, statusOptions.length]
  );
  const statusOptionsLeft = useMemo(() => onlyAvailable(statusOptions, facets.status), [statusOptions, facets]);

  // Compute Max/Min Dates for Presets
  const dateBounds = useMemo(() => {
    if (!data?.rows?.length) return { minRaising: 0, maxRaising: 0, minSupply: 0, maxSupply: 0 };
    let minRaising = Infinity,
      maxRaising = 0,
      minSupply = Infinity,
      maxSupply = 0;
    for (const r of data.rows) {
      const rDate = r[11];
      const sDate = r[13];
      if (rDate > 0) {
        if (rDate < minRaising) minRaising = rDate;
        if (rDate > maxRaising) maxRaising = rDate;
      }
      if (sDate > 0) {
        if (sDate < minSupply) minSupply = sDate;
        if (sDate > maxSupply) maxSupply = sDate;
      }
    }
    return {
      minRaising: minRaising === Infinity ? 0 : minRaising,
      maxRaising,
      minSupply: minSupply === Infinity ? 0 : minSupply,
      maxSupply,
    };
  }, [data]);

  // Preset Handler
  const applyPreset = (days: number) => {
    const maxVal = dateField === "supplying" ? dateBounds.maxSupply : dateBounds.maxRaising;
    if (!maxVal) return;
    if (days === -1) {
      setDateFrom("");
      setDateTo("");
      return;
    }
    const maxStr = String(maxVal);
    const maxDt = new Date(
      Date.UTC(+maxStr.slice(0, 4), +maxStr.slice(4, 6) - 1, +maxStr.slice(6, 8))
    );
    const toIso = maxDt.toISOString().slice(0, 10);

    if (days === 1) {
      // Single Date
      setDateFrom(toIso);
      setDateTo(toIso);
    } else if (days === 0) {
      // MTD
      const startDt = new Date(Date.UTC(maxDt.getUTCFullYear(), maxDt.getUTCMonth(), 1));
      setDateFrom(startDt.toISOString().slice(0, 10));
      setDateTo(toIso);
    } else {
      const startDt = new Date(maxDt.getTime() - (days - 1) * 86400000);
      setDateFrom(startDt.toISOString().slice(0, 10));
      setDateTo(toIso);
    }
    setPage(1);
  };

  // Reset all filters
  const resetAllFilters = () => {
    setDateFrom("");
    setDateTo("");
    setDateField("raising");
    setIsSingleDateMode(false);
    setSelectedTrade("all");
    setSelectedCategory("all");
    setSelectedCity("all");
    setSelStatuses([]);
    setSelectedLeadTime("all");
    setSkuSearch("");
    setPoSearch("");
    setExpandedPoMap({});
    setPage(1);
  };

  const hasActiveFilters =
    dateFrom !== "" ||
    dateTo !== "" ||
    selectedTrade !== "all" ||
    selectedCategory !== "all" ||
    selectedCity !== "all" ||
    (selStatuses.length > 0 && selStatuses.length < statusOptions.length) ||
    selectedLeadTime !== "all" ||
    skuSearch.trim() !== "" ||
    poSearch.trim() !== "";

  // Transform raw data into aggregated unique PO rows with SKU sub-items
  const allPoRows: PoSummaryRow[] = useMemo(() => {
    if (!data?.dims || !data?.rows) return [];
    const dims = data.dims;
    const map = new Map<string, PoSummaryRow>();

    for (let i = 0; i < data.rows.length; i++) {
      const r = data.rows[i];
      const tradeStr = dims.trade?.[r[1]] || "";
      const regionStr = dims.region?.[r[2]] || "";
      const cityStr = dims.city?.[r[3]] || "";
      const categoryStr = dims.category?.[r[4]] || "";
      const statusStr = dims.status?.[r[5]] || "";
      const skuStr = dims.sku?.[r[6]] || "";
      const poQty = r[7] || 0;
      const poVal = r[8] || 0;
      const grnQty = r[9] || 0;
      const grnVal = r[10] || 0;
      const raisingYmd = r[11] || 0;
      const poNumber = dims.po?.[r[12]] || `PO-${r[12]}`;
      const supplyYmd = r[13] || 0;

      const gapQty = Math.max(0, poQty - grnQty);
      const gapVal = Math.max(0, poVal - grnVal);
      const fillRateQty = poQty > 0 ? Math.min(100, Math.round((grnQty / poQty) * 100)) : 0;
      // Fill Rate % = GRN qty / PO qty (fillRateVal is the old field name, kept for the places that read it)
      const fillRateVal = fillRateQty;

      const mmd = lookupMmd(skuStr);
      const mmdCode = mmd?.code || "";
      const mmdName = mmd?.name || skuStr;
      const skuIcon = matchSkuIcon(skuStr);

      const boxInfo = lookupBoxQty(mmdCode) || lookupBoxQty(skuStr);
      const unitsPerBox = boxInfo?.unitsPerBox || null;
      const boxQty = unitsPerBox ? calculateBoxCount(poQty, unitsPerBox) : null;
      const grnBoxQty = unitsPerBox ? calculateBoxCount(grnQty, unitsPerBox) : null;
      const gapBoxQty = unitsPerBox ? calculateBoxCount(gapQty, unitsPerBox) : null;

      const skuItem: SkuItemDetail = {
        id: `sku-${i}-${skuStr}`,
        skuName: skuStr,
        mmdCode,
        mmdName,
        skuIcon,
        category: categoryStr,
        poQty,
        grnQty,
        gapQty,
        poVal,
        grnVal,
        gapVal,
        fillRateQty,
        fillRateVal,
        status: statusStr,
        unitsPerBox,
        boxQty,
        grnBoxQty,
        gapBoxQty,
      };

      const existing = map.get(poNumber);
      if (!existing) {
        const leadDays = raisingYmd > 0 && supplyYmd > 0 ? diffDays(raisingYmd, supplyYmd) : null;
        const depo = lookupDepoByCity(cityStr)?.depo || "—";

        map.set(poNumber, {
          poNumber,
          raisingYmd,
          supplyYmd,
          leadDays,
          trade: tradeStr,
          city: cityStr,
          depo,
          region: regionStr,
          status: statusStr,
          skusCount: 1,
          poQty,
          grnQty,
          gapQty,
          totalBoxes: boxQty || 0,
          totalGrnBoxes: grnBoxQty || 0,
          totalGapBoxes: gapBoxQty || 0,
          poVal,
          grnVal,
          gapVal,
          fillRateQty,
          fillRateVal,
          items: [skuItem],
        });
      } else {
        existing.skusCount++;
        existing.poQty += poQty;
        existing.grnQty += grnQty;
        existing.gapQty += gapQty;
        existing.totalBoxes += boxQty || 0;
        existing.totalGrnBoxes += grnBoxQty || 0;
        existing.totalGapBoxes += gapBoxQty || 0;
        existing.poVal += poVal;
        existing.grnVal += grnVal;
        existing.gapVal += gapVal;
        existing.items.push(skuItem);
      }
    }

    return Array.from(map.values()).map((p) => ({
      ...p,
      fillRateQty: p.poQty > 0 ? Math.min(100, Math.round((p.grnQty / p.poQty) * 100)) : 0,
      fillRateVal: p.poQty > 0 ? Math.min(100, Math.round((p.grnQty / p.poQty) * 100)) : 0, // = fillRateQty
    }));
  }, [data]);

  // Filter PO rows
  const filteredPoRows = useMemo(() => {
    const fYmd = dateToYmd(dateFrom);
    const tYmd = isSingleDateMode ? fYmd : dateToYmd(dateTo);
    const skuQ = skuSearch.trim().toLowerCase();
    const poQ = poSearch.trim().toLowerCase();

    const statusSet = new Set(selStatuses.map((s) => s.toLowerCase()));

    return allPoRows.filter((p) => {
      // Unified Date Filter
      if (fYmd > 0 || tYmd > 0) {
        if (dateField === "raising") {
          if (fYmd > 0 && p.raisingYmd < fYmd) return false;
          if (tYmd > 0 && p.raisingYmd > tYmd) return false;
        } else if (dateField === "supplying") {
          if (fYmd > 0 && p.supplyYmd < fYmd) return false;
          if (tYmd > 0 && p.supplyYmd > tYmd) return false;
        } else {
          const matchR = (!fYmd || p.raisingYmd >= fYmd) && (!tYmd || p.raisingYmd <= tYmd);
          const matchS = (!fYmd || p.supplyYmd >= fYmd) && (!tYmd || p.supplyYmd <= tYmd);
          if (!matchR && !matchS) return false;
        }
      }

      // Trade
      if (selectedTrade !== "all" && p.trade.toLowerCase() !== selectedTrade.toLowerCase())
        return false;

      // City
      if (selectedCity !== "all" && p.city.toLowerCase() !== selectedCity.toLowerCase())
        return false;

      // Status Filter (Multi-select)
      if (statusSet.size > 0 && statusSet.size < statusOptions.length) {
        const matchesPo = statusSet.has(p.status.toLowerCase());
        const matchesAnyItem = p.items.some((item) => statusSet.has(item.status.toLowerCase()));
        if (!matchesPo && !matchesAnyItem) return false;
      }

      // Lead Time / Supply Window
      if (selectedLeadTime !== "all") {
        if (selectedLeadTime === "sameday" && p.leadDays !== 0) return false;
        if (
          selectedLeadTime === "1-2d" &&
          (p.leadDays == null || p.leadDays < 1 || p.leadDays > 2)
        )
          return false;
        if (
          selectedLeadTime === "3-5d" &&
          (p.leadDays == null || p.leadDays < 3 || p.leadDays > 5)
        )
          return false;
        if (selectedLeadTime === ">5d" && (p.leadDays == null || p.leadDays <= 5)) return false;
        if (selectedLeadTime === "expired" && (p.leadDays == null || p.leadDays >= 0)) return false;
        if (selectedLeadTime === "nodate" && p.supplyYmd !== 0) return false;
      }

      // PO Search
      if (poQ && !p.poNumber.toLowerCase().includes(poQ)) {
        return false;
      }

      // Category filter inside PO items
      if (selectedCategory !== "all") {
        const hasCat = p.items.some(
          (item) => item.category.toLowerCase() === selectedCategory.toLowerCase()
        );
        if (!hasCat) return false;
      }

      // SKU Search inside PO items
      if (skuQ) {
        const hasSku = p.items.some(
          (item) =>
            item.skuName.toLowerCase().includes(skuQ) ||
            item.mmdCode.toLowerCase().includes(skuQ) ||
            item.mmdName.toLowerCase().includes(skuQ)
        );
        if (!hasSku) return false;
      }

      return true;
    });
  }, [
    allPoRows,
    dateFrom,
    dateTo,
    dateField,
    isSingleDateMode,
    selectedTrade,
    selectedCategory,
    selectedCity,
    selStatuses,
    statusOptions.length,
    selectedLeadTime,
    skuSearch,
    poSearch,
  ]);

  // Overall KPI Aggregates
  const kpis = useMemo(() => {
    let totalPoVal = 0;
    let totalGrnVal = 0;
    let totalGapVal = 0;
    let totalPoQty = 0;
    let totalGrnQty = 0;
    let totalGapQty = 0;
    let totalBoxes = 0;
    let totalGrnBoxes = 0;
    let totalGapBoxes = 0;
    let totalSkuLines = 0;
    const skuSet = new Set<string>();
    let leadTimeSum = 0;
    let leadTimeCount = 0;
    let expiredCount = 0;

    for (const p of filteredPoRows) {
      totalPoVal += p.poVal;
      totalGrnVal += p.grnVal;
      totalGapVal += p.gapVal;
      totalPoQty += p.poQty;
      totalGrnQty += p.grnQty;
      totalGapQty += p.gapQty;
      totalBoxes += p.totalBoxes || 0;
      totalGrnBoxes += p.totalGrnBoxes || 0;
      totalGapBoxes += p.totalGapBoxes || 0;
      totalSkuLines += p.items.length;

      for (const item of p.items) {
        skuSet.add(item.skuName);
      }

      if (p.leadDays !== null && p.leadDays >= 0) {
        leadTimeSum += p.leadDays;
        leadTimeCount++;
      }
      if (p.leadDays !== null && p.leadDays < 0) {
        expiredCount++;
      }
    }

    // Fill Rate % = GRN qty / PO qty (valFR is the old field name, kept for the places that read it)
    const qtyFR = fillRatePct(totalGrnQty, totalPoQty);
    const valFR = qtyFR;
    const avgLead = leadTimeCount > 0 ? (leadTimeSum / leadTimeCount).toFixed(1) : "—";

    return {
      poCount: filteredPoRows.length,
      skuCount: skuSet.size,
      totalSkuLines,
      totalPoVal,
      totalGrnVal,
      totalGapVal,
      totalPoQty,
      totalGrnQty,
      totalGapQty,
      totalBoxes,
      totalGrnBoxes,
      totalGapBoxes,
      valFR,
      qtyFR,
      avgLead,
      expiredCount,
    };
  }, [filteredPoRows]);

  // Sorted PO Rows
  const sortedPoRows = useMemo(() => {
    return [...filteredPoRows].sort((a, b) => {
      let valA: any = (a as any)[sortField];
      let valB: any = (b as any)[sortField];
      if (typeof valA === "string") valA = valA.toLowerCase();
      if (typeof valB === "string") valB = valB.toLowerCase();
      if (valA < valB) return sortAsc ? -1 : 1;
      if (valA > valB) return sortAsc ? 1 : -1;
      return 0;
    });
  }, [filteredPoRows, sortField, sortAsc]);

  // Paginated PO Rows
  const paginatedPoRows = useMemo(() => {
    if (pageSize === -1) return sortedPoRows;
    const start = (page - 1) * pageSize;
    return sortedPoRows.slice(start, start + pageSize);
  }, [sortedPoRows, page, pageSize]);

  const totalPages = pageSize === -1 ? 1 : Math.ceil(sortedPoRows.length / pageSize) || 1;

  // Sorting header helper
  const handleSort = (field: string) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(false);
    }
    setPage(1);
  };

  // Toggle PO inline accordion expansion
  const toggleExpandPo = (poNumber: string) => {
    setExpandedPoMap((prev) => ({
      ...prev,
      [poNumber]: !prev[poNumber],
    }));
  };

  const expandAll = () => {
    const all: Record<string, boolean> = {};
    for (const p of paginatedPoRows) all[p.poNumber] = true;
    setExpandedPoMap(all);
  };

  const collapseAll = () => {
    setExpandedPoMap({});
  };

  // Export to Excel
  const handleExportExcel = async () => {
    // Loaded on demand: xlsx is large and only needed when exporting.
    const XLSX = await import("xlsx");
    if (!filteredPoRows.length) return;

    const rowsData: any[] = [];
    let idx = 1;

    for (const p of filteredPoRows) {
      for (const item of p.items) {
        rowsData.push({
          "S.No": idx++,
          "PO Number": p.poNumber,
          "PO Raising Date": ymdToDate(p.raisingYmd),
          "PO Supplying Date": ymdToDate(p.supplyYmd),
          "Lead Time (Days)": p.leadDays !== null ? p.leadDays : "—",
          "MMD Item Code": item.mmdCode || "—",
          "MMD SKU Name": item.mmdName || item.skuName,
          "Portal SKU Name": item.skuName,
          Category: item.category,
          Trade: p.trade,
          City: p.city,
          Depo: p.depo,
          "Units Per Box": item.unitsPerBox ?? "—",
          "PO Qty": item.poQty,
          "PO Box Qty": item.unitsPerBox ? formatBoxQty(item.poQty, item.unitsPerBox) : "—",
          "Supplied Qty (GRN)": item.grnQty,
          "Supplied Box Qty": item.unitsPerBox && item.grnQty > 0 ? formatBoxQty(item.grnQty, item.unitsPerBox) : "—",
          "Gap Qty": item.gapQty,
          "Gap Box Qty": item.unitsPerBox && item.gapQty > 0 ? formatBoxQty(item.gapQty, item.unitsPerBox) : "—",
          "PO Value (₹)": item.poVal,
          "Supplied Value (₹)": item.grnVal,
          "Gap Value (₹)": item.gapVal,
          "Item Fill Rate %": item.fillRateVal,
          "PO Overall Fill Rate %": p.fillRateVal,
          "PO Status": p.status,
        });
      }
    }

    const ws = XLSX.utils.json_to_sheet(rowsData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "PO_Raising_Supply_Tracker");
    XLSX.writeFile(wb, "PO_Raising_and_Supplying_Tracker.xlsx");
  };

  // Export to CSV
  const handleExportCsv = () => {
    if (!filteredPoRows.length) return;

    const headers = [
      "PO Number",
      "PO Raising Date",
      "PO Supplying Date",
      "Lead Days",
      "SKUs Count",
      "Trade",
      "City",
      "Depo",
      "Total PO Qty",
      "Total GRN Qty",
      "Total Gap Qty",
      "Total PO Val",
      "Total GRN Val",
      "Total Gap Val",
      "PO Fill Rate %",
      "Status",
    ];

    const csvRows = [
      headers.join(","),
      ...filteredPoRows.map((p) =>
        [
          `"${p.poNumber}"`,
          `"${ymdToDate(p.raisingYmd)}"`,
          `"${ymdToDate(p.supplyYmd)}"`,
          p.leadDays ?? "",
          p.skusCount,
          `"${p.trade}"`,
          `"${p.city}"`,
          `"${p.depo}"`,
          p.poQty,
          p.grnQty,
          p.gapQty,
          p.poVal,
          p.grnVal,
          p.gapVal,
          p.fillRateVal,
          `"${p.status}"`,
        ].join(",")
      ),
    ];

    const blob = new Blob([csvRows.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "PO_Raising_and_Supplying_Tracker.csv";
    a.click();
    URL.revokeObjectURL(url);
  };

  // Status Badge UI (Clickable to reveal SKU breakdown!)
  const getStatusBadge = (status: string, poNumber?: string) => {
    const s = (status || "").toUpperCase();
    let bg = "bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200";
    let icon = "●";

    if (s === "COMPLETED" || s === "GRN_DONE" || s.includes("FULLY")) {
      bg = "bg-emerald-100 hover:bg-emerald-200 text-emerald-800 border-emerald-300";
      icon = "●";
    } else if (s === "EXPIRED" || s === "CANCELLED" || s === "REJECTED") {
      bg = "bg-rose-100 hover:bg-rose-200 text-rose-800 border-rose-300";
      icon = "✕";
    } else if (s.includes("PENDING_GRN") || s.includes("ASN_CREATED") || s.includes("INVOICED")) {
      bg = "bg-blue-100 hover:bg-blue-200 text-blue-800 border-blue-300";
      icon = "⏳";
    } else if (s.includes("PENDING_ACK") || s.includes("PARTIAL")) {
      bg = "bg-amber-100 hover:bg-amber-200 text-amber-800 border-amber-300";
      icon = "◐";
    } else if (s.includes("ZERO")) {
      bg = "bg-orange-100 hover:bg-orange-200 text-orange-800 border-orange-300";
      icon = "○";
    } else {
      bg = "bg-purple-100 hover:bg-purple-200 text-purple-800 border-purple-300";
      icon = "◆";
    }

    const isExpanded = poNumber ? !!expandedPoMap[poNumber] : false;

    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (poNumber) toggleExpandPo(poNumber);
        }}
        title="Click status to show/hide SKU list"
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border transition cursor-pointer shadow-2xs hover:scale-105 select-none ${bg}`}
      >
        <span>{icon}</span>
        <span>{status || "UNKNOWN"}</span>
        <span className="text-[10px] ml-0.5 opacity-75 font-mono">
          {isExpanded ? "▲" : "▼"}
        </span>
      </button>
    );
  };

  // Lead Time Badge UI
  const getLeadTimeBadge = (leadDays: number | null) => {
    if (leadDays === null) {
      return <span className="text-slate-400 text-xs font-medium">—</span>;
    }
    if (leadDays < 0) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-rose-100 text-rose-700 border border-rose-200">
          Expired {Math.abs(leadDays)}d
        </span>
      );
    }
    if (leadDays === 0) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-blue-100 text-blue-800 border border-blue-200">
          Same Day (0d)
        </span>
      );
    }
    if (leadDays <= 2) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
          +{leadDays} Days
        </span>
      );
    }
    if (leadDays <= 5) {
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-200">
          +{leadDays} Days
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-purple-100 text-purple-800 border border-purple-200">
        +{leadDays} Days
      </span>
    );
  };

  // Fill Rate Pill UI
  const getFillRatePill = (fr: number) => {
    let bg = "bg-rose-50 text-rose-700 border-rose-200";
    let barBg = "bg-rose-500";
    if (fr >= 95) {
      bg = "bg-emerald-50 text-emerald-700 border-emerald-200";
      barBg = "bg-emerald-500";
    } else if (fr >= 80) {
      bg = "bg-amber-50 text-amber-700 border-amber-200";
      barBg = "bg-amber-500";
    } else if (fr > 0) {
      bg = "bg-orange-50 text-orange-700 border-orange-200";
      barBg = "bg-orange-500";
    }

    return (
      <div className="flex items-center gap-1.5">
        <span
          className={`inline-block px-1.5 py-0.5 text-xs font-bold rounded border ${bg} min-w-[48px] text-center`}
        >
          {fr.toFixed(0)}%
        </span>
        <div className="w-12 h-1.5 bg-slate-100 rounded-full overflow-hidden shrink-0">
          <div className={`h-full ${barBg}`} style={{ width: `${Math.min(100, fr)}%` }} />
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 pb-16">
      {/* ── Top App Bar ── */}
      <div className="bg-white border-b border-slate-200 sticky top-0 z-30 shadow-sm">
        <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="text-2xl">🚚</span>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
                PO Raising & Supply Tracker
              </h1>
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200">
                Live Timeline
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Unique PO Timeline Tracker: Shows PO Raising Date vs PO Supplying Date. Click any <strong>Status</strong> to view its SKU list breakdown.
            </p>
          </div>

          <div className="flex items-center flex-wrap gap-2">
            <button
              onClick={handleExportExcel}
              disabled={!filteredPoRows.length}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition disabled:opacity-50 cursor-pointer"
            >
              📊 Export Excel
            </button>
            <button
              onClick={handleExportCsv}
              disabled={!filteredPoRows.length}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-800 hover:bg-slate-900 text-white shadow-sm transition disabled:opacity-50 cursor-pointer"
            >
              📄 Export CSV
            </button>
            <SyncStatus />
            <UploadButton />
          </div>
        </div>
      </div>

      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 lg:px-8 pt-5 space-y-5">
        {/* ── KPI Metrics Cards ── */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Total POs
            </div>
            <div className="text-xl font-extrabold text-slate-900 mt-1">
              {L(kpis.poCount, 0)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Across {L(kpis.skuCount, 0)} Distinct SKUs
            </div>
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              PO Value (₹)
            </div>
            <div className="text-xl font-extrabold text-blue-700 mt-1">
              {LVal(kpis.totalPoVal)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Qty: {L(kpis.totalPoQty, 0)} units {kpis.totalBoxes > 0 && <span className="font-semibold text-indigo-600">(📦 {Math.round(kpis.totalBoxes).toLocaleString()} bxs)</span>}
            </div>
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Supplied Value (₹)
            </div>
            <div className="text-xl font-extrabold text-emerald-700 mt-1">
              {LVal(kpis.totalGrnVal)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Qty: {L(kpis.totalGrnQty, 0)} units {kpis.totalGrnBoxes > 0 && <span className="font-semibold text-emerald-600">(📦 {Math.round(kpis.totalGrnBoxes).toLocaleString()} bxs)</span>}
            </div>
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Gap / Shortage (₹)
            </div>
            <div className="text-xl font-extrabold text-rose-700 mt-1">
              {LVal(kpis.totalGapVal)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Gap Qty: {L(kpis.totalGapQty, 0)} units {kpis.totalGapBoxes > 0 && <span className="font-semibold text-rose-600">(📦 {Math.round(kpis.totalGapBoxes).toLocaleString()} bxs)</span>}
            </div>
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Fill Rate %
            </div>
            <div
              className={`text-xl font-extrabold mt-1 ${kpis.valFR >= 90
                  ? "text-emerald-700"
                  : kpis.valFR >= 75
                    ? "text-amber-700"
                    : "text-rose-700"
                }`}
            >
              {kpis.valFR.toFixed(1)}%
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              GRN qty ÷ PO qty
            </div>
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Avg Lead Time
            </div>
            <div className="text-xl font-extrabold text-indigo-700 mt-1">
              {kpis.avgLead} {kpis.avgLead !== "—" ? "Days" : ""}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Raising to Supplying
            </div>
          </div>

          <div className="bg-white p-3.5 rounded-xl border border-slate-200 shadow-sm">
            <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              SKU Line Items
            </div>
            <div className="text-xl font-extrabold text-slate-800 mt-1">
              {L(kpis.totalSkuLines, 0)}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              {kpis.expiredCount > 0 ? (
                <span className="text-rose-600 font-semibold">
                  ⚠️ {kpis.expiredCount} Expired POs
                </span>
              ) : (
                "Across all POs"
              )}
            </div>
          </div>
        </div>

        {/* ── Filter Toolbar ── */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <span className="text-sm font-extrabold text-slate-800 flex items-center gap-1.5">
                <span>🔎</span> Filter & Display Controls
              </span>
              <span className="text-xs text-slate-400">·</span>
              <button
                onClick={expandAll}
                className="text-xs font-bold text-blue-600 hover:text-blue-800 hover:underline cursor-pointer"
              >
                Expand All SKUs (▼)
              </button>
              <span className="text-xs text-slate-300">|</span>
              <button
                onClick={collapseAll}
                className="text-xs font-bold text-slate-600 hover:text-slate-800 hover:underline cursor-pointer"
              >
                Collapse All (▲)
              </button>
            </div>

            {/* SKU Display Toggles & Metrics */}
            <div className="flex items-center flex-wrap gap-2 text-xs">
              <label className="flex items-center gap-1.5 cursor-pointer bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 select-none">
                <input
                  type="checkbox"
                  checked={showSkuImages}
                  onChange={(e) => setShowSkuImages(e.target.checked)}
                  className="rounded text-blue-600 focus:ring-blue-500 w-3.5 h-3.5"
                />
                <span className="font-semibold text-slate-700">🖼️ SKU Images</span>
              </label>

              <label className="flex items-center gap-1.5 cursor-pointer bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 select-none">
                <input
                  type="checkbox"
                  checked={showMmdCodes}
                  onChange={(e) => setShowMmdCodes(e.target.checked)}
                  className="rounded text-blue-600 focus:ring-blue-500 w-3.5 h-3.5"
                />
                <span className="font-semibold text-slate-700">🏷️ MMD Code</span>
              </label>

              <label className="flex items-center gap-1.5 cursor-pointer bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 select-none">
                <input
                  type="checkbox"
                  checked={showBoxQty}
                  onChange={(e) => setShowBoxQty(e.target.checked)}
                  className="rounded text-blue-600 focus:ring-blue-500 w-3.5 h-3.5"
                />
                <span className="font-semibold text-slate-700">📦 Box Qty</span>
              </label>

              {/* Metric Mode */}
              <div className="flex items-center gap-1 bg-slate-50 p-1 rounded-lg border border-slate-200">
                <span className="text-slate-400 text-[11px] font-bold px-1.5">Metrics:</span>
                <button
                  onClick={() => setMetricMode("both")}
                  className={`px-2 py-0.5 text-[11px] font-bold rounded cursor-pointer ${metricMode === "both"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600 hover:bg-slate-200"
                    }`}
                >
                  Both (₹ & Qty)
                </button>
                <button
                  onClick={() => setMetricMode("value")}
                  className={`px-2 py-0.5 text-[11px] font-bold rounded cursor-pointer ${metricMode === "value"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600 hover:bg-slate-200"
                    }`}
                >
                  ₹ Value
                </button>
                <button
                  onClick={() => setMetricMode("qty")}
                  className={`px-2 py-0.5 text-[11px] font-bold rounded cursor-pointer ${metricMode === "qty"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600 hover:bg-slate-200"
                    }`}
                >
                  Qty
                </button>
              </div>

              {hasActiveFilters && (
                <button
                  onClick={resetAllFilters}
                  className="px-2.5 py-1.5 text-xs font-bold rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 transition cursor-pointer"
                >
                  ✕ Reset All Filters
                </button>
              )}
            </div>
          </div>

          {/* ── Main Filter Grid ── */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {/* 1. SINGLE UNIFIED DATE SELECTION BOX */}
            <div className="bg-sky-50/80 p-3.5 rounded-xl border border-sky-200 space-y-2.5 lg:col-span-2 shadow-xs">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-1.5">
                  <span className="text-base">📅</span>
                  <span className="text-xs font-bold text-sky-950">
                    Date Filter
                  </span>
                </div>

                {/* Filter Target Dropdown / Selector */}
                <div className="flex items-center gap-1.5 text-xs">
                  <span className="text-slate-500 font-semibold text-[11px]">Apply to:</span>
                  <select
                    value={dateField}
                    onChange={(e) => {
                      setDateField(e.target.value as DateFieldType);
                      setPage(1);
                    }}
                    className="text-xs px-2 py-1 rounded-md bg-white border border-sky-300 text-sky-900 font-bold focus:outline-none focus:ring-1 focus:ring-sky-500 cursor-pointer"
                  >
                    <option value="raising">📅 PO Raising Date</option>
                    <option value="supplying">🚚 PO Supplying Date</option>
                    <option value="either">🔄 Either Date</option>
                  </select>

                  {/* Mode Toggle: Single Date vs Date Range */}
                  <button
                    type="button"
                    onClick={() => {
                      setIsSingleDateMode(!isSingleDateMode);
                      if (!isSingleDateMode && dateFrom) {
                        setDateTo(dateFrom);
                      }
                      setPage(1);
                    }}
                    className={`px-2 py-1 text-[11px] font-bold rounded border transition cursor-pointer ${isSingleDateMode
                        ? "bg-sky-600 text-white border-sky-700"
                        : "bg-white text-sky-800 border-sky-300 hover:bg-sky-100"
                      }`}
                  >
                    {isSingleDateMode ? "🎯 Single Date Mode" : "↔️ Range Mode"}
                  </button>
                </div>
              </div>

              {/* Date Input Box */}
              <div className="flex items-center gap-2">
                {isSingleDateMode ? (
                  <div className="flex-1 flex items-center gap-2">
                    <span className="text-xs text-sky-900 font-bold shrink-0">Select Date:</span>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => {
                        setDateFrom(e.target.value);
                        setDateTo(e.target.value);
                        setPage(1);
                      }}
                      className="w-full text-xs px-2.5 py-1.5 rounded-lg bg-white border border-sky-300 text-slate-800 font-bold focus:outline-none focus:ring-2 focus:ring-sky-500 shadow-xs"
                    />
                  </div>
                ) : (
                  <div className="flex-1 flex items-center gap-2">
                    <div className="w-1/2 flex items-center gap-1.5">
                      <span className="text-xs text-sky-900 font-bold shrink-0">From:</span>
                      <input
                        type="date"
                        value={dateFrom}
                        onChange={(e) => {
                          setDateFrom(e.target.value);
                          setPage(1);
                        }}
                        className="w-full text-xs px-2.5 py-1.5 rounded-lg bg-white border border-sky-300 text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-sky-500 shadow-xs"
                      />
                    </div>
                    <div className="w-1/2 flex items-center gap-1.5">
                      <span className="text-xs text-sky-900 font-bold shrink-0">To:</span>
                      <input
                        type="date"
                        value={dateTo}
                        onChange={(e) => {
                          setDateTo(e.target.value);
                          setPage(1);
                        }}
                        className="w-full text-xs px-2.5 py-1.5 rounded-lg bg-white border border-sky-300 text-slate-800 font-medium focus:outline-none focus:ring-2 focus:ring-sky-500 shadow-xs"
                      />
                    </div>
                  </div>
                )}

                {(dateFrom || dateTo) && (
                  <button
                    onClick={() => {
                      setDateFrom("");
                      setDateTo("");
                      setPage(1);
                    }}
                    className="shrink-0 px-2 py-1.5 text-xs font-bold rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-sky-200 transition cursor-pointer"
                    title="Clear Date"
                  >
                    ✕ Clear
                  </button>
                )}
              </div>

              {/* Quick Presets Bar */}
              <div className="flex items-center flex-wrap gap-1.5 pt-0.5">
                <span className="text-[10px] text-sky-700 font-bold uppercase tracking-wider mr-1">
                  Quick Presets:
                </span>
                {DATE_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    onClick={() => applyPreset(p.days)}
                    className="px-2 py-0.5 text-[11px] font-bold rounded-md bg-white hover:bg-sky-200 text-sky-900 border border-sky-300/80 shadow-2xs transition cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {/* 2. Dropdown Filters */}
            <div className="space-y-2.5">
              <div className="flex items-center gap-2">
                <div className="w-1/2">
                  <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                    Trade
                  </label>
                  <select
                    value={selectedTrade}
                    onChange={(e) => {
                      setSelectedTrade(e.target.value);
                      setPage(1);
                    }}
                    className="w-full text-xs px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-800 font-medium focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
                  >
                    <option value="all">All Trades</option>
                    {onlyAvailable(data?.dims?.trade || [], facets.trade).map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="w-1/2">
                  <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                    Category
                  </label>
                  <select
                    value={selectedCategory}
                    onChange={(e) => {
                      setSelectedCategory(e.target.value);
                      setPage(1);
                    }}
                    className="w-full text-xs px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-800 font-medium focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
                  >
                    <option value="all">All Categories</option>
                    {onlyAvailable(data?.dims?.category || [], facets.category).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="w-1/2">
                  <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                    City / Depo
                  </label>
                  <select
                    value={selectedCity}
                    onChange={(e) => {
                      setSelectedCity(e.target.value);
                      setPage(1);
                    }}
                    className="w-full text-xs px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-800 font-medium focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
                  >
                    <option value="all">All Cities</option>
                    {onlyAvailable(data?.dims?.city || [], facets.city).map((city) => (
                      <option key={city} value={city}>
                        {city}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="w-1/2">
                  <MultiSelectDropdown
                    label="PO STATUS"
                    options={statusOptionsLeft}
                    selected={selStatuses}
                    onChange={(s) => {
                      setSelStatuses(s);
                      setPage(1);
                    }}
                    open={openDropdown === "status"}
                    onToggle={() => setOpenDropdown(openDropdown === "status" ? null : "status")}
                    onClose={() => setOpenDropdown(null)}
                  />
                </div>
              </div>
            </div>

            {/* 3. Lead Time Filter & Search Boxes */}
            <div className="space-y-2.5">
              <div>
                <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                  ⏱️ Lead Time Window
                </label>
                <select
                  value={selectedLeadTime}
                  onChange={(e) => {
                    setSelectedLeadTime(e.target.value);
                    setPage(1);
                  }}
                  className="w-full text-xs px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-800 font-medium focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
                >
                  <option value="all">All Lead Times</option>
                  <option value="sameday">Same Day (0 Days)</option>
                  <option value="1-2d">1 - 2 Days</option>
                  <option value="3-5d">3 - 5 Days</option>
                  <option value=">5d">&gt; 5 Days</option>
                  <option value="expired">Expired / Overdue</option>
                  <option value="nodate">No Supplying Date</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <div className="w-1/2">
                  <input
                    type="text"
                    placeholder="🔍 Filter SKU..."
                    value={skuSearch}
                    onChange={(e) => {
                      setSkuSearch(e.target.value);
                      setPage(1);
                    }}
                    className="w-full text-xs px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
                <div className="w-1/2">
                  <input
                    type="text"
                    placeholder="🔍 Filter PO #..."
                    value={poSearch}
                    onChange={(e) => {
                      setPoSearch(e.target.value);
                      setPage(1);
                    }}
                    className="w-full text-xs px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* ── Main Unique PO Table Container ── */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          {/* Table Header Info Bar */}
          <div className="px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-slate-50/70">
            <div className="text-xs font-bold text-slate-700 flex items-center gap-2">
              <span>
                Showing <span className="text-blue-700 font-extrabold">{sortedPoRows.length}</span>{" "}
                Unique POs {hasActiveFilters && "(Filtered)"}
              </span>
              <span className="text-slate-300">·</span>
              <span className="text-slate-500 font-medium">
                💡 Tip: Click on any <strong>Status badge</strong> or <strong>SKUs count</strong> to reveal the SKU list!
              </span>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-medium">Rows per page:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(+e.target.value);
                  setPage(1);
                }}
                className="text-xs px-2 py-1 rounded bg-white border border-slate-300 text-slate-700 font-semibold focus:outline-none focus:ring-1 focus:ring-blue-500 cursor-pointer"
              >
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
                <option value={250}>250</option>
                <option value={-1}>All</option>
              </select>
            </div>
          </div>

          {/* Table */}
          <div className="overflow-x-auto">
            {loading ? (
              <div className="py-24 text-center">
                <div className="inline-block w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mb-2" />
                <div className="text-sm font-semibold text-slate-600">
                  Loading PO Raising & Supplying dataset...
                </div>
              </div>
            ) : sortedPoRows.length === 0 ? (
              <div className="py-20 text-center space-y-2">
                <div className="text-4xl">🔍</div>
                <div className="text-base font-bold text-slate-800">
                  No PO records match your filters
                </div>
                <div className="text-xs text-slate-500 max-w-sm mx-auto">
                  Try adjusting the date, trade, category, or search keywords.
                </div>
                <button
                  onClick={resetAllFilters}
                  className="mt-2 px-3 py-1.5 text-xs font-bold rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition shadow-sm cursor-pointer"
                >
                  Reset Filters
                </button>
              </div>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100/90 text-slate-600 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200 select-none">
                    <th className="py-2.5 px-3">#</th>
                    <th
                      onClick={() => handleSort("poNumber")}
                      className="py-2.5 px-3 cursor-pointer hover:text-blue-700"
                    >
                      PO Number {sortField === "poNumber" && (sortAsc ? "↑" : "↓")}
                    </th>
                    <th
                      onClick={() => handleSort("raisingYmd")}
                      className="py-2.5 px-3 cursor-pointer hover:text-blue-700"
                    >
                      PO Raising Date {sortField === "raisingYmd" && (sortAsc ? "↑" : "↓")}
                    </th>
                    <th
                      onClick={() => handleSort("supplyYmd")}
                      className="py-2.5 px-3 cursor-pointer hover:text-blue-700"
                    >
                      PO Supplying Date {sortField === "supplyYmd" && (sortAsc ? "↑" : "↓")}
                    </th>
                    <th
                      onClick={() => handleSort("leadDays")}
                      className="py-2.5 px-3 cursor-pointer hover:text-blue-700"
                    >
                      Lead Time {sortField === "leadDays" && (sortAsc ? "↑" : "↓")}
                    </th>
                    <th
                      onClick={() => handleSort("city")}
                      className="py-2.5 px-3 cursor-pointer hover:text-blue-700"
                    >
                      City / Depo {sortField === "city" && (sortAsc ? "↑" : "↓")}
                    </th>
                    <th
                      onClick={() => handleSort("skusCount")}
                      className="py-2.5 px-3 text-center cursor-pointer hover:text-blue-700"
                    >
                      SKUs in PO {sortField === "skusCount" && (sortAsc ? "↑" : "↓")}
                    </th>
                    {(metricMode === "both" || metricMode === "qty") && (
                      <>
                        <th
                          onClick={() => handleSort("poQty")}
                          className="py-2.5 px-3 text-right cursor-pointer hover:text-blue-700"
                        >
                          PO Qty {sortField === "poQty" && (sortAsc ? "↑" : "↓")}
                        </th>
                        <th
                          onClick={() => handleSort("grnQty")}
                          className="py-2.5 px-3 text-right cursor-pointer hover:text-blue-700"
                        >
                          Supplied Qty {sortField === "grnQty" && (sortAsc ? "↑" : "↓")}
                        </th>
                      </>
                    )}
                    {(metricMode === "both" || metricMode === "value") && (
                      <>
                        <th
                          onClick={() => handleSort("poVal")}
                          className="py-2.5 px-3 text-right cursor-pointer hover:text-blue-700"
                        >
                          PO Val (₹ L) {sortField === "poVal" && (sortAsc ? "↑" : "↓")}
                        </th>
                        <th
                          onClick={() => handleSort("grnVal")}
                          className="py-2.5 px-3 text-right cursor-pointer hover:text-blue-700"
                        >
                          Supplied Val (₹ L) {sortField === "grnVal" && (sortAsc ? "↑" : "↓")}
                        </th>
                        <th
                          onClick={() => handleSort("gapVal")}
                          className="py-2.5 px-3 text-right cursor-pointer hover:text-blue-700"
                        >
                          Gap (₹ L) {sortField === "gapVal" && (sortAsc ? "↑" : "↓")}
                        </th>
                      </>
                    )}
                    <th
                      onClick={() => handleSort("fillRateVal")}
                      className="py-2.5 px-3 cursor-pointer hover:text-blue-700 min-w-[110px]"
                    >
                      Fill Rate % {sortField === "fillRateVal" && (sortAsc ? "↑" : "↓")}
                    </th>
                    <th className="py-2.5 px-3 text-center">Status (Click for SKUs)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedPoRows.map((p, idx) => {
                    const rowNum = pageSize === -1 ? idx + 1 : (page - 1) * pageSize + idx + 1;
                    const rDate = ymdToDisplayDate(p.raisingYmd);
                    const sDate = ymdToDisplayDate(p.supplyYmd);
                    const isExpanded = !!expandedPoMap[p.poNumber];

                    return (
                      <>
                        {/* ── Main Single PO Row ── */}
                        <tr
                          key={p.poNumber}
                          onClick={() => toggleExpandPo(p.poNumber)}
                          className={`transition cursor-pointer select-none ${isExpanded ? "bg-blue-50/70 border-l-4 border-l-blue-600" : "hover:bg-slate-50/90"
                            }`}
                        >
                          <td className="py-2.5 px-3 text-slate-400 font-mono text-[11px]">
                            {rowNum}
                          </td>
                          <td className="py-2.5 px-3 font-semibold font-mono">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActivePoModal(p);
                              }}
                              className="text-blue-600 hover:text-blue-800 hover:underline font-bold cursor-pointer"
                              title="Click to view full PO modal"
                            >
                              {p.poNumber}
                            </button>
                          </td>
                          <td className="py-2.5 px-3">
                            {rDate.dateStr !== "—" ? (
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-slate-800">{rDate.dateStr}</span>
                                <span className="text-[10px] px-1 py-0.5 rounded bg-sky-100 text-sky-800 font-bold">
                                  {rDate.dayName}
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            {sDate.dateStr !== "—" ? (
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-slate-800">{sDate.dateStr}</span>
                                <span className="text-[10px] px-1 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold">
                                  {sDate.dayName}
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-400 italic text-[11px]">No Supply Date</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3">{getLeadTimeBadge(p.leadDays)}</td>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-800">{p.city}</div>
                            <div className="text-[10px] text-slate-400 font-medium">
                              {p.trade} · {p.depo}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleExpandPo(p.poNumber);
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold transition cursor-pointer ${isExpanded
                                  ? "bg-blue-600 text-white"
                                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                                }`}
                            >
                              <span>📦 {p.skusCount} SKUs</span>
                              <span className="text-[10px]">{isExpanded ? "▲" : "▼"}</span>
                            </button>
                          </td>
                          {(metricMode === "both" || metricMode === "qty") && (
                            <>
                              <td className="py-2.5 px-3 text-right">
                                <div className="font-mono text-slate-700">{L(p.poQty, 0)}</div>
                                {showBoxQty && p.totalBoxes > 0 && (
                                  <div className="text-[10px] text-indigo-600 font-medium whitespace-nowrap">
                                    📦 {Math.round(p.totalBoxes).toLocaleString()} bxs
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right">
                                <div className="font-mono font-semibold text-emerald-700">{L(p.grnQty, 0)}</div>
                                {showBoxQty && p.totalGrnBoxes > 0 && (
                                  <div className="text-[10px] text-emerald-600 font-medium whitespace-nowrap">
                                    📦 {Math.round(p.totalGrnBoxes).toLocaleString()} bxs
                                  </div>
                                )}
                              </td>
                            </>
                          )}
                          {(metricMode === "both" || metricMode === "value") && (
                            <>
                              <td className="py-2.5 px-3 text-right font-mono font-bold text-slate-800">
                                ₹{L2(p.poVal)}L
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-semibold text-emerald-700">
                                ₹{L2(p.grnVal)}L
                              </td>
                              <td className="py-2.5 px-3 text-right font-mono font-semibold text-rose-600">
                                {p.gapVal > 0 ? `₹${L2(p.gapVal)}L` : "—"}
                              </td>
                            </>
                          )}
                          <td className="py-2.5 px-3">{getFillRatePill(p.fillRateVal)}</td>
                          <td className="py-2.5 px-3 text-center">
                            {getStatusBadge(p.status, p.poNumber)}
                          </td>
                        </tr>

                        {/* ── Expandable SKU List Breakdown (Appears when clicking Status / Row) ── */}
                        {isExpanded && (
                          <tr className="bg-slate-50/90 border-y border-blue-200 animate-in fade-in duration-150">
                            <td colSpan={13} className="p-3 pl-8">
                              <div className="bg-white rounded-xl border border-blue-200 shadow-sm overflow-hidden p-3 space-y-2.5">
                                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                                  <div className="flex items-center gap-2">
                                    <span className="text-xs font-extrabold text-blue-900 uppercase tracking-wider">
                                      🛍️ SKUs in PO {p.poNumber} ({p.items.length} items)
                                    </span>
                                    <span className="text-xs text-slate-400">·</span>
                                    <span className="text-xs text-slate-500">
                                      Raised on <strong>{ymdToDate(p.raisingYmd)}</strong> ➔ Supplying by{" "}
                                      <strong>{ymdToDate(p.supplyYmd)}</strong>
                                    </span>
                                  </div>
                                  <button
                                    onClick={() => setActivePoModal(p)}
                                    className="text-[11px] font-bold text-blue-600 hover:text-blue-800 hover:underline cursor-pointer"
                                  >
                                    Open Full PO Modal ↗
                                  </button>
                                </div>

                                <div className="overflow-x-auto">
                                  <table className="w-full text-left text-xs border-collapse">
                                    <thead>
                                      <tr className="bg-slate-50 text-slate-500 font-bold text-[10px] uppercase tracking-wider border-b border-slate-200">
                                        <th className="py-1.5 px-2">#</th>
                                        <th className="py-1.5 px-2">SKU Product</th>
                                        <th className="py-1.5 px-2">Category</th>
                                        <th className="py-1.5 px-2 text-right">PO Qty {showBoxQty && <span className="text-indigo-600 font-normal">/ Boxes</span>}</th>
                                        <th className="py-1.5 px-2 text-right">Supplied Qty {showBoxQty && <span className="text-emerald-600 font-normal">/ Boxes</span>}</th>
                                        <th className="py-1.5 px-2 text-right">Gap Qty {showBoxQty && <span className="text-rose-600 font-normal">/ Boxes</span>}</th>
                                        <th className="py-1.5 px-2 text-right">PO Val (₹ L)</th>
                                        <th className="py-1.5 px-2 text-right">Supplied Val (₹ L)</th>
                                        <th className="py-1.5 px-2 text-right">Gap Val (₹ L)</th>
                                        <th className="py-1.5 px-2">Fill Rate %</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                      {p.items.map((sku, itemIdx) => (
                                        <tr key={sku.id} className="hover:bg-blue-50/30">
                                          <td className="py-1.5 px-2 text-slate-400 font-mono text-[10px]">
                                            {itemIdx + 1}
                                          </td>
                                          <td className="py-1.5 px-2">
                                            <div className="flex items-center gap-2">
                                              {showSkuImages && (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setActiveSkuImage({
                                                      icon: sku.skuIcon,
                                                      name: sku.skuName,
                                                      stats: [
                                                        { label: "MMD Code", value: sku.mmdCode || "—" },
                                                        { label: "Category", value: sku.category },
                                                        {
                                                          label: "PO Qty",
                                                          value: `${L(sku.poQty, 0)} units${sku.unitsPerBox ? ` (${formatBoxQty(sku.poQty, sku.unitsPerBox)})` : ""}`,
                                                        },
                                                        {
                                                          label: "Supplied",
                                                          value: `${L(sku.grnQty, 0)} units${sku.unitsPerBox && sku.grnQty > 0 ? ` (${formatBoxQty(sku.grnQty, sku.unitsPerBox)})` : ""}`,
                                                        },
                                                        {
                                                          label: "Units Per Box",
                                                          value: sku.unitsPerBox ? `${sku.unitsPerBox} units / box` : "—",
                                                          cls: sku.unitsPerBox ? "text-indigo-600 font-bold" : undefined,
                                                        },
                                                        { label: "PO Value", value: `₹${L2(sku.poVal)}L` },
                                                        {
                                                          label: "Fill Rate",
                                                          value: `${sku.fillRateVal.toFixed(0)}%`,
                                                          cls:
                                                            sku.fillRateVal >= 90
                                                              ? "text-emerald-600"
                                                              : "text-rose-600",
                                                        },
                                                      ],
                                                    })
                                                  }
                                                  className="w-7 h-7 rounded-md bg-slate-100 border border-slate-200 overflow-hidden shrink-0 grid place-items-center hover:scale-105 transition cursor-pointer"
                                                >
                                                  {sku.skuIcon ? (
                                                    // eslint-disable-next-line @next/next/no-img-element
                                                    <img
                                                      src={sku.skuIcon}
                                                      alt=""
                                                      className="w-full h-full object-contain"
                                                    />
                                                  ) : (
                                                    <span className="text-xs">🥛</span>
                                                  )}
                                                </button>
                                              )}
                                              <div className="truncate max-w-[260px]">
                                                {showMmdCodes && sku.mmdCode && (
                                                  <span className="inline-block font-mono text-[9px] font-bold px-1 rounded bg-indigo-50 text-indigo-700 mr-1">
                                                    {sku.mmdCode}
                                                  </span>
                                                )}
                                                <span className="font-semibold text-slate-800" title={sku.skuName}>
                                                  {sku.mmdName || sku.skuName}
                                                </span>
                                                {sku.mmdName && sku.mmdName !== sku.skuName && (
                                                  <span className="block text-[10px] text-slate-400 truncate" title={sku.skuName}>
                                                    {sku.skuName}
                                                  </span>
                                                )}
                                              </div>
                                            </div>
                                          </td>
                                          <td className="py-1.5 px-2 text-slate-500 font-medium">
                                            {sku.category}
                                          </td>
                                          <td className="py-1.5 px-2 text-right">
                                            <div className="font-mono text-slate-800 font-semibold">{L(sku.poQty, 0)}</div>
                                            {showBoxQty && sku.unitsPerBox ? (
                                              <div className="text-[10px] text-indigo-600 font-medium whitespace-nowrap" title={`${sku.unitsPerBox} units per box`}>
                                                📦 {formatBoxQty(sku.poQty, sku.unitsPerBox)}
                                                <span className="text-slate-400 font-normal"> ({sku.unitsPerBox}/bx)</span>
                                              </div>
                                            ) : (
                                              <div className="text-[10px] text-slate-400">units</div>
                                            )}
                                          </td>
                                          <td className="py-1.5 px-2 text-right">
                                            <div className="font-mono font-semibold text-emerald-700">{L(sku.grnQty, 0)}</div>
                                            {showBoxQty && sku.unitsPerBox && sku.grnQty > 0 ? (
                                              <div className="text-[10px] text-emerald-600 font-medium whitespace-nowrap">
                                                📦 {formatBoxQty(sku.grnQty, sku.unitsPerBox)}
                                              </div>
                                            ) : null}
                                          </td>
                                          <td className="py-1.5 px-2 text-right">
                                            <div className="font-mono text-rose-600">{sku.gapQty > 0 ? L(sku.gapQty, 0) : "—"}</div>
                                            {showBoxQty && sku.unitsPerBox && sku.gapQty > 0 ? (
                                              <div className="text-[10px] text-rose-500 font-medium whitespace-nowrap">
                                                📦 {formatBoxQty(sku.gapQty, sku.unitsPerBox)}
                                              </div>
                                            ) : null}
                                          </td>
                                          <td className="py-1.5 px-2 text-right font-mono font-semibold text-slate-800">
                                            ₹{L2(sku.poVal)}L
                                          </td>
                                          <td className="py-1.5 px-2 text-right font-mono font-semibold text-emerald-700">
                                            ₹{L2(sku.grnVal)}L
                                          </td>
                                          <td className="py-1.5 px-2 text-right font-mono font-semibold text-rose-600">
                                            {sku.gapVal > 0 ? `₹${L2(sku.gapVal)}L` : "—"}
                                          </td>
                                          <td className="py-1.5 px-2">
                                            {getFillRatePill(sku.fillRateVal)}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </>
                    );
                  })}
                </tbody>
                {/* Summary Row */}
                <tfoot>
                  <tr className="bg-slate-100 font-bold border-t-2 border-slate-300 text-slate-900 text-xs">
                    <td colSpan={6} className="py-3 px-3">
                      Total ({sortedPoRows.length} Unique POs)
                    </td>
                    <td className="py-3 px-3 text-center text-blue-800">
                      {L(kpis.totalSkuLines, 0)} Items
                    </td>
                    {(metricMode === "both" || metricMode === "qty") && (
                      <>
                        <td className="py-3 px-3 text-right font-mono">
                          {L(kpis.totalPoQty, 0)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-emerald-700">
                          {L(kpis.totalGrnQty, 0)}
                        </td>
                      </>
                    )}
                    {(metricMode === "both" || metricMode === "value") && (
                      <>
                        <td className="py-3 px-3 text-right font-mono text-blue-700">
                          {LVal(kpis.totalPoVal)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-emerald-700">
                          {LVal(kpis.totalGrnVal)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-rose-700">
                          {LVal(kpis.totalGapVal)}
                        </td>
                      </>
                    )}
                    <td className="py-3 px-3">{getFillRatePill(kpis.valFR)}</td>
                    <td />
                  </tr>
                </tfoot>
              </table>
            )}
          </div>

          {/* Table Footer Pagination */}
          {pageSize !== -1 && totalPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="text-xs text-slate-500">
                Page <span className="font-bold text-slate-800">{page}</span> of{" "}
                <span className="font-bold text-slate-800">{totalPages}</span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="px-2.5 py-1 text-xs font-semibold rounded bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 transition cursor-pointer"
                >
                  ← Prev
                </button>
                <div className="flex items-center gap-1">
                  {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                    let pageNum = page;
                    if (totalPages <= 5) pageNum = i + 1;
                    else if (page <= 3) pageNum = i + 1;
                    else if (page >= totalPages - 2) pageNum = totalPages - 4 + i;
                    else pageNum = page - 2 + i;

                    return (
                      <button
                        key={pageNum}
                        onClick={() => setPage(pageNum)}
                        className={`w-7 h-7 text-xs font-bold rounded transition cursor-pointer ${page === pageNum
                            ? "bg-blue-600 text-white"
                            : "bg-white border border-slate-200 text-slate-700 hover:bg-slate-100"
                          }`}
                      >
                        {pageNum}
                      </button>
                    );
                  })}
                </div>
                <button
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  disabled={page >= totalPages}
                  className="px-2.5 py-1 text-xs font-semibold rounded bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 transition cursor-pointer"
                >
                  Next →
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ── SKU Lightbox Popup ── */}
      {activeSkuImage && (
        <SkuImagePopup
          icon={activeSkuImage.icon}
          name={activeSkuImage.name}
          stats={activeSkuImage.stats}
          onClose={() => setActiveSkuImage(null)}
        />
      )}

      {/* ── PO Detail Modal (Opens when clicking PO Number) ── */}
      {activePoModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xl">📦</span>
                  <h3 className="text-base font-extrabold text-slate-900 font-mono">
                    {activePoModal.poNumber}
                  </h3>
                  {getStatusBadge(activePoModal.status)}
                </div>
                <div className="text-xs text-slate-500 mt-1 flex items-center gap-3">
                  <span>
                    📅 Raised: <strong>{ymdToDate(activePoModal.raisingYmd)}</strong>
                  </span>
                  <span>
                    🚚 Supplying: <strong>{ymdToDate(activePoModal.supplyYmd)}</strong>
                  </span>
                  <span>
                    🏙️ {activePoModal.trade} · {activePoModal.city}
                  </span>
                </div>
              </div>

              <button
                onClick={() => setActivePoModal(null)}
                className="w-8 h-8 rounded-full bg-slate-200 hover:bg-slate-300 text-slate-700 grid place-items-center text-sm font-bold transition cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Modal Body: SKU items in this PO */}
            <div className="p-5 overflow-y-auto space-y-3 flex-1">
              <div className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                SKU Items in this PO ({activePoModal.items.length})
              </div>

              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {activePoModal.items.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 bg-white flex items-center justify-between gap-3 hover:bg-slate-50"
                  >
                    <div className="flex items-center gap-3">
                      {item.skuIcon ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={item.skuIcon}
                          alt=""
                          className="w-10 h-10 object-contain rounded border border-slate-200 p-0.5 shrink-0"
                        />
                      ) : (
                        <span className="text-xl shrink-0">🥛</span>
                      )}
                      <div>
                        {item.mmdCode && (
                          <span className="font-mono text-[10px] font-bold px-1 rounded bg-indigo-50 text-indigo-700 mr-1.5">
                            {item.mmdCode}
                          </span>
                        )}
                        <span className="text-xs font-bold text-slate-800" title={item.skuName}>
                          {item.mmdName || item.skuName}
                        </span>
                        {item.mmdName && item.mmdName !== item.skuName && (
                          <div className="text-[10px] text-slate-400 truncate" title={item.skuName}>
                            {item.skuName}
                          </div>
                        )}
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {item.category}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-xs font-semibold text-slate-800">
                        {L(item.grnQty, 0)} / {L(item.poQty, 0)} units
                      </div>
                      {item.unitsPerBox ? (
                        <div className="text-[10px] text-indigo-600 font-medium">
                          📦 {formatBoxQty(item.grnQty, item.unitsPerBox)} / {formatBoxQty(item.poQty, item.unitsPerBox)}
                          <span className="text-slate-400 font-normal"> ({item.unitsPerBox}/box)</span>
                        </div>
                      ) : null}
                      <div className="text-[11px] font-mono text-emerald-700 font-bold">
                        ₹{L2(item.grnVal)}L ({item.fillRateVal.toFixed(0)}%)
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Modal Footer */}
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
              <div className="text-xs text-slate-500">
                Total PO Value:{" "}
                <strong className="text-slate-800">
                  ₹{L2(activePoModal.poVal)}L
                </strong>{" "}
                (Fill Rate: {activePoModal.fillRateVal.toFixed(0)}%)
              </div>
              <button
                onClick={() => setActivePoModal(null)}
                className="px-4 py-1.5 text-xs font-bold rounded-lg bg-slate-800 hover:bg-slate-900 text-white transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
