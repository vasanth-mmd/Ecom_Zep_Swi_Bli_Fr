"use client";
import { fillRatePct } from "@/lib/fr-formula";
import { fmtIN } from "@/lib/format";
import { loadDataset } from "@/lib/use-dataset";
import { facetOptions } from "@/lib/filter-cascade";

import { useEffect, useMemo, useState, useRef, useDeferredValue } from "react";
import UploadButton from "../upload-button";
import SyncStatus from "../sync-status";
import { matchSkuIcon } from "@/lib/sku-icon";
import { mmdGroup, lookupMmd } from "@/lib/mmd-mapping";
import SkuImagePopup, { SkuStat } from "../sku-image-popup";
import { lookupDepoByCity } from "@/lib/depo-mapping";
import { getTodayYmd, shiftYmd } from "@/lib/date-range";

/* Row shape from /api/data:
   [month, trade, region, city, category, status, sku,
    poQty, poVal, grnQty, grnVal, dateYYYYMMDD, poId, expiryYYYYMMDD] */

type Data = { meta: any; dims: Record<string, string[]>; rows: number[][] };

// Helper formatters
const L = (n: number, d = 1) =>
  fmtIN((n || 0), 0, d);
const L2 = (n: number) =>
  fmtIN((n || 0), 2, 2);
const LVal = (n: number) =>
  `₹${fmtIN((n || 0), 2, 2)} L`;

const ymdToDateStr = (n: number) => {
  const s = String(n);
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : "—";
};

const ymdToDisplayDate = (n: number): { dateStr: string; dayName: string; shortDate: string } => {
  const s = String(n);
  if (s.length !== 8) return { dateStr: "—", dayName: "", shortDate: "—" };
  const y = +s.slice(0, 4);
  const m = +s.slice(4, 6) - 1;
  const d = +s.slice(6, 8);
  const dt = new Date(Date.UTC(y, m, d));
  const dayName = dt.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  const monName = dt.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return {
    dateStr: `${d.toString().padStart(2, "0")} ${monName} ${y}`,
    shortDate: `${d.toString().padStart(2, "0")} ${monName}`,
    dayName,
  };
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

const dateToYmd = (s: string) => (s ? +s.replaceAll("-", "") : 0);

function getFillRatePill(fr: number) {
  if (fr >= 95) return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20";
  if (fr >= 80) return "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/20";
  if (fr >= 50) return "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20";
  if (fr > 0) return "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/20";
  return "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/20 font-bold";
}

function getExpiryStatus(daysLeft: number | null) {
  if (daysLeft === null)
    return { label: "No Expiry", cls: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border-slate-200 dark:border-slate-700" };
  if (daysLeft <= -2)
    return { label: `Expired (${Math.abs(daysLeft)}d ago)`, cls: "bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/30 font-bold" };
  if (daysLeft === -1)
    return { label: "D-1 Grace", cls: "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30 font-bold animate-pulse" };
  if (daysLeft === 0)
    return { label: "Expires Today", cls: "bg-rose-500/20 text-rose-600 dark:text-rose-400 border-rose-500/40 font-bold animate-pulse" };
  if (daysLeft <= 2)
    return { label: `${daysLeft}d left (Critical)`, cls: "bg-orange-500/15 text-orange-600 dark:text-orange-400 border-orange-500/30 font-bold" };
  if (daysLeft <= 5)
    return { label: `${daysLeft}d left`, cls: "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/20" };
  return { label: `${daysLeft}d left`, cls: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20" };
}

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

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        onClose();
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [open, onClose]);

  return (
    <div className={`relative inline-block text-left ${open ? "z-50" : "z-10"}`} ref={dropdownRef}>
      <button
        type="button"
        onClick={onToggle}
        className={`flex items-center justify-between gap-2 px-3 py-1.5 text-xs font-semibold rounded-xl border transition min-w-[130px] shadow-xs cursor-pointer ${
          isFiltered
            ? "border-indigo-500 bg-indigo-50 text-indigo-900 dark:bg-indigo-950/60 dark:text-indigo-200 dark:border-indigo-500"
            : "border-slate-200 dark:border-white/10 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-white/20"
        }`}
      >
        <span className="truncate flex items-center gap-1.5">
          <span className="text-slate-400 dark:text-slate-500 font-normal">{label}:</span>
          <span className="truncate max-w-[110px]">{buttonLabel}</span>
        </span>
        <svg
          className={`w-3.5 h-3.5 shrink-0 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`}
          viewBox="0 0 20 20"
          fill="currentColor"
        >
          <path
            fillRule="evenodd"
            d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {open && (
        <div className="absolute left-0 mt-1 w-64 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-2 z-50 text-xs text-slate-800 dark:text-slate-200 animate-in fade-in zoom-in-95 duration-100">
          <div className="px-3 pb-2 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
            <span className="font-bold text-slate-900 dark:text-white uppercase tracking-wider text-[10px]">
              {label} ({options.length})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={selectAll}
                className="text-[10px] text-indigo-600 dark:text-indigo-400 hover:underline font-semibold"
              >
                All
              </button>
              <span className="text-slate-300 dark:text-slate-700">•</span>
              <button
                type="button"
                onClick={clearAll}
                className="text-[10px] text-rose-600 dark:text-rose-400 hover:underline font-semibold"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="p-2">
            <input
              type="text"
              placeholder={`Search ${label}...`}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="w-full px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              autoFocus
            />
          </div>

          <div className="max-h-52 overflow-y-auto px-1 py-1 space-y-0.5">
            {filteredOptions.length === 0 ? (
              <div className="py-3 text-center text-slate-400 text-[11px]">No matches found</div>
            ) : (
              filteredOptions.map((opt) => {
                const checked = selSet.has(opt.key);
                return (
                  <label
                    key={opt.key}
                    className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg cursor-pointer transition select-none ${
                      checked
                        ? "bg-indigo-50 dark:bg-indigo-950/50 text-indigo-900 dark:text-indigo-200 font-semibold"
                        : "hover:bg-slate-50 dark:hover:bg-slate-800/60 text-slate-700 dark:text-slate-300"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleItem(opt.key)}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 h-3.5 w-3.5"
                    />
                    <span className="truncate flex-1">{opt.label}</span>
                  </label>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function DailyPoRaisingDashboard() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Active view tab
  const [activeTab, setActiveTab] = useState<"timeline" | "categories" | "cities" | "master-table">("timeline");

  // Date controls
  const [preset, setPreset] = useState<string>("yesterday"); // default to yesterday as requested!
  const [singleDate, setSingleDate] = useState<number>(0);
  const [dateFrom, setDateFrom] = useState<string>("");
  const [dateTo, setDateTo] = useState<string>("");

  // Filters
  const [selectedTrades, setSelectedTrades] = useState<string[]>([]);
  const [selectedCities, setSelectedCities] = useState<string[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [selectedUrgencies, setSelectedUrgencies] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  // Heavy recomputes read the deferred copy so typing stays responsive.
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Table Controls
  const [tableLayout, setTableLayout] = useState<"flat" | "grouped-po" | "grouped-date">("flat");
  const [expandedPOs, setExpandedPOs] = useState<Record<string, boolean>>({});
  const [expandedDates, setExpandedDates] = useState<Record<number, boolean>>({});
  const [pageSize, setPageSize] = useState<number>(25);
  const [page, setPage] = useState<number>(1);
  const [sortBy, setSortBy] = useState<string>("date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  // Dropdown open states
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);

  // SKU Lightbox state
  const [popupSku, setPopupSku] = useState<{ icon: string | null; name: string; stats: SkuStat[] } | null>(null);

  // Copy feedback
  const [copiedPo, setCopiedPo] = useState<string | null>(null);
  const [copiedBriefing, setCopiedBriefing] = useState(false);

  // Fetch Dataset
  useEffect(() => {
    setLoading(true);
    loadDataset()
      .then((d: Data) => {
        setData(d);
        setLoading(false);
      })
      .catch((err) => {
        setError(err.message || "Error loading data");
        setLoading(false);
      });
  }, []);

  // Compute dataset dates & reference dates
  const {
    todayYmdVal,
    yesterdayYmdVal,
    dayBeforeYesterdayYmdVal,
    latestDatasetYmd,
    effectiveTodayYmd,
    effectiveYesterdayYmd,
    allUniqueDatesWithStats,
  } = useMemo(() => {
    const today = getTodayYmd();
    const yesterday = shiftYmd(today, -1);
    const dayBefore = shiftYmd(today, -2);

    if (!data || !data.rows || data.rows.length === 0) {
      return {
        todayYmdVal: today,
        yesterdayYmdVal: yesterday,
        dayBeforeYesterdayYmdVal: dayBefore,
        latestDatasetYmd: today,
        effectiveTodayYmd: today,
        effectiveYesterdayYmd: yesterday,
        allUniqueDatesWithStats: [],
      };
    }

    const dateMap = new Map<number, { poCount: Set<number>; rowCount: number; poVal: number; grnVal: number; poQty: number; grnQty: number }>();

    for (const r of data.rows) {
      const dt = r[11];
      if (dt > 0) {
        if (!dateMap.has(dt)) {
          dateMap.set(dt, { poCount: new Set(), rowCount: 0, poVal: 0, grnVal: 0, poQty: 0, grnQty: 0 });
        }
        const entry = dateMap.get(dt)!;
        entry.poCount.add(r[12]);
        entry.rowCount++;
        entry.poVal += r[8] || 0;
        entry.grnVal += r[10] || 0;
        entry.poQty += r[7] || 0;
        entry.grnQty += r[9] || 0;
      }
    }

    const sortedDates = Array.from(dateMap.keys()).sort((a, b) => b - a);
    const maxDatasetDate = sortedDates[0] || today;

    // If real today/yesterday are present in dataset, use them. Otherwise fallback to dataset max date & its yesterday
    const effToday = dateMap.has(today) ? today : maxDatasetDate;
    const effYesterday = shiftYmd(effToday, -1);
    const effDayBefore = shiftYmd(effToday, -2);

    const stats = sortedDates.map((dt) => {
      const entry = dateMap.get(dt)!;
      const fr = fillRatePct(entry.grnQty, entry.poQty); // FR % = GRN qty / PO qty
      const { dateStr, dayName, shortDate } = ymdToDisplayDate(dt);
      return {
        ymd: dt,
        dateStr,
        shortDate,
        dayName,
        uniquePOs: entry.poCount.size,
        lineCount: entry.rowCount,
        poVal: entry.poVal,
        grnVal: entry.grnVal,
        fr,
      };
    });

    return {
      todayYmdVal: today,
      yesterdayYmdVal: yesterday,
      dayBeforeYesterdayYmdVal: dayBefore,
      latestDatasetYmd: maxDatasetDate,
      effectiveTodayYmd: effToday,
      effectiveYesterdayYmd: effYesterday,
      allUniqueDatesWithStats: stats,
    };
  }, [data]);

  // Set default single date once data is loaded
  useEffect(() => {
    if (effectiveYesterdayYmd && singleDate === 0) {
      setSingleDate(effectiveYesterdayYmd);
    }
  }, [effectiveYesterdayYmd, singleDate]);

  // Date and expiry-urgency part of the filters (used by the rows and the filter lists)
  const dateUrgencyFilter = useMemo(() => {
    const urgencySet = selectedUrgencies.length > 0 ? new Set(selectedUrgencies) : null;

    // Date bounds
    let targetYmd = 0;
    let fromYmd = 0;
    let toYmd = 0;

    if (preset === "yesterday" || preset === "today" || preset === "day-before" || preset === "single") {
      targetYmd = singleDate;
    } else if (preset === "all") {
      // no date restriction
    } else {
      fromYmd = dateToYmd(dateFrom);
      toYmd = dateToYmd(dateTo);
    }

    return (r: number[]) => {
      const rowDate = r[11];

      // Date check
      if (targetYmd > 0 && rowDate !== targetYmd) return false;
      if (fromYmd > 0 && rowDate < fromYmd) return false;
      if (toYmd > 0 && rowDate > toYmd) return false;

      // Urgency filter
      if (urgencySet) {
        const expiryYmd = r[13];
        const daysLeft = expiryYmd > 0 ? diffDays(effectiveTodayYmd, expiryYmd) : null;
        let urgency = "nodate";
        if (daysLeft !== null) {
          if (daysLeft <= -2) urgency = "expired";
          else if (daysLeft === 0 || daysLeft === -1) urgency = "today";
          else if (daysLeft <= 2) urgency = "2d";
          else if (daysLeft <= 5) urgency = "5d";
          else urgency = "safe";
        }
        if (!urgencySet.has(urgency)) return false;
      }
      return true;
    };
  }, [preset, singleDate, dateFrom, dateTo, selectedUrgencies, effectiveTodayYmd]);

  // Filter options lists, connected: each list holds only the values left by the other filters
  const filterOptions = useMemo(() => {
    if (!data || !data.dims) {
      return { trades: [], cities: [], categories: [], statuses: [], urgencies: [] };
    }
    // Selections hold dataset indexes; the connected lists work on names
    const names = (list: string[] | undefined, picked: string[]) =>
      picked.map((i) => (list || [])[Number(i)]).filter((n): n is string => n !== undefined);
    const facets = facetOptions(
      data,
      {
        trade: names(data.dims.trade, selectedTrades),
        city: names(data.dims.city, selectedCities),
        category: names(data.dims.category, selectedCategories),
        status: names(data.dims.status, selectedStatuses),
      },
      dateUrgencyFilter
    );
    const left = (list: string[] | undefined, available: string[]) => {
      const ok = new Set(available);
      return (o: { key: string }) => ok.has((list || [])[Number(o.key)]);
    };

    const trades = (data.dims.trade || []).map((t, idx) => ({ key: String(idx), label: t }));
    const cities = (data.dims.city || []).map((c, idx) => {
      const depoInfo = lookupDepoByCity(c);
      const label = depoInfo ? `${c} (${depoInfo.depo})` : c;
      return { key: String(idx), label };
    });
    const categories = (data.dims.category || []).map((c, idx) => ({ key: String(idx), label: c }));
    const statuses = (data.dims.status || []).map((s, idx) => ({ key: String(idx), label: s }));
    const tradesLeft = trades.filter(left(data.dims.trade, facets.trade));
    const citiesLeft = cities.filter(left(data.dims.city, facets.city));
    const categoriesLeft = categories.filter(left(data.dims.category, facets.category));
    const statusesLeft = statuses.filter(left(data.dims.status, facets.status));

    const urgencies = [
      { key: "expired", label: "Expired" },
      { key: "today", label: "Expires Today" },
      { key: "2d", label: "≤ 2 Days Left" },
      { key: "5d", label: "≤ 5 Days Left" },
      { key: "safe", label: "Safe (> 5 Days)" },
      { key: "nodate", label: "No Expiry Date" },
    ];

    return {
      trades: tradesLeft,
      cities: citiesLeft,
      categories: categoriesLeft,
      statuses: statusesLeft,
      urgencies,
    };
  }, [data, selectedTrades, selectedCities, selectedCategories, selectedStatuses, dateUrgencyFilter]);

  // Handle Preset Changes
  const applyPreset = (p: string) => {
    setPreset(p);
    setPage(1);

    if (p === "yesterday") {
      setSingleDate(effectiveYesterdayYmd);
      setDateFrom("");
      setDateTo("");
    } else if (p === "today") {
      setSingleDate(effectiveTodayYmd);
      setDateFrom("");
      setDateTo("");
    } else if (p === "day-before") {
      setSingleDate(shiftYmd(effectiveTodayYmd, -2));
      setDateFrom("");
      setDateTo("");
    } else if (p === "7d") {
      const from = shiftYmd(effectiveTodayYmd, -6);
      setDateFrom(ymdToDateStr(from));
      setDateTo(ymdToDateStr(effectiveTodayYmd));
    } else if (p === "14d") {
      const from = shiftYmd(effectiveTodayYmd, -13);
      setDateFrom(ymdToDateStr(from));
      setDateTo(ymdToDateStr(effectiveTodayYmd));
    } else if (p === "30d") {
      const from = shiftYmd(effectiveTodayYmd, -29);
      setDateFrom(ymdToDateStr(from));
      setDateTo(ymdToDateStr(effectiveTodayYmd));
    } else if (p === "mtd") {
      const y = Math.floor(effectiveTodayYmd / 10000);
      const m = Math.floor((effectiveTodayYmd % 10000) / 100);
      const from = y * 10000 + m * 100 + 1;
      setDateFrom(ymdToDateStr(from));
      setDateTo(ymdToDateStr(effectiveTodayYmd));
    } else if (p === "all") {
      setDateFrom("");
      setDateTo("");
    }
  };

  // Filtered Rows computation
  const filteredRows = useMemo(() => {
    if (!data || !data.rows) return [];

    const tradeSet = selectedTrades.length > 0 ? new Set(selectedTrades.map(Number)) : null;
    const citySet = selectedCities.length > 0 ? new Set(selectedCities.map(Number)) : null;
    const catSet = selectedCategories.length > 0 ? new Set(selectedCategories.map(Number)) : null;
    const statusSet = selectedStatuses.length > 0 ? new Set(selectedStatuses.map(Number)) : null;
    const qLower = deferredSearchQuery.trim().toLowerCase();

    return data.rows.filter((r) => {
      // Date and urgency
      if (!dateUrgencyFilter(r)) return false;

      // Multi-select filters
      if (tradeSet && !tradeSet.has(r[1])) return false;
      if (citySet && !citySet.has(r[3])) return false;
      if (catSet && !catSet.has(r[4])) return false;
      if (statusSet && !statusSet.has(r[5])) return false;

      // Search query (matches PO number, SKU name, City, Depo, Category)
      if (qLower) {
        const poNum = data.dims.po ? data.dims.po[r[12]] || "" : "";
        const skuName = data.dims.sku ? data.dims.sku[r[6]] || "" : "";
        const cityName = data.dims.city ? data.dims.city[r[3]] || "" : "";
        const catName = data.dims.category ? data.dims.category[r[4]] || "" : "";
        const depoInfo = lookupDepoByCity(cityName);
        const depoName = depoInfo ? depoInfo.depo : "";

        const match =
          poNum.toLowerCase().includes(qLower) ||
          skuName.toLowerCase().includes(qLower) ||
          cityName.toLowerCase().includes(qLower) ||
          depoName.toLowerCase().includes(qLower) ||
          catName.toLowerCase().includes(qLower);

        if (!match) return false;
      }

      return true;
    });
  }, [
    data,
    preset,
    singleDate,
    dateFrom,
    dateTo,
    selectedTrades,
    selectedCities,
    selectedCategories,
    selectedStatuses,
    selectedUrgencies,
    deferredSearchQuery,
    effectiveTodayYmd,
    dateUrgencyFilter,
  ]);

  // Yesterday Specific Intelligence (Independent of general filter so spotlight is always available)
  const yesterdayIntel = useMemo(() => {
    if (!data || !data.rows || effectiveYesterdayYmd === 0) return null;

    const yRows = data.rows.filter((r) => r[11] === effectiveYesterdayYmd);
    const dayBeforeYmd = shiftYmd(effectiveYesterdayYmd, -1);
    const prevRows = data.rows.filter((r) => r[11] === dayBeforeYmd);

    const poSet = new Set<number>();
    let poVal = 0;
    let grnVal = 0;
    let poQty = 0;
    let grnQty = 0;

    const catMap = new Map<string, { val: number; qty: number; count: number }>();
    const cityMap = new Map<string, { val: number; qty: number; count: number }>();
    const skuMap = new Map<string, { val: number; qty: number; mmdCode: string; name: string }>();

    for (const r of yRows) {
      poSet.add(r[12]);
      const v = r[8] || 0;
      const gv = r[10] || 0;
      const q = r[7] || 0;
      const gq = r[9] || 0;

      poVal += v;
      grnVal += gv;
      poQty += q;
      grnQty += gq;

      const catName = data.dims.category ? data.dims.category[r[4]] || "General" : "General";
      const cityName = data.dims.city ? data.dims.city[r[3]] || "Unknown" : "Unknown";
      const skuRaw = data.dims.sku ? data.dims.sku[r[6]] || "SKU" : "SKU";
      const mmd = mmdGroup(skuRaw);

      // Category
      if (!catMap.has(catName)) catMap.set(catName, { val: 0, qty: 0, count: 0 });
      const cEntry = catMap.get(catName)!;
      cEntry.val += v;
      cEntry.qty += q;
      cEntry.count++;

      // City
      if (!cityMap.has(cityName)) cityMap.set(cityName, { val: 0, qty: 0, count: 0 });
      const ctEntry = cityMap.get(cityName)!;
      ctEntry.val += v;
      ctEntry.qty += q;
      ctEntry.count++;

      // SKU
      if (!skuMap.has(skuRaw)) skuMap.set(skuRaw, { val: 0, qty: 0, mmdCode: mmd.code, name: mmd.name });
      const sEntry = skuMap.get(skuRaw)!;
      sEntry.val += v;
      sEntry.qty += q;
    }

    // Previous day comparison
    const prevPoSet = new Set<number>();
    let prevPoVal = 0;
    for (const r of prevRows) {
      prevPoSet.add(r[12]);
      prevPoVal += r[8] || 0;
    }

    const valDiff = poVal - prevPoVal;
    const valGrowthPct = prevPoVal > 0 ? (valDiff / prevPoVal) * 100 : 0;
    const poCountDiff = poSet.size - prevPoSet.size;

    const fr = fillRatePct(grnQty, poQty);
    const gapVal = Math.max(0, poVal - grnVal);

    const topCategories = Array.from(catMap.entries())
      .map(([name, d]) => ({ name, ...d }))
      .sort((a, b) => b.val - a.val)
      .slice(0, 4);

    const topCities = Array.from(cityMap.entries())
      .map(([name, d]) => ({ name, ...d }))
      .sort((a, b) => b.val - a.val)
      .slice(0, 4);

    const topSkus = Array.from(skuMap.entries())
      .map(([raw, d]) => ({ raw, ...d }))
      .sort((a, b) => b.val - a.val)
      .slice(0, 5);

    const { dateStr, dayName } = ymdToDisplayDate(effectiveYesterdayYmd);

    return {
      ymd: effectiveYesterdayYmd,
      dateStr,
      dayName,
      poCount: poSet.size,
      lineItemsCount: yRows.length,
      poVal,
      grnVal,
      gapVal,
      poQty,
      grnQty,
      fr,
      prevPoVal,
      prevPoCount: prevPoSet.size,
      valDiff,
      valGrowthPct,
      poCountDiff,
      topCategories,
      topCities,
      topSkus,
    };
  }, [data, effectiveYesterdayYmd]);

  // Today Specific Intelligence
  const todayIntel = useMemo(() => {
    if (!data || !data.rows || effectiveTodayYmd === 0) return null;

    const tRows = data.rows.filter((r) => r[11] === effectiveTodayYmd);
    const poSet = new Set<number>();
    let poVal = 0;
    let grnVal = 0;
    let poQty = 0;
    let grnQty = 0;

    for (const r of tRows) {
      poSet.add(r[12]);
      poVal += r[8] || 0;
      grnVal += r[10] || 0;
      poQty += r[7] || 0;
      grnQty += r[9] || 0;
    }

    const { dateStr, dayName } = ymdToDisplayDate(effectiveTodayYmd);
    const fr = fillRatePct(grnQty, poQty);

    return {
      ymd: effectiveTodayYmd,
      dateStr,
      dayName,
      poCount: poSet.size,
      lineItemsCount: tRows.length,
      poVal,
      grnVal,
      poQty,
      fr,
    };
  }, [data, effectiveTodayYmd]);

  // KPI Metrics on Filtered Rows
  const kpiMetrics = useMemo(() => {
    if (!data || filteredRows.length === 0) {
      return {
        uniquePOs: 0,
        totalLineItems: 0,
        totalPoVal: 0,
        totalGrnVal: 0,
        totalPoQty: 0,
        totalGrnQty: 0,
        overallFR: 0,
        totalGapVal: 0,
        zeroSupplyCount: 0,
        zeroSupplyVal: 0,
        completedCount: 0,
        openCount: 0,
      };
    }

    const poSet = new Set<number>();
    let totalPoVal = 0;
    let totalGrnVal = 0;
    let totalPoQty = 0;
    let totalGrnQty = 0;
    let zeroSupplyCount = 0;
    let zeroSupplyVal = 0;
    let completedCount = 0;
    let openCount = 0;

    for (const r of filteredRows) {
      poSet.add(r[12]);
      const v = r[8] || 0;
      const gv = r[10] || 0;
      const q = r[7] || 0;
      const gq = r[9] || 0;

      totalPoVal += v;
      totalGrnVal += gv;
      totalPoQty += q;
      totalGrnQty += gq;

      if (gv === 0 && v > 0) {
        zeroSupplyCount++;
        zeroSupplyVal += v;
      }

      const statusName = data.dims.status ? (data.dims.status[r[5]] || "").toUpperCase() : "";
      if (statusName === "COMPLETED" || statusName === "FULLY SUPPLIED" || (q > 0 && gq >= q)) {
        completedCount++;
      } else {
        openCount++;
      }
    }

    const overallFR = fillRatePct(totalGrnQty, totalPoQty);
    const totalGapVal = Math.max(0, totalPoVal - totalGrnVal);

    return {
      uniquePOs: poSet.size,
      totalLineItems: filteredRows.length,
      totalPoVal,
      totalGrnVal,
      totalPoQty,
      totalGrnQty,
      overallFR,
      totalGapVal,
      zeroSupplyCount,
      zeroSupplyVal,
      completedCount,
      openCount,
    };
  }, [data, filteredRows]);

  // Grouped by Category Performance
  const categoryStats = useMemo(() => {
    if (!data || filteredRows.length === 0) return [];

    const map = new Map<
      string,
      {
        category: string;
        poSet: Set<number>;
        lineCount: number;
        poVal: number;
        grnVal: number;
        poQty: number;
        grnQty: number;
        cities: Set<string>;
        topSkuName: string;
        topSkuVal: number;
        skuMap: Map<string, number>;
      }
    >();

    for (const r of filteredRows) {
      const cat = data.dims.category ? data.dims.category[r[4]] || "General" : "General";
      const city = data.dims.city ? data.dims.city[r[3]] || "Unknown" : "Unknown";
      const sku = data.dims.sku ? data.dims.sku[r[6]] || "SKU" : "SKU";
      const v = r[8] || 0;
      const gv = r[10] || 0;
      const q = r[7] || 0;
      const gq = r[9] || 0;

      if (!map.has(cat)) {
        map.set(cat, {
          category: cat,
          poSet: new Set(),
          lineCount: 0,
          poVal: 0,
          grnVal: 0,
          poQty: 0,
          grnQty: 0,
          cities: new Set(),
          topSkuName: "",
          topSkuVal: 0,
          skuMap: new Map(),
        });
      }

      const entry = map.get(cat)!;
      entry.poSet.add(r[12]);
      entry.lineCount++;
      entry.poVal += v;
      entry.grnVal += gv;
      entry.poQty += q;
      entry.grnQty += gq;
      entry.cities.add(city);

      const curSkuVal = (entry.skuMap.get(sku) || 0) + v;
      entry.skuMap.set(sku, curSkuVal);
      if (curSkuVal > entry.topSkuVal) {
        entry.topSkuVal = curSkuVal;
        entry.topSkuName = sku;
      }
    }

    return Array.from(map.values())
      .map((c) => ({
        ...c,
        poCount: c.poSet.size,
        fr: fillRatePct(c.grnQty, c.poQty),
        gapVal: Math.max(0, c.poVal - c.grnVal),
      }))
      .sort((a, b) => b.poVal - a.poVal);
  }, [data, filteredRows]);

  // Grouped by City Performance
  const cityStats = useMemo(() => {
    if (!data || filteredRows.length === 0) return [];

    const map = new Map<
      string,
      {
        city: string;
        depo: string;
        region: string;
        poSet: Set<number>;
        lineCount: number;
        poVal: number;
        grnVal: number;
        poQty: number;
        grnQty: number;
      }
    >();

    for (const r of filteredRows) {
      const city = data.dims.city ? data.dims.city[r[3]] || "Unknown" : "Unknown";
      const region = data.dims.region ? data.dims.region[r[2]] || "—" : "—";
      const depoInfo = lookupDepoByCity(city);
      const depo = depoInfo ? depoInfo.depo : "—";

      const v = r[8] || 0;
      const gv = r[10] || 0;
      const q = r[7] || 0;
      const gq = r[9] || 0;

      if (!map.has(city)) {
        map.set(city, {
          city,
          depo,
          region,
          poSet: new Set(),
          lineCount: 0,
          poVal: 0,
          grnVal: 0,
          poQty: 0,
          grnQty: 0,
        });
      }

      const entry = map.get(city)!;
      entry.poSet.add(r[12]);
      entry.lineCount++;
      entry.poVal += v;
      entry.grnVal += gv;
      entry.poQty += q;
      entry.grnQty += gq;
    }

    return Array.from(map.values())
      .map((c) => ({
        ...c,
        poCount: c.poSet.size,
        fr: fillRatePct(c.grnQty, c.poQty),
        gapVal: Math.max(0, c.poVal - c.grnVal),
      }))
      .sort((a, b) => b.poVal - a.poVal);
  }, [data, filteredRows]);

  // Master Table Rows with enriched fields
  const enrichedRows = useMemo(() => {
    if (!data) return [];

    return filteredRows.map((r, index) => {
      const rowDate = r[11];
      const expiryYmd = r[13];
      const poNum = data.dims.po ? data.dims.po[r[12]] || `PO#${r[12]}` : `PO#${r[12]}`;
      const skuRaw = data.dims.sku ? data.dims.sku[r[6]] || "—" : "—";
      const mmd = mmdGroup(skuRaw);
      const cityName = data.dims.city ? data.dims.city[r[3]] || "—" : "—";
      const depoInfo = lookupDepoByCity(cityName);
      const tradeName = data.dims.trade ? data.dims.trade[r[1]] || "—" : "—";
      const catName = data.dims.category ? data.dims.category[r[4]] || "—" : "—";
      const statusName = data.dims.status ? data.dims.status[r[5]] || "—" : "—";

      const poQty = r[7] || 0;
      const poVal = r[8] || 0;
      const grnQty = r[9] || 0;
      const grnVal = r[10] || 0;
      const gapQty = Math.max(0, poQty - grnQty);
      const gapVal = Math.max(0, poVal - grnVal);
      const fr = fillRatePct(grnQty, poQty);

      const daysLeft = expiryYmd > 0 ? diffDays(effectiveTodayYmd, expiryYmd) : null;
      const expiryStatus = getExpiryStatus(daysLeft);

      const icon = matchSkuIcon(skuRaw);
      const dateDisplay = ymdToDisplayDate(rowDate);

      // Relative tag
      let relativeTag = "";
      if (rowDate === effectiveTodayYmd) relativeTag = "Today";
      else if (rowDate === effectiveYesterdayYmd) relativeTag = "Yesterday";
      else {
        const dDiff = diffDays(rowDate, effectiveTodayYmd);
        if (dDiff !== null && dDiff > 0) relativeTag = `${dDiff}d ago`;
      }

      return {
        id: index,
        rawRow: r,
        poNum,
        poId: r[12],
        dateYmd: rowDate,
        dateDisplay,
        relativeTag,
        expiryYmd,
        expiryStatus,
        daysLeft,
        tradeName,
        cityName,
        depoName: depoInfo ? depoInfo.depo : "—",
        catName,
        skuRaw,
        mmdCode: mmd.code,
        mmdName: mmd.name,
        icon,
        poQty,
        poVal,
        grnQty,
        grnVal,
        gapQty,
        gapVal,
        fr,
        statusName,
      };
    });
  }, [data, filteredRows, effectiveTodayYmd, effectiveYesterdayYmd]);

  // Sorted Rows
  const sortedRows = useMemo(() => {
    return [...enrichedRows].sort((a, b) => {
      let vA: any = a.dateYmd;
      let vB: any = b.dateYmd;

      if (sortBy === "date") {
        vA = a.dateYmd;
        vB = b.dateYmd;
      } else if (sortBy === "poVal") {
        vA = a.poVal;
        vB = b.poVal;
      } else if (sortBy === "poQty") {
        vA = a.poQty;
        vB = b.poQty;
      } else if (sortBy === "fr") {
        vA = a.fr;
        vB = b.fr;
      } else if (sortBy === "gapVal") {
        vA = a.gapVal;
        vB = b.gapVal;
      } else if (sortBy === "poNum") {
        vA = a.poNum;
        vB = b.poNum;
      } else if (sortBy === "city") {
        vA = a.cityName;
        vB = b.cityName;
      } else if (sortBy === "sku") {
        vA = a.skuRaw;
        vB = b.skuRaw;
      }

      if (vA < vB) return sortDir === "asc" ? -1 : 1;
      if (vA > vB) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
  }, [enrichedRows, sortBy, sortDir]);

  // Grouped by PO Number structure
  const groupedByPO = useMemo(() => {
    const map = new Map<
      string,
      {
        poNum: string;
        dateYmd: number;
        dateDisplay: { dateStr: string; dayName: string; shortDate: string };
        relativeTag: string;
        tradeName: string;
        cityName: string;
        depoName: string;
        expiryYmd: number;
        expiryStatus: { label: string; cls: string };
        totalPoVal: number;
        totalGrnVal: number;
        totalPoQty: number;
        totalGrnQty: number;
        totalGapVal: number;
        fr: number;
        items: typeof enrichedRows;
      }
    >();

    for (const item of sortedRows) {
      if (!map.has(item.poNum)) {
        map.set(item.poNum, {
          poNum: item.poNum,
          dateYmd: item.dateYmd,
          dateDisplay: item.dateDisplay,
          relativeTag: item.relativeTag,
          tradeName: item.tradeName,
          cityName: item.cityName,
          depoName: item.depoName,
          expiryYmd: item.expiryYmd,
          expiryStatus: item.expiryStatus,
          totalPoVal: 0,
          totalGrnVal: 0,
          totalPoQty: 0,
          totalGrnQty: 0,
          totalGapVal: 0,
          fr: 0,
          items: [],
        });
      }

      const poGroup = map.get(item.poNum)!;
      poGroup.totalPoVal += item.poVal;
      poGroup.totalGrnVal += item.grnVal;
      poGroup.totalPoQty += item.poQty;
      poGroup.totalGrnQty += item.grnQty;
      poGroup.totalGapVal += item.gapVal;
      poGroup.items.push(item);
    }

    return Array.from(map.values()).map((p) => ({
      ...p,
      fr: fillRatePct(p.totalGrnQty, p.totalPoQty),
    }));
  }, [sortedRows]);

  // Paginated flat rows
  const paginatedRows = useMemo(() => {
    if (pageSize <= 0) return sortedRows;
    const start = (page - 1) * pageSize;
    return sortedRows.slice(start, start + pageSize);
  }, [sortedRows, page, pageSize]);

  const totalPages = pageSize > 0 ? Math.ceil(sortedRows.length / pageSize) : 1;

  // Sorting handler
  const handleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(col);
      setSortDir("desc");
    }
  };

  // Copy PO to clipboard
  const copyPoNumber = (po: string) => {
    navigator.clipboard.writeText(po);
    setCopiedPo(po);
    setTimeout(() => setCopiedPo(null), 2000);
  };

  // Copy Daily PO Raising Briefing Text (WhatsApp / Email format)
  const copyDailyBriefing = () => {
    if (!data) return;

    const y = yesterdayIntel;
    const k = kpiMetrics;

    let text = `📦 *MILKY MIST - DAILY PO RAISING INTELLIGENCE REPORT*\n`;
    text += `📅 *Date:* ${singleDate > 0 ? ymdToDisplayDate(singleDate).dateStr : "Selected Period"}\n`;
    text += `━━━━━━━━━━━━━━━━━━━━━\n\n`;

    if (y) {
      text += `⏮️ *YESTERDAY'S PO RAISING SUMMARY (${y.dateStr})*\n`;
      text += `• Total POs Raised: *${L(y.poCount)} POs* (${L(y.lineItemsCount)} SKU lines)\n`;
      text += `• Total PO Value: *₹${L2(y.poVal)} Lakhs*\n`;
      text += `• Total Ordered Qty: *${L(y.poQty)} units*\n`;
      text += `• Supplied (GRN): *₹${L2(y.grnVal)} Lakhs* (Fill Rate: *${y.fr.toFixed(1)}%*)\n`;
      text += `• Pending Supply Gap: *₹${L2(y.gapVal)} Lakhs*\n`;
      text += `• DoD Trend vs Prev Day: *${y.valGrowthPct >= 0 ? "+" : ""}${y.valGrowthPct.toFixed(1)}%*\n\n`;

      text += `🏆 *Top Categories Raised Yesterday:*\n`;
      y.topCategories.forEach((c, idx) => {
        text += `  ${idx + 1}. ${c.name}: ₹${L2(c.val)}L (${L(c.qty)} units)\n`;
      });
      text += `\n`;

      text += `🏙️ *Top Cities Raised Yesterday:*\n`;
      y.topCities.forEach((c, idx) => {
        text += `  ${idx + 1}. ${c.name}: ₹${L2(c.val)}L\n`;
      });
      text += `\n`;
    }

    text += `📊 *FILTERED VIEW METRICS*\n`;
    text += `• Total POs: *${L(k.uniquePOs)}*\n`;
    text += `• Total Value: *₹${L2(k.totalPoVal)} Lakhs*\n`;
    text += `• Overall Fill Rate: *${k.overallFR.toFixed(1)}%*\n`;
    text += `• Zero-Supply POs Alert: *${L(k.zeroSupplyCount)} lines (₹${L2(k.zeroSupplyVal)}L)*\n`;
    text += `\nGenerated from Trade FR Dashboard`;

    navigator.clipboard.writeText(text);
    setCopiedBriefing(true);
    setTimeout(() => setCopiedBriefing(false), 2500);
  };

  // Export to Excel
  const exportToExcel = async (mode: "filtered" | "yesterday") => {
    // Loaded on demand: xlsx is large and only needed when exporting.
    const XLSX = await import("xlsx");
    if (!data) return;

    let exportData = sortedRows;
    let filenameSuffix = "filtered";

    if (mode === "yesterday" && effectiveYesterdayYmd > 0) {
      exportData = enrichedRows.filter((r) => r.dateYmd === effectiveYesterdayYmd);
      filenameSuffix = `yesterday_${effectiveYesterdayYmd}`;
    }

    const excelRows = exportData.map((r) => ({
      "PO Number": r.poNum,
      "PO Raising Date": r.dateDisplay.dateStr,
      "Day of Week": r.dateDisplay.dayName,
      Trade: r.tradeName,
      City: r.cityName,
      Depo: r.depoName,
      Category: r.catName,
      "MMD Code": r.mmdCode,
      "SKU Name": r.skuRaw,
      "PO Qty": r.poQty,
      "PO Value (₹ Lakhs)": Number(r.poVal.toFixed(4)),
      "GRN Qty": r.grnQty,
      "GRN Value (₹ Lakhs)": Number(r.grnVal.toFixed(4)),
      "Gap Qty": r.gapQty,
      "Gap Value (₹ Lakhs)": Number(r.gapVal.toFixed(4)),
      "Fill Rate %": Number(r.fr.toFixed(2)),
      Status: r.statusName,
      "PO Expiry Date": r.expiryYmd > 0 ? ymdToDateStr(r.expiryYmd) : "—",
      "Expiry Status": r.expiryStatus.label,
    }));

    const worksheet = XLSX.utils.json_to_sheet(excelRows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Daily PO Raising");
    XLSX.writeFile(workbook, `Daily_PO_Raising_${filenameSuffix}.xlsx`);
  };

  // Open SKU popup
  const openSkuLightbox = (row: (typeof enrichedRows)[0]) => {
    setPopupSku({
      icon: row.icon,
      name: row.skuRaw,
      stats: [
        { label: "PO NUMBER", value: row.poNum },
        { label: "RAISING DATE", value: row.dateDisplay.dateStr },
        { label: "CITY / DEPO", value: `${row.cityName} (${row.depoName})` },
        { label: "CATEGORY", value: row.catName },
        { label: "PO QTY / VAL", value: `${L(row.poQty)} / ₹${L2(row.poVal)}L` },
        { label: "GRN QTY / VAL", value: `${L(row.grnQty)} / ₹${L2(row.grnVal)}L` },
        {
          label: "FILL RATE",
          value: `${row.fr.toFixed(1)}%`,
          cls: row.fr >= 90 ? "text-emerald-600 font-bold" : "text-rose-600 font-bold",
        },
        { label: "STATUS", value: row.statusName },
      ],
    });
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[70vh] gap-4">
        <div className="w-12 h-12 rounded-full border-4 border-indigo-500 border-t-transparent animate-spin" />
        <div className="text-sm font-semibold text-slate-600 dark:text-slate-300 animate-pulse">
          Loading Daily PO Raising Intelligence...
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="p-8 text-center">
        <div className="inline-block p-6 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300 max-w-md">
          <div className="text-2xl mb-2">⚠️</div>
          <div className="font-bold text-base mb-1">Failed to load PO Raising Data</div>
          <div className="text-xs text-rose-600/80 dark:text-rose-400 mb-4">{error}</div>
          <button
            onClick={() => window.location.reload()}
            className="px-4 py-2 bg-rose-600 text-white rounded-xl text-xs font-semibold hover:bg-rose-700"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const isYesterdayActive = preset === "yesterday" || singleDate === effectiveYesterdayYmd;
  const isTodayActive = preset === "today" || singleDate === effectiveTodayYmd;

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-[1600px] mx-auto">
      {/* ── TOP HEADER BAR ── */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 bg-white/80 dark:bg-slate-900/80 backdrop-blur-md p-4 md:p-5 rounded-2xl border border-slate-200/80 dark:border-white/10 shadow-sm">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="w-8 h-8 rounded-xl bg-gradient-to-tr from-indigo-600 to-sky-500 text-white grid place-items-center text-base shadow-md shadow-indigo-500/20">
              📑
            </span>
            <h1 className="text-xl md:text-2xl font-black text-slate-900 dark:text-white tracking-tight">
              Daily PO Raising Information
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 text-indigo-800 dark:bg-indigo-950 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
              Date-wise PO Raising
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Real-time daily PO raising tracking, day-by-day date selector, yesterday PO analysis &amp; fulfillment tracking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <SyncStatus />
          <UploadButton />

          <button
            onClick={copyDailyBriefing}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border border-emerald-500/30 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition cursor-pointer shadow-xs"
            title="Copy Daily Briefing formatted for WhatsApp / Email"
          >
            {copiedBriefing ? (
              <>
                <span className="text-emerald-600">✓</span> Copied Briefing!
              </>
            ) : (
              <>
                <span>💬</span> Copy WhatsApp Briefing
              </>
            )}
          </button>

          <div className="relative inline-block text-left">
            <button
              onClick={() => setOpenDropdown((prev) => (prev === "export" ? null : "export"))}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 transition cursor-pointer shadow-sm shadow-indigo-600/20"
            >
              <span>📥</span> Export Report ▾
            </button>

            {openDropdown === "export" && (
              <div className="absolute right-0 mt-1.5 w-52 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl py-2 z-50 text-xs">
                <button
                  onClick={() => {
                    exportToExcel("yesterday");
                    setOpenDropdown(null);
                  }}
                  className="w-full text-left px-3.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-2"
                >
                  <span>⏮️</span> Export Yesterday POs (.xlsx)
                </button>
                <button
                  onClick={() => {
                    exportToExcel("filtered");
                    setOpenDropdown(null);
                  }}
                  className="w-full text-left px-3.5 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center gap-2"
                >
                  <span>📊</span> Export Current Filtered (.xlsx)
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── YESTERDAY'S PO SPOTLIGHT INTELLIGENCE CARD (Prominent Executive Section) ── */}
      {yesterdayIntel && (
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-indigo-900 via-slate-900 to-sky-950 text-white p-5 md:p-6 shadow-xl border border-indigo-500/30">
          <div className="absolute -right-12 -top-12 w-64 h-64 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />
          <div className="absolute right-1/3 -bottom-10 w-48 h-48 bg-sky-500/10 rounded-full blur-2xl pointer-events-none" />

          <div className="relative z-10 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-6">
            {/* Left info */}
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-indigo-500/30 text-indigo-200 border border-indigo-400/40 flex items-center gap-1.5 uppercase tracking-wider">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
                  Yesterday PO Spotlight
                </span>
                <span className="text-sm font-semibold text-slate-300">
                  {yesterdayIntel.dayName}, {yesterdayIntel.dateStr}
                </span>
              </div>
              <h2 className="text-2xl md:text-3xl font-black text-white tracking-tight">
                ₹{L2(yesterdayIntel.poVal)} Lakhs Raised Yesterday
              </h2>
              <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
                A total of <span className="text-white font-bold">{L(yesterdayIntel.poCount)} Purchase Orders</span> (
                {L(yesterdayIntel.lineItemsCount)} SKU line items, {L(yesterdayIntel.poQty)} units) were raised yesterday.{" "}
                Current fill rate on yesterday&apos;s POs is{" "}
                <span
                  className={`font-bold ${
                    yesterdayIntel.fr >= 90
                      ? "text-emerald-400"
                      : yesterdayIntel.fr >= 75
                      ? "text-amber-300"
                      : "text-rose-400"
                  }`}
                >
                  {yesterdayIntel.fr.toFixed(1)}%
                </span>{" "}
                (₹{L2(yesterdayIntel.grnVal)}L fulfilled, ₹{L2(yesterdayIntel.gapVal)}L pending).
              </p>
            </div>

            {/* Quick Metrics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 xl:gap-4 shrink-0">
              <div className="bg-white/10 backdrop-blur-md rounded-xl p-3 border border-white/10">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Yesterday POs</div>
                <div className="text-xl font-black text-white mt-0.5">{L(yesterdayIntel.poCount)}</div>
                <div className="text-[10px] text-slate-300 mt-0.5">{L(yesterdayIntel.lineItemsCount)} line items</div>
              </div>

              <div className="bg-white/10 backdrop-blur-md rounded-xl p-3 border border-white/10">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Yesterday Value</div>
                <div className="text-xl font-black text-emerald-400 mt-0.5">₹{L2(yesterdayIntel.poVal)} L</div>
                <div className="text-[10px] text-slate-300 mt-0.5">
                  DoD:{" "}
                  <span
                    className={
                      yesterdayIntel.valGrowthPct >= 0 ? "text-emerald-400 font-bold" : "text-rose-400 font-bold"
                    }
                  >
                    {yesterdayIntel.valGrowthPct >= 0 ? "+" : ""}
                    {yesterdayIntel.valGrowthPct.toFixed(1)}%
                  </span>
                </div>
              </div>

              <div className="bg-white/10 backdrop-blur-md rounded-xl p-3 border border-white/10">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Yesterday Fill Rate</div>
                <div
                  className={`text-xl font-black mt-0.5 ${
                    yesterdayIntel.fr >= 90
                      ? "text-emerald-400"
                      : yesterdayIntel.fr >= 75
                      ? "text-amber-400"
                      : "text-rose-400"
                  }`}
                >
                  {yesterdayIntel.fr.toFixed(1)}%
                </div>
                <div className="text-[10px] text-slate-300 mt-0.5">₹{L2(yesterdayIntel.grnVal)} L supplied</div>
              </div>

              <div className="bg-white/10 backdrop-blur-md rounded-xl p-3 border border-white/10">
                <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">Pending Gap</div>
                <div className="text-xl font-black text-amber-300 mt-0.5">₹{L2(yesterdayIntel.gapVal)} L</div>
                <div className="text-[10px] text-slate-300 mt-0.5">
                  {yesterdayIntel.poQty > 0 ? L(yesterdayIntel.poQty - yesterdayIntel.grnQty) : 0} units left
                </div>
              </div>
            </div>
          </div>

          {/* Quick Category & City highlights row */}
          <div className="mt-4 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-slate-400 text-[11px] font-semibold">Top Yesterday Categories:</span>
              {yesterdayIntel.topCategories.map((c) => (
                <span
                  key={c.name}
                  className="px-2.5 py-0.5 rounded-lg bg-white/10 text-slate-200 border border-white/10 text-[11px]"
                >
                  <strong className="text-white">{c.name}:</strong> ₹{L2(c.val)}L ({L(c.qty)}u)
                </span>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => applyPreset("yesterday")}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition flex items-center gap-1.5 ${
                  isYesterdayActive
                    ? "bg-emerald-500 text-slate-900 shadow-md shadow-emerald-500/30"
                    : "bg-white/15 text-white hover:bg-white/25"
                }`}
              >
                <span>🔍</span> {isYesterdayActive ? "Showing Yesterday" : "Filter to Yesterday POs"}
              </button>
              <button
                onClick={() => exportToExcel("yesterday")}
                className="px-3 py-1 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/20 text-white transition flex items-center gap-1"
              >
                <span>📥</span> Export Yesterday Excel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── DATE SELECTION & CONTROL BAR ── */}
      <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm space-y-4">
        {/* Presets & Single Day selector */}
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mr-1">
              Date Mode:
            </span>

            {/* Quick Yesterday Button (High Priority) */}
            <button
              type="button"
              onClick={() => applyPreset("yesterday")}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-xs ${
                preset === "yesterday"
                  ? "bg-gradient-to-r from-indigo-600 to-indigo-700 text-white shadow-md shadow-indigo-600/30 ring-2 ring-indigo-400"
                  : "bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 border border-indigo-200 dark:border-indigo-800"
              }`}
            >
              <span>⏮️</span> Yesterday ({ymdToDisplayDate(effectiveYesterdayYmd).shortDate})
            </button>

            {/* Quick Today Button */}
            <button
              type="button"
              onClick={() => applyPreset("today")}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-xl transition flex items-center gap-1.5 cursor-pointer shadow-xs ${
                preset === "today"
                  ? "bg-gradient-to-r from-sky-600 to-sky-700 text-white shadow-md shadow-sky-600/30 ring-2 ring-sky-400"
                  : "bg-sky-50 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800"
              }`}
            >
              <span>⚡</span> Today ({ymdToDisplayDate(effectiveTodayYmd).shortDate})
            </button>

            {/* Day before yesterday */}
            <button
              type="button"
              onClick={() => applyPreset("day-before")}
              className={`px-3 py-1.5 text-xs font-medium rounded-xl transition cursor-pointer ${
                preset === "day-before"
                  ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 font-bold shadow-xs"
                  : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
              }`}
            >
              D-2 ({ymdToDisplayDate(shiftYmd(effectiveTodayYmd, -2)).shortDate})
            </button>

            {/* Range presets */}
            {["7d", "14d", "30d", "mtd", "all"].map((p) => {
              const labels: Record<string, string> = {
                "7d": "Last 7D",
                "14d": "Last 14D",
                "30d": "Last 30D",
                mtd: "MTD",
                all: "All Dates",
              };
              const active = preset === p;
              return (
                <button
                  key={p}
                  type="button"
                  onClick={() => applyPreset(p)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-xl transition cursor-pointer ${
                    active
                      ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 font-bold shadow-xs"
                      : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {labels[p]}
                </button>
              );
            })}
          </div>

          {/* Exact Single Date Selector Dropdown */}
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">Exact Date:</span>
            <select
              value={singleDate}
              onChange={(e) => {
                const val = Number(e.target.value);
                setSingleDate(val);
                setPreset("single");
                setDateFrom("");
                setDateTo("");
              }}
              className="px-3 py-1.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            >
              {allUniqueDatesWithStats.map((d) => (
                <option key={d.ymd} value={d.ymd}>
                  {d.dayName}, {d.dateStr} — {d.uniquePOs} POs (₹{L2(d.poVal)}L)
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Custom Range Inputs (if active or custom) */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 dark:border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-slate-400 dark:text-slate-500 font-medium">Custom Range:</span>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">From:</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPreset("custom");
                }}
                className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400">To:</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPreset("custom");
                }}
                className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200"
              />
            </div>
            {(dateFrom || dateTo) && (
              <button
                type="button"
                onClick={() => {
                  setDateFrom("");
                  setDateTo("");
                  applyPreset("yesterday");
                }}
                className="text-rose-600 dark:text-rose-400 font-semibold hover:underline"
              >
                Reset Range
              </button>
            )}
          </div>

          <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            Active Scope:{" "}
            <span className="text-indigo-600 dark:text-indigo-400 font-bold">
              {preset === "yesterday"
                ? `Yesterday (${ymdToDisplayDate(effectiveYesterdayYmd).dateStr})`
                : preset === "today"
                ? `Today (${ymdToDisplayDate(effectiveTodayYmd).dateStr})`
                : preset === "single"
                ? ymdToDisplayDate(singleDate).dateStr
                : preset === "all"
                ? "All Historical Dates"
                : dateFrom && dateTo
                ? `${dateFrom} to ${dateTo}`
                : "Custom Selection"}
            </span>
          </div>
        </div>

        {/* ── MULTI-SELECT FILTER DROPDOWNS & SEARCH ── */}
        <div className="flex flex-wrap items-center gap-2.5 pt-3 border-t border-slate-100 dark:border-slate-800">
          <MultiSelectDropdown
            label="Trade"
            options={filterOptions.trades}
            selected={selectedTrades}
            onChange={setSelectedTrades}
            open={openDropdown === "trade"}
            onToggle={() => setOpenDropdown((prev) => (prev === "trade" ? null : "trade"))}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="City / Depo"
            options={filterOptions.cities}
            selected={selectedCities}
            onChange={setSelectedCities}
            open={openDropdown === "city"}
            onToggle={() => setOpenDropdown((prev) => (prev === "city" ? null : "city"))}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="Category"
            options={filterOptions.categories}
            selected={selectedCategories}
            onChange={setSelectedCategories}
            open={openDropdown === "category"}
            onToggle={() => setOpenDropdown((prev) => (prev === "category" ? null : "category"))}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="Status"
            options={filterOptions.statuses}
            selected={selectedStatuses}
            onChange={setSelectedStatuses}
            open={openDropdown === "status"}
            onToggle={() => setOpenDropdown((prev) => (prev === "status" ? null : "status"))}
            onClose={() => setOpenDropdown(null)}
          />

          <MultiSelectDropdown
            label="Urgency"
            options={filterOptions.urgencies}
            selected={selectedUrgencies}
            onChange={setSelectedUrgencies}
            open={openDropdown === "urgency"}
            onToggle={() => setOpenDropdown((prev) => (prev === "urgency" ? null : "urgency"))}
            onClose={() => setOpenDropdown(null)}
          />

          {/* Search input */}
          <div className="relative flex-1 min-w-[200px]">
            <input
              type="text"
              placeholder="Search PO #, SKU Name, City, Depo..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-xs">🔍</span>
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 text-xs"
              >
                ✕
              </button>
            )}
          </div>

          {/* Clear all active filters */}
          {(selectedTrades.length > 0 ||
            selectedCities.length > 0 ||
            selectedCategories.length > 0 ||
            selectedStatuses.length > 0 ||
            selectedUrgencies.length > 0 ||
            searchQuery) && (
            <button
              onClick={() => {
                setSelectedTrades([]);
                setSelectedCities([]);
                setSelectedCategories([]);
                setSelectedStatuses([]);
                setSelectedUrgencies([]);
                setSearchQuery("");
                setPage(1);
              }}
              className="px-3 py-1.5 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 rounded-xl transition"
            >
              Clear Filters ✕
            </button>
          )}
        </div>
      </div>

      {/* ── KPI METRICS SUMMARY CARDS ── */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3.5">
        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm flex flex-col justify-between">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>POs Raised</span>
            <span className="text-base">📦</span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-slate-900 dark:text-white">{L(kpiMetrics.uniquePOs)}</div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {L(kpiMetrics.totalLineItems)} SKU lines
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm flex flex-col justify-between">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>PO Value Raised</span>
            <span className="text-base">💰</span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-indigo-600 dark:text-indigo-400">
              ₹{L2(kpiMetrics.totalPoVal)} L
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {L(kpiMetrics.totalPoQty)} total units
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm flex flex-col justify-between">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>GRN Supplied</span>
            <span className="text-base">🚚</span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-emerald-600 dark:text-emerald-400">
              ₹{L2(kpiMetrics.totalGrnVal)} L
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {L(kpiMetrics.totalGrnQty)} units supplied
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm flex flex-col justify-between">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>Fill Rate (FR %)</span>
            <span className="text-base">🎯</span>
          </div>
          <div className="mt-2">
            <div
              className={`text-2xl font-black ${
                kpiMetrics.overallFR >= 90
                  ? "text-emerald-600 dark:text-emerald-400"
                  : kpiMetrics.overallFR >= 75
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-rose-600 dark:text-rose-400"
              }`}
            >
              {kpiMetrics.overallFR.toFixed(1)}%
            </div>
            <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-1.5 mt-1.5 overflow-hidden">
              <div
                className={`h-full rounded-full ${
                  kpiMetrics.overallFR >= 90
                    ? "bg-emerald-500"
                    : kpiMetrics.overallFR >= 75
                    ? "bg-amber-500"
                    : "bg-rose-500"
                }`}
                style={{ width: `${Math.min(100, kpiMetrics.overallFR)}%` }}
              />
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm flex flex-col justify-between">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>Pending Supply Gap</span>
            <span className="text-base">⏳</span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-amber-600 dark:text-amber-400">
              ₹{L2(kpiMetrics.totalGapVal)} L
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {L(Math.max(0, kpiMetrics.totalPoQty - kpiMetrics.totalGrnQty))} units open
            </div>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 p-4 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm flex flex-col justify-between">
          <div className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider flex items-center justify-between">
            <span>Zero-Supply Alert</span>
            <span className="text-base">🚨</span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-rose-600 dark:text-rose-400">
              {L(kpiMetrics.zeroSupplyCount)}
            </div>
            <div className="text-[11px] text-rose-600/80 dark:text-rose-400/80 mt-0.5 font-medium">
              ₹{L2(kpiMetrics.zeroSupplyVal)} L unserved
            </div>
          </div>
        </div>
      </div>

      {/* ── MULTI-VIEW NAVIGATION TABS ── */}
      <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-2">
        <div className="flex items-center gap-2 overflow-x-auto py-1">
          <button
            onClick={() => setActiveTab("timeline")}
            className={`px-4 py-2 text-xs font-bold rounded-xl transition flex items-center gap-2 cursor-pointer ${
              activeTab === "timeline"
                ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/20"
                : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-white/10"
            }`}
          >
            <span>📅</span> Daily Raising Timeline &amp; Day Cards
          </button>

          <button
            onClick={() => setActiveTab("master-table")}
            className={`px-4 py-2 text-xs font-bold rounded-xl transition flex items-center gap-2 cursor-pointer ${
              activeTab === "master-table"
                ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/20"
                : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-white/10"
            }`}
          >
            <span>📑</span> Master PO Raising Table ({sortedRows.length})
          </button>

          <button
            onClick={() => setActiveTab("categories")}
            className={`px-4 py-2 text-xs font-bold rounded-xl transition flex items-center gap-2 cursor-pointer ${
              activeTab === "categories"
                ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/20"
                : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-white/10"
            }`}
          >
            <span>📦</span> Category &amp; SKU Performance ({categoryStats.length})
          </button>

          <button
            onClick={() => setActiveTab("cities")}
            className={`px-4 py-2 text-xs font-bold rounded-xl transition flex items-center gap-2 cursor-pointer ${
              activeTab === "cities"
                ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/20"
                : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-white/10"
            }`}
          >
            <span>🏙️</span> City &amp; Depo Performance ({cityStats.length})
          </button>
        </div>

        {activeTab === "master-table" && (
          <div className="hidden sm:flex items-center gap-1.5 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
            <button
              onClick={() => setTableLayout("flat")}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition ${
                tableLayout === "flat"
                  ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              Flat List
            </button>
            <button
              onClick={() => setTableLayout("grouped-po")}
              className={`px-2.5 py-1 text-[11px] font-bold rounded-lg transition ${
                tableLayout === "grouped-po"
                  ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-500 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              Group by PO
            </button>
          </div>
        )}
      </div>

      {/* ── TAB 1: DAILY TIMELINE & DAY CARDS ── */}
      {activeTab === "timeline" && (
        <div className="space-y-6">
          {/* Day-by-Day Visual Cards */}
          <div className="bg-white dark:bg-slate-900 p-5 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <span>📅</span> Daily PO Raising History &amp; Calendar Matrix
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Click on any day card to immediately inspect all POs raised on that date.
                </p>
              </div>
              <div className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Total Available Days: <strong className="text-slate-900 dark:text-white">{allUniqueDatesWithStats.length}</strong>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
              {allUniqueDatesWithStats.map((d) => {
                const isSelected = singleDate === d.ymd;
                const isY = d.ymd === effectiveYesterdayYmd;
                const isT = d.ymd === effectiveTodayYmd;

                return (
                  <div
                    key={d.ymd}
                    onClick={() => {
                      setSingleDate(d.ymd);
                      setPreset("single");
                      setDateFrom("");
                      setDateTo("");
                    }}
                    className={`p-3.5 rounded-2xl border transition-all cursor-pointer relative overflow-hidden flex flex-col justify-between ${
                      isSelected
                        ? "bg-gradient-to-br from-indigo-50 to-indigo-100/60 dark:from-indigo-950/70 dark:to-slate-900 border-indigo-500 shadow-md ring-2 ring-indigo-500/20"
                        : "bg-slate-50/70 dark:bg-slate-800/40 border-slate-200 dark:border-white/5 hover:border-indigo-300 dark:hover:border-indigo-800 hover:bg-white dark:hover:bg-slate-800"
                    }`}
                  >
                    {/* Header tags */}
                    <div className="flex items-center justify-between gap-1 mb-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        {d.dayName}, {d.dateStr}
                      </span>
                      {isY && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-indigo-500 text-white shadow-xs">
                          Yesterday
                        </span>
                      )}
                      {isT && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-sky-500 text-white shadow-xs">
                          Today
                        </span>
                      )}
                    </div>

                    {/* Stats */}
                    <div className="space-y-1.5 my-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500 dark:text-slate-400">PO Raised:</span>
                        <strong className="text-slate-900 dark:text-white">{L(d.uniquePOs)} POs</strong>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500 dark:text-slate-400">PO Value:</span>
                        <strong className="text-indigo-600 dark:text-indigo-400 font-bold">₹{L2(d.poVal)} L</strong>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-500 dark:text-slate-400">GRN Supplied:</span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">₹{L2(d.grnVal)} L</span>
                      </div>
                    </div>

                    {/* Fill Rate Progress */}
                    <div className="mt-2 pt-2 border-t border-slate-200/60 dark:border-white/5">
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-slate-500 dark:text-slate-400">Fill Rate</span>
                        <span
                          className={`font-bold ${
                            d.fr >= 90
                              ? "text-emerald-600 dark:text-emerald-400"
                              : d.fr >= 75
                              ? "text-amber-600 dark:text-amber-400"
                              : "text-rose-600 dark:text-rose-400"
                          }`}
                        >
                          {d.fr.toFixed(1)}%
                        </span>
                      </div>
                      <div className="w-full bg-slate-200 dark:bg-slate-700 rounded-full h-1 overflow-hidden">
                        <div
                          className={`h-full rounded-full ${
                            d.fr >= 90 ? "bg-emerald-500" : d.fr >= 75 ? "bg-amber-500" : "bg-rose-500"
                          }`}
                          style={{ width: `${Math.min(100, d.fr)}%` }}
                        />
                      </div>
                    </div>

                    <div className="mt-2.5 text-center">
                      <span
                        className={`text-[10px] font-bold ${
                          isSelected
                            ? "text-indigo-600 dark:text-indigo-400"
                            : "text-slate-400 group-hover:text-indigo-500"
                        }`}
                      >
                        {isSelected ? "✓ Active Date Filter" : "Click to Inspect POs →"}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* ── TAB 2: CATEGORY & SKU MATRIX ── */}
      {activeTab === "categories" && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm overflow-hidden">
          <div className="p-4 md:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <span>📦</span> Category-wise PO Raising Breakdown
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Fulfillment performance and value distribution by product category for the active date filter.
              </p>
            </div>
            <button
              onClick={() => exportToExcel("filtered")}
              className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition"
            >
              📥 Export Excel
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 font-bold uppercase text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-center">POs Raised</th>
                  <th className="py-3 px-4 text-right">PO Value (₹ L)</th>
                  <th className="py-3 px-4 text-right">PO Qty (Units)</th>
                  <th className="py-3 px-4 text-right">GRN Value (₹ L)</th>
                  <th className="py-3 px-4 text-right">Gap (₹ L)</th>
                  <th className="py-3 px-4 text-center">Fill Rate %</th>
                  <th className="py-3 px-4">Top Ordered SKU</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {categoryStats.map((c) => (
                  <tr key={c.category} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 grid place-items-center text-xs">
                        🥛
                      </span>
                      {c.category}
                    </td>
                    <td className="py-3 px-4 text-center font-semibold">{L(c.poCount)}</td>
                    <td className="py-3 px-4 text-right font-bold text-indigo-600 dark:text-indigo-400">
                      ₹{L2(c.poVal)} L
                    </td>
                    <td className="py-3 px-4 text-right">{L(c.poQty)}</td>
                    <td className="py-3 px-4 text-right text-emerald-600 dark:text-emerald-400 font-semibold">
                      ₹{L2(c.grnVal)} L
                    </td>
                    <td className="py-3 px-4 text-right text-amber-600 dark:text-amber-400">₹{L2(c.gapVal)} L</td>
                    <td className="py-3 px-4 text-center">
                      <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${getFillRatePill(c.fr)}`}>
                        {c.fr.toFixed(1)}%
                      </span>
                    </td>
                    <td className="py-3 px-4 max-w-xs truncate text-slate-600 dark:text-slate-400 font-medium">
                      {c.topSkuName || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── TAB 3: CITY & DEPO MATRIX ── */}
      {activeTab === "cities" && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm overflow-hidden">
          <div className="p-4 md:p-5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <span>🏙️</span> City &amp; Depo Raising Performance
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Geographical PO distribution, fulfillment rate, and depot mapping.
              </p>
            </div>
            <button
              onClick={() => exportToExcel("filtered")}
              className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition"
            >
              📥 Export Excel
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 font-bold uppercase text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-700">
                <tr>
                  <th className="py-3 px-4">City</th>
                  <th className="py-3 px-4">Mapped Depo</th>
                  <th className="py-3 px-4">Region</th>
                  <th className="py-3 px-4 text-center">POs Raised</th>
                  <th className="py-3 px-4 text-right">PO Value (₹ L)</th>
                  <th className="py-3 px-4 text-right">PO Qty (Units)</th>
                  <th className="py-3 px-4 text-right">GRN Value (₹ L)</th>
                  <th className="py-3 px-4 text-right">Gap (₹ L)</th>
                  <th className="py-3 px-4 text-center">Fill Rate %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                {cityStats.map((ct) => (
                  <tr key={ct.city} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-sky-50 dark:bg-sky-950 text-sky-600 dark:text-sky-400 grid place-items-center text-xs">
                        📍
                      </span>
                      {ct.city}
                    </td>
                    <td className="py-3 px-4 font-semibold text-slate-700 dark:text-slate-300">{ct.depo}</td>
                    <td className="py-3 px-4 text-slate-500 dark:text-slate-400">{ct.region}</td>
                    <td className="py-3 px-4 text-center font-semibold">{L(ct.poCount)}</td>
                    <td className="py-3 px-4 text-right font-bold text-indigo-600 dark:text-indigo-400">
                      ₹{L2(ct.poVal)} L
                    </td>
                    <td className="py-3 px-4 text-right">{L(ct.poQty)}</td>
                    <td className="py-3 px-4 text-right text-emerald-600 dark:text-emerald-400 font-semibold">
                      ₹{L2(ct.grnVal)} L
                    </td>
                    <td className="py-3 px-4 text-right text-amber-600 dark:text-amber-400">₹{L2(ct.gapVal)} L</td>
                    <td className="py-3 px-4 text-center">
                      <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border ${getFillRatePill(ct.fr)}`}>
                        {ct.fr.toFixed(1)}%
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── TAB 4: MASTER PO RAISING TABLE ── */}
      {activeTab === "master-table" && (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-white/10 shadow-sm overflow-hidden space-y-0">
          {/* Table Header Controls */}
          <div className="p-4 md:p-5 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <span>📑</span> Detailed PO Raising Records
                <span className="px-2 py-0.5 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                  {sortedRows.length} Line Items
                </span>
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Complete date-wise line items with PO number, SKU, values, fulfillment rate and expiration.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">Rows:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="px-2.5 py-1 text-xs font-semibold rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200"
                >
                  <option value={15}>15</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                  <option value={-1}>All</option>
                </select>
              </div>

              <button
                onClick={() => exportToExcel("filtered")}
                className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900 border border-indigo-200 dark:border-indigo-800 transition"
              >
                📥 Export Table
              </button>
            </div>
          </div>

          {/* ── FLAT TABLE VIEW ── */}
          {tableLayout === "flat" && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 font-bold uppercase text-[10px] tracking-wider border-b border-slate-200 dark:border-slate-700">
                  <tr>
                    <th className="py-3 px-3 cursor-pointer select-none" onClick={() => handleSort("date")}>
                      Raising Date {sortBy === "date" ? (sortDir === "asc" ? "▲" : "▼") : ""}
                    </th>
                    <th className="py-3 px-3 cursor-pointer select-none" onClick={() => handleSort("poNum")}>
                      PO Number {sortBy === "poNum" ? (sortDir === "asc" ? "▲" : "▼") : ""}
                    </th>
                    <th className="py-3 px-3">Trade / Channel</th>
                    <th className="py-3 px-3 cursor-pointer select-none" onClick={() => handleSort("city")}>
                      City &amp; Depo {sortBy === "city" ? (sortDir === "asc" ? "▲" : "▼") : ""}
                    </th>
                    <th className="py-3 px-3 cursor-pointer select-none" onClick={() => handleSort("sku")}>
                      Category &amp; SKU {sortBy === "sku" ? (sortDir === "asc" ? "▲" : "▼") : ""}
                    </th>
                    <th className="py-3 px-3 text-right cursor-pointer select-none" onClick={() => handleSort("poVal")}>
                      PO Val (₹ L) {sortBy === "poVal" ? (sortDir === "asc" ? "▲" : "▼") : ""}
                    </th>
                    <th className="py-3 px-3 text-right cursor-pointer select-none" onClick={() => handleSort("poQty")}>
                      PO Qty {sortBy === "poQty" ? (sortDir === "asc" ? "▲" : "▼") : ""}
                    </th>
                    <th className="py-3 px-3 text-right">GRN Val (₹ L)</th>
                    <th className="py-3 px-3 text-center cursor-pointer select-none" onClick={() => handleSort("fr")}>
                      Fill Rate % {sortBy === "fr" ? (sortDir === "asc" ? "▲" : "▼") : ""}
                    </th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-3 text-center">Expiry</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-700 dark:text-slate-300">
                  {paginatedRows.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-10 text-center text-slate-400">
                        No purchase orders match the selected date / filters.
                      </td>
                    </tr>
                  ) : (
                    paginatedRows.map((row) => (
                      <tr key={row.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition">
                        {/* Raising Date */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-bold text-slate-900 dark:text-white">{row.dateDisplay.dateStr}</div>
                          <div className="text-[10px] text-slate-400 flex items-center gap-1 mt-0.5">
                            <span>{row.dateDisplay.dayName}</span>
                            {row.relativeTag && (
                              <span
                                className={`px-1.5 py-0.2 rounded text-[9px] font-extrabold ${
                                  row.relativeTag === "Today"
                                    ? "bg-sky-500 text-white"
                                    : row.relativeTag === "Yesterday"
                                    ? "bg-indigo-500 text-white"
                                    : "bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300"
                                }`}
                              >
                                {row.relativeTag}
                              </span>
                            )}
                          </div>
                        </td>

                        {/* PO Number */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <button
                            onClick={() => copyPoNumber(row.poNum)}
                            className="group flex items-center gap-1.5 font-mono font-bold text-indigo-600 dark:text-indigo-400 hover:text-indigo-800 dark:hover:text-indigo-300 cursor-pointer text-xs"
                            title="Click to copy PO Number"
                          >
                            <span>{row.poNum}</span>
                            <span className="text-[10px] opacity-0 group-hover:opacity-100 transition text-slate-400">
                              {copiedPo === row.poNum ? "✓" : "📋"}
                            </span>
                          </button>
                        </td>

                        {/* Trade */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-lg text-[11px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700">
                            {row.tradeName}
                          </span>
                        </td>

                        {/* City & Depo */}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-bold text-slate-900 dark:text-white">{row.cityName}</div>
                          <div className="text-[10px] text-slate-400 font-medium">{row.depoName}</div>
                        </td>

                        {/* Category & SKU (with image popup) */}
                        <td className="py-3 px-3 max-w-sm">
                          <div
                            onClick={() => openSkuLightbox(row)}
                            className="group flex items-center gap-2.5 cursor-pointer"
                          >
                            <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 grid place-items-center shrink-0 overflow-hidden group-hover:border-indigo-400 transition">
                              {row.icon ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={row.icon} alt="" className="w-full h-full object-contain p-0.5" />
                              ) : (
                                <span className="text-xs">🥛</span>
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-white truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition">
                                {row.skuRaw}
                              </div>
                              <div className="text-[10px] text-slate-400 flex items-center gap-1.5 truncate">
                                <span>{row.catName}</span>
                                {row.mmdCode && (
                                  <>
                                    <span>•</span>
                                    <span className="font-mono text-slate-500">{row.mmdCode}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* PO Value */}
                        <td className="py-3 px-3 text-right font-bold text-indigo-600 dark:text-indigo-400 whitespace-nowrap">
                          ₹{L2(row.poVal)} L
                        </td>

                        {/* PO Qty */}
                        <td className="py-3 px-3 text-right whitespace-nowrap font-medium">{L(row.poQty)}</td>

                        {/* GRN Value */}
                        <td className="py-3 px-3 text-right text-emerald-600 dark:text-emerald-400 font-semibold whitespace-nowrap">
                          ₹{L2(row.grnVal)} L
                        </td>

                        {/* Fill Rate */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getFillRatePill(row.fr)}`}>
                            {row.fr.toFixed(1)}%
                          </span>
                        </td>

                        {/* Status */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                              row.statusName.toUpperCase().includes("COMPLETED") ||
                              row.statusName.toUpperCase().includes("FULLY")
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                : row.statusName.toUpperCase().includes("DONE")
                                ? "bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300"
                                : row.statusName.toUpperCase().includes("EXPIRED")
                                ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300"
                                : "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                            }`}
                          >
                            {row.statusName}
                          </span>
                        </td>

                        {/* Expiry */}
                        <td className="py-3 px-3 text-center whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${row.expiryStatus.cls}`}
                          >
                            {row.expiryStatus.label}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}

          {/* ── GROUPED BY PO VIEW ── */}
          {tableLayout === "grouped-po" && (
            <div className="p-4 space-y-3">
              {groupedByPO.map((group) => {
                const isExpanded = !!expandedPOs[group.poNum];
                return (
                  <div
                    key={group.poNum}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900 shadow-xs"
                  >
                    {/* Header */}
                    <div
                      onClick={() => setExpandedPOs((prev) => ({ ...prev, [group.poNum]: !isExpanded }))}
                      className="p-3.5 bg-slate-50/70 dark:bg-slate-800/40 hover:bg-slate-100/60 dark:hover:bg-slate-800 cursor-pointer flex flex-col md:flex-row md:items-center md:justify-between gap-3 transition"
                    >
                      <div className="flex items-center gap-3">
                        <button className="text-slate-400 font-mono text-xs w-4">
                          {isExpanded ? "▼" : "▶"}
                        </button>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-black text-indigo-600 dark:text-indigo-400 text-sm">
                              {group.poNum}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                              {group.tradeName}
                            </span>
                            {group.relativeTag && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500 text-white">
                                {group.relativeTag}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                            Raised on <strong>{group.dateDisplay.dateStr}</strong> ({group.dateDisplay.dayName}) •{" "}
                            {group.cityName} ({group.depoName}) • {group.items.length} SKUs
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-4 text-xs shrink-0">
                        <div className="text-right">
                          <div className="text-[10px] text-slate-400">Total PO Value</div>
                          <div className="font-black text-indigo-600 dark:text-indigo-400">
                            ₹{L2(group.totalPoVal)} L
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[10px] text-slate-400">GRN Supplied</div>
                          <div className="font-bold text-emerald-600 dark:text-emerald-400">
                            ₹{L2(group.totalGrnVal)} L
                          </div>
                        </div>
                        <div className="text-center">
                          <div className="text-[10px] text-slate-400">Fill Rate</div>
                          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${getFillRatePill(group.fr)}`}>
                            {group.fr.toFixed(1)}%
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Expandable nested table */}
                    {isExpanded && (
                      <div className="p-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-slate-50 dark:bg-slate-800/40 text-slate-500 text-[10px] uppercase font-bold">
                            <tr>
                              <th className="py-2 px-3">SKU Name</th>
                              <th className="py-2 px-3">Category</th>
                              <th className="py-2 px-3 text-right">PO Qty</th>
                              <th className="py-2 px-3 text-right">PO Val (₹ L)</th>
                              <th className="py-2 px-3 text-right">GRN Qty</th>
                              <th className="py-2 px-3 text-right">GRN Val (₹ L)</th>
                              <th className="py-2 px-3 text-center">FR %</th>
                              <th className="py-2 px-3 text-center">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                            {group.items.map((sku) => (
                              <tr key={sku.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                                <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                                  {sku.icon ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={sku.icon} alt="" className="w-5 h-5 object-contain" />
                                  ) : (
                                    <span>🥛</span>
                                  )}
                                  {sku.skuRaw}
                                </td>
                                <td className="py-2.5 px-3 text-slate-500">{sku.catName}</td>
                                <td className="py-2.5 px-3 text-right">{L(sku.poQty)}</td>
                                <td className="py-2.5 px-3 text-right font-bold text-indigo-600 dark:text-indigo-400">
                                  ₹{L2(sku.poVal)}L
                                </td>
                                <td className="py-2.5 px-3 text-right text-emerald-600 dark:text-emerald-400">
                                  {L(sku.grnQty)}
                                </td>
                                <td className="py-2.5 px-3 text-right text-emerald-600 dark:text-emerald-400 font-semibold">
                                  ₹{L2(sku.grnVal)}L
                                </td>
                                <td className="py-2.5 px-3 text-center">
                                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${getFillRatePill(sku.fr)}`}>
                                    {sku.fr.toFixed(1)}%
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-center">
                                  <span className="text-[10px] font-medium text-slate-600 dark:text-slate-400">
                                    {sku.statusName}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* ── PAGINATION CONTROLS ── */}
          {pageSize > 0 && totalPages > 1 && tableLayout === "flat" && (
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs">
              <div className="text-slate-500 dark:text-slate-400">
                Showing <strong className="text-slate-800 dark:text-slate-200">{(page - 1) * pageSize + 1}</strong> to{" "}
                <strong className="text-slate-800 dark:text-slate-200">
                  {Math.min(page * pageSize, sortedRows.length)}
                </strong>{" "}
                of <strong className="text-slate-800 dark:text-slate-200">{sortedRows.length}</strong> items
              </div>

              <div className="flex items-center gap-1.5 self-center">
                <button
                  onClick={() => setPage(1)}
                  disabled={page === 1}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  « First
                </button>
                <button
                  onClick={() => setPage((prev) => Math.max(1, prev - 1))}
                  disabled={page === 1}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  ‹ Prev
                </button>
                <span className="px-3 py-1 font-bold text-slate-800 dark:text-slate-200">
                  Page {page} of {totalPages}
                </span>
                <button
                  onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
                  disabled={page === totalPages}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Next ›
                </button>
                <button
                  onClick={() => setPage(totalPages)}
                  disabled={page === totalPages}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-30 hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  Last »
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── SKU IMAGE POPUP LIGHTBOX ── */}
      {popupSku && (
        <SkuImagePopup
          icon={popupSku.icon}
          name={popupSku.name}
          stats={popupSku.stats}
          onClose={() => setPopupSku(null)}
        />
      )}
    </div>
  );
}
