"use client";
import { fillRatePct } from "@/lib/fr-formula";
import { fmtIN } from "@/lib/format";
import { loadDataset } from "@/lib/use-dataset";

import { useEffect, useMemo, useState, useRef, useDeferredValue } from "react";
import UploadButton from "../upload-button";
import SyncStatus from "../sync-status";
import { matchSkuIcon } from "@/lib/sku-icon";
import { mmdGroup, lookupMmd } from "@/lib/mmd-mapping";
import { facetOptions, skuOption } from "@/lib/filter-cascade";
import SkuImagePopup from "../sku-image-popup";
import { lookupDepoByCity } from "@/lib/depo-mapping";
import { broadcastTickerSync } from "@/lib/ticker-sync";
import { lookupBoxQty, formatBoxQty, formatBoxBadge, calculateBoxCount } from "@/lib/box-mapping";
import FocusedDayBreakdown from "./focused-day-breakdown";

/* Row shape from /api/data:
   [month, trade, region, city, category, status, sku,
    poQty, poVal, grnQty, grnVal, dateYYYYMMDD, poId, expiryYYYYMMDD] */

type Data = { meta: any; dims: Record<string, string[]>; rows: number[][] };

const L = (n: number, d = 1) =>
  fmtIN(n, 0, d);
const L2 = (n: number) =>
  fmtIN(n, 2, 2);

const ymdToDate = (n: number) => {
  const s = String(n);
  return s.length === 8 ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : "—";
};
const ymdToDayName = (n: number) => {
  const s = String(n);
  if (s.length !== 8) return "";
  const dt = new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)));
  return dt.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
};
const ymdToUTC = (n: number) => {
  const s = String(n);
  return s.length === 8 ? Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) : null;
};
const diffDays = (fromYmd: number, toYmd: number) => {
  const a = ymdToUTC(fromYmd),
    b = ymdToUTC(toYmd);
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

// Expiry Urgency filter (multi-select). Under D-2 rule: Expiry <= D-2 (daysLeft <= -2) is Expired
function matchesUrgencySet(urgencySet: ReadonlySet<string>, rowExpiryDate: number, nowYmd: number): boolean {
  const daysLeft = rowExpiryDate > 0 ? diffDays(nowYmd, rowExpiryDate) : null;
  if (urgencySet.has("expired") && daysLeft !== null && daysLeft <= -2) return true;
  if (urgencySet.has("today") && (daysLeft === 0 || daysLeft === -1)) return true;
  if (urgencySet.has("2d") && daysLeft !== null && daysLeft >= -1 && daysLeft <= 2) return true;
  if (urgencySet.has("5d") && daysLeft !== null && daysLeft >= -1 && daysLeft <= 5) return true;
  if (urgencySet.has("safe") && daysLeft !== null && daysLeft > 5) return true;
  if (urgencySet.has("nodate") && daysLeft === null) return true;
  return false;
}

const DATE_PRESETS = [
  { label: "Today", days: 1 },
  { label: "7 Days", days: 7 },
  { label: "14 Days", days: 14 },
  { label: "MTD", days: 0 },
  { label: "All Dates", days: -1 },
];

const URGENCY_OPTIONS = [
  { key: "expired", label: "Expired" },
  { key: "today", label: "Expires Today" },
  { key: "2d", label: "≤ 2 Days Left" },
  { key: "5d", label: "≤ 5 Days Left" },
  { key: "safe", label: "Safe (> 5 Days)" },
  { key: "nodate", label: "No Expiry Date" },
] as const;

type UrgencyKey = (typeof URGENCY_OPTIONS)[number]["key"];

function getExpiryStatus(daysLeft: number | null) {
  if (daysLeft === null)
    return { label: "No Expiry", cls: "bg-slate-100 text-slate-600 border-slate-200" };
  // Under D-2 rule: Expiry <= D - 2 is Expired
  if (daysLeft <= -2)
    return {
      label: `Expired ${Math.abs(daysLeft)}d ago`,
      cls: "bg-rose-100 text-rose-800 border-rose-200 font-bold",
    };
  // D-1 grace window: still within open queue
  if (daysLeft === -1)
    return {
      label: "Open · D-1 Grace",
      cls: "bg-amber-100 text-amber-800 border-amber-300 font-bold animate-pulse",
    };
  if (daysLeft === 0)
    return {
      label: "Expires Today",
      cls: "bg-rose-100 text-rose-800 border-rose-300 font-bold animate-pulse",
    };
  if (daysLeft <= 2)
    return {
      label: `${daysLeft}d left`,
      cls: "bg-orange-100 text-orange-800 border-orange-200 font-bold",
    };
  if (daysLeft <= 5)
    return {
      label: `${daysLeft}d left`,
      cls: "bg-amber-100 text-amber-800 border-amber-200",
    };
  return {
    label: `${daysLeft}d left`,
    cls: "bg-emerald-100 text-emerald-800 border-emerald-200",
  };
}

function getFillRatePill(fr: number) {
  if (fr >= 98) return "bg-emerald-100 text-emerald-800 border-emerald-200";
  if (fr >= 80) return "bg-amber-100 text-amber-800 border-amber-200";
  if (fr > 0) return "bg-orange-100 text-orange-800 border-orange-200";
  return "bg-rose-100 text-rose-800 border-rose-200";
}

/* ── Reusable Multi-Select Checkbox Dropdown Component ── */
interface MultiSelectProps {
  label: string;
  options: { key: string; label: string; subLabel?: string; code?: string }[];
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
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(lower) ||
        o.key.toLowerCase().includes(lower) ||
        (o.subLabel && o.subLabel.toLowerCase().includes(lower)) ||
        (o.code && o.code.toLowerCase().includes(lower))
    );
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
        className={`w-full flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-sm font-semibold text-left transition-all ${isFiltered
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
            className="absolute left-0 top-full mt-1.5 z-50 w-80 max-w-[90vw] bg-white border border-purple-200 rounded-2xl shadow-2xl p-3 space-y-2 animate-in fade-in zoom-in-95 duration-100"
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
                  className="absolute right-2.5 top-1.5 text-xs text-slate-400 hover:text-slate-600 font-bold"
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

            <div className="max-h-60 overflow-y-auto space-y-1 pr-1">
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
                      className={`flex items-start gap-2.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-colors ${isChecked
                          ? "bg-purple-50 text-purple-900 font-bold"
                          : "text-slate-700 hover:bg-slate-100"
                        }`}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleItem(opt.key)}
                        className="rounded border-slate-300 text-purple-600 focus:ring-purple-500 h-4 w-4 accent-purple-600 cursor-pointer shrink-0 mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          {opt.code && (
                            <span className="font-mono text-[9px] font-bold px-1.5 py-0.2 rounded bg-purple-100 text-purple-800 shrink-0">
                              {opt.code}
                            </span>
                          )}
                          <span className="truncate text-xs font-bold text-slate-900" title={opt.label}>
                            {opt.label}
                          </span>
                        </div>
                        {opt.subLabel && (
                          <div className="text-[10px] font-medium text-slate-400 truncate mt-0.5" title={opt.subLabel}>
                            {opt.subLabel}
                          </div>
                        )}
                      </div>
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

/* ── Popup Modal for Unfulfilled Items Breakdown ── */
interface UnfulfilledModalProps {
  data: {
    title: string;
    subtitle?: string;
    poNumber?: string;
    city?: string;
    region?: string;
    depo?: string;
    date?: string;
    poVal: number;
    grnVal: number;
    gapVal: number;
    frVal: number;
    skus: {
      name: string;
      category?: string;
      unitsPerBox?: number | null;
      boxQty?: number | null;
      gapBoxQty?: number | null;
      poQty: number;
      grnQty: number;
      gapQty: number;
      poVal: number;
      grnVal: number;
      gapVal: number;
      frVal: number;
      icon?: string | null;
    }[];
  };
  onClose: () => void;
  onOpenSkuLightbox: (sku: { icon: string | null; name: string; stats: any[] }) => void;
}

function UnfulfilledItemsModal({ data, onClose, onOpenSkuLightbox }: UnfulfilledModalProps) {
  const [modalSearch, setModalSearch] = useState("");
  const [viewMode, setViewMode] = useState<"table" | "cards">("table");
  const [filterMode, setFilterMode] = useState<"all" | "gap-only">("all");
  const [sortKey, setSortKey] = useState<string>("gapVal");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      const isName = ["name", "category"].includes(key);
      setSortDir(isName ? "asc" : "desc");
    }
  };

  const gapCount = useMemo(() => {
    return data.skus.filter((s) => s.gapQty > 0 || s.gapVal > 0).length;
  }, [data.skus]);

  const filteredSkus = useMemo(() => {
    let list = data.skus;
    if (filterMode === "gap-only") {
      list = list.filter((s) => s.gapQty > 0 || s.gapVal > 0);
    }
    if (modalSearch.trim()) {
      const q = modalSearch.toLowerCase();
      list = list.filter(
        (s) =>
          s.name.toLowerCase().includes(q) ||
          (s.category && s.category.toLowerCase().includes(q))
      );
    }
    return [...list].sort((a, b) => {
      let va = (a as any)[sortKey] ?? 0;
      let vb = (b as any)[sortKey] ?? 0;
      if (typeof va === "string") {
        return sortDir === "asc" ? va.localeCompare(vb) : vb.localeCompare(va);
      }
      return sortDir === "asc" ? va - vb : vb - va;
    });
  }, [data.skus, modalSearch, filterMode, sortKey, sortDir]);

  const exportModalCsv = () => {
    const headers = [
      "#",
      "SKU Name",
      "Category",
      "Units Per Box",
      "PO Qty",
      "PO Boxes",
      "Supplied Qty",
      "Remaining Gap Qty",
      "Gap Boxes",
      "PO Val (Lakhs)",
      "Supplied Val (Lakhs)",
      "Gap Val (Lakhs)",
      "Fill Rate %",
      "Status",
    ];
    const rows = filteredSkus.map((s, idx) => [
      idx + 1,
      `"${s.name.replace(/"/g, '""')}"`,
      `"${(s.category || "").replace(/"/g, '""')}"`,
      s.unitsPerBox || "",
      s.poQty,
      s.unitsPerBox ? (s.poQty / s.unitsPerBox).toFixed(1) : "",
      s.grnQty,
      s.gapQty,
      s.unitsPerBox ? (s.gapQty / s.unitsPerBox).toFixed(1) : "",
      L2(s.poVal),
      L2(s.grnVal),
      L2(s.gapVal),
      s.frVal.toFixed(1),
      s.gapQty > 0 ? "Gap" : "Fulfilled",
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${data.poNumber ? `PO-${data.poNumber}` : "SKU-Breakdown"}-${data.date || "details"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <>
      <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs transition-opacity" onClick={onClose} />
      <div className="fixed z-50 inset-0 flex items-center justify-center p-3 sm:p-6 pointer-events-none">
        <div className="pointer-events-auto bg-white rounded-3xl shadow-2xl border border-slate-200 w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
          {/* Modal Header */}
          <div className="p-5 sm:p-6 border-b border-slate-100 bg-gradient-to-r from-purple-50/80 via-white to-rose-50/60 flex items-start justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 flex-wrap mb-1">
                {data.poNumber && (
                  <span className="px-2.5 py-1 rounded-lg bg-purple-100 text-purple-900 font-mono font-extrabold text-xs">
                    PO #{data.poNumber}
                  </span>
                )}
                {data.city && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-800 font-extrabold text-xs">
                    📍 {data.city}
                  </span>
                )}
                {data.depo && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 font-semibold text-xs">
                    🏢 {data.depo}
                  </span>
                )}
                {data.date && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 font-semibold text-xs">
                    📅 {data.date}
                  </span>
                )}
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                {data.title}
              </h2>
              {data.subtitle && (
                <p className="text-xs font-semibold text-slate-500 mt-0.5">{data.subtitle}</p>
              )}
            </div>
            <button
              onClick={onClose}
              className="shrink-0 w-8 h-8 rounded-full bg-slate-100 hover:bg-rose-100 text-slate-500 hover:text-rose-600 grid place-items-center font-bold transition-colors cursor-pointer"
            >
              ✕
            </button>
          </div>

          {/* Modal Summary KPI Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 p-4 bg-slate-50/80 border-b border-slate-100">
            <div className="bg-white p-3 rounded-2xl border border-slate-200">
              <div className="text-[10px] font-extrabold uppercase text-slate-400">Total PO Value</div>
              <div className="text-lg font-black text-purple-950">₹{L2(data.poVal)}L</div>
            </div>
            <div className="bg-white p-3 rounded-2xl border border-slate-200">
              <div className="text-[10px] font-extrabold uppercase text-emerald-600">Filled GRN</div>
              <div className="text-lg font-black text-emerald-700">₹{L2(data.grnVal)}L</div>
            </div>
            <div className="bg-white p-3 rounded-2xl border border-rose-200 bg-rose-50/30">
              <div className="text-[10px] font-extrabold uppercase text-rose-600">Remaining Gap</div>
              <div className="text-lg font-black text-rose-700">₹{L2(data.gapVal)}L</div>
            </div>
            <div className="bg-white p-3 rounded-2xl border border-slate-200">
              <div className="text-[10px] font-extrabold uppercase text-slate-400">Fill Rate %</div>
              <div className="flex items-center gap-2">
                <span className="text-lg font-black text-slate-900">{data.frVal.toFixed(1)}%</span>
                <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${getFillRatePill(data.frVal)}`}>
                  {data.frVal >= 90 ? "Good" : data.frVal >= 75 ? "Medium" : "Critical"}
                </span>
              </div>
            </div>
          </div>

          {/* Search, Filter & View Toggle Bar */}
          <div className="p-4 border-b border-slate-100 bg-white flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap flex-1 min-w-[260px]">
              <div className="relative w-64 max-w-full">
                <input
                  type="text"
                  placeholder="Search SKU name or category..."
                  value={modalSearch}
                  onChange={(e) => setModalSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
                <span className="absolute left-2.5 top-1.5 text-xs text-slate-400">🔍</span>
              </div>

              {/* Filter All vs Gap Only */}
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setFilterMode("all")}
                  className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                    filterMode === "all"
                      ? "bg-white text-purple-900 font-extrabold shadow-2xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  All SKUs ({data.skus.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMode("gap-only")}
                  className={`px-2.5 py-1 rounded-lg transition-all cursor-pointer ${
                    filterMode === "gap-only"
                      ? "bg-rose-600 text-white font-extrabold shadow-2xs"
                      : "text-rose-700 hover:text-rose-900"
                  }`}
                >
                  Gap Only ({gapCount})
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {/* View Mode Toggle: Table vs Cards */}
              <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setViewMode("table")}
                  className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                    viewMode === "table"
                      ? "bg-purple-700 text-white font-extrabold shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  📊 Table View
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("cards")}
                  className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                    viewMode === "cards"
                      ? "bg-purple-700 text-white font-extrabold shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  🗂️ Cards View
                </button>
              </div>

              <button
                type="button"
                onClick={exportModalCsv}
                className="text-xs font-bold text-slate-700 hover:text-purple-700 bg-slate-100 hover:bg-purple-50 px-3 py-1.5 rounded-xl border border-slate-200 transition cursor-pointer flex items-center gap-1"
              >
                📥 Export CSV
              </button>
            </div>
          </div>

          {/* SKU Items Content: Table View vs Cards View */}
          <div className="p-4 overflow-y-auto flex-1 bg-slate-50/50">
            {filteredSkus.length === 0 ? (
              <div className="py-12 text-center text-slate-400">
                <span className="text-3xl block mb-2">🎉</span>
                <p className="text-sm font-bold text-slate-600">No matching SKUs found</p>
                <p className="text-xs text-slate-400">All items meet the current filter criteria.</p>
              </div>
            ) : viewMode === "table" ? (
              /* TABLE VIEW (Default) */
              <div className="overflow-x-auto border border-slate-200 rounded-2xl bg-white max-h-[55vh] overflow-y-auto shadow-2xs">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 text-slate-700 uppercase font-extrabold tracking-wider sticky top-0 z-10 border-b border-slate-200 text-[10px]">
                    <tr>
                      <th className="py-2.5 px-3 text-center">#</th>
                      <th
                        className="py-2.5 px-3 cursor-pointer select-none hover:text-purple-700"
                        onClick={() => toggleSort("name")}
                      >
                        SKU Product {sortKey === "name" && (sortDir === "asc" ? "↑" : "↓")}
                      </th>
                      <th
                        className="py-2.5 px-3 cursor-pointer select-none hover:text-purple-700"
                        onClick={() => toggleSort("category")}
                      >
                        Category
                      </th>
                      <th className="py-2.5 px-3 text-center">Units/Box</th>
                      <th
                        className="py-2.5 px-3 text-right cursor-pointer select-none hover:text-purple-700"
                        onClick={() => toggleSort("poQty")}
                      >
                        PO Qty {sortKey === "poQty" && (sortDir === "asc" ? "↑" : "↓")}
                      </th>
                      <th className="py-2.5 px-3 text-right bg-purple-50/50 text-purple-900">PO Boxes</th>
                      <th
                        className="py-2.5 px-3 text-right cursor-pointer select-none hover:text-purple-700"
                        onClick={() => toggleSort("grnQty")}
                      >
                        Supplied Qty
                      </th>
                      <th
                        className="py-2.5 px-3 text-right cursor-pointer select-none hover:text-purple-700"
                        onClick={() => toggleSort("gapQty")}
                      >
                        Remaining Gap {sortKey === "gapQty" && (sortDir === "asc" ? "↑" : "↓")}
                      </th>
                      <th
                        className="py-2.5 px-3 text-right cursor-pointer select-none hover:text-purple-700"
                        onClick={() => toggleSort("poVal")}
                      >
                        PO Val (₹L)
                      </th>
                      <th
                        className="py-2.5 px-3 text-right cursor-pointer select-none hover:text-purple-700"
                        onClick={() => toggleSort("grnVal")}
                      >
                        GRN Val (₹L)
                      </th>
                      <th
                        className="py-2.5 px-3 text-right cursor-pointer select-none hover:text-purple-700"
                        onClick={() => toggleSort("gapVal")}
                      >
                        Gap Val (₹L) {sortKey === "gapVal" && (sortDir === "asc" ? "↑" : "↓")}
                      </th>
                      <th
                        className="py-2.5 px-3 text-center cursor-pointer select-none hover:text-purple-700"
                        onClick={() => toggleSort("frVal")}
                      >
                        FR %
                      </th>
                      <th className="py-2.5 px-3 text-center">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-medium">
                    {filteredSkus.map((sku, i) => {
                      const icon = sku.icon || matchSkuIcon(sku.name);
                      const upb = sku.unitsPerBox;
                      const isGap = sku.gapQty > 0 || sku.gapVal > 0;
                      return (
                        <tr
                          key={i}
                          className={`hover:bg-purple-50/50 transition-colors ${
                            isGap ? "bg-rose-50/20" : ""
                          }`}
                        >
                          <td className="py-2.5 px-3 text-center text-slate-400 font-mono text-[10px]">
                            {i + 1}
                          </td>
                          <td className="py-2.5 px-3 font-bold text-slate-900">
                            <div
                              onClick={() =>
                                onOpenSkuLightbox({
                                  icon,
                                  name: sku.name,
                                  stats: [
                                    { label: "Category", value: sku.category || "General" },
                                    ...(upb ? [{ label: "Units Per Box", value: `${upb} /bx` }] : []),
                                    {
                                      label: "PO Qty",
                                      value: `${L(sku.poQty, 0)}${upb ? ` (${formatBoxQty(sku.poQty, upb)})` : ""}`,
                                    },
                                    {
                                      label: "Filled Qty",
                                      value: `${L(sku.grnQty, 0)}${
                                        upb && sku.grnQty > 0 ? ` (${formatBoxQty(sku.grnQty, upb)})` : ""
                                      }`,
                                    },
                                    {
                                      label: "Remaining Gap",
                                      value: `${L(sku.gapQty, 0)}${
                                        upb && sku.gapQty > 0 ? ` (${formatBoxQty(sku.gapQty, upb)})` : ""
                                      } (₹${L2(sku.gapVal)}L)`,
                                      cls: isGap ? "text-rose-600 font-bold" : "text-emerald-600 font-bold",
                                    },
                                    { label: "Fill Rate", value: `${sku.frVal.toFixed(1)}%` },
                                  ],
                                })
                              }
                              className="flex items-center gap-2.5 cursor-pointer group"
                            >
                              {icon ? (
                                <img
                                  src={icon}
                                  alt=""
                                  className="w-7 h-7 object-contain rounded bg-white p-0.5 border border-slate-200 shrink-0 group-hover:scale-105 transition"
                                />
                              ) : (
                                <div className="w-7 h-7 rounded bg-slate-100 flex items-center justify-center text-xs shrink-0">
                                  📦
                                </div>
                              )}
                              <span
                                className="truncate max-w-[240px] group-hover:text-purple-700"
                                title={sku.name}
                              >
                                {sku.name}
                              </span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate-500 font-medium text-[11px]">
                            {sku.category || "General"}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono font-bold text-slate-600">
                            {upb ? (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px]">
                                {upb}/bx
                              </span>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-slate-800">
                            {L(sku.poQty, 0)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold text-indigo-700 font-mono bg-purple-50/20">
                            {upb ? `📦 ${formatBoxQty(sku.poQty, upb)}` : "—"}
                          </td>
                          <td className="py-2.5 px-3 text-right font-semibold text-emerald-700">
                            {L(sku.grnQty, 0)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-bold ${
                              isGap ? "text-rose-600" : "text-slate-400"
                            }`}
                          >
                            {L(sku.gapQty, 0)}
                            {upb && sku.gapQty > 0 && (
                              <div className="text-[9px] text-rose-500 font-normal">
                                {formatBoxQty(sku.gapQty, upb)}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-extrabold text-slate-900">
                            ₹{L2(sku.poVal)}L
                          </td>
                          <td className="py-2.5 px-3 text-right font-extrabold text-emerald-700">
                            ₹{L2(sku.grnVal)}L
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-extrabold ${
                              isGap ? "text-rose-600" : "text-slate-400"
                            }`}
                          >
                            ₹{L2(sku.gapVal)}L
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${getFillRatePill(
                                sku.frVal
                              )}`}
                            >
                              {sku.frVal.toFixed(0)}%
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {isGap ? (
                              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-extrabold text-[9px]">
                                Gap
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-extrabold text-[9px]">
                                ✓ 100%
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-slate-100/90 font-extrabold text-slate-900 text-xs border-t-2 border-slate-200 sticky bottom-0">
                    <tr>
                      <td
                        colSpan={4}
                        className="py-2.5 px-3 text-right uppercase text-[10px] tracking-wider text-slate-600"
                      >
                        Total ({filteredSkus.length} SKUs):
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900">
                        {L(filteredSkus.reduce((s, x) => s + x.poQty, 0), 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-indigo-900 font-mono">
                        📦{" "}
                        {L(
                          Math.round(
                            filteredSkus.reduce(
                              (s, x) => s + (x.unitsPerBox ? x.poQty / x.unitsPerBox : 0),
                              0
                            )
                          ),
                          0
                        )}{" "}
                        bxs
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-emerald-700">
                        {L(filteredSkus.reduce((s, x) => s + x.grnQty, 0), 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-rose-600">
                        {L(filteredSkus.reduce((s, x) => s + x.gapQty, 0), 0)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-black text-slate-900">
                        ₹{L2(filteredSkus.reduce((s, x) => s + x.poVal, 0))}L
                      </td>
                      <td className="py-2.5 px-3 text-right font-black text-emerald-700">
                        ₹{L2(filteredSkus.reduce((s, x) => s + x.grnVal, 0))}L
                      </td>
                      <td className="py-2.5 px-3 text-right font-black text-rose-600">
                        ₹{L2(filteredSkus.reduce((s, x) => s + x.gapVal, 0))}L
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        {(() => {
                          const poQ = filteredSkus.reduce((s, x) => s + x.poQty, 0);
                          const grnQ = filteredSkus.reduce((s, x) => s + x.grnQty, 0);
                          const fr = fillRatePct(grnQ, poQ); // FR % = GRN qty / PO qty
                          return (
                            <span
                              className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${getFillRatePill(
                                fr
                              )}`}
                            >
                              {fr.toFixed(0)}%
                            </span>
                          );
                        })()}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              /* CARDS VIEW */
              <div className="space-y-3">
                {filteredSkus.map((sku, i) => {
                  const icon = sku.icon || matchSkuIcon(sku.name);
                  const upb = sku.unitsPerBox;
                  return (
                    <div
                      key={i}
                      className="p-3.5 sm:p-4 rounded-2xl border border-slate-200 bg-white hover:border-purple-300 hover:shadow-md transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-4 group"
                    >
                      <div className="flex items-center gap-3.5 min-w-0">
                        <div
                          onClick={() =>
                            onOpenSkuLightbox({
                              icon,
                              name: sku.name,
                              stats: [
                                { label: "Category", value: sku.category || "General" },
                                ...(upb ? [{ label: "Units Per Box", value: `${upb} /bx` }] : []),
                                {
                                  label: "PO Qty",
                                  value: `${L(sku.poQty, 0)}${upb ? ` (${formatBoxQty(sku.poQty, upb)})` : ""}`,
                                },
                                {
                                  label: "Filled Qty",
                                  value: `${L(sku.grnQty, 0)}${
                                    upb && sku.grnQty > 0 ? ` (${formatBoxQty(sku.grnQty, upb)})` : ""
                                  }`,
                                },
                                {
                                  label: "Remaining Gap",
                                  value: `${L(sku.gapQty, 0)}${
                                    upb && sku.gapQty > 0 ? ` (${formatBoxQty(sku.gapQty, upb)})` : ""
                                  } (₹${L2(sku.gapVal)}L)`,
                                  cls: "text-rose-600 font-bold",
                                },
                                { label: "Fill Rate", value: `${sku.frVal.toFixed(1)}%` },
                              ],
                            })
                          }
                          className="w-12 h-12 rounded-xl bg-slate-50 border border-slate-200 grid place-items-center shrink-0 overflow-hidden cursor-pointer group-hover:scale-105 transition-transform"
                        >
                          {icon ? (
                            <img src={icon} alt="" className="max-w-full max-h-full object-contain" />
                          ) : (
                            <span className="text-xl">🥛</span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div
                            onClick={() =>
                              onOpenSkuLightbox({
                                icon,
                                name: sku.name,
                                stats: [
                                  { label: "Category", value: sku.category || "General" },
                                  ...(upb ? [{ label: "Units Per Box", value: `${upb} /bx` }] : []),
                                  {
                                    label: "PO Qty",
                                    value: `${L(sku.poQty, 0)}${upb ? ` (${formatBoxQty(sku.poQty, upb)})` : ""}`,
                                  },
                                  {
                                    label: "Filled Qty",
                                    value: `${L(sku.grnQty, 0)}${
                                      upb && sku.grnQty > 0 ? ` (${formatBoxQty(sku.grnQty, upb)})` : ""
                                    }`,
                                  },
                                  {
                                    label: "Remaining Gap",
                                    value: `${L(sku.gapQty, 0)}${
                                      upb && sku.gapQty > 0 ? ` (${formatBoxQty(sku.gapQty, upb)})` : ""
                                    } (₹${L2(sku.gapVal)}L)`,
                                    cls: "text-rose-600 font-bold",
                                  },
                                  { label: "Fill Rate", value: `${sku.frVal.toFixed(1)}%` },
                                ],
                              })
                            }
                            className="font-bold text-sm text-slate-900 group-hover:text-purple-700 transition cursor-pointer"
                          >
                            {sku.name}
                          </div>
                          <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                            {sku.category && (
                              <span className="text-[11px] font-semibold text-slate-400">
                                {sku.category}
                              </span>
                            )}
                            {upb && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                                {upb} units/box
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Stats Grid */}
                      <div className="flex items-center gap-4 sm:gap-6 self-end sm:self-center shrink-0">
                        <div className="text-right">
                          <div className="text-[10px] font-bold uppercase text-slate-400">
                            Ordered / Filled
                          </div>
                          <div className="text-xs font-bold text-slate-800">
                            {L(sku.poQty, 0)} /{" "}
                            <span className="text-emerald-600">{L(sku.grnQty, 0)}</span>
                          </div>
                          {upb && (
                            <div className="text-[10px] font-extrabold text-indigo-700 mt-0.5">
                              📦 {formatBoxQty(sku.poQty, upb)}
                            </div>
                          )}
                        </div>

                        <div className="text-right">
                          <div className="text-[10px] font-bold uppercase text-rose-500">
                            Gap Qty & Val
                          </div>
                          <div className="text-xs font-extrabold text-rose-700">
                            -{L(sku.gapQty, 0)} (₹{L2(sku.gapVal)}L)
                          </div>
                          {upb && sku.gapQty > 0 && (
                            <div className="text-[10px] font-extrabold text-rose-600 mt-0.5">
                              📦 {formatBoxQty(sku.gapQty, upb)} gap
                            </div>
                          )}
                        </div>

                        <div className="text-center min-w-[60px]">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-xs font-bold border ${getFillRatePill(
                              sku.frVal
                            )}`}
                          >
                            {sku.frVal.toFixed(0)}%
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Modal Footer */}
          <div className="p-4 border-t border-slate-100 bg-slate-50 flex items-center justify-between">
            <div className="text-xs font-semibold text-slate-500">
              Showing {filteredSkus.length} of {data.skus.length} SKUs · Click any SKU for image & details
            </div>
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-purple-700 hover:bg-purple-800 text-white font-bold text-xs shadow-md transition-all active:scale-95 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

export default function DailyPoTrackerPage() {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");

  // Precomputed SKU-to-Box mapping cache for instant O(1) box calculations
  const skuBoxMap = useMemo(() => {
    if (!d || !d.dims?.sku) return [];
    return d.dims.sku.map((rawSkuName) => {
      const mmd = mmdGroup(rawSkuName);
      const boxInfo = lookupBoxQty(mmd.code) || lookupBoxQty(rawSkuName) || lookupBoxQty(mmd.name);
      return {
        unitsPerBox: boxInfo?.unitsPerBox || null,
        boxInfo,
        mmd,
      };
    });
  }, [d]);

  // Filters State - Multi-Select arrays
  const [selMonths, setSelMonths] = useState<string[]>([]);
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [selTrades, setSelTrades] = useState<string[]>([]);
  const [selRegions, setSelRegions] = useState<string[]>([]);
  const [selCities, setSelCities] = useState<string[]>([]);
  const [selCategories, setSelCategories] = useState<string[]>([]);
  const [selSkus, setSelSkus] = useState<string[]>([]);
  const [selUrgencies, setSelUrgencies] = useState<UrgencyKey[]>([]);
  const [selStatuses, setSelStatuses] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  // Heavy recomputes read the deferred copy so typing stays responsive.
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Focused single date from timeline
  const [focusedTimelineDate, setFocusedTimelineDate] = useState<string | null>(null);

  // Filter Dropdown Open Tracker
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);

  // Tabs & Views
  const [activeTab, setActiveTab] = useState<"daily-po" | "location-monitor">("daily-po");
  const [locationViewMode, setLocationViewMode] = useState<"by-po" | "by-city-summary">("by-po");
  const [timelinePanelTab, setTimelinePanelTab] = useState<"pos" | "skus">("pos");
  const [timelineDisplayMode, setTimelineDisplayMode] = useState<"table" | "cards">("table");
  const [timelineSortKey, setTimelineSortKey] = useState<string>("date");
  const [timelineSortDir, setTimelineSortDir] = useState<"asc" | "desc">("desc");

  const toggleTimelineSort = (key: string) => {
    if (timelineSortKey === key) {
      setTimelineSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setTimelineSortKey(key);
      setTimelineSortDir(key === "date" ? "desc" : "desc");
    }
  };

  // Pagination & Sorting
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);
  const [locPage, setLocPage] = useState(1);

  // Table 1 (Daily PO & SKU) In-Table Search & Sorting
  const [t1Search, setT1Search] = useState("");
  // Heavy recomputes read the deferred copy so typing stays responsive.
  const deferredT1Search = useDeferredValue(t1Search);
  const [t1SortKey, setT1SortKey] = useState<string>("poDate");
  const [t1SortDir, setT1SortDir] = useState<"asc" | "desc">("desc");

  // Table 2 (Location Monitor) In-Table Search & Sorting
  const [t2Search, setT2Search] = useState("");
  const [t2SortKey, setT2SortKey] = useState<string>("date");
  const [t2SortDir, setT2SortDir] = useState<"asc" | "desc">("desc");

  const toggleT1Sort = (key: string) => {
    if (t1SortKey === key) {
      setT1SortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setT1SortKey(key);
      const defaultAsc = ["sku", "city", "poNum", "status"].includes(key);
      setT1SortDir(defaultAsc ? "asc" : "desc");
    }
    setPage(1);
  };

  const toggleT2Sort = (key: string) => {
    if (t2SortKey === key) {
      setT2SortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setT2SortKey(key);
      const defaultAsc = ["city", "region", "depo", "poNumber"].includes(key);
      setT2SortDir(defaultAsc ? "asc" : "desc");
    }
    setLocPage(1);
  };

  // Lightbox popup for single SKU details
  const [skuPopup, setSkuPopup] = useState<{
    icon: string | null;
    name: string;
    stats: { label: string; value: string; cls?: string }[];
  } | null>(null);

  // Rich popup for multiple unfulfilled SKUs
  const [unfulfilledPopup, setUnfulfilledPopup] = useState<any | null>(null);

  useEffect(() => {
    loadDataset()
      .then((data) => {
        setD(data);
        // Default to MTD for the latest date in data
        if (data?.meta?.date_max) {
          const max = data.meta.date_max as string;
          setFFrom(max.slice(0, 7) + "-01");
          setFTo(max);
        }
        // Default to all statuses available for multi-select filtering
        if (data?.dims?.status) {
          // All 5 canonical statuses available in dropdown
        }
      })
      .catch((e) => setErr(String(e.message || e)));
  }, []);

  // Quick preset helper
  function applyDatePreset(days: number) {
    if (!d) return;
    setFocusedTimelineDate(null);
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

  // Reset all filters
  function resetAllFilters() {
    setSelMonths([]);
    setSelTrades([]);
    setSelRegions([]);
    setSelCities([]);
    setSelCategories([]);
    setSelSkus([]);
    setSelUrgencies([]);
    setSelStatuses([]);
    setSearchQuery("");
    setFocusedTimelineDate(null);
    if (d?.meta?.date_max) {
      const max = d.meta.date_max as string;
      setFFrom(max.slice(0, 7) + "-01");
      setFTo(max);
    } else {
      setFFrom("");
      setFTo("");
    }
  }

  // Connected filters: each list holds only the values left by the other filters
  // (Category = Paneer -> only Paneer SKUs in the SKU list)
  const facets = useMemo(() => {
    const fromYmd = focusedTimelineDate ? dateToYmd(focusedTimelineDate) : dateToYmd(fFrom);
    const toYmd = focusedTimelineDate ? dateToYmd(focusedTimelineDate) : dateToYmd(fTo);
    const nowYmd = todayYmd();
    const urgencySet = new Set<string>(selUrgencies);
    const rowFilter =
      fromYmd || toYmd || urgencySet.size
        ? (r: number[]) =>
            (!fromYmd || r[11] >= fromYmd) &&
            (!toYmd || r[11] <= toYmd) &&
            (!urgencySet.size || matchesUrgencySet(urgencySet, r[13], nowYmd))
        : undefined;
    return facetOptions(
      d,
      {
        month: selMonths,
        trade: selTrades,
        region: selRegions,
        city: selCities,
        category: selCategories,
        status: selStatuses,
        sku: selSkus,
      },
      rowFilter
    );
  }, [d, fFrom, fTo, focusedTimelineDate, selUrgencies, selMonths, selTrades, selRegions, selCities, selCategories, selStatuses, selSkus]);

  // Filtered rows
  const filteredRows = useMemo(() => {
    if (!d) return [];
    const fromYmd = focusedTimelineDate
      ? dateToYmd(focusedTimelineDate)
      : dateToYmd(fFrom);
    const toYmd = focusedTimelineDate
      ? dateToYmd(focusedTimelineDate)
      : dateToYmd(fTo);
    const nowYmd = todayYmd();

    const monthSet = new Set(selMonths);
    const tradeSet = new Set(selTrades);
    const regionSet = new Set(selRegions);
    const citySet = new Set(selCities);
    const categorySet = new Set(selCategories);
    const skuSet = new Set(selSkus);
    const urgencySet = new Set(selUrgencies);
    const statusSet = new Set(selStatuses);

    return d.rows.filter((r) => {
      const rowMonth = d.dims.month[r[0]];
      const rowTrade = d.dims.trade[r[1]];
      const rowRegion = d.dims.region[r[2]];
      const rowCity = d.dims.city[r[3]];
      const rowCategory = d.dims.category[r[4]];
      const rowStatus = d.dims.status[r[5]];
      const rowSku = d.dims.sku[r[6]];
      const rowPoDate = r[11];
      const rowPoNumber = d.dims.po[r[12]] || "";
      const rowExpiryDate = r[13];

      // Multi-Select Filters
      if (monthSet.size > 0 && !monthSet.has(rowMonth)) return false;
      if (tradeSet.size > 0 && !tradeSet.has(rowTrade)) return false;
      if (regionSet.size > 0 && !regionSet.has(rowRegion)) return false;
      if (citySet.size > 0 && !citySet.has(rowCity)) return false;
      if (categorySet.size > 0 && !categorySet.has(rowCategory)) return false;
      if (skuSet.size > 0 && !skuSet.has(rowSku)) return false;
      if (statusSet.size > 0 && !statusSet.has(rowStatus)) return false;

      // Date Range filter
      if (fromYmd && rowPoDate < fromYmd) return false;
      if (toYmd && rowPoDate > toYmd) return false;

      // Expiry Urgency filter (multi-select)
      if (urgencySet.size > 0 && !matchesUrgencySet(urgencySet, rowExpiryDate, nowYmd)) return false;

      // Free-text search
      if (deferredSearchQuery.trim()) {
        const q = deferredSearchQuery.toLowerCase();
        const matches =
          rowPoNumber.toLowerCase().includes(q) ||
          rowSku.toLowerCase().includes(q) ||
          rowCity.toLowerCase().includes(q) ||
          rowCategory.toLowerCase().includes(q) ||
          rowStatus.toLowerCase().includes(q);
        if (!matches) return false;
      }

      return true;
    });
  }, [
    d,
    selMonths,
    fFrom,
    fTo,
    focusedTimelineDate,
    selTrades,
    selRegions,
    selCities,
    selCategories,
    selSkus,
    selUrgencies,
    selStatuses,
    deferredSearchQuery,
  ]);

  // Aggregated KPIs
  const kpis = useMemo(() => {
    let totalPoQty = 0;
    let totalPoVal = 0;
    let totalGrnQty = 0;
    let totalGrnVal = 0;
    let totalPoBoxes = 0;
    let totalGrnBoxes = 0;
    const poSet = new Set<number>();
    let criticalExpiryCount = 0;
    const nowYmd = todayYmd();

    for (const r of filteredRows) {
      poSet.add(r[12]);
      totalPoQty += r[7];
      totalPoVal += r[8];
      totalGrnQty += r[9];
      totalGrnVal += r[10];

      const upb = skuBoxMap[r[6]]?.unitsPerBox;
      if (upb && upb > 0) {
        totalPoBoxes += r[7] / upb;
        totalGrnBoxes += r[9] / upb;
      }

      const expiryYmd = r[13];
      if (expiryYmd > 0) {
        const days = diffDays(nowYmd, expiryYmd);
        // Under D-2 rule: Open POs expiring soon or at grace (daysLeft >= -1 && <= 2)
        if (days !== null && days >= -1 && days <= 2) criticalExpiryCount++;
      }
    }

    const totalGapQty = Math.max(0, totalPoQty - totalGrnQty);
    const totalGapVal = Math.max(0, totalPoVal - totalGrnVal);
    const totalGapBoxes = Math.max(0, totalPoBoxes - totalGrnBoxes);
    // Fill Rate % = GRN qty / PO qty (frVal is the old field name, kept for the places that read it)
    const frQty = fillRatePct(totalGrnQty, totalPoQty);
    const frVal = frQty;

    return {
      poCount: poSet.size,
      rowCount: filteredRows.length,
      totalPoQty,
      totalPoVal,
      totalGrnQty,
      totalGrnVal,
      totalGapQty,
      totalGapVal,
      totalPoBoxes,
      totalGrnBoxes,
      totalGapBoxes,
      frQty,
      frVal,
      criticalExpiryCount,
    };
  }, [filteredRows, skuBoxMap]);

  // Sync ticker with daily-po active filtered selection
  useEffect(() => {
    if (!d || !kpis) return;
    const timer = setTimeout(() => {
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
        activeViewTitle: selStatuses.length > 0 ? `${selStatuses.length} STATUSES ACTIVE` : "DAILY PO TRACKER",
        selectedStatuses: selStatuses,
        poVal: kpis.totalPoVal,
        poQty: kpis.totalPoQty,
        grnVal: kpis.totalGrnVal,
        grnQty: kpis.totalGrnQty,
        gapVal: kpis.totalGapVal,
        frVal: kpis.frVal,
        frQty: kpis.frQty,
        poCount: kpis.poCount,
        statusBreakdown,
        trades,
        cities,
      });
    }, 150);

    return () => clearTimeout(timer);
  }, [d, filteredRows, kpis, selStatuses]);

  // Day-wise Aggregation for Timeline (reflects all active dates in range)
  const dailySummary = useMemo(() => {
    if (!d) return [];
    const map = new Map<
      number,
      {
        date: number;
        poQty: number;
        poVal: number;
        grnQty: number;
        grnVal: number;
        gapQty: number;
        gapVal: number;
        totalBoxes: number;
        grnBoxes: number;
        gapBoxes: number;
        poIds: Set<number>;
      }
    >();

    for (const r of filteredRows) {
      const dt = r[11];
      let item = map.get(dt);
      if (!item) {
        item = {
          date: dt,
          poQty: 0,
          poVal: 0,
          grnQty: 0,
          grnVal: 0,
          gapQty: 0,
          gapVal: 0,
          totalBoxes: 0,
          grnBoxes: 0,
          gapBoxes: 0,
          poIds: new Set(),
        };
        map.set(dt, item);
      }
      item.poQty += r[7];
      item.poVal += r[8];
      item.grnQty += r[9];
      item.grnVal += r[10];

      const upb = skuBoxMap[r[6]]?.unitsPerBox;
      if (upb && upb > 0) {
        item.totalBoxes += r[7] / upb;
        item.grnBoxes += r[9] / upb;
      }

      item.poIds.add(r[12]);
    }

    return Array.from(map.values())
      .map((item) => ({
        ...item,
        gapQty: Math.max(0, item.poQty - item.grnQty),
        gapVal: Math.max(0, item.poVal - item.grnVal),
        gapBoxes: Math.max(0, item.totalBoxes - item.grnBoxes),
        frVal: fillRatePct(item.grnQty, item.poQty), // FR % = GRN qty / PO qty
        poCount: item.poIds.size,
      }))
      .sort((a, b) => b.date - a.date);
  }, [d, filteredRows, skuBoxMap]);

  // Sorted summary for timeline table
  const sortedDailySummary = useMemo(() => {
    return [...dailySummary].sort((a, b) => {
      let valA: any = (a as any)[timelineSortKey];
      let valB: any = (b as any)[timelineSortKey];
      if (valA < valB) return timelineSortDir === "asc" ? -1 : 1;
      if (valA > valB) return timelineSortDir === "asc" ? 1 : -1;
      return 0;
    });
  }, [dailySummary, timelineSortKey, timelineSortDir]);

  // Summary totals for timeline table footer
  const timelineTotals = useMemo(() => {
    let totalPos = 0;
    let totalPoQty = 0;
    let totalPoVal = 0;
    let totalGrnQty = 0;
    let totalGrnVal = 0;
    let totalGapQty = 0;
    let totalGapVal = 0;
    let totalBoxes = 0;
    let totalGrnBoxes = 0;
    let totalGapBoxes = 0;

    for (const day of dailySummary) {
      totalPos += day.poCount;
      totalPoQty += day.poQty;
      totalPoVal += day.poVal;
      totalGrnQty += day.grnQty;
      totalGrnVal += day.grnVal;
      totalGapQty += day.gapQty;
      totalGapVal += day.gapVal;
      totalBoxes += day.totalBoxes;
      totalGrnBoxes += day.grnBoxes;
      totalGapBoxes += day.gapBoxes;
    }

    const frVal = fillRatePct(totalGrnQty, totalPoQty); // FR % = GRN qty / PO qty
    return {
      daysCount: dailySummary.length,
      totalPos,
      totalPoQty,
      totalPoVal,
      totalGrnQty,
      totalGrnVal,
      totalGapQty,
      totalGapVal,
      totalBoxes,
      totalGrnBoxes,
      totalGapBoxes,
      frVal,
    };
  }, [dailySummary]);

  // PO-Wise details for focusedTimelineDate
  const activeFocusedPoList = useMemo(() => {
    if (!d || !focusedTimelineDate) return [];
    const activeYmd = dateToYmd(focusedTimelineDate);
    const nowYmd = todayYmd();

    const rowsForDate = filteredRows.filter((r) => r[11] === activeYmd);

    const poMap = new Map<
      string,
      {
        poNumber: string;
        city: string;
        region: string;
        depo: string;
        poQty: number;
        poVal: number;
        grnQty: number;
        grnVal: number;
        gapQty: number;
        gapVal: number;
        totalBoxes: number;
        grnBoxes: number;
        gapBoxes: number;
        frVal: number;
        expiryDate: string;
        daysLeft: number | null;
        status: string;
        skus: {
          skuName: string;
          skuCode?: string;
          category: string;
          unitsPerBox?: number | null;
          boxQty: number;
          grnBoxQty: number;
          gapBoxQty: number;
          poQty: number;
          poVal: number;
          grnQty: number;
          grnVal: number;
          gapQty: number;
          gapVal: number;
          frVal: number;
        }[];
      }
    >();

    for (const r of rowsForDate) {
      const poNum = d.dims.po[r[12]] || "—";
      const city = d.dims.city[r[3]];
      const region = d.dims.region[r[2]];
      const category = d.dims.category[r[4]];
      const depoEntry = lookupDepoByCity(city);
      const depo = depoEntry?.depo || "—";
      const rawSkuName = d.dims.sku[r[6]];
      const mmd = mmdGroup(rawSkuName);
      const skuName = mmd.name || rawSkuName;
      const skuCode = mmd.code || "";
      const expiryDate = ymdToDate(r[13]);
      const daysLeft = r[13] > 0 ? diffDays(nowYmd, r[13]) : null;
      const status = d.dims.status[r[5]];

      const upb = skuBoxMap[r[6]]?.unitsPerBox || null;
      const skuBoxQty = upb && upb > 0 ? r[7] / upb : 0;
      const skuGrnBoxQty = upb && upb > 0 ? r[9] / upb : 0;
      const skuGapBoxQty = Math.max(0, skuBoxQty - skuGrnBoxQty);

      let item = poMap.get(poNum);
      if (!item) {
        item = {
          poNumber: poNum,
          city,
          region,
          depo,
          poQty: 0,
          poVal: 0,
          grnQty: 0,
          grnVal: 0,
          gapQty: 0,
          gapVal: 0,
          totalBoxes: 0,
          grnBoxes: 0,
          gapBoxes: 0,
          frVal: 0,
          expiryDate,
          daysLeft,
          status,
          skus: [],
        };
        poMap.set(poNum, item);
      }

      item.poQty += r[7];
      item.poVal += r[8];
      item.grnQty += r[9];
      item.grnVal += r[10];
      item.totalBoxes += skuBoxQty;
      item.grnBoxes += skuGrnBoxQty;

      const gapQty = Math.max(0, r[7] - r[9]);
      const gapVal = Math.max(0, r[8] - r[10]);
      const frVal = fillRatePct(r[9], r[7]); // FR % = GRN qty / PO qty

      item.skus.push({
        skuName,
        skuCode,
        category,
        unitsPerBox: upb,
        boxQty: skuBoxQty,
        grnBoxQty: skuGrnBoxQty,
        gapBoxQty: skuGapBoxQty,
        poQty: r[7],
        poVal: r[8],
        grnQty: r[9],
        grnVal: r[10],
        gapQty,
        gapVal,
        frVal,
      });
    }

    return Array.from(poMap.values())
      .map((p) => {
        const gapQty = Math.max(0, p.poQty - p.grnQty);
        const gapVal = Math.max(0, p.poVal - p.grnVal);
        const gapBoxes = Math.max(0, p.totalBoxes - p.grnBoxes);
        const frVal = fillRatePct(p.grnQty, p.poQty);
        return {
          ...p,
          gapQty,
          gapVal,
          gapBoxes,
          frVal,
          gapSkus: p.skus.filter((s) => s.gapQty > 0 || s.gapVal > 0).sort((a, b) => b.gapVal - a.gapVal),
        };
      })
      .sort((a, b) => b.gapVal - a.gapVal || b.poVal - a.poVal);
  }, [d, filteredRows, focusedTimelineDate, skuBoxMap]);

  // SKU-Wise details for focusedTimelineDate
  const activeFocusedSkuList = useMemo(() => {
    if (!d || !focusedTimelineDate) return [];
    const activeYmd = dateToYmd(focusedTimelineDate);
    const rowsForDate = filteredRows.filter((r) => r[11] === activeYmd);

    const skuMap = new Map<
      string,
      {
        skuName: string;
        category: string;
        unitsPerBox: number | null;
        totalBoxes: number;
        grnBoxes: number;
        gapBoxes: number;
        poQty: number;
        poVal: number;
        grnQty: number;
        grnVal: number;
        gapQty: number;
        gapVal: number;
        frVal: number;
        poCount: Set<string>;
      }
    >();

    for (const r of rowsForDate) {
      const rawSkuName = d.dims.sku[r[6]];
      const mmd = mmdGroup(rawSkuName);
      const skuName = mmd.name || rawSkuName;
      const category = d.dims.category[r[4]];
      const poNum = d.dims.po[r[12]] || "—";
      const upb = skuBoxMap[r[6]]?.unitsPerBox || null;
      const skuBoxes = upb && upb > 0 ? r[7] / upb : 0;
      const grnBoxes = upb && upb > 0 ? r[9] / upb : 0;

      let item = skuMap.get(skuName);
      if (!item) {
        item = {
          skuName,
          category,
          unitsPerBox: upb,
          totalBoxes: 0,
          grnBoxes: 0,
          gapBoxes: 0,
          poQty: 0,
          poVal: 0,
          grnQty: 0,
          grnVal: 0,
          gapQty: 0,
          gapVal: 0,
          frVal: 0,
          poCount: new Set(),
        };
        skuMap.set(skuName, item);
      }

      item.poQty += r[7];
      item.poVal += r[8];
      item.grnQty += r[9];
      item.grnVal += r[10];
      item.totalBoxes += skuBoxes;
      item.grnBoxes += grnBoxes;
      if (upb && !item.unitsPerBox) {
        item.unitsPerBox = upb;
      }
      item.poCount.add(poNum);
    }

    return Array.from(skuMap.values())
      .map((s) => {
        const gapQty = Math.max(0, s.poQty - s.grnQty);
        const gapVal = Math.max(0, s.poVal - s.grnVal);
        const gapBoxes = Math.max(0, s.totalBoxes - s.grnBoxes);
        const frVal = fillRatePct(s.grnQty, s.poQty);
        return {
          ...s,
          gapQty,
          gapVal,
          gapBoxes,
          frVal,
          numPos: s.poCount.size,
        };
      })
      .sort((a, b) => b.gapVal - a.gapVal);
  }, [d, filteredRows, focusedTimelineDate, skuBoxMap]);

  // Flat individual line-item details for focusedTimelineDate (All SKUs Table)
  const activeFocusedFlatRows = useMemo(() => {
    if (!d || !focusedTimelineDate) return [];
    const activeYmd = dateToYmd(focusedTimelineDate);
    const rowsForDate = filteredRows.filter((r) => r[11] === activeYmd);

    return rowsForDate
      .map((r, idx) => {
        const poNum = d.dims.po[r[12]] || "—";
        const city = d.dims.city[r[3]];
        const region = d.dims.region[r[2]];
        const category = d.dims.category[r[4]];
        const depoEntry = lookupDepoByCity(city);
        const depo = depoEntry?.depo || "—";
        const rawSkuName = d.dims.sku[r[6]];
        const mmd = mmdGroup(rawSkuName);
        const skuName = mmd.name || rawSkuName;
        const upb = skuBoxMap[r[6]]?.unitsPerBox || null;
        const skuBoxes = upb && upb > 0 ? r[7] / upb : 0;
        const grnBoxes = upb && upb > 0 ? r[9] / upb : 0;
        const gapQty = Math.max(0, r[7] - r[9]);
        const gapVal = Math.max(0, r[8] - r[10]);
        const gapBoxes = Math.max(0, skuBoxes - grnBoxes);
        const frVal = fillRatePct(r[9], r[7]);
        const status = d.dims.status[r[5]];

        return {
          id: `${poNum}-${r[6]}-${idx}`,
          poNumber: poNum,
          city,
          region,
          depo,
          skuName,
          category,
          unitsPerBox: upb,
          poQty: r[7],
          poBoxes: skuBoxes,
          grnQty: r[9],
          grnBoxes,
          gapQty,
          gapBoxes,
          poVal: r[8],
          grnVal: r[10],
          gapVal,
          frVal,
          status,
        };
      })
      .sort((a, b) => b.gapVal - a.gapVal || b.poVal - a.poVal);
  }, [d, filteredRows, focusedTimelineDate, skuBoxMap]);

  // Location Monitor: Grouped by Date + City + PO
  const locationMonitorData = useMemo(() => {
    if (!d) return [];
    const map = new Map<
      string,
      {
        date: number;
        city: string;
        region: string;
        depo: string;
        poNumber: string;
        poQty: number;
        poVal: number;
        grnQty: number;
        grnVal: number;
        gapQty: number;
        gapVal: number;
        totalBoxes: number;
        grnBoxes: number;
        gapBoxes: number;
        skus: {
          name: string;
          category?: string;
          unitsPerBox?: number | null;
          boxQty: number;
          gapBoxes: number;
          poQty: number;
          grnQty: number;
          gapQty: number;
          poVal: number;
          grnVal: number;
          gapVal: number;
          frVal: number;
        }[];
      }
    >();

    for (const r of filteredRows) {
      const dt = r[11];
      const city = d.dims.city[r[3]];
      const region = d.dims.region[r[2]];
      const category = d.dims.category[r[4]];
      const depoEntry = lookupDepoByCity(city);
      const depo = depoEntry?.depo || "—";
      const poNum = d.dims.po[r[12]] || "—";
      const rawSkuName = d.dims.sku[r[6]];
      const skuName = mmdGroup(rawSkuName).name || rawSkuName;
      const upb = skuBoxMap[r[6]]?.unitsPerBox || null;
      const bQty = upb && upb > 0 ? r[7] / upb : 0;
      const gBQty = upb && upb > 0 ? r[9] / upb : 0;

      const key = `${dt}_${city}_${poNum}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          date: dt,
          city,
          region,
          depo,
          poNumber: poNum,
          poQty: 0,
          poVal: 0,
          grnQty: 0,
          grnVal: 0,
          gapQty: 0,
          gapVal: 0,
          totalBoxes: 0,
          grnBoxes: 0,
          gapBoxes: 0,
          skus: [],
        };
        map.set(key, entry);
      }

      entry.poQty += r[7];
      entry.poVal += r[8];
      entry.grnQty += r[9];
      entry.grnVal += r[10];
      entry.totalBoxes += bQty;
      entry.grnBoxes += gBQty;

      const skuGapQty = Math.max(0, r[7] - r[9]);
      const skuGapVal = Math.max(0, r[8] - r[10]);
      const skuFr = fillRatePct(r[9], r[7]);
      const skuGapBoxes = Math.max(0, bQty - gBQty);

      if (skuGapQty > 0 || skuGapVal > 0) {
        entry.skus.push({
          name: skuName,
          category,
          unitsPerBox: upb,
          boxQty: bQty,
          gapBoxes: skuGapBoxes,
          poQty: r[7],
          grnQty: r[9],
          gapQty: skuGapQty,
          poVal: r[8],
          grnVal: r[10],
          gapVal: skuGapVal,
          frVal: skuFr,
        });
      }
    }

    return Array.from(map.values())
      .map((item) => ({
        ...item,
        gapQty: Math.max(0, item.poQty - item.grnQty),
        gapVal: Math.max(0, item.poVal - item.grnVal),
        gapBoxes: Math.max(0, item.totalBoxes - item.grnBoxes),
        frVal: fillRatePct(item.grnQty, item.poQty), // FR % = GRN qty / PO qty
        frQty: fillRatePct(item.grnQty, item.poQty),
        skus: item.skus.sort((a, b) => b.gapVal - a.gapVal),
      }))
      .sort((a, b) => b.date - a.date || b.gapVal - a.gapVal);
  }, [d, filteredRows, skuBoxMap]);

  // Location Aggregated City Daily Summary
  const cityDailySummary = useMemo(() => {
    if (!d) return [];
    const map = new Map<
      string,
      {
        date: number;
        city: string;
        region: string;
        depo: string;
        poCount: Set<string>;
        poQty: number;
        poVal: number;
        grnQty: number;
        grnVal: number;
        gapQty: number;
        gapVal: number;
        totalBoxes: number;
        grnBoxes: number;
        gapBoxes: number;
        skusMap: Map<
          string,
          {
            name: string;
            category: string;
            unitsPerBox?: number | null;
            poQty: number;
            grnQty: number;
            gapQty: number;
            totalBoxes: number;
            gapBoxes: number;
            poVal: number;
            grnVal: number;
            gapVal: number;
          }
        >;
      }
    >();

    for (const r of filteredRows) {
      const dt = r[11];
      const city = d.dims.city[r[3]];
      const region = d.dims.region[r[2]];
      const category = d.dims.category[r[4]];
      const depoEntry = lookupDepoByCity(city);
      const depo = depoEntry?.depo || "—";
      const poNum = d.dims.po[r[12]] || "—";
      const rawSkuName = d.dims.sku[r[6]];
      const skuName = mmdGroup(rawSkuName).name || rawSkuName;
      const upb = skuBoxMap[r[6]]?.unitsPerBox || null;
      const bQty = upb && upb > 0 ? r[7] / upb : 0;
      const gBQty = upb && upb > 0 ? r[9] / upb : 0;

      const key = `${dt}_${city}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          date: dt,
          city,
          region,
          depo,
          poCount: new Set(),
          poQty: 0,
          poVal: 0,
          grnQty: 0,
          grnVal: 0,
          gapQty: 0,
          gapVal: 0,
          totalBoxes: 0,
          grnBoxes: 0,
          gapBoxes: 0,
          skusMap: new Map(),
        };
        map.set(key, entry);
      }

      entry.poCount.add(poNum);
      entry.poQty += r[7];
      entry.poVal += r[8];
      entry.grnQty += r[9];
      entry.grnVal += r[10];
      entry.totalBoxes += bQty;
      entry.grnBoxes += gBQty;

      const gapVal = Math.max(0, r[8] - r[10]);
      const gapQty = Math.max(0, r[7] - r[9]);
      const gapBoxes = Math.max(0, bQty - gBQty);
      if (gapVal > 0 || gapQty > 0) {
        const existing = entry.skusMap.get(skuName);
        if (!existing) {
          entry.skusMap.set(skuName, {
            name: skuName,
            category,
            unitsPerBox: upb,
            poQty: r[7],
            grnQty: r[9],
            gapQty,
            totalBoxes: bQty,
            gapBoxes,
            poVal: r[8],
            grnVal: r[10],
            gapVal,
          });
        } else {
          existing.poQty += r[7];
          existing.grnQty += r[9];
          existing.gapQty += gapQty;
          existing.totalBoxes += bQty;
          existing.gapBoxes += gapBoxes;
          existing.poVal += r[8];
          existing.grnVal += r[10];
          existing.gapVal += gapVal;
        }
      }
    }

    return Array.from(map.values())
      .map((item) => {
        const skusList = Array.from(item.skusMap.values())
          .map((s) => ({
            ...s,
            frVal: fillRatePct(s.grnQty, s.poQty), // FR % = GRN qty / PO qty
          }))
          .sort((a, b) => b.gapVal - a.gapVal);

        const topSkusSorted = skusList
          .slice(0, 3)
          .map((s) => `${s.name} (₹${L2(s.gapVal)}L)`);

        return {
          date: item.date,
          city: item.city,
          region: item.region,
          depo: item.depo,
          posCount: item.poCount.size,
          poQty: item.poQty,
          poVal: item.poVal,
          grnQty: item.grnQty,
          grnVal: item.grnVal,
          totalBoxes: item.totalBoxes,
          grnBoxes: item.grnBoxes,
          gapBoxes: Math.max(0, item.totalBoxes - item.grnBoxes),
          gapQty: Math.max(0, item.poQty - item.grnQty),
          gapVal: Math.max(0, item.poVal - item.grnVal),
          frVal: fillRatePct(item.grnQty, item.poQty),
          frQty: fillRatePct(item.grnQty, item.poQty),
          topGapSkusText: topSkusSorted.join(", ") || "None",
          skusList,
        };
      })
      .sort((a, b) => b.date - a.date || b.gapVal - a.gapVal);
  }, [d, filteredRows, skuBoxMap]);

  // Export to CSV
  function downloadCsv(mode: "daily-po" | "location-monitor") {
    if (!d) return;
    let headers: string[] = [];
    let csvRows: string[][] = [];
    const nowYmd = todayYmd();

    if (mode === "daily-po") {
      headers = [
        "PO Date",
        "PO Number",
        "Expiry Date",
        "Days Left",
        "Trade",
        "Region",
        "City",
        "Depo",
        "Category",
        "SKU Name",
        "Units/Box",
        "PO Qty",
        "PO Boxes Ordered",
        "PO Value (Lakhs)",
        "Filled GRN Qty",
        "Filled GRN Boxes",
        "Filled GRN Value (Lakhs)",
        "Gap Qty",
        "Gap Boxes",
        "Gap Value (Lakhs)",
        "Fill Rate %",
        "Status",
      ];
      csvRows = filteredRows.map((r) => {
        const daysLeft = r[13] > 0 ? diffDays(nowYmd, r[13]) : null;
        const depo = lookupDepoByCity(d.dims.city[r[3]])?.depo || "—";
        const gapQty = Math.max(0, r[7] - r[9]);
        const gapVal = Math.max(0, r[8] - r[10]);
        const frVal = fillRatePct(r[9], r[7]).toFixed(1); // FR % = GRN qty / PO qty
        const boxInfo = skuBoxMap[r[6]];
        const upb = boxInfo?.unitsPerBox || null;
        const poBoxes = upb && upb > 0 ? (r[7] / upb).toFixed(1) : "—";
        const grnBoxes = upb && upb > 0 ? (r[9] / upb).toFixed(1) : "—";
        const gapBoxes = upb && upb > 0 ? (gapQty / upb).toFixed(1) : "—";

        return [
          ymdToDate(r[11]),
          `"${d.dims.po[r[12]] || ""}"`,
          ymdToDate(r[13]),
          daysLeft !== null ? String(daysLeft) : "No Expiry",
          `"${d.dims.trade[r[1]]}"`,
          `"${d.dims.region[r[2]]}"`,
          `"${d.dims.city[r[3]]}"`,
          `"${depo}"`,
          `"${d.dims.category[r[4]]}"`,
          `"${d.dims.sku[r[6]]}"`,
          upb ? String(upb) : "—",
          String(r[7]),
          poBoxes,
          r[8].toFixed(4),
          String(r[9]),
          grnBoxes,
          r[10].toFixed(4),
          String(gapQty),
          gapBoxes,
          gapVal.toFixed(4),
          frVal + "%",
          `"${d.dims.status[r[5]]}"`,
        ];
      });
    } else {
      headers = [
        "Date",
        "City / Location",
        "Region",
        "Depo",
        "PO Number",
        "PO Qty",
        "PO Boxes",
        "PO Value (Lakhs)",
        "Filled Qty",
        "Filled Boxes",
        "Filled Value (Lakhs)",
        "Remaining Gap Qty",
        "Remaining Gap Boxes",
        "Remaining Gap Value (Lakhs)",
        "Fill Rate %",
        "Top Gap SKUs",
      ];
      csvRows = locationMonitorData.map((item) => [
        ymdToDate(item.date),
        `"${item.city}"`,
        `"${item.region}"`,
        `"${item.depo}"`,
        `"${item.poNumber}"`,
        String(item.poQty),
        item.totalBoxes ? item.totalBoxes.toFixed(1) : "0",
        item.poVal.toFixed(4),
        String(item.grnQty),
        item.grnBoxes ? item.grnBoxes.toFixed(1) : "0",
        item.grnVal.toFixed(4),
        String(item.gapQty),
        item.gapBoxes ? item.gapBoxes.toFixed(1) : "0",
        item.gapVal.toFixed(4),
        item.frVal.toFixed(1) + "%",
        `"${item.skus.map((s) => `${s.name} (${s.gapQty} qty / ${s.gapBoxes.toFixed(1)} bxs)`).join("; ")}"`,
      ]);
    }

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...csvRows.map((e) => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute(
      "download",
      `daily-po-gap-report-${mode}-${fFrom || "start"}-to-${fTo || "end"}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  // Table 1 processed rows (In-Table Search + Column Sorting)
  const processedT1Rows = useMemo(() => {
    if (!d) return [];
    let rows = [...filteredRows];
    const nowYmd = todayYmd();

    // In-table search for Table 1
    if (deferredT1Search.trim()) {
      const q = deferredT1Search.toLowerCase().trim();
      rows = rows.filter((r) => {
        const poDate = ymdToDate(r[11]).toLowerCase();
        const poNum = (d.dims.po[r[12]] || "").toLowerCase();
        const expiryDate = ymdToDate(r[13]).toLowerCase();
        const daysLeft = r[13] > 0 ? diffDays(nowYmd, r[13]) : null;
        const expiryStatus = getExpiryStatus(daysLeft).label.toLowerCase();
        const rawSku = d.dims.sku[r[6]] || "";
        const mmd = lookupMmd(rawSku);
        const mmdName = (mmd?.name || "").toLowerCase();
        const mmdCode = (mmd?.code || "").toLowerCase();
        const skuName = rawSku.toLowerCase();
        const city = (d.dims.city[r[3]] || "").toLowerCase();
        const depo = (lookupDepoByCity(d.dims.city[r[3]])?.depo || "").toLowerCase();
        const category = (d.dims.category[r[4]] || "").toLowerCase();
        const status = (d.dims.status[r[5]] || "").toLowerCase();
        const trade = (d.dims.trade[r[1]] || "").toLowerCase();
        const region = (d.dims.region[r[2]] || "").toLowerCase();

        return (
          poDate.includes(q) ||
          poNum.includes(q) ||
          expiryDate.includes(q) ||
          expiryStatus.includes(q) ||
          skuName.includes(q) ||
          mmdName.includes(q) ||
          mmdCode.includes(q) ||
          city.includes(q) ||
          depo.includes(q) ||
          category.includes(q) ||
          status.includes(q) ||
          trade.includes(q) ||
          region.includes(q)
        );
      });
    }

    // Sort Table 1
    if (t1SortKey) {
      rows.sort((a, b) => {
        let valA: any;
        let valB: any;

        switch (t1SortKey) {
          case "poDate":
            valA = a[11];
            valB = b[11];
            break;
          case "poNum":
            valA = d.dims.po[a[12]] || "";
            valB = d.dims.po[b[12]] || "";
            break;
          case "expiryDate":
            valA = a[13] || 0;
            valB = b[13] || 0;
            break;
          case "daysLeft": {
            const dlA = a[13] > 0 ? diffDays(nowYmd, a[13]) : null;
            const dlB = b[13] > 0 ? diffDays(nowYmd, b[13]) : null;
            valA = dlA !== null ? dlA : 99999;
            valB = dlB !== null ? dlB : 99999;
            break;
          }
          case "sku":
            valA = d.dims.sku[a[6]] || "";
            valB = d.dims.sku[b[6]] || "";
            break;
          case "upb":
            valA = skuBoxMap[a[6]]?.unitsPerBox || 0;
            valB = skuBoxMap[b[6]]?.unitsPerBox || 0;
            break;
          case "boxes": {
            const upbA = skuBoxMap[a[6]]?.unitsPerBox;
            const upbB = skuBoxMap[b[6]]?.unitsPerBox;
            valA = upbA && upbA > 0 ? a[7] / upbA : 0;
            valB = upbB && upbB > 0 ? b[7] / upbB : 0;
            break;
          }
          case "city":
            valA = d.dims.city[a[3]] || "";
            valB = d.dims.city[b[3]] || "";
            break;
          case "poQty":
            valA = a[7];
            valB = b[7];
            break;
          case "poVal":
            valA = a[8];
            valB = b[8];
            break;
          case "grnQty":
            valA = a[9];
            valB = b[9];
            break;
          case "grnVal":
            valA = a[10];
            valB = b[10];
            break;
          case "gapQty":
            valA = Math.max(0, a[7] - a[9]);
            valB = Math.max(0, b[7] - b[9]);
            break;
          case "gapBoxes": {
            const upbA = skuBoxMap[a[6]]?.unitsPerBox;
            const upbB = skuBoxMap[b[6]]?.unitsPerBox;
            valA = upbA && upbA > 0 ? Math.max(0, a[7] - a[9]) / upbA : 0;
            valB = upbB && upbB > 0 ? Math.max(0, b[7] - b[9]) / upbB : 0;
            break;
          }
          case "gapVal":
            valA = Math.max(0, a[8] - a[10]);
            valB = Math.max(0, b[8] - b[10]);
            break;
          case "frVal":
            valA = fillRatePct(a[9], a[7]);
            valB = fillRatePct(b[9], b[7]);
            break;
          case "status":
            valA = d.dims.status[a[5]] || "";
            valB = d.dims.status[b[5]] || "";
            break;
          default:
            return 0;
        }

        if (typeof valA === "string" && typeof valB === "string") {
          const comp = valA.localeCompare(valB);
          return t1SortDir === "asc" ? comp : -comp;
        }
        const numComp = (valA ?? 0) - (valB ?? 0);
        return t1SortDir === "asc" ? numComp : -numComp;
      });
    }

    return rows;
  }, [d, filteredRows, deferredT1Search, t1SortKey, t1SortDir, skuBoxMap]);

  // Table 2 (By-PO Mode) processed (In-Table Search + Sorting)
  const processedLocByPo = useMemo(() => {
    let list = [...locationMonitorData];
    if (t2Search.trim()) {
      const q = t2Search.toLowerCase().trim();
      list = list.filter(
        (item) =>
          ymdToDate(item.date).toLowerCase().includes(q) ||
          item.city.toLowerCase().includes(q) ||
          item.region.toLowerCase().includes(q) ||
          item.depo.toLowerCase().includes(q) ||
          item.poNumber.toLowerCase().includes(q) ||
          item.skus.some((s) => s.name.toLowerCase().includes(q) || (s.category && s.category.toLowerCase().includes(q)))
      );
    }
    if (t2SortKey) {
      list.sort((a: any, b: any) => {
        let valA = a[t2SortKey];
        let valB = b[t2SortKey];
        if (t2SortKey === "skus") {
          valA = a.skus.length;
          valB = b.skus.length;
        }
        if (typeof valA === "string" && typeof valB === "string") {
          const comp = valA.localeCompare(valB);
          return t2SortDir === "asc" ? comp : -comp;
        }
        const numComp = (valA ?? 0) - (valB ?? 0);
        return t2SortDir === "asc" ? numComp : -numComp;
      });
    }
    return list;
  }, [locationMonitorData, t2Search, t2SortKey, t2SortDir]);

  // Table 2 (By-City Summary Mode) processed (In-Table Search + Sorting)
  const processedLocByCity = useMemo(() => {
    let list = [...cityDailySummary];
    if (t2Search.trim()) {
      const q = t2Search.toLowerCase().trim();
      list = list.filter(
        (item) =>
          ymdToDate(item.date).toLowerCase().includes(q) ||
          item.city.toLowerCase().includes(q) ||
          item.region.toLowerCase().includes(q) ||
          item.depo.toLowerCase().includes(q) ||
          item.topGapSkusText.toLowerCase().includes(q) ||
          item.skusList.some((s: any) => s.name.toLowerCase().includes(q))
      );
    }
    if (t2SortKey) {
      list.sort((a: any, b: any) => {
        let valA = a[t2SortKey];
        let valB = b[t2SortKey];
        if (t2SortKey === "skus") {
          valA = a.skusList?.length || 0;
          valB = b.skusList?.length || 0;
        }
        if (typeof valA === "string" && typeof valB === "string") {
          const comp = valA.localeCompare(valB);
          return t2SortDir === "asc" ? comp : -comp;
        }
        const numComp = (valA ?? 0) - (valB ?? 0);
        return t2SortDir === "asc" ? numComp : -numComp;
      });
    }
    return list;
  }, [cityDailySummary, t2Search, t2SortKey, t2SortDir]);

  // Paginated Rows for Table 1
  const paginatedRows = useMemo(() => {
    const start = (page - 1) * pageSize;
    return processedT1Rows.slice(start, start + pageSize);
  }, [processedT1Rows, page, pageSize]);

  // Paginated Rows for Table 2
  const paginatedLocRows = useMemo(() => {
    const start = (locPage - 1) * pageSize;
    return locationViewMode === "by-po"
      ? processedLocByPo.slice(start, start + pageSize)
      : processedLocByCity.slice(start, start + pageSize);
  }, [processedLocByPo, processedLocByCity, locationViewMode, locPage, pageSize]);

  if (err) {
    return (
      <div className="p-8 text-center">
        <div className="inline-block p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-700">
          Failed to load dataset: {err}
        </div>
      </div>
    );
  }

  if (!d) {
    return (
      <div className="p-12 text-center text-slate-500 flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 border-4 border-purple-600 border-t-transparent rounded-full animate-spin" />
        <span className="font-semibold text-sm">Loading Daily PO & Gap Intelligence...</span>
      </div>
    );
  }

  const nowYmd = todayYmd();

  return (
    <div className="p-4 sm:p-6 max-w-[1600px] mx-auto space-y-6">
      {/* ── Top Header Bar ── */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-white rounded-3xl p-5 sm:p-6 border border-slate-200 shadow-sm">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-purple-50 border border-purple-200 text-purple-700 text-xs font-bold uppercase tracking-wider mb-2">
            <span className="h-2 w-2 rounded-full bg-purple-600 animate-ping" />
            Daily PO & Location Gap Tracker
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
            Daily PO Fulfilment & Gap Monitor
          </h1>
          <p className="mt-1 text-sm font-medium text-slate-500">
            Track daily raised POs, expiry deadlines, filled vs remaining gap by SKU and city location.
          </p>
        </div>

        <div className="flex items-center gap-3 flex-wrap">
          <SyncStatus />
          <UploadButton variant="light" />
          <button
            onClick={() => downloadCsv(activeTab)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white font-bold text-sm shadow-md shadow-purple-900/10 active:scale-95 transition-all cursor-pointer"
          >
            <span>📥</span>
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* ── Filters & Slicers Bar (All Multi-Select Checkboxes) ── */}
      <div className="bg-white rounded-3xl p-5 border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2">
            <span className="text-sm font-extrabold text-slate-900">Multi-Select Filters</span>
            {(selMonths.length > 0 ||
              selCities.length > 0 ||
              selCategories.length > 0 ||
              selSkus.length > 0 ||
              selTrades.length > 0 ||
              selRegions.length > 0 ||
              selUrgencies.length > 0 ||
              selStatuses.length > 0 ||
              searchQuery ||
              focusedTimelineDate) && (
                <span className="px-2.5 py-0.5 rounded-full bg-purple-100 text-purple-800 text-xs font-bold">
                  Filtered Active
                </span>
              )}
          </div>

          <button
            onClick={resetAllFilters}
            className="px-3 py-1 rounded-lg border border-rose-200 bg-rose-50/60 hover:bg-rose-100 text-rose-700 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer"
          >
            <span>✕</span>
            <span>Reset All Filters</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {/* Month Slicer (Multi-Select) */}
          <MultiSelectDropdown
            label="Month"
            options={facets.month.map((m) => ({ key: m, label: m }))}
            selected={selMonths}
            onChange={(s) => setSelMonths(s)}
            open={openDropdown === "month"}
            onToggle={() => setOpenDropdown(openDropdown === "month" ? null : "month")}
            onClose={() => setOpenDropdown(null)}
          />

          {/* Date Range Inputs */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              From Date
            </label>
            <input
              type="date"
              value={fFrom}
              onChange={(e) => {
                setFFrom(e.target.value);
                setFocusedTimelineDate(null);
              }}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1">
              To Date
            </label>
            <input
              type="date"
              value={fTo}
              onChange={(e) => {
                setFTo(e.target.value);
                setFocusedTimelineDate(null);
              }}
              className="w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-800 focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
          </div>

          {/* Location / City (Multi-Select) */}
          <MultiSelectDropdown
            label="Location / City"
            options={facets.city.map((c) => ({ key: c, label: c }))}
            selected={selCities}
            onChange={(s) => setSelCities(s)}
            open={openDropdown === "city"}
            onToggle={() => setOpenDropdown(openDropdown === "city" ? null : "city")}
            onClose={() => setOpenDropdown(null)}
          />

          {/* Category (Multi-Select) */}
          <MultiSelectDropdown
            label="Category"
            options={facets.category.map((cat) => ({ key: cat, label: cat }))}
            selected={selCategories}
            onChange={(s) => setSelCategories(s)}
            open={openDropdown === "category"}
            onToggle={() => setOpenDropdown(openDropdown === "category" ? null : "category")}
            onClose={() => setOpenDropdown(null)}
          />

          {/* Expiry Urgency (Multi-Select) */}
          <MultiSelectDropdown
            label="Expiry Deadline"
            options={URGENCY_OPTIONS.map((u) => ({ key: u.key, label: u.label }))}
            selected={selUrgencies}
            onChange={(s) => setSelUrgencies(s as UrgencyKey[])}
            open={openDropdown === "urgency"}
            onToggle={() => setOpenDropdown(openDropdown === "urgency" ? null : "urgency")}
            onClose={() => setOpenDropdown(null)}
          />
        </div>

        {/* Secondary filters row (Trade, Region, Status, SKU) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100">
          <MultiSelectDropdown
            label="Trade / Channel"
            options={facets.trade.map((t) => ({ key: t, label: t }))}
            selected={selTrades}
            onChange={(s) => setSelTrades(s)}
            open={openDropdown === "trade"}
            onToggle={() => setOpenDropdown(openDropdown === "trade" ? null : "trade")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="Region"
            options={facets.region.map((r) => ({ key: r, label: r }))}
            selected={selRegions}
            onChange={(s) => setSelRegions(s)}
            open={openDropdown === "region"}
            onToggle={() => setOpenDropdown(openDropdown === "region" ? null : "region")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="PO Status"
            options={facets.status.map((st) => ({ key: st, label: st }))}
            selected={selStatuses}
            onChange={(s) => setSelStatuses(s)}
            open={openDropdown === "status"}
            onToggle={() => setOpenDropdown(openDropdown === "status" ? null : "status")}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="SKU / Product"
            options={facets.sku.map(skuOption)}
            selected={selSkus}
            onChange={(s) => setSelSkus(s)}
            open={openDropdown === "sku"}
            onToggle={() => setOpenDropdown(openDropdown === "sku" ? null : "sku")}
            onClose={() => setOpenDropdown(null)}
          />
        </div>

        {/* Quick Date Presets & Search */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">Presets:</span>
            {DATE_PRESETS.map((p) => (
              <button
                key={p.label}
                onClick={() => applyDatePreset(p.days)}
                className="px-3 py-1 text-xs font-bold rounded-lg border border-slate-200 bg-white hover:bg-purple-50 hover:border-purple-300 hover:text-purple-700 transition cursor-pointer"
              >
                {p.label}
              </button>
            ))}
            {focusedTimelineDate && (
              <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-purple-100 text-purple-900 text-xs font-bold">
                <span>Focus Day: {focusedTimelineDate}</span>
                <button
                  onClick={() => setFocusedTimelineDate(null)}
                  className="hover:text-purple-600 ml-1 cursor-pointer"
                >
                  ✕
                </button>
              </div>
            )}
          </div>

          <div className="relative min-w-[260px]">
            <input
              type="text"
              placeholder="Search PO number, SKU, city..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-purple-500"
            />
            <span className="absolute left-3 top-2.5 text-slate-400 text-sm">🔍</span>
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-2.5 text-xs text-slate-400 hover:text-slate-600 font-bold cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>
        </div>
      </div>

      {/* ── KPI Summary Cards ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
        {/* Total POs */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
            Total POs Raised
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-black text-slate-900">
            {L(kpis.poCount, 0)}
          </div>
          <div className="mt-1 text-xs font-semibold text-purple-600">
            {L(kpis.rowCount, 0)} line items
          </div>
        </div>

        {/* PO Ordered Value */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
            Total PO Value
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-black text-purple-950">
            ₹{L2(kpis.totalPoVal)}L
          </div>
          <div className="mt-1 flex items-center justify-between gap-1 text-xs font-semibold text-slate-500">
            <span>{L(kpis.totalPoQty, 0)} Qty ordered</span>
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-purple-50 text-purple-700 font-bold border border-purple-200 text-[10px]">
              📦 {L(Math.round(kpis.totalPoBoxes), 0)} bxs
            </span>
          </div>
        </div>

        {/* Filled GRN Value */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-600">
            Total Filled (GRN)
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-black text-emerald-700">
            ₹{L2(kpis.totalGrnVal)}L
          </div>
          <div className="mt-1 flex items-center justify-between gap-1 text-xs font-semibold text-emerald-600">
            <span>{L(kpis.totalGrnQty, 0)} Qty filled</span>
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 font-bold border border-emerald-200 text-[10px]">
              📦 {L(Math.round(kpis.totalGrnBoxes), 0)} bxs
            </span>
          </div>
        </div>

        {/* Remaining Gap Value */}
        <div className="bg-white p-5 rounded-2xl border border-rose-200 bg-rose-50/20 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-rose-600">
            Remaining Gap
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-black text-rose-700">
            ₹{L2(kpis.totalGapVal)}L
          </div>
          <div className="mt-1 flex items-center justify-between gap-1 text-xs font-semibold text-rose-600">
            <span>{L(kpis.totalGapQty, 0)} unfulfilled</span>
            <span className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-700 font-bold border border-rose-300 text-[10px]">
              📦 {L(Math.round(kpis.totalGapBoxes), 0)} bxs
            </span>
          </div>
        </div>

        {/* Fill Rate % = GRN Qty ÷ PO Qty */}
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-slate-400">
            Fill Rate (Qty)
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-black text-slate-900">
            {kpis.frVal.toFixed(1)}%
          </div>
          <div className="mt-2 h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full ${kpis.frVal >= 90
                  ? "bg-emerald-500"
                  : kpis.frVal >= 75
                    ? "bg-amber-500"
                    : "bg-rose-500"
                }`}
              style={{ width: `${Math.min(100, Math.max(0, kpis.frVal))}%` }}
            />
          </div>
        </div>

        {/* Expiry Risk Alert */}
        <div className="bg-white p-5 rounded-2xl border border-orange-200 bg-orange-50/20 shadow-sm">
          <div className="text-[11px] font-extrabold uppercase tracking-wider text-orange-700">
            Expiry Alert (≤2d)
          </div>
          <div className="mt-2 text-2xl sm:text-3xl font-black text-orange-800">
            {kpis.criticalExpiryCount}
          </div>
          <div className="mt-1 text-xs font-bold text-orange-600">Requires urgent dispatch</div>
        </div>
      </div>

      {/* ── Daily Fulfilment Trend Timeline & Summary Table ── */}
      <div className="bg-white rounded-3xl p-6 border border-slate-200 shadow-sm space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xl">🗓️</span>
              <h2 className="text-lg font-extrabold text-slate-900">
                Daily PO Activity & Gap {timelineDisplayMode === "table" ? "Summary Table" : "Timeline"}
              </h2>
              <span className="text-xs font-bold text-purple-700 bg-purple-50 px-2.5 py-0.5 rounded-full border border-purple-200">
                {dailySummary.length} Active Days
              </span>
            </div>
            <p className="text-xs font-medium text-slate-500 mt-0.5">
              Day-by-day comparison of raised POs vs fulfilled vs gap for the selected date range. Click any row to inspect POs & SKU breakdown.
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* View Mode Switcher */}
            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs font-bold">
              <button
                onClick={() => setTimelineDisplayMode("table")}
                className={`px-3 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                  timelineDisplayMode === "table"
                    ? "bg-purple-700 text-white shadow-xs font-extrabold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>📊</span>
                <span>Summary Table</span>
              </button>
              <button
                onClick={() => setTimelineDisplayMode("cards")}
                className={`px-3 py-1 rounded-lg transition-all cursor-pointer flex items-center gap-1.5 ${
                  timelineDisplayMode === "cards"
                    ? "bg-purple-700 text-white shadow-xs font-extrabold"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>🎴</span>
                <span>Cards Grid</span>
              </button>
            </div>

            {focusedTimelineDate && (
              <button
                onClick={() => setFocusedTimelineDate(null)}
                className="text-xs font-bold text-purple-700 bg-purple-100 hover:bg-purple-200 px-3 py-1.5 rounded-xl transition cursor-pointer border border-purple-200"
              >
                Clear Day Focus ✕
              </button>
            )}
          </div>
        </div>

        {dailySummary.length === 0 ? (
          <div className="py-8 text-center text-slate-400 font-medium text-sm">
            No PO activity recorded for the selected date range and filter criteria.
          </div>
        ) : timelineDisplayMode === "table" ? (
          /* ── SUMMARY TABLE VIEW (Matches Exact Screenshot) ── */
          <div className="space-y-4">
            <div className="overflow-x-auto border border-slate-200 rounded-2xl bg-white shadow-2xs">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50/90 text-slate-700 font-extrabold uppercase tracking-wider text-[11px] border-b border-slate-200 select-none">
                    <th
                      onClick={() => toggleTimelineSort("date")}
                      className="py-3 px-4 cursor-pointer hover:bg-purple-50 transition-colors"
                    >
                      <div className="flex items-center gap-1.5">
                        <span>DATE / DAY</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {timelineSortKey === "date" ? (timelineSortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>
                    <th
                      onClick={() => toggleTimelineSort("poCount")}
                      className="py-3 px-4 text-center cursor-pointer hover:bg-purple-50 transition-colors"
                    >
                      <div className="flex items-center justify-center gap-1.5">
                        <span>POS RAISED</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {timelineSortKey === "poCount" ? (timelineSortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>
                    <th
                      onClick={() => toggleTimelineSort("totalBoxes")}
                      className="py-3 px-4 text-center cursor-pointer hover:bg-purple-50 transition-colors bg-purple-50/30"
                    >
                      <div className="flex items-center justify-center gap-1.5 text-purple-900">
                        <span>BOXES ORDERED</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {timelineSortKey === "totalBoxes" ? (timelineSortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>
                    <th
                      onClick={() => toggleTimelineSort("poVal")}
                      className="py-3 px-4 text-right cursor-pointer hover:bg-purple-50 transition-colors"
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        <span>PO VALUE (₹L)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {timelineSortKey === "poVal" ? (timelineSortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>
                    <th
                      onClick={() => toggleTimelineSort("grnVal")}
                      className="py-3 px-4 text-right cursor-pointer hover:bg-purple-50 transition-colors"
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        <span>FULFILLED GRN (₹L)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {timelineSortKey === "grnVal" ? (timelineSortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>
                    <th
                      onClick={() => toggleTimelineSort("gapVal")}
                      className="py-3 px-4 text-right cursor-pointer hover:bg-purple-50 transition-colors"
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        <span>REMAINING GAP (₹L)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {timelineSortKey === "gapVal" ? (timelineSortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>
                    <th
                      onClick={() => toggleTimelineSort("frVal")}
                      className="py-3 px-4 text-center cursor-pointer hover:bg-purple-50 transition-colors min-w-[130px]"
                    >
                      <div className="flex items-center justify-center gap-1.5">
                        <span>FILL RATE (QTY)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {timelineSortKey === "frVal" ? (timelineSortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>
                    <th className="py-3 px-4 text-center">ACTION / DETAILS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {sortedDailySummary.map((day) => {
                    const dateStr = ymdToDate(day.date);
                    const dayName = ymdToDayName(day.date);
                    const isFocused = focusedTimelineDate === dateStr;

                    return (
                      <tr
                        key={day.date}
                        onClick={() => setFocusedTimelineDate(isFocused ? null : dateStr)}
                        className={`transition-colors cursor-pointer select-none ${
                          isFocused
                            ? "bg-purple-50/80 border-l-4 border-l-purple-600"
                            : "hover:bg-slate-50/80"
                        }`}
                      >
                        {/* Date / Day */}
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900 font-mono text-xs">
                              {dateStr}
                            </span>
                            {dayName && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                                {dayName}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* POs Raised */}
                        <td className="py-3 px-4 text-center">
                          <span className="inline-flex px-2.5 py-0.5 rounded-full font-bold text-xs bg-purple-50 text-purple-800 border border-purple-200">
                            {day.poCount} POs
                          </span>
                        </td>

                        {/* Boxes Ordered */}
                        <td className="py-3 px-4 text-center bg-purple-50/15">
                          <div className="inline-flex flex-col items-center">
                            <span className="font-black text-indigo-700 font-mono text-xs px-2.5 py-0.5 rounded-full bg-indigo-50 border border-indigo-200">
                              📦 {L(Math.round(day.totalBoxes), 0)} bxs
                            </span>
                            {day.gapBoxes > 0 && (
                              <span className="text-[10px] text-rose-600 font-semibold mt-0.5">
                                {L(Math.round(day.gapBoxes), 0)} gap bxs
                              </span>
                            )}
                          </div>
                        </td>

                        {/* PO Value */}
                        <td className="py-3 px-4 text-right">
                          <div className="font-bold text-slate-900 font-mono text-xs">
                            ₹{L2(day.poVal)}L
                          </div>
                          <div className="text-[10px] text-slate-400 font-medium">
                            {L(day.poQty, 0)} Qty
                          </div>
                          <div className="text-[10px] text-indigo-600 font-bold">
                            📦 {L(Math.round(day.totalBoxes), 0)} boxes
                          </div>
                        </td>

                        {/* Fulfilled GRN */}
                        <td className="py-3 px-4 text-right">
                          <div className="font-bold text-emerald-700 font-mono text-xs">
                            ₹{L2(day.grnVal)}L
                          </div>
                          <div className="text-[10px] text-emerald-600/80 font-medium">
                            {L(day.grnQty, 0)} Qty
                          </div>
                          {day.grnBoxes > 0 && (
                            <div className="text-[10px] text-emerald-700 font-bold">
                              📦 {L(Math.round(day.grnBoxes), 0)} filled
                            </div>
                          )}
                        </td>

                        {/* Remaining Gap */}
                        <td className="py-3 px-4 text-right">
                          <div
                            className={`font-bold font-mono text-xs ${
                              day.gapVal > 0 ? "text-rose-600" : "text-slate-400"
                            }`}
                          >
                            ₹{L2(day.gapVal)}L
                          </div>
                          <div className="text-[10px] text-slate-400 font-medium">
                            {day.gapQty > 0 ? `${L(day.gapQty, 0)} Qty` : "—"}
                          </div>
                          {day.gapBoxes > 0 && (
                            <div className="text-[10px] text-rose-600 font-bold">
                              📦 {L(Math.round(day.gapBoxes), 0)} gap bxs
                            </div>
                          )}
                        </td>

                        {/* Fill Rate (Qty) */}
                        <td className="py-3 px-4 text-center">
                          <div className="flex flex-col items-center gap-1">
                            <span
                              className={`px-2 py-0.5 rounded text-xs font-bold ${
                                day.frVal >= 90
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  : day.frVal >= 75
                                  ? "bg-amber-50 text-amber-700 border border-amber-200"
                                  : "bg-rose-50 text-rose-700 border border-rose-200"
                              }`}
                            >
                              {day.frVal.toFixed(1)}%
                            </span>
                            <div className="w-16 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full rounded-full ${
                                  day.frVal >= 90
                                    ? "bg-emerald-500"
                                    : day.frVal >= 75
                                    ? "bg-amber-500"
                                    : "bg-rose-500"
                                }`}
                                style={{ width: `${Math.min(100, Math.max(0, day.frVal))}%` }}
                              />
                            </div>
                          </div>
                        </td>

                        {/* Action / Inspect */}
                        <td className="py-3 px-4 text-center">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              setFocusedTimelineDate(isFocused ? null : dateStr);
                            }}
                            className={`px-3 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                              isFocused
                                ? "bg-purple-700 text-white shadow-xs"
                                : "bg-purple-50 hover:bg-purple-100 text-purple-700 border border-purple-200 hover:border-purple-300"
                            }`}
                          >
                            {isFocused ? "Focused ✓" : "Inspect ➔"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100/90 font-bold border-t-2 border-slate-300 text-slate-900 text-xs">
                    <td className="py-3 px-4 font-black">
                      Total ({timelineTotals.daysCount} Days)
                    </td>
                    <td className="py-3 px-4 text-center font-bold text-purple-900">
                      {timelineTotals.totalPos} POs
                    </td>
                    <td className="py-3 px-4 text-center">
                      <div className="inline-flex flex-col items-center">
                        <span className="font-black text-indigo-900 font-mono text-xs px-2.5 py-0.5 rounded-full bg-indigo-100 border border-indigo-300">
                          📦 {L(Math.round(timelineTotals.totalBoxes), 0)} bxs
                        </span>
                        {timelineTotals.totalGapBoxes > 0 && (
                          <span className="text-[10px] text-rose-600 font-bold mt-0.5">
                            {L(Math.round(timelineTotals.totalGapBoxes), 0)} gap bxs
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="font-black text-slate-900 font-mono">
                        ₹{L2(timelineTotals.totalPoVal)}L
                      </div>
                      <div className="text-[10px] text-slate-500 font-normal">
                        {L(timelineTotals.totalPoQty, 0)} Qty
                      </div>
                      <div className="text-[10px] text-indigo-700 font-bold">
                        📦 {L(Math.round(timelineTotals.totalBoxes), 0)} boxes
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="font-black text-emerald-700 font-mono">
                        ₹{L2(timelineTotals.totalGrnVal)}L
                      </div>
                      <div className="text-[10px] text-emerald-600 font-normal">
                        {L(timelineTotals.totalGrnQty, 0)} Qty
                      </div>
                      <div className="text-[10px] text-emerald-700 font-bold">
                        📦 {L(Math.round(timelineTotals.totalGrnBoxes), 0)} filled
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="font-black text-rose-700 font-mono">
                        ₹{L2(timelineTotals.totalGapVal)}L
                      </div>
                      <div className="text-[10px] text-rose-600 font-normal">
                        {L(timelineTotals.totalGapQty, 0)} Qty
                      </div>
                      <div className="text-[10px] text-rose-600 font-bold">
                        📦 {L(Math.round(timelineTotals.totalGapBoxes), 0)} gap bxs
                      </div>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <div className="flex flex-col items-center gap-1">
                        <span
                          className={`px-2 py-0.5 rounded text-xs font-black ${
                            timelineTotals.frVal >= 90
                              ? "bg-emerald-100 text-emerald-800"
                              : timelineTotals.frVal >= 75
                              ? "bg-amber-100 text-amber-800"
                              : "bg-rose-100 text-rose-800"
                          }`}
                        >
                          {timelineTotals.frVal.toFixed(1)}%
                        </span>
                        <div className="w-16 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              timelineTotals.frVal >= 90
                                ? "bg-emerald-500"
                                : timelineTotals.frVal >= 75
                                ? "bg-amber-500"
                                : "bg-rose-500"
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, timelineTotals.frVal))}%` }}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-center text-slate-400 font-mono">—</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Focused Date Panel (Shows below table when a row is selected/inspected) */}
            {focusedTimelineDate && (
              <FocusedDayBreakdown
                focusedDate={focusedTimelineDate}
                onClose={() => setFocusedTimelineDate(null)}
                activeFocusedPoList={activeFocusedPoList}
                activeFocusedSkuList={activeFocusedSkuList}
                activeFocusedFlatRows={activeFocusedFlatRows}
                onOpenSkuLightbox={(sku) => setSkuPopup(sku)}
                onOpenUnfulfilledModal={(modalData) => setUnfulfilledPopup(modalData)}
              />
            )}
          </div>
        ) : focusedTimelineDate ? (
          /* FOCUSED DAY VIEW FOR CARDS MODE */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Left: The Focused Date Card */}
            <div className="lg:col-span-4 xl:col-span-3">
              {dailySummary
                .filter((day) => ymdToDate(day.date) === focusedTimelineDate)
                .map((day) => {
                  const dateStr = ymdToDate(day.date);
                  const isCritical = day.frVal < 75;

                  return (
                    <div
                      key={day.date}
                      className="p-4 rounded-2xl border border-purple-600 bg-purple-100/70 ring-2 ring-purple-500 shadow-md select-none flex flex-col justify-between"
                    >
                      <div className="flex items-center justify-between text-xs font-bold text-slate-700 mb-1">
                        <span className="text-purple-950 font-black text-sm">{dateStr}</span>
                        <span className={`px-2 py-0.5 rounded-md text-[10px] ${getFillRatePill(day.frVal)}`}>
                          {day.frVal.toFixed(0)}% FR
                        </span>
                      </div>
                      <div className="text-xs font-bold text-slate-600 mb-2">{day.poCount} POs raised</div>
                      <div className="flex items-baseline justify-between text-xs mb-2">
                        <span className="font-black text-slate-900 text-sm">₹{L2(day.poVal)}L</span>
                        <span className={`font-bold ${isCritical ? "text-rose-600" : "text-slate-500"}`}>
                          Gap: ₹{L2(day.gapVal)}L
                        </span>
                      </div>
                      <div className="h-2 w-full bg-slate-200 rounded-full overflow-hidden mb-3">
                        <div
                          className={`h-full rounded-full ${day.frVal >= 90 ? "bg-emerald-500" : day.frVal >= 75 ? "bg-amber-500" : "bg-purple-600"
                            }`}
                          style={{ width: `${Math.min(100, day.frVal)}%` }}
                        />
                      </div>
                      <div className="pt-2.5 border-t border-purple-200 flex items-center justify-between text-[11px] text-purple-900 font-bold">
                        <span>Filled GRN: ₹{L2(day.grnVal)}L</span>
                        <button
                          onClick={() => setFocusedTimelineDate(null)}
                          className="hover:text-purple-600 underline cursor-pointer text-[10px]"
                        >
                          Clear Focus ✕
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>

            {/* Right: The Focused Date Breakdown Panel */}
            <div className="lg:col-span-8 xl:col-span-9">
              <FocusedDayBreakdown
                focusedDate={focusedTimelineDate}
                onClose={() => setFocusedTimelineDate(null)}
                activeFocusedPoList={activeFocusedPoList}
                activeFocusedSkuList={activeFocusedSkuList}
                activeFocusedFlatRows={activeFocusedFlatRows}
                onOpenSkuLightbox={(sku) => setSkuPopup(sku)}
                onOpenUnfulfilledModal={(modalData) => setUnfulfilledPopup(modalData)}
              />
            </div>
          </div>
        ) : (
          /* ALL DAYS GRID VIEW (Cards Mode) */
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-7 gap-3 max-h-[380px] overflow-y-auto pr-1">
            {dailySummary.map((day) => {
              const dateStr = ymdToDate(day.date);
              const isSelected = focusedTimelineDate === dateStr;
              const isCritical = day.frVal < 75;

              return (
                <div
                  key={day.date}
                  onClick={() => {
                    if (focusedTimelineDate === dateStr) {
                      setFocusedTimelineDate(null);
                    } else {
                      setFocusedTimelineDate(dateStr);
                    }
                  }}
                  className={`group cursor-pointer p-3.5 rounded-2xl border transition-all shadow-xs hover:shadow-md select-none ${isSelected
                      ? "border-purple-600 bg-purple-100/60 ring-2 ring-purple-500 shadow-md scale-[1.02]"
                      : "border-slate-200 hover:border-purple-400 bg-slate-50/50 hover:bg-purple-50/30"
                    }`}
                >
                  <div className="flex items-center justify-between text-xs font-bold text-slate-700 mb-1">
                    <span className={isSelected ? "text-purple-950 font-black" : ""}>
                      {dateStr.slice(5)}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[10px] ${getFillRatePill(
                        day.frVal
                      )}`}
                    >
                      {day.frVal.toFixed(0)}%
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">{day.poCount} POs raised</div>
                  <div className="mt-2 flex items-baseline justify-between">
                    <span className="text-xs font-extrabold text-slate-900">₹{L2(day.poVal)}L</span>
                    <span
                      className={`text-[11px] font-bold ${isCritical ? "text-rose-600" : "text-slate-500"
                        }`}
                    >
                      Gap: ₹{L2(day.gapVal)}L
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${day.frVal >= 90
                          ? "bg-emerald-500"
                          : day.frVal >= 75
                            ? "bg-amber-500"
                            : "bg-purple-600"
                        }`}
                      style={{ width: `${Math.min(100, day.frVal)}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ── Table Mode Switcher Tabs ── */}
      <div className="flex items-center gap-3 border-b border-slate-200 pb-2">
        <button
          onClick={() => setActiveTab("daily-po")}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl font-bold text-sm transition-all cursor-pointer ${activeTab === "daily-po"
              ? "bg-purple-700 text-white shadow-md shadow-purple-900/10"
              : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
            }`}
        >
          <span>📋 Table 1: Daily PO & SKU Gap Explorer</span>
          <span
            className={`px-2 py-0.5 rounded-full text-xs ${activeTab === "daily-po"
                ? "bg-white/20 text-white"
                : "bg-slate-100 text-slate-700"
              }`}
          >
            {filteredRows.length}
          </span>
        </button>

        <button
          onClick={() => setActiveTab("location-monitor")}
          className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl font-bold text-sm transition-all cursor-pointer ${activeTab === "location-monitor"
              ? "bg-purple-700 text-white shadow-md shadow-purple-900/10"
              : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
            }`}
        >
          <span>📍 Table 2: Daily Location PO & Gap Monitor</span>
          <span
            className={`px-2 py-0.5 rounded-full text-xs ${activeTab === "location-monitor"
                ? "bg-white/20 text-white"
                : "bg-slate-100 text-slate-700"
              }`}
          >
            {locationViewMode === "by-po"
              ? locationMonitorData.length
              : cityDailySummary.length}
          </span>
        </button>
      </div>

      {/* ══════════════════════════════════════════════════════════════════
          TAB 1: DAILY PO & SKU GAP EXPLORER
         ══════════════════════════════════════════════════════════════════ */}
      {activeTab === "daily-po" && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden space-y-4">
          <div className="p-5 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h3 className="font-extrabold text-slate-900 text-lg">Daily PO & SKU Level Breakdown</h3>
              <p className="text-xs font-medium text-slate-500">
                Detailed listing of every PO raised by date with expiry status, SKU item, filled amount, and remaining gap.
              </p>
            </div>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="relative min-w-[260px]">
                <input
                  type="text"
                  placeholder="Search in Table 1 (PO#, SKU, City, Status...)"
                  value={t1Search}
                  onChange={(e) => {
                    setT1Search(e.target.value);
                    setPage(1);
                  }}
                  className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
                <span className="absolute left-2.5 top-2 text-slate-400 text-xs">🔍</span>
                {t1Search && (
                  <button
                    onClick={() => {
                      setT1Search("");
                      setPage(1);
                    }}
                    className="absolute right-2.5 top-1.5 text-xs text-slate-400 hover:text-slate-600 font-bold cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>
              <div className="text-xs font-bold text-slate-500 whitespace-nowrap">
                Showing {processedT1Rows.length === 0 ? 0 : (page - 1) * pageSize + 1}–{Math.min(page * pageSize, processedT1Rows.length)} of{" "}
                {processedT1Rows.length} items
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-500 font-extrabold uppercase text-[11px] tracking-wider border-y border-slate-200 select-none">
                <tr>
                  <th
                    onClick={() => toggleT1Sort("poDate")}
                    className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "poDate" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>PO Date</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "poDate" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("poNum")}
                    className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "poNum" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>PO Number</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "poNum" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("expiryDate")}
                    className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "expiryDate" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Expiry Date</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "expiryDate" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("daysLeft")}
                    className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "daysLeft" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Expiry Status</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "daysLeft" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("sku")}
                    className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "sku" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>SKU Name</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "sku" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("city")}
                    className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "city" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span>Location (City)</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "city" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("poQty")}
                    className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "poQty" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center justify-end gap-1.5">
                      <span>PO Qty</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "poQty" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("poVal")}
                    className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "poVal" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center justify-end gap-1.5">
                      <span>PO Val (₹)</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "poVal" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("grnQty")}
                    className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "grnQty" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center justify-end gap-1.5">
                      <span>Filled Qty</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "grnQty" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("grnVal")}
                    className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "grnVal" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center justify-end gap-1.5">
                      <span>Filled Val (₹)</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "grnVal" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("gapQty")}
                    className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "gapQty" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center justify-end gap-1.5">
                      <span>Gap Qty</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "gapQty" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("gapVal")}
                    className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "gapVal" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center justify-end gap-1.5">
                      <span>Gap Val (₹)</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "gapVal" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("frVal")}
                    className={`py-3.5 px-4 text-center cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "frVal" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span>Fill Rate %</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "frVal" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>

                  <th
                    onClick={() => toggleT1Sort("status")}
                    className={`py-3.5 px-4 text-center cursor-pointer hover:bg-slate-100 transition-colors ${t1SortKey === "status" ? "text-purple-900 bg-purple-50/60" : ""
                      }`}
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span>Status</span>
                      <span className="text-[10px] font-black text-purple-700">
                        {t1SortKey === "status" ? (t1SortDir === "asc" ? "▲" : "▼") : "⇅"}
                      </span>
                    </div>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td colSpan={14} className="py-12 text-center text-slate-400">
                      <span className="text-3xl block mb-2">🔍</span>
                      <p className="text-sm font-bold text-slate-700">No matching records found</p>
                      <p className="text-xs text-slate-400">Try adjusting your table search query or filters.</p>
                    </td>
                  </tr>
                ) : (
                  paginatedRows.map((r, idx) => {
                    const poDate = ymdToDate(r[11]);
                    const poNum = d.dims.po[r[12]] || "—";
                    const expiryDate = ymdToDate(r[13]);
                    const daysLeft = r[13] > 0 ? diffDays(nowYmd, r[13]) : null;
                    const expiryStatus = getExpiryStatus(daysLeft);
                    const rawSkuName = d.dims.sku[r[6]];
                    const mmd = mmdGroup(rawSkuName);
                    const skuName = mmd.name || rawSkuName;
                    const skuCode = mmd.code || "";
                    const city = d.dims.city[r[3]];
                    const category = d.dims.category[r[4]];
                    const status = d.dims.status[r[5]];
                    const poQty = r[7];
                    const poVal = r[8];
                    const grnQty = r[9];
                    const grnVal = r[10];
                    const gapQty = Math.max(0, poQty - grnQty);
                    const gapVal = Math.max(0, poVal - grnVal);
                    const frVal = fillRatePct(grnQty, poQty);
                    const skuIcon = matchSkuIcon(skuName || rawSkuName);

                    return (
                      <tr key={idx} className="hover:bg-purple-50/40 transition-colors">
                        {/* PO Date */}
                        <td className="py-3 px-4 font-bold text-slate-800">{poDate}</td>

                        {/* PO Number */}
                        <td className="py-3 px-4 font-mono font-bold text-purple-900 bg-purple-50/50 rounded-lg">
                          {poNum}
                        </td>

                        {/* Expiry Date */}
                        <td className="py-3 px-4 text-slate-600">{expiryDate}</td>

                        {/* Expiry Urgency Status */}
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex px-2.5 py-1 rounded-full text-xs border ${expiryStatus.cls}`}
                          >
                            {expiryStatus.label}
                          </span>
                        </td>

                        {/* SKU Name & Icon */}
                        <td className="py-3 px-4">
                          <div
                            onClick={() =>
                              setSkuPopup({
                                icon: skuIcon,
                                name: skuName,
                                stats: [
                                  { label: "Category", value: category },
                                  { label: "Location", value: city },
                                  { label: "PO Qty", value: L(poQty, 0) },
                                  { label: "Filled Qty", value: L(grnQty, 0) },
                                  {
                                    label: "Remaining Gap",
                                    value: `${L(gapQty, 0)} (${L2(gapVal)}L)`,
                                    cls: "text-rose-600 font-bold",
                                  },
                                  { label: "Fill Rate", value: `${frVal.toFixed(1)}%` },
                                ],
                              })
                            }
                            className="flex items-center gap-2.5 cursor-pointer group max-w-[280px]"
                          >
                            <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-200 grid place-items-center shrink-0 overflow-hidden group-hover:border-purple-300">
                              {skuIcon ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img
                                  src={skuIcon}
                                  alt=""
                                  className="max-w-full max-h-full object-contain"
                                />
                              ) : (
                                <span>🥛</span>
                              )}
                            </div>
                            <div className="min-w-0">
                              {skuCode && (
                                <span className="inline-block font-mono text-[9px] font-bold px-1 rounded bg-purple-100 text-purple-800 mr-1">
                                  {skuCode}
                                </span>
                              )}
                              <span className="truncate font-semibold text-slate-800 group-hover:text-purple-700 transition" title={rawSkuName}>
                                {skuName}
                              </span>
                              {skuName !== rawSkuName && (
                                <span className="block text-[10px] text-slate-400 truncate" title={rawSkuName}>
                                  {rawSkuName}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* Location (City) */}
                        <td className="py-3 px-4 font-semibold text-slate-700">{city}</td>

                        {/* PO Qty */}
                        <td className="py-3 px-4 text-right font-bold text-slate-800">{L(poQty, 0)}</td>

                        {/* PO Value */}
                        <td className="py-3 px-4 text-right font-bold text-purple-950">
                          ₹{L2(poVal)}L
                        </td>

                        {/* Filled Qty */}
                        <td className="py-3 px-4 text-right font-semibold text-emerald-700">
                          {L(grnQty, 0)}
                        </td>

                        {/* Filled Val */}
                        <td className="py-3 px-4 text-right font-semibold text-emerald-700">
                          ₹{L2(grnVal)}L
                        </td>

                        {/* Gap Qty */}
                        <td
                          onClick={() => {
                            if (gapQty > 0) {
                              setSkuPopup({
                                icon: skuIcon,
                                name: skuName,
                                stats: [
                                  { label: "Category", value: category },
                                  { label: "Location", value: city },
                                  { label: "PO Qty", value: L(poQty, 0) },
                                  { label: "Filled Qty", value: L(grnQty, 0) },
                                  {
                                    label: "Remaining Gap",
                                    value: `${L(gapQty, 0)} (${L2(gapVal)}L)`,
                                    cls: "text-rose-600 font-bold",
                                  },
                                  { label: "Fill Rate", value: `${frVal.toFixed(1)}%` },
                                ],
                              });
                            }
                          }}
                          className={`py-3 px-4 text-right font-bold ${gapQty > 0
                              ? "text-rose-700 cursor-pointer hover:underline"
                              : "text-slate-400"
                            }`}
                        >
                          {gapQty > 0 ? `-${L(gapQty, 0)}` : "0"}
                        </td>

                        {/* Gap Val */}
                        <td
                          onClick={() => {
                            if (gapVal > 0) {
                              setSkuPopup({
                                icon: skuIcon,
                                name: skuName,
                                stats: [
                                  { label: "Category", value: category },
                                  { label: "Location", value: city },
                                  { label: "PO Qty", value: L(poQty, 0) },
                                  { label: "Filled Qty", value: L(grnQty, 0) },
                                  {
                                    label: "Remaining Gap",
                                    value: `${L(gapQty, 0)} (${L2(gapVal)}L)`,
                                    cls: "text-rose-600 font-bold",
                                  },
                                  { label: "Fill Rate", value: `${frVal.toFixed(1)}%` },
                                ],
                              });
                            }
                          }}
                          className={`py-3 px-4 text-right font-bold ${gapVal > 0
                              ? "text-rose-700 cursor-pointer hover:underline"
                              : "text-slate-400"
                            }`}
                        >
                          {gapVal > 0 ? `₹${L2(gapVal)}L` : "₹0.00L"}
                        </td>

                        {/* Fill Rate % */}
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full text-xs font-bold border ${getFillRatePill(
                              frVal
                            )}`}
                          >
                            {frVal.toFixed(1)}%
                          </span>
                        </td>

                        {/* Status */}
                        <td className="py-3 px-4 text-center text-xs font-semibold text-slate-600">
                          {status}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls */}
          <div className="p-4 border-t border-slate-100 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-500 font-semibold">Rows per page:</span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(+e.target.value);
                  setPage(1);
                }}
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-700"
              >
                <option value={15}>15</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>

            <div className="flex items-center gap-2">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
              >
                ← Prev
              </button>
              <span className="text-xs font-bold text-slate-700">
                Page {page} of {Math.ceil(processedT1Rows.length / pageSize) || 1}
              </span>
              <button
                disabled={page >= Math.ceil(processedT1Rows.length / pageSize)}
                onClick={() => setPage((p) => p + 1)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
              >
                Next →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════
          TAB 2: DEDICATED DAILY LOCATION PO & GAP MONITOR
         ══════════════════════════════════════════════════════════════════ */}
      {activeTab === "location-monitor" && (
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm overflow-hidden space-y-4">
          <div className="p-5 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <h3 className="font-extrabold text-slate-900 text-lg">
                Daily Location & City-wise Gap Monitor
              </h3>
              <p className="text-xs font-medium text-slate-500">
                Monitor for each day which location received how much fill, remaining gap, and PO status.
                Click on any unfulfilled SKU cell to view full itemized popup details.
              </p>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <div className="relative min-w-[260px]">
                <input
                  type="text"
                  placeholder="Search in Table 2 (City, Depot, Region, SKUs...)"
                  value={t2Search}
                  onChange={(e) => {
                    setT2Search(e.target.value);
                    setLocPage(1);
                  }}
                  className="w-full pl-8 pr-7 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-purple-500"
                />
                <span className="absolute left-2.5 top-2 text-slate-400 text-xs">🔍</span>
                {t2Search && (
                  <button
                    onClick={() => {
                      setT2Search("");
                      setLocPage(1);
                    }}
                    className="absolute right-2.5 top-1.5 text-xs text-slate-400 hover:text-slate-600 font-bold cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>

              {/* View Mode Toggle */}
              <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-xl shrink-0">
                <button
                  onClick={() => {
                    setLocationViewMode("by-po");
                    setLocPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${locationViewMode === "by-po"
                      ? "bg-white text-purple-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                    }`}
                >
                  By Date + City + PO
                </button>
                <button
                  onClick={() => {
                    setLocationViewMode("by-city-summary");
                    setLocPage(1);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${locationViewMode === "by-city-summary"
                      ? "bg-white text-purple-900 shadow-xs"
                      : "text-slate-600 hover:text-slate-900"
                    }`}
                >
                  By City Daily Summary
                </button>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            {locationViewMode === "by-po" ? (
              <table className="w-full text-left text-sm whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-500 font-extrabold uppercase text-[11px] tracking-wider border-y border-slate-200 select-none">
                  <tr>
                    <th
                      onClick={() => toggleT2Sort("date")}
                      className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "date" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Date</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "date" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("city")}
                      className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "city" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Location (City)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "city" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("region")}
                      className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "region" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Region</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "region" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("depo")}
                      className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "depo" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Depot</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "depo" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("poNumber")}
                      className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "poNumber" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>PO Number</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "poNumber" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("poVal")}
                      className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "poVal" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        <span>PO Ordered (₹)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "poVal" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("grnVal")}
                      className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "grnVal" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        <span>Filled GRN (₹)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "grnVal" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("gapVal")}
                      className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "gapVal" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        <span>Remaining Gap (₹)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "gapVal" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("frVal")}
                      className={`py-3.5 px-4 text-center cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "frVal" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center justify-center gap-1.5">
                        <span>Fill Rate %</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "frVal" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("skus")}
                      className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "skus" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Top Unfulfilled Items (Gap SKUs)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "skus" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {paginatedLocRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-400">
                        <span className="text-3xl block mb-2">🔍</span>
                        <p className="text-sm font-bold text-slate-700">No matching location records</p>
                        <p className="text-xs text-slate-400">Try adjusting your table search query or filters.</p>
                      </td>
                    </tr>
                  ) : (
                    paginatedLocRows.map((item: any, idx) => (
                      <tr key={idx} className="hover:bg-purple-50/40 transition-colors">
                        <td className="py-3 px-4 font-bold text-slate-800">{ymdToDate(item.date)}</td>
                        <td className="py-3 px-4 font-extrabold text-purple-950">{item.city}</td>
                        <td className="py-3 px-4 text-slate-600">{item.region}</td>
                        <td className="py-3 px-4 text-slate-500 text-xs">{item.depo}</td>
                        <td className="py-3 px-4 font-mono font-bold text-purple-800">
                          {item.poNumber}
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-slate-900">
                          ₹{L2(item.poVal)}L
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-emerald-700">
                          ₹{L2(item.grnVal)}L
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-rose-700">
                          {item.gapVal > 0 ? `₹${L2(item.gapVal)}L` : "₹0.00L"}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`inline-flex px-2.5 py-1 rounded-full text-xs font-bold border ${getFillRatePill(
                              item.frVal
                            )}`}
                          >
                            {item.frVal.toFixed(1)}%
                          </span>
                        </td>

                        {/* Top Unfulfilled Items (Clickable for Popup Mode) */}
                        <td className="py-3 px-4 max-w-sm">
                          {item.skus.length > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setUnfulfilledPopup({
                                  title: `Unfulfilled SKUs Breakdown`,
                                  subtitle: `Itemized gap summary for PO #${item.poNumber}`,
                                  poNumber: item.poNumber,
                                  city: item.city,
                                  region: item.region,
                                  depo: item.depo,
                                  date: ymdToDate(item.date),
                                  poVal: item.poVal,
                                  grnVal: item.grnVal,
                                  gapVal: item.gapVal,
                                  frVal: item.frVal,
                                  skus: item.skus,
                                })
                              }
                              className="group/btn flex items-center gap-2 text-left px-3 py-1.5 rounded-xl border border-purple-200 bg-purple-50/60 hover:bg-purple-100/90 text-purple-900 transition-all shadow-2xs hover:shadow-xs active:scale-[0.99] max-w-full cursor-pointer"
                            >
                              <span className="truncate text-xs font-semibold max-w-[260px]">
                                {item.skus.map((s: any) => s.name).join(", ")}
                              </span>
                              <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-purple-600 text-white font-bold text-[10px]">
                                {item.skus.length} SKUs 🔍
                              </span>
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-600 font-semibold text-xs bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                              ✓ 100% Fulfilled
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-left text-sm whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-500 font-extrabold uppercase text-[11px] tracking-wider border-y border-slate-200 select-none">
                  <tr>
                    <th
                      onClick={() => toggleT2Sort("date")}
                      className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "date" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Date</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "date" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("city")}
                      className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "city" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>City / Location</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "city" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("region")}
                      className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "region" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Region</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "region" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("depo")}
                      className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "depo" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Depot</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "depo" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("posCount")}
                      className={`py-3.5 px-4 text-center cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "posCount" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center justify-center gap-1.5">
                        <span>Total POs</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "posCount" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("poVal")}
                      className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "poVal" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        <span>Total PO Val (₹)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "poVal" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("grnVal")}
                      className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "grnVal" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        <span>Filled GRN Val (₹)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "grnVal" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("gapVal")}
                      className={`py-3.5 px-4 text-right cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "gapVal" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center justify-end gap-1.5">
                        <span>Total Gap Val (₹)</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "gapVal" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("frVal")}
                      className={`py-3.5 px-4 text-center cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "frVal" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center justify-center gap-1.5">
                        <span>Fill Rate %</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "frVal" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>

                    <th
                      onClick={() => toggleT2Sort("skus")}
                      className={`py-3.5 px-4 cursor-pointer hover:bg-slate-100 transition-colors ${t2SortKey === "skus" ? "text-purple-900 bg-purple-50/60" : ""
                        }`}
                    >
                      <div className="flex items-center gap-1.5">
                        <span>Top Impacted SKUs in Location</span>
                        <span className="text-[10px] font-black text-purple-700">
                          {t2SortKey === "skus" ? (t2SortDir === "asc" ? "▲" : "▼") : "⇅"}
                        </span>
                      </div>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {paginatedLocRows.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-400">
                        <span className="text-3xl block mb-2">🔍</span>
                        <p className="text-sm font-bold text-slate-700">No matching location summary</p>
                        <p className="text-xs text-slate-400">Try adjusting your table search query or filters.</p>
                      </td>
                    </tr>
                  ) : (
                    paginatedLocRows.map((item: any, idx) => (
                      <tr key={idx} className="hover:bg-purple-50/40 transition-colors">
                        <td className="py-3 px-4 font-bold text-slate-800">{ymdToDate(item.date)}</td>
                        <td className="py-3 px-4 font-extrabold text-purple-950">{item.city}</td>
                        <td className="py-3 px-4 text-slate-600">{item.region}</td>
                        <td className="py-3 px-4 text-slate-500 text-xs">{item.depo}</td>
                        <td className="py-3 px-4 text-center font-bold text-purple-700 bg-purple-50/50 rounded-lg">
                          {item.posCount} POs
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-slate-900">
                          ₹{L2(item.poVal)}L
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-emerald-700">
                          ₹{L2(item.grnVal)}L
                        </td>
                        <td className="py-3 px-4 text-right font-bold text-rose-700">
                          {item.gapVal > 0 ? `₹${L2(item.gapVal)}L` : "₹0.00L"}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`inline-flex px-2.5 py-1 rounded-full text-xs font-bold border ${getFillRatePill(
                              item.frVal
                            )}`}
                          >
                            {item.frVal.toFixed(1)}%
                          </span>
                        </td>

                        {/* City Unfulfilled Impact SKUs Popup Trigger */}
                        <td className="py-3 px-4 max-w-sm">
                          {item.skusList && item.skusList.length > 0 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setUnfulfilledPopup({
                                  title: `Location Impacted SKUs`,
                                  subtitle: `All gap SKUs for ${item.city} on ${ymdToDate(item.date)}`,
                                  city: item.city,
                                  region: item.region,
                                  depo: item.depo,
                                  date: ymdToDate(item.date),
                                  poVal: item.poVal,
                                  grnVal: item.grnVal,
                                  gapVal: item.gapVal,
                                  frVal: item.frVal,
                                  skus: item.skusList,
                                })
                              }
                              className="group/btn flex items-center gap-2 text-left px-3 py-1.5 rounded-xl border border-purple-200 bg-purple-50/60 hover:bg-purple-100/90 text-purple-900 transition-all shadow-2xs hover:shadow-xs active:scale-[0.99] max-w-full cursor-pointer"
                            >
                              <span className="truncate text-xs font-semibold max-w-[260px]">
                                {item.topGapSkusText}
                              </span>
                              <span className="shrink-0 px-1.5 py-0.5 rounded-md bg-purple-600 text-white font-bold text-[10px]">
                                {item.skusList.length} SKUs 🔍
                              </span>
                            </button>
                          ) : (
                            <span className="text-emerald-600 font-semibold text-xs">
                              ✓ 100% Fulfilled
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            )}
          </div>

          {/* Location Pagination Controls */}
          <div className="p-4 border-t border-slate-100 flex items-center justify-between">
            <div className="text-xs text-slate-500 font-semibold">
              Showing {(locPage - 1) * pageSize + 1}–
              {Math.min(
                locPage * pageSize,
                locationViewMode === "by-po"
                  ? processedLocByPo.length
                  : processedLocByCity.length
              )}{" "}
              of{" "}
              {locationViewMode === "by-po"
                ? processedLocByPo.length
                : processedLocByCity.length}{" "}
              entries
            </div>

            <div className="flex items-center gap-2">
              <button
                disabled={locPage <= 1}
                onClick={() => setLocPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
              >
                ← Prev
              </button>
              <span className="text-xs font-bold text-slate-700">
                Page {locPage} of{" "}
                {Math.ceil(
                  (locationViewMode === "by-po"
                    ? processedLocByPo.length
                    : processedLocByCity.length) / pageSize
                ) || 1}
              </span>
              <button
                disabled={
                  locPage >=
                  Math.ceil(
                    (locationViewMode === "by-po"
                      ? processedLocByPo.length
                      : processedLocByCity.length) / pageSize
                  )
                }
                onClick={() => setLocPage((p) => p + 1)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold disabled:opacity-40 hover:bg-slate-50 cursor-pointer"
              >
                Next →
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Unfulfilled Items Modal (Popup Mode) ── */}
      {unfulfilledPopup && (
        <UnfulfilledItemsModal
          data={unfulfilledPopup}
          onClose={() => setUnfulfilledPopup(null)}
          onOpenSkuLightbox={(sku) => setSkuPopup(sku)}
        />
      )}

      {/* ── Lightbox Single SKU popup ── */}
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