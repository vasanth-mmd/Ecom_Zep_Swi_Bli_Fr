"use client";
import { fmtIN } from "@/lib/format";
import { loadDataset } from "@/lib/use-dataset";
import { facetOptions, onlyAvailable } from "@/lib/filter-cascade";

import { useEffect, useMemo, useState, useRef, useCallback, Fragment, startTransition, useTransition, useDeferredValue } from "react";
import UploadButton from "../upload-button";
import SyncStatus from "../sync-status";
import { lookupMmd, mmdGroup } from "@/lib/mmd-mapping";
import { matchSkuIcon } from "@/lib/sku-icon";
import { lookupDepoByCity, CITY_DEPO_MAPPING } from "@/lib/depo-mapping";
import { lookupBoxQty, formatBoxQty, formatBoxBadge } from "@/lib/box-mapping";
import SkuImagePopup, { SkuStat } from "../sku-image-popup";
import PowerBiDrilldown from "./powerbi-drilldown";

/* ============================================================
   Dataset Shape & Helper Types
   Row: [month, trade, region, city, category, status, sku,
         poQty, poVal, grnQty, grnVal, dateYYYYMMDD, poId, expiryYYYYMMDD]
   ============================================================ */

type Data = {
  meta: any;
  dims: Record<string, string[]>;
  rows: number[][];
};

const MONTH_ORDER: Record<string, number> = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sep: 9, sept: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

const DAYS_IN_MONTH: Record<string, number> = {
  january: 31, jan: 31,
  february: 28, feb: 28,
  march: 31, mar: 31,
  april: 30, apr: 30,
  may: 31,
  june: 30, jun: 30,
  july: 31, jul: 31,
  august: 31, aug: 31,
  september: 30, sep: 30, sept: 30,
  october: 31, oct: 31,
  november: 30, nov: 30,
  december: 31, dec: 31,
};

function getMonthSortWeight(name: string): number {
  const clean = name.trim().toLowerCase();
  return MONTH_ORDER[clean] || 99;
}

const L = (n: number, d = 1) =>
  fmtIN((n || 0), 0, d);

const L2 = (n: number) =>
  fmtIN((n || 0), 2, 2);

const frPill = (fr: number) => {
  if (fr >= 90) return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30";
  if (fr >= 75) return "bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/30";
  if (fr > 0) return "bg-orange-500/10 text-orange-700 dark:text-orange-400 border border-orange-500/30";
  return "bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/30 font-bold";
};

/* Near City Clusters / Geographic Proximity Setup */
const GEOGRAPHIC_CLUSTERS: { name: string; hub: string; peers: string[] }[] = [
  {
    name: "Maharashtra Hub",
    hub: "Mumbai",
    peers: ["Pune", "Nashik", "Nagpur", "Goa"],
  },
  {
    name: "NCR / North Hub",
    hub: "Delhi",
    peers: ["Gurgaon", "Noida", "Ghaziabad", "Sonipat", "Jhajjar", "Hapur", "Chandigarh", "Ludhiana", "Rajpura", "Lucknow"],
  },
  {
    name: "Tamil Nadu Hub",
    hub: "Chennai",
    peers: ["Coimbatore", "Thiruvallur", "Pollachi"],
  },
  {
    name: "Karnataka Hub",
    hub: "Bengaluru",
    peers: ["Hubli", "Mysore", "Kochi"],
  },
  {
    name: "Telangana & AP Hub",
    hub: "Hyderabad",
    peers: ["Vijayawada", "Visakhapatnam"],
  },
  {
    name: "Gujarat & Central Hub",
    hub: "Ahmedabad",
    peers: ["Surat", "Indore", "Bhopal"],
  },
  {
    name: "East Hub",
    hub: "Kolkata",
    peers: ["Bhubaneswar", "Patna", "Guwahati"],
  },
  {
    name: "Kerala Hub",
    hub: "Kochi",
    peers: ["Trivandrum", "Coimbatore"],
  },
];

/* Helper to find peer cities for any given city */
function getNearCities(cityName: string, allAvailableCities: string[]): { city: string; reason: string }[] {
  const norm = cityName.trim().toLowerCase();
  const results: Map<string, string> = new Map();

  for (const cluster of GEOGRAPHIC_CLUSTERS) {
    const hubNorm = cluster.hub.toLowerCase();
    const peerNorms = cluster.peers.map((p) => p.toLowerCase());

    if (norm === hubNorm || peerNorms.includes(norm)) {
      if (norm !== hubNorm) {
        const found = allAvailableCities.find((c) => c.toLowerCase() === hubNorm);
        if (found) results.set(found, `${cluster.name} (Hub)`);
      }
      for (const p of cluster.peers) {
        if (p.toLowerCase() !== norm) {
          const found = allAvailableCities.find((c) => c.toLowerCase() === p.toLowerCase());
          if (found) results.set(found, `${cluster.name}`);
        }
      }
    }
  }

  const currentDepo = lookupDepoByCity(cityName);
  if (currentDepo) {
    for (const c of allAvailableCities) {
      if (c.toLowerCase() === norm) continue;
      if (results.has(c)) continue;
      const d = lookupDepoByCity(c);
      if (d) {
        if (d.depo && d.depo.toLowerCase() === currentDepo.depo.toLowerCase()) {
          results.set(c, `Same Depot (${d.depo})`);
        } else if (d.state && d.state.toLowerCase() === currentDepo.state.toLowerCase()) {
          results.set(c, `Same State (${d.state})`);
        }
      }
    }
  }

  return Array.from(results.entries()).map(([city, reason]) => ({ city, reason }));
}

/* ── Searchable Multi-Select Dropdown ── */
function formatStatusDisplay(status: string): string {
  const map: Record<string, string> = {
    COMPLETED: "Completed",
    EXPIRED: "Expired",
    CANCELLED: "Cancelled",
    INVALID: "Invalid",
    CONFIRMED: "Confirmed",
    OPEN: "Open",
    PENDING_ACKNOWLEDGEMENT: "Pending Ack",
    GRN_DONE: "GRN Done",
    ASN_CREATED: "ASN Created",
    PENDING_GRN: "Pending GRN",
  };
  return map[status] || status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

interface MultiSelectProps {
  label: string;
  options: { key: string; label: string }[];
  selected: string[];
  onChange: (selected: string[]) => void;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  placeholder?: string;
}

function MultiSelectDropdown({
  label,
  options,
  selected,
  onChange,
  open,
  onToggle,
  onClose,
  placeholder,
}: MultiSelectProps) {
  const [q, setQ] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Local immediate state for 0ms visual feedback
  const [localSelected, setLocalSelected] = useState<string[]>(selected);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const latestLocalRef = useRef<string[]>(selected);
  latestLocalRef.current = localSelected;

  useEffect(() => {
    setLocalSelected(selected);
    latestLocalRef.current = selected;
  }, [selected]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const selSet = useMemo(() => new Set(localSelected), [localSelected]);

  const filteredOptions = useMemo(() => {
    if (!q.trim()) return options;
    const lower = q.toLowerCase();
    return options.filter((o) => o.label.toLowerCase().includes(lower));
  }, [options, q]);

  const commit = (nextSelected: string[], immediate = false) => {
    setLocalSelected(nextSelected);
    latestLocalRef.current = nextSelected;

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    if (immediate) {
      startTransition(() => {
        onChange(nextSelected);
      });
    } else {
      debounceTimerRef.current = setTimeout(() => {
        debounceTimerRef.current = null;
        startTransition(() => {
          onChange(nextSelected);
        });
      }, 100);
    }
  };

  const toggleItem = (key: string) => {
    const next = selSet.has(key)
      ? localSelected.filter((k) => k !== key)
      : [...localSelected, key];
    commit(next, false);
  };

  const handleSelectAll = () => {
    commit(options.map((o) => o.key), true);
  };

  const handleClearAll = () => {
    commit([], true);
  };

  const handleClose = () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
      onChange(latestLocalRef.current);
    }
    onClose();
  };

  const handleToggleClick = () => {
    if (open && debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
      onChange(latestLocalRef.current);
    }
    onToggle();
  };

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        handleClose();
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleClickOutside);
      return () => document.removeEventListener("mousedown", handleClickOutside);
    }
  }, [open]);

  const activeSelected = localSelected;
  let buttonLabel = `All (${options.length})`;
  if (activeSelected.length > 0 && activeSelected.length < options.length) {
    if (activeSelected.length === 1) {
      const found = options.find((o) => o.key === activeSelected[0]);
      buttonLabel = found ? found.label : activeSelected[0];
    } else {
      buttonLabel = `${activeSelected.length} selected`;
    }
  }

  const isFiltered = activeSelected.length > 0 && activeSelected.length < options.length;

  return (
    <div className={`relative inline-block text-left ${open ? "z-50" : "z-10"}`} ref={dropdownRef}>
      <label className="block text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
        {label}
      </label>
      <button
        type="button"
        onClick={handleToggleClick}
        className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-xs font-bold rounded-xl border transition min-w-[140px] shadow-xs cursor-pointer ${
          isFiltered
            ? "border-sky-500 bg-sky-50 text-sky-900 dark:bg-sky-950/60 dark:text-sky-200"
            : "border-slate-300 dark:border-white/15 bg-white dark:bg-[#000d38] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
        }`}
      >
        <span className="truncate">{buttonLabel}</span>
        <span className="text-xs text-slate-400 shrink-0">▾</span>
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 w-64 rounded-xl shadow-2xl bg-white dark:bg-[#000d38] border border-slate-200 dark:border-white/15 p-2 z-50 text-xs backdrop-blur-xl animate-in fade-in zoom-in-95 duration-100">
          <div className="flex items-center justify-between px-1 pb-1 mb-1.5 border-b border-slate-100 dark:border-white/10">
            <span className="font-extrabold text-slate-700 dark:text-slate-200">{label}</span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleSelectAll}
                className="text-[10px] text-sky-600 dark:text-sky-400 hover:underline font-bold cursor-pointer"
              >
                All
              </button>
              <button
                type="button"
                onClick={handleClearAll}
                className="text-[10px] text-rose-500 hover:underline font-bold cursor-pointer"
              >
                Clear
              </button>
            </div>
          </div>
          <input
            type="text"
            placeholder={placeholder || `Search ${label}...`}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="w-full px-2 py-1 mb-2 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-xs focus:outline-none focus:ring-1 focus:ring-sky-500"
            autoFocus
          />
          <div className="max-h-48 overflow-y-auto space-y-0.5 custom-scrollbar">
            {filteredOptions.length === 0 ? (
              <div className="text-center py-2 text-slate-400 text-[11px]">No match</div>
            ) : (
              filteredOptions.map((o) => {
                const checked = selSet.has(o.key);
                return (
                  <label
                    key={o.key}
                    className="flex items-center gap-2 px-2 py-1 rounded-md hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer select-none"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleItem(o.key)}
                      className="rounded border-slate-300 text-sky-600 focus:ring-sky-500 cursor-pointer shrink-0"
                    />
                    <span className="truncate flex-1">{o.label}</span>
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

export default function GrowthIntelligencePage() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);

  // Tabs:
  // 1. "city-growth" -> City Growth Trends across ALL Available Months
  // 2. "city-sku" -> City Drilldown (All Available Months SKU Matrix)
  // 3. "powerbi-drilldown" -> PowerBI Hierarchical Drill-Down (SKU -> City -> Day)
  // 4. "category" -> Category-wise Multi-Month Non-Growing SKUs
  // 5. "white-space" -> Near City SKU Availability Opportunity Matrix Setup
  // 6. "mom-drop" -> Full History Multi-Month Ordered Qty Drop Alert
  const [activeTab, setActiveTab] = useState<"city-growth" | "city-sku" | "powerbi-drilldown" | "category" | "white-space" | "mom-drop">("city-growth");

  // Option state for City SKU Drill-down:
  // "mom-trend" -> Month-on-Month Trend Matrix
  // "powerbi-tree" -> PowerBI Hierarchical Drill-Down (SKU -> City -> Day)
  const [skuDrillOption, setSkuDrillOption] = useState<"mom-trend" | "powerbi-tree">("mom-trend");

  // Option state for Tab 1: All Months City Growth Matrix
  const [cityGrowthOption, setCityGrowthOption] = useState<"matrix" | "powerbi-tree">("matrix");

  // Option state for Tab 4: Category Non-Growing SKUs
  const [categoryOption, setCategoryOption] = useState<"cards" | "powerbi-tree">("cards");

  // Option state for Tab 5: Near-City Availability Gap Setup
  const [nearCityOption, setNearCityOption] = useState<"matrix" | "powerbi-tree">("matrix");

  // Option state for Tab 6: All Months Ordered Qty Drop Alert
  const [momDropOption, setMomDropOption] = useState<"table" | "powerbi-tree">("table");

  // Global Dimension Filters
  const [selectedTrades, setSelectedTrades] = useState<string[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedCities, setSelectedCities] = useState<string[]>([]);
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  // Heavy recomputes read the deferred copy so typing stays responsive.
  const deferredSearchQuery = useDeferredValue(searchQuery);

  // Month Range Selector (defaults to all available months)
  const [fromMonth, setFromMonth] = useState<string>("");
  const [toMonth, setToMonth] = useState<string>("");

  // Metric Display Mode for Multi-Month Columns: "value", "qty", or "both"
  const [metricMode, setMetricMode] = useState<"value" | "qty" | "both">("both");

  // In-progress month prediction assumption toggle (Formula script: current qty / passed days * remaining days)
  const [showMonthPrediction, setShowMonthPrediction] = useState<boolean>(true);
  const [showPredictionColumn, setShowPredictionColumn] = useState<boolean>(false);

  // In-progress month tracking: October displays actuals with remaining days badge,
  // while growth and MoM audits evaluate completed closed months so October is not flagged as de-growth.

  // Drilldown states
  const [activeDrillCity, setActiveDrillCity] = useState<string>("");
  const [citySkuMode, setCitySkuMode] = useState<"low" | "growing" | "all">("low");

  // Near City Setup states
  const [sourceCity, setSourceCity] = useState<string>("");
  const [targetNearCity, setTargetNearCity] = useState<string>("");
  const [nearCityAutoMode, setNearCityAutoMode] = useState<boolean>(true);
  const [minSourceValLakh, setMinSourceValLakh] = useState<number>(0.1);

  // MoM Qty Drop severity filter
  const [dropSeverity, setDropSeverity] = useState<"all" | "wiped" | "severe" | "moderate">("all");

  // Dropdown open states
  const [openDropdown, setOpenDropdown] = useState<string | null>(null);

  // Image Popup
  const [popupSku, setPopupSku] = useState<{
    icon: string | null;
    name: string;
    stats: SkuStat[];
  } | null>(null);

  // Copy alert
  const [copyNotification, setCopyNotification] = useState<string | null>(null);

  // Load Data
  useEffect(() => {
    loadDataset()
      .then((d) => {
        setData(d);
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed to load dataset:", err);
        setLoading(false);
      });
  }, []);

  const dims = data?.dims;
  const rows = data?.rows || [];

  // All Months ordered chronologically
  const allAvailableMonths = useMemo(() => {
    if (!dims?.month || rows.length === 0) return [];
    const set = new Set<string>();
    rows.forEach((r) => {
      const m = dims.month[r[0]];
      if (m && m !== "General") set.add(m);
    });
    return Array.from(set).sort((a, b) => getMonthSortWeight(a) - getMonthSortWeight(b));
  }, [dims, rows]);

  // Set default from and to months to span the entire history
  useEffect(() => {
    if (allAvailableMonths.length > 0) {
      if (!fromMonth) setFromMonth(allAvailableMonths[0]);
      if (!toMonth) setToMonth(allAvailableMonths[allAvailableMonths.length - 1]);
    }
  }, [allAvailableMonths, fromMonth, toMonth]);

  // Filtered chronological months array (showing ALL selected months)
  const filteredMonthsWindow = useMemo(() => {
    if (allAvailableMonths.length === 0) return [];
    const fromIdx = fromMonth ? allAvailableMonths.indexOf(fromMonth) : 0;
    const toIdx = toMonth ? allAvailableMonths.indexOf(toMonth) : allAvailableMonths.length - 1;

    const start = fromIdx >= 0 ? fromIdx : 0;
    const end = toIdx >= 0 ? toIdx : allAvailableMonths.length - 1;

    if (start <= end) {
      return allAvailableMonths.slice(start, end + 1);
    }
    return allAvailableMonths.slice(end, start + 1);
  }, [allAvailableMonths, fromMonth, toMonth]);

  // Latest and Previous months in the filtered timeline
  const latestMonth = filteredMonthsWindow[filteredMonthsWindow.length - 1] || "";
  const prevMonth = filteredMonthsWindow.length > 1
    ? filteredMonthsWindow[filteredMonthsWindow.length - 2]
    : latestMonth;

  /* ============================================================
     SMART PRORATION / ACTIVE IN-PROGRESS MONTH DETECTION
     ============================================================ */
  const inProgressMonthInfo = useMemo(() => {
    if (!latestMonth || rows.length === 0) {
      return { isPartial: false, monthName: "", daysElapsed: 30, totalDays: 30, daysRemaining: 0, runRateMultiplier: 1 };
    }

    const cleanName = latestMonth.trim().toLowerCase();
    const totalDays = DAYS_IN_MONTH[cleanName] || 30;

    // Detect max day present in rows for latest month
    let maxDayFound = 0;
    if (dims?.month) {
      const mIdx = dims.month.indexOf(latestMonth);
      if (mIdx !== -1) {
        for (const r of rows) {
          if (r[0] === mIdx && r[11] > 0) {
            const day = r[11] % 100;
            if (day > maxDayFound && day <= totalDays) maxDayFound = day;
          }
        }
      }
    }

    // Check if the month matches current system date (e.g. October 2026, today = 14 or 15)
    const today = new Date();
    const currentMonthIdx = today.getMonth(); // 9 for October
    const monthOrderIdx = MONTH_ORDER[cleanName]; // 10 for October (1-indexed)
    const isCurrentCalendarMonth = monthOrderIdx === currentMonthIdx + 1;

    let daysElapsed = maxDayFound || (isCurrentCalendarMonth ? today.getDate() : totalDays);
    if (isCurrentCalendarMonth && today.getDate() > daysElapsed) {
      daysElapsed = today.getDate();
    }

    const daysRemaining = Math.max(0, totalDays - daysElapsed);
    const isPartial = daysRemaining >= 2; // If 2+ days remain, it's an incomplete month!
    const runRateMultiplier = (isPartial && daysElapsed > 0) ? +(totalDays / daysElapsed).toFixed(3) : 1;

    return {
      isPartial,
      monthName: latestMonth,
      daysElapsed,
      totalDays,
      daysRemaining,
      runRateMultiplier,
    };
  }, [latestMonth, dims, rows]);

  /**
   * FORMULA SCRIPT:
   * "Octobeer motn close = current qty / passed days * remaining days"
   *
   * 1. Predicted Remaining Qty = (current qty / passed days) * remaining days
   * 2. Assumption of Overall Month Achievement (Month Close) = current qty + (current qty / passed days * remaining days)
   *                                                          = current qty + Predicted Remaining Qty
   */
  const calculateMonthPrediction = useCallback(
    (currentQty: number, currentVal: number = 0) => {
      const passedDays = inProgressMonthInfo.daysElapsed;
      const remainingDays = inProgressMonthInfo.daysRemaining;

      if (!inProgressMonthInfo.isPartial || passedDays <= 0 || currentQty < 0) {
        return {
          passedDays,
          remainingDays,
          currentQty,
          currentVal,
          dailyRunRateQty: 0,
          dailyRunRateVal: 0,
          predictedRemainingQty: 0,
          estimatedMonthCloseQty: currentQty,
          predictedRemainingVal: 0,
          estimatedMonthCloseVal: currentVal,
        };
      }

      // Formula script: current qty / passed days * remaining days
      const dailyRunRateQty = currentQty / passedDays;
      const predictedRemainingQty = Math.round(dailyRunRateQty * remainingDays);
      const estimatedMonthCloseQty = currentQty + predictedRemainingQty;

      const dailyRunRateVal = currentVal / passedDays;
      const predictedRemainingVal = dailyRunRateVal * remainingDays;
      const estimatedMonthCloseVal = currentVal + predictedRemainingVal;

      return {
        passedDays,
        remainingDays,
        currentQty,
        currentVal,
        dailyRunRateQty: +dailyRunRateQty.toFixed(1),
        dailyRunRateVal,
        predictedRemainingQty,
        estimatedMonthCloseQty,
        predictedRemainingVal,
        estimatedMonthCloseVal,
      };
    },
    [inProgressMonthInfo]
  );

  // All Cities list
  const allCitiesList = useMemo(() => {
    if (!dims?.city) return [];
    const set = new Set<string>();
    rows.forEach((r) => {
      const c = dims.city[r[3]];
      if (c && c !== "General") set.add(c);
    });
    return Array.from(set).sort();
  }, [dims, rows]);

  useEffect(() => {
    if (allCitiesList.length > 0 && !activeDrillCity) {
      setActiveDrillCity(allCitiesList[0]);
    }
    if (allCitiesList.length > 0 && !sourceCity) {
      const def = allCitiesList.find((c) => /mumbai|bengaluru|bangalore|chennai/i.test(c)) || allCitiesList[0];
      setSourceCity(def);
    }
  }, [allCitiesList, activeDrillCity, sourceCity]);

  // Connected filters: each list holds only the values left by the other filters
  // (and by the month window)
  const facets = useMemo(
    () =>
      facetOptions(data, {
        month: filteredMonthsWindow,
        trade: selectedTrades,
        category: selectedCategories,
        city: selectedCities,
        status: selectedStatuses,
      }),
    [data, filteredMonthsWindow, selectedTrades, selectedCategories, selectedCities, selectedStatuses]
  );

  // Options for Dropdowns
  const tradeOptions = useMemo(() => {
    return onlyAvailable((dims?.trade || []).filter((t) => t && t !== "General"), facets.trade).map((t) => ({ key: t, label: t }));
  }, [dims, facets]);

  const categoryOptions = useMemo(() => {
    return onlyAvailable((dims?.category || []).filter((c) => c && c !== "General"), facets.category).map((c) => ({ key: c, label: c }));
  }, [dims, facets]);

  const statusOptions = useMemo(() => {
    return onlyAvailable((dims?.status || []).filter(Boolean), facets.status).map((s) => ({
      key: s,
      label: formatStatusDisplay(s),
    }));
  }, [dims, facets]);

  const cityOptions = useMemo(() => {
    return onlyAvailable(allCitiesList, facets.city).map((c) => ({ key: c, label: c }));
  }, [allCitiesList, facets]);

  /* ============================================================
     CALCULATION ENGINE 1: FULL HISTORY MULTI-MONTH CITY MATRIX
     ============================================================ */
  interface CityFullHistoryData {
    city: string;
    depo: string;
    state: string;
    monthlyDemand: Record<string, number>;
    monthlySupplied: Record<string, number>;
    monthlyPoQty: Record<string, number>;
    monthlyGrnQty: Record<string, number>;
    monthlyFr: Record<string, number>;
    monthlyMoMGrowth: Record<string, number>; // Month -> Growth % vs its previous month
    totalHistoryDemand: number;
    totalHistoryPoQty: number;
    latestActualDemand: number;
    latestProjectedDemand: number;
    predictedRemainingDemand: number;
    latestActualPoQty: number;
    latestProjectedPoQty: number;
    predictedRemainingPoQty: number;
    latestMoMGrowth: number;
    projectedMoMGrowth: number;
    overallGrowthPct: number;
    avgFr: number;
    classification: "LOW" | "STAGNANT" | "HIGH";
    tradeSplitLatest: Record<string, number>;
  }

  const cityFullHistoryList: CityFullHistoryData[] = useMemo(() => {
    if (!dims?.city || rows.length === 0 || filteredMonthsWindow.length === 0) return [];

    const cityMap = new Map<string, {
      monthlyDemand: Record<string, number>;
      monthlySupplied: Record<string, number>;
      monthlyPoQty: Record<string, number>;
      monthlyGrnQty: Record<string, number>;
      tradeDemandLatest: Record<string, number>;
    }>();

    rows.forEach((r) => {
      const cName = dims.city[r[3]];
      const mName = dims.month[r[0]];
      const tName = dims.trade ? dims.trade[r[1]] : "";
      const catName = dims.category ? dims.category[r[4]] : "";
      const sName = dims.sku ? dims.sku[r[6]] : "";
      const stName = dims.status ? dims.status[r[5]] || "" : "";

      if (!cName || cName === "General" || !mName) return;
      if (!filteredMonthsWindow.includes(mName)) return;
      if (selectedTrades.length > 0 && !selectedTrades.includes(tName)) return;
      if (selectedCategories.length > 0 && !selectedCategories.includes(catName)) return;
      if (selectedCities.length > 0 && !selectedCities.includes(cName)) return;
      if (selectedStatuses.length > 0 && !selectedStatuses.includes(stName)) return;
      if (deferredSearchQuery.trim()) {
        const q = deferredSearchQuery.toLowerCase();
        if (!cName.toLowerCase().includes(q) && !sName.toLowerCase().includes(q)) return;
      }

      const poVal = r[8] < 1000 ? r[8] * 100000 : r[8];
      const grnVal = r[10] < 1000 ? r[10] * 100000 : r[10];
      const poQty = r[7] || 0;
      const grnQty = r[9] || 0;

      if (!cityMap.has(cName)) {
        cityMap.set(cName, {
          monthlyDemand: {},
          monthlySupplied: {},
          monthlyPoQty: {},
          monthlyGrnQty: {},
          tradeDemandLatest: {},
        });
      }

      const entry = cityMap.get(cName)!;
      entry.monthlyDemand[mName] = (entry.monthlyDemand[mName] || 0) + poVal;
      entry.monthlySupplied[mName] = (entry.monthlySupplied[mName] || 0) + grnVal;
      entry.monthlyPoQty[mName] = (entry.monthlyPoQty[mName] || 0) + poQty;
      entry.monthlyGrnQty[mName] = (entry.monthlyGrnQty[mName] || 0) + grnQty;

      if (mName === latestMonth && tName) {
        entry.tradeDemandLatest[tName] = (entry.tradeDemandLatest[tName] || 0) + poVal;
      }
    });

    const list: CityFullHistoryData[] = [];

    cityMap.forEach((data, city) => {
      const depoEntry = lookupDepoByCity(city);
      const depo = depoEntry?.depo || "Regional Depo";
      const state = depoEntry?.state || "General";

      const monthlyFr: Record<string, number> = {};
      const monthlyMoMGrowth: Record<string, number> = {};
      let totalHistoryDemand = 0;
      let totalHistorySupplied = 0;
      let totalHistoryPoQty = 0;

      filteredMonthsWindow.forEach((m, idx) => {
        let d = data.monthlyDemand[m] || 0;
        let s = data.monthlySupplied[m] || 0;
        const q = data.monthlyPoQty[m] || 0;

        totalHistoryDemand += d;
        totalHistorySupplied += s;
        totalHistoryPoQty += q;

        monthlyFr[m] = d > 0 ? +((s / d) * 100).toFixed(1) : 0;

        if (idx > 0) {
          const prevM = filteredMonthsWindow[idx - 1];
          const prevD = data.monthlyDemand[prevM] || 0;

          // For the in-progress month (e.g. October with remaining days), do not compute artificial de-growth
          if (m === latestMonth && inProgressMonthInfo.isPartial) {
            monthlyMoMGrowth[m] = 0; // In-progress active tracker
          } else {
            monthlyMoMGrowth[m] = prevD > 0
              ? +(((d - prevD) / prevD) * 100).toFixed(1)
              : d > 0 ? 100 : 0;
          }
        } else {
          monthlyMoMGrowth[m] = 0;
        }
      });

      const firstMonth = filteredMonthsWindow[0];
      const firstVal = data.monthlyDemand[firstMonth] || 0;
      const latestActualDemand = data.monthlyDemand[latestMonth] || 0;
      const latestActualPoQty = data.monthlyPoQty[latestMonth] || 0;

      const passedDays = inProgressMonthInfo.daysElapsed;
      const remainingDays = inProgressMonthInfo.daysRemaining;

      // Formula script:
      // Octobeer motn close = current qty / passed days * remaining days
      // Assumption of Overall Month Achievement = current qty + (current qty / passed days * remaining days)
      const predictedRemainingPoQty = (inProgressMonthInfo.isPartial && passedDays > 0)
        ? Math.round((latestActualPoQty / passedDays) * remainingDays)
        : 0;
      const latestProjectedPoQty = latestActualPoQty + predictedRemainingPoQty;

      const predictedRemainingDemand = (inProgressMonthInfo.isPartial && passedDays > 0)
        ? (latestActualDemand / passedDays) * remainingDays
        : 0;
      const latestProjectedDemand = latestActualDemand + predictedRemainingDemand;

      // When latest month is in-progress (e.g. October), evaluate growth based on completed closed month
      const lastClosedMonth = inProgressMonthInfo.isPartial ? prevMonth : latestMonth;
      const lastClosedVal = data.monthlyDemand[lastClosedMonth] || 0;

      const overallGrowthPct = firstVal > 0
        ? +(((lastClosedVal - firstVal) / firstVal) * 100).toFixed(1)
        : lastClosedVal > 0 ? 100 : 0;

      // Latest MoM Growth evaluates the last closed month vs its predecessor
      const latestMoMGrowth = inProgressMonthInfo.isPartial
        ? (monthlyMoMGrowth[prevMonth] || 0)
        : (monthlyMoMGrowth[latestMonth] || 0);

      // Projected MoM Growth for the in-progress month comparing its projected close vs prevMonth
      const prevClosedPoQty = data.monthlyPoQty[prevMonth] || 0;
      const projectedMoMGrowth = inProgressMonthInfo.isPartial
        ? (prevClosedPoQty > 0
            ? +(((latestProjectedPoQty - prevClosedPoQty) / prevClosedPoQty) * 100).toFixed(1)
            : latestProjectedPoQty > 0 ? 100 : 0)
        : latestMoMGrowth;

      const avgFr = totalHistoryDemand > 0 ? +((totalHistorySupplied / totalHistoryDemand) * 100).toFixed(1) : 0;

      // Classification: Low Growth if negative MoM or negative overall growth
      let classification: "LOW" | "STAGNANT" | "HIGH" = "STAGNANT";
      if (latestMoMGrowth < 0 || overallGrowthPct < 0) {
        classification = "LOW";
      } else if (latestMoMGrowth >= 5 && overallGrowthPct >= 5) {
        classification = "HIGH";
      }

      list.push({
        city,
        depo,
        state,
        monthlyDemand: data.monthlyDemand,
        monthlySupplied: data.monthlySupplied,
        monthlyPoQty: data.monthlyPoQty,
        monthlyGrnQty: data.monthlyGrnQty,
        monthlyFr,
        monthlyMoMGrowth,
        totalHistoryDemand,
        totalHistoryPoQty,
        latestActualDemand,
        latestProjectedDemand,
        predictedRemainingDemand,
        latestActualPoQty,
        latestProjectedPoQty,
        predictedRemainingPoQty,
        latestMoMGrowth,
        projectedMoMGrowth,
        overallGrowthPct,
        avgFr,
        classification,
        tradeSplitLatest: data.tradeDemandLatest,
      });
    });

    return list.sort((a, b) => a.latestMoMGrowth - b.latestMoMGrowth);
  }, [dims, rows, filteredMonthsWindow, latestMonth, prevMonth, inProgressMonthInfo, selectedTrades, selectedCategories, selectedCities, selectedStatuses, deferredSearchQuery]);

  /* ============================================================
     CALCULATION ENGINE 2: CITY SKU MATRIX (ALL AVAILABLE MONTHS)
     ============================================================ */
  interface CitySkuMultiMonth {
    skuName: string;
    mmdCode: string;
    canonicalName: string;
    category: string;
    icon: string | null;
    city: string;
    monthlyQty: Record<string, number>;
    monthlyVal: Record<string, number>;
    monthlyFr: Record<string, number>;
    totalPoQty: number;
    totalDemandVal: number;
    latestQty: number;
    latestProjectedQty: number;
    predictedRemainingQty: number;
    latestDemandVal: number;
    latestProjectedVal: number;
    predictedRemainingVal: number;
    latestQtyDiff: number;
    latestQtyGrowthPct: number;
    overallGrowthPct: number;
    latestFr: number;
    avgFr: number;
    trades: string[];
    isLow: boolean;
    isGrowing: boolean;
    diagnosis: string;
    unitsPerBox?: number | null;
  }

  const activeCitySkuList: { lowSkus: CitySkuMultiMonth[]; growingSkus: CitySkuMultiMonth[] } = useMemo(() => {
    if (!dims?.sku || !activeDrillCity || filteredMonthsWindow.length === 0) {
      return { lowSkus: [], growingSkus: [] };
    }

    const skuMap = new Map<string, {
      category: string;
      trades: Set<string>;
      monthlyQty: Record<string, number>;
      monthlyVal: Record<string, number>;
      monthlyGrnVal: Record<string, number>;
      monthlyGrnQty: Record<string, number>;
    }>();

    rows.forEach((r) => {
      const cName = dims.city[r[3]];
      if (cName !== activeDrillCity) return;

      const sName = dims.sku[r[6]];
      const mName = dims.month[r[0]];
      const tName = dims.trade ? dims.trade[r[1]] : "";
      const catName = dims.category ? dims.category[r[4]] : "Dairy";
      const stName = dims.status ? dims.status[r[5]] || "" : "";

      if (!sName || !mName || !filteredMonthsWindow.includes(mName)) return;
      if (selectedTrades.length > 0 && !selectedTrades.includes(tName)) return;
      if (selectedCategories.length > 0 && !selectedCategories.includes(catName)) return;
      if (selectedStatuses.length > 0 && !selectedStatuses.includes(stName)) return;

      const poVal = r[8] < 1000 ? r[8] * 100000 : r[8];
      const grnVal = r[10] < 1000 ? r[10] * 100000 : r[10];
      const poQty = r[7] || 0;
      const grnQty = r[9] || 0;

      if (!skuMap.has(sName)) {
        skuMap.set(sName, {
          category: catName,
          trades: new Set<string>(),
          monthlyQty: {},
          monthlyVal: {},
          monthlyGrnVal: {},
          monthlyGrnQty: {},
        });
      }

      const item = skuMap.get(sName)!;
      if (tName) item.trades.add(tName);
      item.monthlyQty[mName] = (item.monthlyQty[mName] || 0) + poQty;
      item.monthlyVal[mName] = (item.monthlyVal[mName] || 0) + poVal;
      item.monthlyGrnQty[mName] = (item.monthlyGrnQty[mName] || 0) + grnQty;
      item.monthlyGrnVal[mName] = (item.monthlyGrnVal[mName] || 0) + grnVal;
    });

    const lowSkus: CitySkuMultiMonth[] = [];
    const growingSkus: CitySkuMultiMonth[] = [];

    skuMap.forEach((val, skuName) => {
      const mmd = lookupMmd(skuName);
      const mmdCode = mmd?.code || "SKU";
      const canonicalName = mmd?.name || skuName;
      const icon = matchSkuIcon(canonicalName);
      const boxInfo = lookupBoxQty(mmdCode) || lookupBoxQty(canonicalName) || lookupBoxQty(skuName);
      const unitsPerBox = boxInfo?.unitsPerBox || null;

      const monthlyFr: Record<string, number> = {};
      let totalPoQty = 0;
      let totalDemandVal = 0;
      let totalGrnVal = 0;

      filteredMonthsWindow.forEach((m) => {
        const v = val.monthlyVal[m] || 0;
        const gv = val.monthlyGrnVal[m] || 0;
        const q = val.monthlyQty[m] || 0;

        totalDemandVal += v;
        totalGrnVal += gv;
        totalPoQty += q;

        monthlyFr[m] = v > 0 ? +((gv / v) * 100).toFixed(1) : 0;
      });

      const firstMonth = filteredMonthsWindow[0];
      const firstVal = val.monthlyVal[firstMonth] || 0;
      const latestQty = val.monthlyQty[latestMonth] || 0;
      const latestDemandVal = val.monthlyVal[latestMonth] || 0;

      const passedDays = inProgressMonthInfo.daysElapsed;
      const remainingDays = inProgressMonthInfo.daysRemaining;

      // Formula script:
      // Octobeer motn close = current qty / passed days * remaining days
      // Overall Month Close Assumption = current qty + (current qty / passed days * remaining days)
      const predictedRemainingQty = (inProgressMonthInfo.isPartial && passedDays > 0)
        ? Math.round((latestQty / passedDays) * remainingDays)
        : 0;
      const latestProjectedQty = latestQty + predictedRemainingQty;

      const predictedRemainingVal = (inProgressMonthInfo.isPartial && passedDays > 0)
        ? (latestDemandVal / passedDays) * remainingDays
        : 0;
      const latestProjectedVal = latestDemandVal + predictedRemainingVal;

      // When latest month is in-progress (e.g. October with remaining days), evaluate completed closed months
      const lastClosedMonth = inProgressMonthInfo.isPartial ? prevMonth : latestMonth;
      const prevClosedMonth = inProgressMonthInfo.isPartial
        ? (filteredMonthsWindow.length >= 3 ? filteredMonthsWindow[filteredMonthsWindow.length - 3] : "")
        : prevMonth;

      const compareTargetQty = val.monthlyQty[lastClosedMonth] || 0;
      const compareBaseQty = prevClosedMonth ? (val.monthlyQty[prevClosedMonth] || 0) : compareTargetQty;

      const latestQtyDiff = compareTargetQty - compareBaseQty;
      const latestQtyGrowthPct = compareBaseQty > 0
        ? +(((compareTargetQty - compareBaseQty) / compareBaseQty) * 100).toFixed(1)
        : compareTargetQty > 0 ? 100 : 0;

      const compareTargetVal = val.monthlyVal[lastClosedMonth] || 0;
      const overallGrowthPct = firstVal > 0
        ? +(((compareTargetVal - firstVal) / firstVal) * 100).toFixed(1)
        : compareTargetVal > 0 ? 100 : 0;

      const latestFr = monthlyFr[latestMonth] || 0;
      const avgFr = totalDemandVal > 0 ? +((totalGrnVal / totalDemandVal) * 100).toFixed(1) : 0;

      let diagnosis = "";
      if (inProgressMonthInfo.isPartial && latestQty === 0 && (val.monthlyQty[lastClosedMonth] || 0) > 0) {
        diagnosis = `⚠️ 0 Orders so far in ${latestMonth} (${inProgressMonthInfo.daysRemaining}d left)`;
      } else if (!inProgressMonthInfo.isPartial && (val.monthlyQty[prevMonth] || 0) > 0 && latestQty === 0) {
        diagnosis = `🛑 Wiped Out (Zero Orders in ${latestMonth})`;
      } else if (monthlyFr[lastClosedMonth] < 75 && latestQtyDiff < 0) {
        diagnosis = `⚠️ PO Cut Due to Low Prev FR (${monthlyFr[lastClosedMonth]}%)`;
      } else if (latestQtyGrowthPct <= -40) {
        diagnosis = `📉 Severe Order Drop (${latestQtyGrowthPct}%)`;
      } else if (latestQtyGrowthPct < 0) {
        diagnosis = "🔻 Moderate De-growth";
      } else if (latestQtyGrowthPct >= 50) {
        diagnosis = "🔥 High Velocity Acceleration";
      } else if (latestQtyGrowthPct > 0) {
        diagnosis = "📈 Positive Expansion";
      } else {
        diagnosis = "⚪ Stable Run-Rate";
      }

      const isLow = latestQtyDiff < 0 || (compareBaseQty > 0 && compareTargetQty === 0);
      const isGrowing = latestQtyDiff > 0;

      const itemRecord: CitySkuMultiMonth = {
        skuName,
        mmdCode,
        canonicalName,
        category: val.category,
        icon,
        city: activeDrillCity,
        monthlyQty: val.monthlyQty,
        monthlyVal: val.monthlyVal,
        monthlyFr,
        totalPoQty,
        totalDemandVal,
        latestQty,
        latestProjectedQty,
        predictedRemainingQty,
        latestDemandVal,
        latestProjectedVal,
        predictedRemainingVal,
        latestQtyDiff,
        latestQtyGrowthPct,
        overallGrowthPct,
        latestFr,
        avgFr,
        trades: Array.from(val.trades),
        isLow,
        isGrowing,
        diagnosis,
        unitsPerBox,
      };

      if (isLow) {
        lowSkus.push(itemRecord);
      } else if (isGrowing) {
        growingSkus.push(itemRecord);
      }
    });

    lowSkus.sort((a, b) => a.latestQtyDiff - b.latestQtyDiff);
    growingSkus.sort((a, b) => b.latestQtyDiff - a.latestQtyDiff);

    return { lowSkus, growingSkus };
  }, [dims, rows, activeDrillCity, filteredMonthsWindow, latestMonth, prevMonth, inProgressMonthInfo, selectedTrades, selectedCategories, selectedStatuses]);

  // Overall Network Rollup for Current Month Run-Rate Prediction
  const networkMonthPrediction = useMemo(() => {
    if (!inProgressMonthInfo.isPartial || !latestMonth || cityFullHistoryList.length === 0) {
      return { totalActualQty: 0, totalPredRemQty: 0, totalEstCloseQty: 0, totalActualVal: 0, totalEstCloseVal: 0 };
    }

    let totalActualQty = 0;
    let totalActualVal = 0;

    cityFullHistoryList.forEach((c) => {
      totalActualQty += c.monthlyPoQty[latestMonth] || 0;
      totalActualVal += c.monthlyDemand[latestMonth] || 0;
    });

    const passedDays = inProgressMonthInfo.daysElapsed;
    const remainingDays = inProgressMonthInfo.daysRemaining;

    // Formula script:
    // Predicted Remaining = current qty / passed days * remaining days
    // Overall Month Close Assumption = current qty + (current qty / passed days * remaining days)
    const totalPredRemQty = passedDays > 0 ? Math.round((totalActualQty / passedDays) * remainingDays) : 0;
    const totalEstCloseQty = totalActualQty + totalPredRemQty;

    const totalPredRemVal = passedDays > 0 ? (totalActualVal / passedDays) * remainingDays : 0;
    const totalEstCloseVal = totalActualVal + totalPredRemVal;

    return {
      totalActualQty,
      totalPredRemQty,
      totalEstCloseQty,
      totalActualVal,
      totalEstCloseVal,
    };
  }, [inProgressMonthInfo, latestMonth, cityFullHistoryList]);

  /* ============================================================
     CALCULATION ENGINE 3: CATEGORY NON-GROWING SKUS ACROSS ALL MONTHS
     ============================================================ */
  interface CategoryMultiMonth {
    category: string;
    monthlyDemand: Record<string, number>;
    monthlyQty: Record<string, number>;
    totalHistoryDemand: number;
    totalSkusCount: number;
    nonGrowingSkusCount: number;
    nonGrowingValLoss: number;
    overallGrowthPct: number;
    nonGrowingSkus: {
      skuName: string;
      mmdCode: string;
      icon: string | null;
      monthlyQty: Record<string, number>;
      monthlyVal: Record<string, number>;
      latestQty: number;
      latestQtyDiff: number;
      valLoss: number;
      overallGrowthPct: number;
      latestFr: number;
    }[];
  }

  const categoryAnalysisList: CategoryMultiMonth[] = useMemo(() => {
    if (!dims?.category || filteredMonthsWindow.length === 0) return [];

    const catMap = new Map<string, {
      monthlyDemand: Record<string, number>;
      monthlyQty: Record<string, number>;
      skuMap: Map<string, {
        monthlyQty: Record<string, number>;
        monthlyVal: Record<string, number>;
        monthlyGrnVal: Record<string, number>;
      }>;
    }>();

    rows.forEach((r) => {
      const catName = dims.category[r[4]];
      const mName = dims.month[r[0]];
      const sName = dims.sku[r[6]];
      const cName = dims.city[r[3]];
      const tName = dims.trade ? dims.trade[r[1]] : "";
      const stName = dims.status ? dims.status[r[5]] || "" : "";

      if (!catName || catName === "General" || !mName || !sName) return;
      if (!filteredMonthsWindow.includes(mName)) return;
      if (selectedTrades.length > 0 && !selectedTrades.includes(tName)) return;
      if (selectedCities.length > 0 && !selectedCities.includes(cName)) return;
      if (selectedStatuses.length > 0 && !selectedStatuses.includes(stName)) return;

      const poVal = r[8] < 1000 ? r[8] * 100000 : r[8];
      const grnVal = r[10] < 1000 ? r[10] * 100000 : r[10];
      const poQty = r[7] || 0;

      if (!catMap.has(catName)) {
        catMap.set(catName, {
          monthlyDemand: {},
          monthlyQty: {},
          skuMap: new Map(),
        });
      }

      const cEntry = catMap.get(catName)!;
      cEntry.monthlyDemand[mName] = (cEntry.monthlyDemand[mName] || 0) + poVal;
      cEntry.monthlyQty[mName] = (cEntry.monthlyQty[mName] || 0) + poQty;

      if (!cEntry.skuMap.has(sName)) {
        cEntry.skuMap.set(sName, {
          monthlyQty: {},
          monthlyVal: {},
          monthlyGrnVal: {},
        });
      }

      const sEntry = cEntry.skuMap.get(sName)!;
      sEntry.monthlyQty[mName] = (sEntry.monthlyQty[mName] || 0) + poQty;
      sEntry.monthlyVal[mName] = (sEntry.monthlyVal[mName] || 0) + poVal;
      sEntry.monthlyGrnVal[mName] = (sEntry.monthlyGrnVal[mName] || 0) + grnVal;
    });

    const result: CategoryMultiMonth[] = [];

    catMap.forEach((data, category) => {
      const nonGrowingSkus: CategoryMultiMonth["nonGrowingSkus"] = [];
      let nonGrowingValLoss = 0;
      let totalHistoryDemand = 0;

      filteredMonthsWindow.forEach((m) => {
        totalHistoryDemand += data.monthlyDemand[m] || 0;
      });

      const firstMonth = filteredMonthsWindow[0];
      const firstCatVal = data.monthlyDemand[firstMonth] || 0;
      const lastClosedMonth = inProgressMonthInfo.isPartial ? prevMonth : latestMonth;
      const prevClosedMonth = inProgressMonthInfo.isPartial
        ? (filteredMonthsWindow.length >= 3 ? filteredMonthsWindow[filteredMonthsWindow.length - 3] : "")
        : prevMonth;

      const compareCatVal = data.monthlyDemand[lastClosedMonth] || 0;

      const overallGrowthPct = firstCatVal > 0
        ? +(((compareCatVal - firstCatVal) / firstCatVal) * 100).toFixed(1)
        : 0;

      data.skuMap.forEach((sData, skuName) => {
        const firstSkuVal = sData.monthlyVal[firstMonth] || 0;
        const compareSkuVal = sData.monthlyVal[lastClosedMonth] || 0;
        const compareSkuQty = sData.monthlyQty[lastClosedMonth] || 0;

        const prevSkuQty = prevClosedMonth ? (sData.monthlyQty[prevClosedMonth] || 0) : compareSkuQty;
        const latestQtyDiff = compareSkuQty - prevSkuQty;

        const prevSkuVal = prevClosedMonth ? (sData.monthlyVal[prevClosedMonth] || 0) : firstSkuVal;
        const valDiff = compareSkuVal - prevSkuVal;

        const latestSkuQty = sData.monthlyQty[latestMonth] || 0;
        const latestSkuVal = sData.monthlyVal[latestMonth] || 0;

        if (latestQtyDiff < 0 || compareSkuVal < firstSkuVal || (compareSkuQty === 0 && prevSkuQty > 0)) {
          const loss = Math.abs(Math.min(0, valDiff));
          nonGrowingValLoss += loss;

          const mmd = lookupMmd(skuName);
          const icon = matchSkuIcon(mmd?.name || skuName);

          const skuGrowthPct = firstSkuVal > 0
            ? +(((compareSkuVal - firstSkuVal) / firstSkuVal) * 100).toFixed(1)
            : -100;

          const latestFr = latestSkuVal > 0
            ? +(((sData.monthlyGrnVal[latestMonth] || 0) / latestSkuVal) * 100).toFixed(1)
            : 0;

          nonGrowingSkus.push({
            skuName,
            mmdCode: mmd?.code || "SKU",
            icon,
            monthlyQty: sData.monthlyQty,
            monthlyVal: sData.monthlyVal,
            latestQty: latestSkuQty,
            latestQtyDiff,
            valLoss: loss,
            overallGrowthPct: skuGrowthPct,
            latestFr,
          });
        }
      });

      nonGrowingSkus.sort((a, b) => a.latestQtyDiff - b.latestQtyDiff);

      result.push({
        category,
        monthlyDemand: data.monthlyDemand,
        monthlyQty: data.monthlyQty,
        totalHistoryDemand,
        totalSkusCount: data.skuMap.size,
        nonGrowingSkusCount: nonGrowingSkus.length,
        nonGrowingValLoss,
        overallGrowthPct,
        nonGrowingSkus,
      });
    });

    return result.sort((a, b) => b.nonGrowingValLoss - a.nonGrowingValLoss);
  }, [dims, rows, filteredMonthsWindow, latestMonth, prevMonth, inProgressMonthInfo, selectedTrades, selectedCities, selectedStatuses]);

  /* ============================================================
     CALCULATION ENGINE 4: CROSS-CITY NEAR-CITY SKU WHITE SPACE
     ============================================================ */
  interface WhiteSpaceOpportunity {
    skuName: string;
    mmdCode: string;
    canonicalName: string;
    category: string;
    icon: string | null;
    sourceCity: string;
    targetNearCity: string;
    nearReason: string;
    sourceMonthlyQty: Record<string, number>;
    sourceMonthlyDemand: Record<string, number>;
    sourceLatestDemand: number;
    sourceLatestQty: number;
    sourceLatestFr: number;
    sourceTrades: string[];
    targetStatus: "NOT_ORDERED" | "ZERO_SUPPLY";
    estimatedNearCityVal: number;
  }

  const nearCitiesForSource = useMemo(() => {
    if (!sourceCity) return [];
    return getNearCities(sourceCity, allCitiesList);
  }, [sourceCity, allCitiesList]);

  useEffect(() => {
    if (nearCitiesForSource.length > 0) {
      setTargetNearCity(nearCitiesForSource[0].city);
    } else {
      const fallback = allCitiesList.find((c) => c !== sourceCity) || "";
      setTargetNearCity(fallback);
    }
  }, [sourceCity, nearCitiesForSource, allCitiesList]);

  const whiteSpaceOpportunities: WhiteSpaceOpportunity[] = useMemo(() => {
    if (!dims?.sku || !sourceCity || rows.length === 0) return [];

    const citySkuStats = new Map<string, Map<string, {
      category: string;
      monthlyDemand: Record<string, number>;
      monthlyQty: Record<string, number>;
      monthlyGrnVal: Record<string, number>;
      trades: Set<string>;
    }>>();

    const targetCitiesToTest: { city: string; reason: string }[] = nearCityAutoMode
      ? nearCitiesForSource
      : targetNearCity ? [{ city: targetNearCity, reason: "Manual Target City" }] : [];

    if (targetCitiesToTest.length === 0) return [];

    const monitoredCities = new Set<string>([sourceCity, ...targetCitiesToTest.map((t) => t.city)]);

    rows.forEach((r) => {
      const cName = dims.city[r[3]];
      const mName = dims.month[r[0]];
      const sName = dims.sku[r[6]];
      const tName = dims.trade ? dims.trade[r[1]] : "";
      const catName = dims.category ? dims.category[r[4]] : "Dairy";
      const stName = dims.status ? dims.status[r[5]] || "" : "";

      if (!cName || !monitoredCities.has(cName) || !sName) return;
      if (!filteredMonthsWindow.includes(mName)) return;
      if (selectedTrades.length > 0 && !selectedTrades.includes(tName)) return;
      if (selectedCategories.length > 0 && !selectedCategories.includes(catName)) return;
      if (selectedStatuses.length > 0 && !selectedStatuses.includes(stName)) return;

      const poVal = r[8] < 1000 ? r[8] * 100000 : r[8];
      const grnVal = r[10] < 1000 ? r[10] * 100000 : r[10];
      const poQty = r[7] || 0;

      if (!citySkuStats.has(cName)) {
        citySkuStats.set(cName, new Map());
      }
      const sMap = citySkuStats.get(cName)!;
      if (!sMap.has(sName)) {
        sMap.set(sName, {
          category: catName,
          monthlyDemand: {},
          monthlyQty: {},
          monthlyGrnVal: {},
          trades: new Set(),
        });
      }
      const item = sMap.get(sName)!;
      item.monthlyDemand[mName] = (item.monthlyDemand[mName] || 0) + poVal;
      item.monthlyQty[mName] = (item.monthlyQty[mName] || 0) + poQty;
      item.monthlyGrnVal[mName] = (item.monthlyGrnVal[mName] || 0) + grnVal;
      if (tName) item.trades.add(tName);
    });

    const sourceSkuMap = citySkuStats.get(sourceCity) || new Map();
    const opportunities: WhiteSpaceOpportunity[] = [];

    targetCitiesToTest.forEach(({ city: targetC, reason }) => {
      const targetSkuMap = citySkuStats.get(targetC) || new Map();

      sourceSkuMap.forEach((sData, skuName) => {
        let sourceLatestDemand = sData.monthlyDemand[latestMonth] || 0;
        let sourceLatestQty = sData.monthlyQty[latestMonth] || 0;

        // Fallback to highest monthly demand if latest month had 0
        if (sourceLatestDemand === 0) {
          filteredMonthsWindow.forEach((m) => {
            if ((sData.monthlyDemand[m] || 0) > sourceLatestDemand) {
              sourceLatestDemand = sData.monthlyDemand[m] || 0;
              sourceLatestQty = sData.monthlyQty[m] || 0;
            }
          });
        }

        const sourceValLakh = sourceLatestDemand / 100000;
        if (sourceValLakh < minSourceValLakh) return;

        const targetData = targetSkuMap.get(skuName);
        let targetTotalUnits = 0;
        if (targetData) {
          filteredMonthsWindow.forEach((m) => {
            targetTotalUnits += targetData.monthlyQty[m] || 0;
          });
        }

        if (targetTotalUnits === 0) {
          const mmd = lookupMmd(skuName);
          const icon = matchSkuIcon(mmd?.name || skuName);
          const sourceLatestGrn = sData.monthlyGrnVal[latestMonth] || 0;
          const sourceLatestFr = sourceLatestDemand > 0 ? +((sourceLatestGrn / (sData.monthlyDemand[latestMonth] || 1)) * 100).toFixed(1) : 0;
          const estimatedNearCityVal = Math.round(sourceLatestDemand * 0.65);

          opportunities.push({
            skuName,
            mmdCode: mmd?.code || "SKU",
            canonicalName: mmd?.name || skuName,
            category: sData.category,
            icon,
            sourceCity,
            targetNearCity: targetC,
            nearReason: reason,
            sourceMonthlyQty: sData.monthlyQty,
            sourceMonthlyDemand: sData.monthlyDemand,
            sourceLatestDemand: Math.round(sourceLatestDemand),
            sourceLatestQty: Math.round(sourceLatestQty),
            sourceLatestFr,
            sourceTrades: Array.from(sData.trades),
            targetStatus: "NOT_ORDERED",
            estimatedNearCityVal,
          });
        }
      });
    });

    return opportunities.sort((a, b) => b.sourceLatestDemand - a.sourceLatestDemand);
  }, [dims, rows, sourceCity, targetNearCity, nearCityAutoMode, nearCitiesForSource, latestMonth, filteredMonthsWindow, inProgressMonthInfo, minSourceValLakh, selectedTrades, selectedCategories, selectedStatuses]);

  /* ============================================================
     CALCULATION ENGINE 5: MULTI-MONTH ORDERED QTY DROP ALERT
     (Proration aware: does not falsely report drops on incomplete months)
     ============================================================ */
  interface MoMQtyDropMultiMonth {
    skuName: string;
    mmdCode: string;
    canonicalName: string;
    category: string;
    icon: string | null;
    city: string;
    trade: string;
    monthlyQty: Record<string, number>;
    monthlyVal: Record<string, number>;
    monthlyFr: Record<string, number>;
    peakQty: number;
    peakMonth: string;
    latestQty: number;
    latestProjectedQty: number;
    prevQty: number;
    latestQtyDrop: number;
    latestQtyDropPct: number;
    totalLostFromPeak: number;
    severity: "WIPED_OUT" | "SEVERE" | "MODERATE";
    rootCause: string;
    unitsPerBox?: number | null;
  }

  const momQtyDropList: MoMQtyDropMultiMonth[] = useMemo(() => {
    if (!dims?.sku || rows.length === 0 || filteredMonthsWindow.length === 0) return [];

    const comboMap = new Map<string, {
      skuName: string;
      category: string;
      city: string;
      trade: string;
      monthlyQty: Record<string, number>;
      monthlyVal: Record<string, number>;
      monthlyGrnVal: Record<string, number>;
    }>();

    rows.forEach((r) => {
      const mName = dims.month[r[0]];
      if (!filteredMonthsWindow.includes(mName)) return;

      const sName = dims.sku[r[6]];
      const cName = dims.city[r[3]];
      const tName = dims.trade ? dims.trade[r[1]] : "General";
      const catName = dims.category ? dims.category[r[4]] : "Dairy";
      const stName = dims.status ? dims.status[r[5]] || "" : "";

      if (!sName || !cName || cName === "General") return;
      if (selectedTrades.length > 0 && !selectedTrades.includes(tName)) return;
      if (selectedCategories.length > 0 && !selectedCategories.includes(catName)) return;
      if (selectedCities.length > 0 && !selectedCities.includes(cName)) return;
      if (selectedStatuses.length > 0 && !selectedStatuses.includes(stName)) return;
      if (deferredSearchQuery.trim()) {
        const q = deferredSearchQuery.toLowerCase();
        if (!sName.toLowerCase().includes(q) && !cName.toLowerCase().includes(q)) return;
      }

      const key = `${r[6]}_${r[3]}_${r[1]}`;
      if (!comboMap.has(key)) {
        comboMap.set(key, {
          skuName: sName,
          category: catName,
          city: cName,
          trade: tName,
          monthlyQty: {},
          monthlyVal: {},
          monthlyGrnVal: {},
        });
      }

      const poVal = r[8] < 1000 ? r[8] * 100000 : r[8];
      const grnVal = r[10] < 1000 ? r[10] * 100000 : r[10];
      const poQty = r[7] || 0;

      const item = comboMap.get(key)!;
      item.monthlyQty[mName] = (item.monthlyQty[mName] || 0) + poQty;
      item.monthlyVal[mName] = (item.monthlyVal[mName] || 0) + poVal;
      item.monthlyGrnVal[mName] = (item.monthlyGrnVal[mName] || 0) + grnVal;
    });

    const drops: MoMQtyDropMultiMonth[] = [];

    comboMap.forEach((item) => {
      let peakQty = 0;
      let peakMonth = filteredMonthsWindow[0];
      const monthlyFr: Record<string, number> = {};

      filteredMonthsWindow.forEach((m) => {
        const q = item.monthlyQty[m] || 0;
        const v = item.monthlyVal[m] || 0;
        const gv = item.monthlyGrnVal[m] || 0;

        if (q > peakQty) {
          peakQty = q;
          peakMonth = m;
        }

        monthlyFr[m] = v > 0 ? +((gv / v) * 100).toFixed(1) : 0;
      });

      const latestQty = item.monthlyQty[latestMonth] || 0;
      const prevQtyVal = prevMonth ? (item.monthlyQty[prevMonth] || 0) : latestQty;
      const passedDays = inProgressMonthInfo.daysElapsed;
      const remainingDays = inProgressMonthInfo.daysRemaining;
      const predictedRemainingQty = (inProgressMonthInfo.isPartial && passedDays > 0)
        ? Math.round((latestQty / passedDays) * remainingDays)
        : 0;
      const latestProjectedQty = latestQty + predictedRemainingQty;

      // When latest month is in-progress (e.g. October with remaining days), evaluate completed closed months
      const lastClosedMonth = inProgressMonthInfo.isPartial ? prevMonth : latestMonth;
      const prevClosedMonth = inProgressMonthInfo.isPartial
        ? (filteredMonthsWindow.length >= 3 ? filteredMonthsWindow[filteredMonthsWindow.length - 3] : "")
        : prevMonth;

      const compareTargetQty = item.monthlyQty[lastClosedMonth] || 0;
      const compareBaseQty = prevClosedMonth ? (item.monthlyQty[prevClosedMonth] || 0) : compareTargetQty;

      // Has a genuine drop in closed months
      if (compareBaseQty > compareTargetQty || (peakQty > 0 && compareTargetQty < peakQty * 0.7)) {
        const latestQtyDrop = compareBaseQty - compareTargetQty;
        const latestQtyDropPct = compareBaseQty > 0 ? +((latestQtyDrop / compareBaseQty) * 100).toFixed(1) : 0;
        const totalLostFromPeak = Math.max(0, peakQty - compareTargetQty);

        let severity: "WIPED_OUT" | "SEVERE" | "MODERATE" = "MODERATE";
        if (latestQty === 0 && compareTargetQty > 0) {
          severity = "WIPED_OUT";
        } else if (latestQtyDropPct >= 50 || (peakQty > 0 && compareTargetQty < peakQty * 0.4)) {
          severity = "SEVERE";
        }

        if (dropSeverity === "wiped" && severity !== "WIPED_OUT") return;
        if (dropSeverity === "severe" && severity !== "SEVERE") return;
        if (dropSeverity === "moderate" && severity !== "MODERATE") return;

        const prevFr = prevMonth ? (monthlyFr[prevMonth] || 0) : 0;
        let rootCause = "";
        if (inProgressMonthInfo.isPartial && latestQty === 0 && compareTargetQty > 0) {
          rootCause = `⚠️ Zero POs so far in ${latestMonth} (${inProgressMonthInfo.daysRemaining}d remaining)`;
        } else if (!inProgressMonthInfo.isPartial && latestQty === 0) {
          rootCause = `🛑 Dark Store Delisting / Discontinued in ${latestMonth}`;
        } else if (prevFr < 70 && prevFr > 0) {
          rootCause = `⚠️ Penalized for ${prevFr}% Fill Rate in ${prevMonth}`;
        } else if (latestQtyDropPct >= 50) {
          rootCause = `📉 Severe Demand Cut (-${latestQtyDropPct}% in ${lastClosedMonth})`;
        } else {
          rootCause = "🔻 Organic Volume Decline";
        }

        const mmd = lookupMmd(item.skuName);
        const mmdCode = mmd?.code || "SKU";
        const canonicalName = mmd?.name || item.skuName;
        const icon = matchSkuIcon(canonicalName);
        const boxInfo = lookupBoxQty(mmdCode) || lookupBoxQty(canonicalName) || lookupBoxQty(item.skuName);
        const unitsPerBox = boxInfo?.unitsPerBox || null;

        drops.push({
          skuName: item.skuName,
          mmdCode,
          canonicalName,
          category: item.category,
          icon,
          city: item.city,
          trade: item.trade,
          monthlyQty: item.monthlyQty,
          monthlyVal: item.monthlyVal,
          monthlyFr,
          peakQty,
          peakMonth,
          latestQty,
          latestProjectedQty,
          prevQty: compareBaseQty,
          latestQtyDrop,
          latestQtyDropPct,
          totalLostFromPeak,
          severity,
          rootCause,
          unitsPerBox,
        });
      }
    });

    return drops.sort((a, b) => b.latestQtyDrop - a.latestQtyDrop);
  }, [dims, rows, filteredMonthsWindow, latestMonth, prevMonth, inProgressMonthInfo, selectedTrades, selectedCategories, selectedCities, selectedStatuses, deferredSearchQuery, dropSeverity]);

  /* ============================================================
     EXPORT FULL MULTI-MONTH EXCEL WORKBOOK
     ============================================================ */
  const handleExportExcel = async () => {
    // Loaded on demand: xlsx is large and only needed when exporting.
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();

    const cityDataRows = cityFullHistoryList.map((c) => {
      const rowObj: Record<string, any> = {
        City: c.city,
        State: c.state,
        Depot: c.depo,
        Classification: c.classification,
      };

      filteredMonthsWindow.forEach((m) => {
        rowObj[`Demand ${m} (₹L)`] = +((c.monthlyDemand[m] || 0) / 100000).toFixed(2);
        rowObj[`Qty ${m} (Units)`] = c.monthlyPoQty[m] || 0;
        rowObj[`FR ${m} %`] = c.monthlyFr[m] || 0;
      });

      if (inProgressMonthInfo.isPartial) {
        rowObj[`${latestMonth} Status`] = `In-Progress (${inProgressMonthInfo.daysRemaining}d left)`;
        rowObj[`${latestMonth} Remaining Prediction (Units) [Formula: Qty / Passed * Rem]`] = c.predictedRemainingPoQty;
        rowObj[`${latestMonth} Est Month Close Assumption (Units)`] = c.latestProjectedPoQty;
        rowObj[`${latestMonth} Est Month Close Demand (₹L)`] = +((c.latestProjectedDemand || 0) / 100000).toFixed(2);
        rowObj[`${latestMonth} Projected MoM Growth %`] = c.projectedMoMGrowth;
      }

      rowObj["Latest MoM Growth %"] = c.latestMoMGrowth;
      rowObj["Total Longitudinal Growth %"] = c.overallGrowthPct;
      rowObj["Avg Fill Rate %"] = c.avgFr;

      return rowObj;
    });
    const ws1 = XLSX.utils.json_to_sheet(cityDataRows);
    XLSX.utils.book_append_sheet(wb, ws1, "All Months City Growth");

    const whiteSpaceRows = whiteSpaceOpportunities.map((w) => {
      const rowObj: Record<string, any> = {
        "SKU Code": w.mmdCode,
        "SKU Name": w.canonicalName,
        Category: w.category,
        "Available In (Source City)": w.sourceCity,
        "Missing In (Near City)": w.targetNearCity,
        "Geographic Cluster Link": w.nearReason,
        "Target Status": "UNLISTED / ZERO ORDERS",
        "Est. Opportunity (₹ Lakh)": +(w.estimatedNearCityVal / 100000).toFixed(2),
        "Source Trades": w.sourceTrades.join(", "),
      };

      filteredMonthsWindow.forEach((m) => {
        rowObj[`Source Demand ${m} (₹L)`] = +((w.sourceMonthlyDemand[m] || 0) / 100000).toFixed(2);
        rowObj[`Source Qty ${m}`] = w.sourceMonthlyQty[m] || 0;
      });

      return rowObj;
    });
    const ws2 = XLSX.utils.json_to_sheet(whiteSpaceRows);
    XLSX.utils.book_append_sheet(wb, ws2, "Near City Availability Gaps");

    const dropRows = momQtyDropList.map((d) => {
      const rowObj: Record<string, any> = {
        "SKU Code": d.mmdCode,
        "SKU Name": d.canonicalName,
        Category: d.category,
        City: d.city,
        Trade: d.trade,
        Severity: d.severity,
        "Peak Qty": d.peakQty,
        "Peak Month": d.peakMonth,
        [`Prev Qty (${prevMonth})`]: d.prevQty,
        [`Latest Qty (${latestMonth})`]: d.latestQty,
        "Latest Qty Drop": d.latestQtyDrop,
        "Latest Drop %": d.latestQtyDropPct,
        "Total Lost from Peak": d.totalLostFromPeak,
        "Diagnostic Root Cause": d.rootCause,
      };

      filteredMonthsWindow.forEach((m) => {
        rowObj[`Qty ${m}`] = d.monthlyQty[m] || 0;
        rowObj[`FR ${m} %`] = d.monthlyFr[m] || 0;
      });

      return rowObj;
    });
    const ws3 = XLSX.utils.json_to_sheet(dropRows);
    XLSX.utils.book_append_sheet(wb, ws3, "All Months Qty Drops");

    XLSX.writeFile(wb, `MilkyMist_FullHistory_GrowthIntel_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const handleCopyPitch = (opp: WhiteSpaceOpportunity) => {
    const text = `🚨 Cross-City Expansion Pitch:
Product: ${opp.canonicalName} (${opp.mmdCode})
Category: ${opp.category}
Current Performance: Active in ${opp.sourceCity} (generating ₹${L(opp.sourceLatestDemand / 100000, 2)}L/mo, ${L(opp.sourceLatestQty)} units with ${opp.sourceLatestFr}% FR on ${opp.sourceTrades.join("/")})
Expansion Target: NOT LISTED / 0 ORDERS in ${opp.targetNearCity} (${opp.nearReason})
Untapped Opportunity: ~₹${L(opp.estimatedNearCityVal / 100000, 2)}L/month estimated incremental run-rate.
Action Requested: Please allocate and raise POs for ${opp.canonicalName} in ${opp.targetNearCity} dark stores!`;

    navigator.clipboard.writeText(text);
    setCopyNotification(`Copied expansion pitch for ${opp.canonicalName}!`);
    setTimeout(() => setCopyNotification(null), 3000);
  };

  if (loading) {
    return (
      <div className="min-h-[70vh] flex flex-col items-center justify-center p-8 space-y-4">
        <div className="w-12 h-12 border-4 border-sky-500 border-t-transparent rounded-full animate-spin" />
        <div className="text-sm font-extrabold text-slate-700 dark:text-slate-200">
          Loading All Available History Months ({allAvailableMonths.length} Months)...
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 space-y-6 max-w-[1700px] mx-auto text-slate-800 dark:text-slate-100">
      {/* ── Toast Notification ── */}
      {copyNotification && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-4 py-3 rounded-2xl shadow-2xl border border-sky-400 text-xs font-bold flex items-center gap-2 animate-in fade-in slide-in-from-bottom-5">
          <span>📋</span>
          <span>{copyNotification}</span>
        </div>
      )}

      {/* ── Header Bar ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white/80 dark:bg-[#000d38]/80 backdrop-blur-xl p-5 rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-xl">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <span className="text-2xl">🌐</span>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
              City &amp; SKU Growth Intelligence
            </h1>
            <span className="px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider rounded-full bg-gradient-to-r from-orange-500 to-indigo-600 text-white shadow-xs">
              {filteredMonthsWindow.length} Months Full History Timeline
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
            Full longitudinal multi-month matrix: Track month-by-month demand &amp; quantity for all {filteredMonthsWindow.join(", ")}, with low growth city diagnostics, near-city white space &amp; drop alerts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <SyncStatus />
          <UploadButton variant="light" />
          <button
            type="button"
            onClick={handleExportExcel}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black shadow-md hover:shadow-emerald-500/20 transition cursor-pointer"
          >
            <span>📊</span>
            <span>Export Full History (Excel)</span>
          </button>
        </div>
      </div>

      {/* ── IN-PROGRESS MONTH ACTIVE TRACKER BANNER ── */}
      {inProgressMonthInfo.isPartial && (
        <div className="bg-gradient-to-r from-amber-500/15 via-orange-500/10 to-indigo-500/15 p-4 rounded-3xl border-2 border-amber-500/30 shadow-md space-y-3 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-amber-800 dark:text-amber-300 grid place-items-center text-xl shrink-0">
                ⏳
              </div>
              <div>
                <div className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <span>Active In-Progress Month: {inProgressMonthInfo.monthName}</span>
                  <span className="px-2.5 py-0.5 rounded-full text-[10px] bg-amber-500 text-white font-black animate-pulse">
                    {inProgressMonthInfo.daysRemaining} DAYS REMAINING
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-300 font-medium mt-0.5">
                  {inProgressMonthInfo.monthName} is on <strong>Day {inProgressMonthInfo.daysElapsed} of {inProgressMonthInfo.totalDays}</strong> ({inProgressMonthInfo.daysRemaining} days left). Showing actual orders accumulated to date alongside run-rate prediction assumptions.
                </p>
              </div>
            </div>
            <div className="px-3.5 py-2 rounded-2xl bg-amber-500/20 border border-amber-500/40 text-amber-800 dark:text-amber-300 font-black text-xs shrink-0 flex items-center gap-2">
              <span>📅</span>
              <span>{inProgressMonthInfo.daysRemaining} Days Left in {inProgressMonthInfo.monthName}</span>
            </div>
          </div>

          {/* Formula Script Callout Box */}
          <div className="bg-white/80 dark:bg-black/30 backdrop-blur-md rounded-2xl p-3 border border-amber-500/20 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-2.5">
              <span className="text-base">📐</span>
              <div>
                <div className="font-black text-slate-800 dark:text-slate-200 text-[11px] flex flex-wrap items-center gap-1.5">
                  <span>Formula Script:</span>
                  <code className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-900 dark:text-amber-300 font-mono text-[10px] font-black border border-amber-500/30">
                    {inProgressMonthInfo.monthName} Month Close = Current Qty / {inProgressMonthInfo.daysElapsed} Passed Days × {inProgressMonthInfo.daysRemaining} Remaining Days + Current Qty
                  </code>
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Prediction of remaining {inProgressMonthInfo.daysRemaining} days added to current month column to calculate overall month achievement assumption.
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
              <div className="px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300">
                Network MTD: <span className="font-black text-slate-900 dark:text-white">{L(networkMonthPrediction.totalActualQty)} u</span> (₹{L(networkMonthPrediction.totalActualVal / 100000, 1)}L)
              </div>
              <span className="text-amber-500 font-black">+</span>
              <div className="px-2.5 py-1 rounded-xl bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30">
                Pred Rem: <span className="font-black">+{L(networkMonthPrediction.totalPredRemQty)} u</span>
              </div>
              <span className="text-indigo-500 font-black">=</span>
              <div className="px-2.5 py-1 rounded-xl bg-indigo-500/15 text-indigo-800 dark:text-indigo-300 border border-indigo-500/30">
                🎯 Est Close: <span className="font-black">{L(networkMonthPrediction.totalEstCloseQty)} u</span> (₹{L(networkMonthPrediction.totalEstCloseVal / 100000, 1)}L)
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Filter & Display Control Deck ── */}
      <div className="bg-white/80 dark:bg-[#000d38]/80 backdrop-blur-xl p-4 sm:p-5 rounded-3xl border border-slate-200/80 dark:border-white/10 shadow-lg space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-white/10 pb-3">
          <div className="text-xs font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-2">
            <span>⚙️</span>
            <span>Historical Timeline Window &amp; Dimensions</span>
            <span className="text-sky-600 dark:text-sky-400 font-bold ml-1">
              ({filteredMonthsWindow.join(" ➔ ")})
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-slate-500 dark:text-slate-400">Show In Columns:</span>
            <div className="flex bg-slate-100 dark:bg-white/10 p-1 rounded-xl text-xs font-bold gap-1">
              <button
                type="button"
                onClick={() => setMetricMode("both")}
                className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  metricMode === "both"
                    ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                🧮 Both (₹L + Qty)
              </button>
              <button
                type="button"
                onClick={() => setMetricMode("value")}
                className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  metricMode === "value"
                    ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                💰 Demand (₹L)
              </button>
              <button
                type="button"
                onClick={() => setMetricMode("qty")}
                className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  metricMode === "qty"
                    ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
                    : "text-slate-600 dark:text-slate-300"
                }`}
              >
                📦 PO Units
              </button>
            </div>

            {inProgressMonthInfo.isPartial && (
              <div className="flex items-center gap-1 bg-amber-500/10 dark:bg-amber-500/20 border border-amber-500/30 p-1 rounded-xl">
                <button
                  type="button"
                  onClick={() => setShowMonthPrediction(!showMonthPrediction)}
                  className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-black transition cursor-pointer ${
                    showMonthPrediction
                      ? "bg-amber-500 text-white shadow-xs"
                      : "text-amber-800 dark:text-amber-300 hover:bg-amber-500/20"
                  }`}
                  title={`Toggle run-rate prediction assumption for ${inProgressMonthInfo.monthName} (Formula: Current Qty / ${inProgressMonthInfo.daysElapsed}d * ${inProgressMonthInfo.daysRemaining}d)`}
                >
                  <span>🎯</span>
                  <span>Est. Close Prediction</span>
                  <span className={`text-[9px] px-1 py-0.2 rounded font-black ${showMonthPrediction ? "bg-white/20 text-white" : "bg-amber-500/20 text-amber-800 dark:text-amber-300"}`}>
                    {showMonthPrediction ? "ON" : "OFF"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowPredictionColumn(!showPredictionColumn)}
                  className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-extrabold transition cursor-pointer ${
                    showPredictionColumn
                      ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
                      : "text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-white/10"
                  }`}
                  title="Toggle dedicated standalone column for the projected month close"
                >
                  <span>+ Col</span>
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setSelectedTrades([]);
                setSelectedCategories([]);
                setSelectedCities([]);
                setSelectedStatuses([]);
                setSearchQuery("");
                if (allAvailableMonths.length > 0) {
                  setFromMonth(allAvailableMonths[0]);
                  setToMonth(allAvailableMonths[allAvailableMonths.length - 1]);
                }
              }}
              className="text-xs font-bold text-sky-600 dark:text-sky-400 hover:underline cursor-pointer ml-2"
            >
              Reset
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
          {/* Timeline From Month */}
          <div>
            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
              History From Month
            </label>
            <select
              value={fromMonth}
              onChange={(e) => setFromMonth(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#000d38] text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500"
            >
              {allAvailableMonths.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          {/* Timeline To Month */}
          <div>
            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
              History To Month
            </label>
            <select
              value={toMonth}
              onChange={(e) => setToMonth(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#000d38] text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500"
            >
              {allAvailableMonths.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          {/* Trade Filter */}
          <MultiSelectDropdown
            label="Trade Platform"
            options={tradeOptions}
            selected={selectedTrades}
            onChange={setSelectedTrades}
            open={openDropdown === "trade"}
            onToggle={() => setOpenDropdown(openDropdown === "trade" ? null : "trade")}
            onClose={() => setOpenDropdown(null)}
          />

          {/* Category Filter */}
          <MultiSelectDropdown
            label="Category"
            options={categoryOptions}
            selected={selectedCategories}
            onChange={setSelectedCategories}
            open={openDropdown === "category"}
            onToggle={() => setOpenDropdown(openDropdown === "category" ? null : "category")}
            onClose={() => setOpenDropdown(null)}
          />

          {/* City Filter */}
          <MultiSelectDropdown
            label="City"
            options={cityOptions}
            selected={selectedCities}
            onChange={setSelectedCities}
            open={openDropdown === "city"}
            onToggle={() => setOpenDropdown(openDropdown === "city" ? null : "city")}
            onClose={() => setOpenDropdown(null)}
          />

          {/* PO Status Filter */}
          <MultiSelectDropdown
            label="PO Status"
            options={statusOptions}
            selected={selectedStatuses}
            onChange={setSelectedStatuses}
            open={openDropdown === "status"}
            onToggle={() => setOpenDropdown(openDropdown === "status" ? null : "status")}
            onClose={() => setOpenDropdown(null)}
          />

          {/* Search Box */}
          <div>
            <label className="block text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
              Search SKU / City
            </label>
            <input
              type="text"
              placeholder="Filter by keyword..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#000d38] text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500"
            />
          </div>
        </div>
      </div>

      {/* ── KPI Ribbon ── */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="bg-gradient-to-br from-rose-500/10 via-rose-500/5 to-transparent p-4 rounded-3xl border border-rose-500/20 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black text-rose-600 dark:text-rose-400 uppercase tracking-wider">
              Low Growth Cities
            </span>
            <span className="text-lg">🔻</span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-rose-700 dark:text-rose-300">
              {cityFullHistoryList.filter((c) => c.classification === "LOW").length}
              <span className="text-xs font-semibold text-slate-500">
                {" "}/ {cityFullHistoryList.length}
              </span>
            </div>
            <div className="text-[11px] font-bold text-rose-600/90 mt-0.5">
              {inProgressMonthInfo.isPartial ? `Audited on closed months (${prevMonth})` : `In ${latestMonth}`}
            </div>
          </div>
        </div>

        <div className="bg-gradient-to-br from-emerald-500/10 via-emerald-500/5 to-transparent p-4 rounded-3xl border border-emerald-500/20 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
              Surging Cities
            </span>
            <span className="text-lg">🚀</span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-emerald-700 dark:text-emerald-300">
              {cityFullHistoryList.filter((c) => c.classification === "HIGH").length}
            </div>
            <div className="text-[11px] font-bold text-emerald-600/90 mt-0.5">
              &gt; +5% Acceleration
            </div>
          </div>
        </div>

        <div className="bg-gradient-to-br from-indigo-500/10 via-indigo-500/5 to-transparent p-4 rounded-3xl border border-indigo-500/20 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
              History Total Demand
            </span>
            <span className="text-lg">📦</span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-indigo-700 dark:text-indigo-300">
              ₹{L(cityFullHistoryList.reduce((acc, c) => acc + c.totalHistoryDemand, 0) / 100000, 1)}L
            </div>
            <div className="text-[11px] font-bold text-indigo-600/90 mt-0.5">
              Across all {filteredMonthsWindow.length} Months
            </div>
          </div>
        </div>

        <div className="bg-gradient-to-br from-amber-500/10 via-amber-500/5 to-transparent p-4 rounded-3xl border border-amber-500/20 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black text-amber-600 dark:text-amber-400 uppercase tracking-wider">
              Near-City White Space
            </span>
            <span className="text-lg">🗺️</span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-amber-700 dark:text-amber-300">
              {whiteSpaceOpportunities.length}
            </div>
            <div className="text-[11px] font-bold text-amber-600/90 mt-0.5">
              Unlisted in Peer Cities
            </div>
          </div>
        </div>

        <div className="bg-gradient-to-br from-purple-500/10 via-purple-500/5 to-transparent p-4 rounded-3xl border border-purple-500/20 shadow-sm flex flex-col justify-between col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between">
            <span className="text-xs font-black text-purple-600 dark:text-purple-400 uppercase tracking-wider">
              History Qty Cuts
            </span>
            <span className="text-lg">📉</span>
          </div>
          <div className="mt-2">
            <div className="text-2xl font-black text-purple-700 dark:text-purple-300">
              {momQtyDropList.length}
            </div>
            <div className="text-[11px] font-bold text-purple-600/90 mt-0.5">
              Genuine Velocity Drops
            </div>
          </div>
        </div>
      </div>

      {/* ── Navigation Tabs ── */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-white/10 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab("city-growth")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-black transition cursor-pointer ${
            activeTab === "city-growth"
              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-md scale-102"
              : "bg-white/60 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/10"
          }`}
        >
          <span>🏙️</span>
          <span>All Months City Growth Matrix</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-rose-500 text-white">
            {cityFullHistoryList.filter((c) => c.classification === "LOW").length} Low
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab("city-sku");
            setSkuDrillOption("mom-trend");
          }}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-black transition cursor-pointer ${
            activeTab === "city-sku" && skuDrillOption === "mom-trend"
              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-md scale-102"
              : "bg-white/60 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/10"
          }`}
        >
          <span>🔍</span>
          <span>City SKU Drill-Down ({activeDrillCity || "Select City"})</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-sky-500 text-white">
            {activeCitySkuList.lowSkus.length} Low / {activeCitySkuList.growingSkus.length} Growing
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            setActiveTab("powerbi-drilldown");
            setSkuDrillOption("powerbi-tree");
          }}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-black transition cursor-pointer ${
            activeTab === "powerbi-drilldown" || (activeTab === "city-sku" && skuDrillOption === "powerbi-tree")
              ? "bg-gradient-to-r from-amber-500 via-indigo-600 to-indigo-700 text-white shadow-md scale-102"
              : "bg-white/60 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/10"
          }`}
        >
          <span>🌳</span>
          <span>PowerBI Drill-Down (SKU ➔ City ➔ Day)</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-400 text-slate-950 font-black animate-pulse">
            NEW
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("category")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-black transition cursor-pointer ${
            activeTab === "category"
              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-md scale-102"
              : "bg-white/60 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/10"
          }`}
        >
          <span>📦</span>
          <span>Category Non-Growing SKUs</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-amber-500 text-white">
            {categoryAnalysisList.reduce((acc, c) => acc + c.nonGrowingSkusCount, 0)} SKUs
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("white-space")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-black transition cursor-pointer ${
            activeTab === "white-space"
              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-md scale-102"
              : "bg-white/60 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/10"
          }`}
        >
          <span>🗺️</span>
          <span>Near-City Availability Gap Setup</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-gradient-to-r from-orange-500 to-indigo-600 text-white animate-pulse">
            {whiteSpaceOpportunities.length} Gaps
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("mom-drop")}
          className={`flex items-center gap-2 px-4 py-2.5 rounded-2xl text-xs font-black transition cursor-pointer ${
            activeTab === "mom-drop"
              ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-md scale-102"
              : "bg-white/60 dark:bg-white/5 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-white/10"
          }`}
        >
          <span>📉</span>
          <span>All Months Ordered Qty Drop Alert</span>
          <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-rose-500 text-white">
            {momQtyDropList.length} Cuts
          </span>
        </button>
      </div>

      {/* =========================================================================
          TAB 1: CITY GROWTH MATRIX ACROSS ALL AVAILABLE MONTHS
          ========================================================================= */}
      {activeTab === "city-growth" && (
        <div className="space-y-6">
          {/* Option Switcher: City Growth Matrix vs PowerBI Hierarchical Tree */}
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xl">⚡</span>
              <div>
                <div className="text-xs font-bold text-slate-800 flex items-center gap-2">
                  <span>DRILL-DOWN DISPLAY OPTION</span>
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/60">
                    PowerBI Feature Added
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Choose how to view City Growth: All-Months comparison matrix OR PowerBI hierarchical tree (City ➔ SKU ➔ Month ➔ Day with calendar day names).
                </p>
              </div>
            </div>

            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setCityGrowthOption("matrix")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  cityGrowthOption === "matrix"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>📊</span>
                <span>City Growth Matrix</span>
              </button>
              <button
                type="button"
                onClick={() => setCityGrowthOption("powerbi-tree")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  cityGrowthOption === "powerbi-tree"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>🌳</span>
                <span>PowerBI Drill-Down (City ➔ SKU ➔ Day)</span>
                <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-amber-100 text-amber-800">
                  NEW
                </span>
              </button>
            </div>
          </div>

          {cityGrowthOption === "powerbi-tree" ? (
            <PowerBiDrilldown
              dims={dims}
              rows={rows}
              allCitiesList={allCitiesList}
              allMonthsList={allAvailableMonths}
              selectedTrades={selectedTrades}
              selectedCategories={selectedCategories}
              selectedStatuses={selectedStatuses}
              allStatusesList={dims?.status || []}
              initialCity={activeDrillCity}
              initialDimension="city"
              onSelectSkuPopup={(sku) => setPopupSku(sku)}
              onSwitchToMoM={() => setCityGrowthOption("matrix")}
            />
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white/60 dark:bg-white/5 p-4 rounded-2xl border border-slate-200/60 dark:border-white/10">
                <div>
                  <h2 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">
                    All Available Months City Growth &amp; Trajectory Matrix
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Displaying full history progression for each month ({filteredMonthsWindow.join(", ")}).
                    {inProgressMonthInfo.isPartial && (
                      <strong className="text-amber-600 dark:text-amber-400 ml-1">
                        ({inProgressMonthInfo.monthName} shows actuals with {inProgressMonthInfo.daysRemaining}d left; growth evaluates completed closed months).
                      </strong>
                    )}
                  </p>
                </div>
                <div className="text-xs font-bold text-slate-500 dark:text-slate-400">
                  Showing {cityFullHistoryList.length} Cities across {filteredMonthsWindow.length} Months
                </div>
              </div>

          <div className="overflow-x-auto rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/90 dark:bg-[#000d38]/90 shadow-xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/80 dark:bg-white/5 text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-white/10">
                  <th className="py-3 px-4 sticky left-0 z-20 bg-slate-100 dark:bg-[#00072D] shadow-xs">
                    City &amp; Depot
                  </th>
                  <th className="py-3 px-3">Status</th>

                  {/* Dynamic Column for Every Available Month */}
                  {filteredMonthsWindow.map((m, idx) => {
                    const isLatest = m === latestMonth;
                    const isPartialThisMonth = isLatest && inProgressMonthInfo.isPartial;

                    return (
                      <Fragment key={m}>
                        <th className={`py-3 px-3 text-right ${isPartialThisMonth ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-l border-r border-amber-300/40 dark:border-amber-500/30" : ""}`}>
                          <div className="flex items-center justify-end gap-1">
                            <span>{m}</span>
                            {isPartialThisMonth && (
                              <span className="text-[8px] px-1.5 py-0.5 rounded bg-amber-500 text-white font-black shadow-xs">
                                MTD ({inProgressMonthInfo.daysRemaining}d left)
                              </span>
                            )}
                          </div>
                          <div className="text-[9px] text-slate-400 font-normal">
                            {idx === 0 ? "Baseline" : `vs ${filteredMonthsWindow[idx - 1].slice(0, 3)}`}
                          </div>
                          {isPartialThisMonth && showMonthPrediction && (
                            <div className="text-[8px] font-black text-amber-700 dark:text-amber-300 tracking-tight">
                              Actual + Est. Close
                            </div>
                          )}
                        </th>

                        {isPartialThisMonth && showPredictionColumn && (
                          <th className="py-3 px-3 text-right bg-gradient-to-b from-indigo-500/15 to-amber-500/15 text-indigo-800 dark:text-indigo-300 border-r border-indigo-400/30">
                            <div className="flex items-center justify-end gap-1">
                              <span>{m} EST. CLOSE</span>
                              <span className="text-[8px] px-1 py-0.2 rounded bg-indigo-600 text-white font-black">
                                ASSUMPTION
                              </span>
                            </div>
                            <div className="text-[8px] text-indigo-600 dark:text-indigo-400 font-normal">
                              Run-rate: Qty / {inProgressMonthInfo.daysElapsed}d * {inProgressMonthInfo.daysRemaining}d
                            </div>
                          </th>
                        )}
                      </Fragment>
                    );
                  })}

                  <th className="py-3 px-3 text-right">
                    <div>{inProgressMonthInfo.isPartial ? `Closed MoM %` : "Latest MoM %"}</div>
                    {inProgressMonthInfo.isPartial && (
                      <div className="text-[8px] text-amber-600 font-bold">
                        ({prevMonth.slice(0, 3)} vs prior)
                      </div>
                    )}
                  </th>
                  <th className="py-3 px-3 text-right">
                    <div>Overall Growth %</div>
                    {inProgressMonthInfo.isPartial && (
                      <div className="text-[8px] text-slate-400 font-normal">
                        (to {prevMonth.slice(0, 3)})
                      </div>
                    )}
                  </th>
                  <th className="py-3 px-3 text-right">Avg FR %</th>
                  <th className="py-3 px-3 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5 font-semibold text-slate-700 dark:text-slate-200">
                {cityFullHistoryList.length === 0 ? (
                  <tr>
                    <td colSpan={filteredMonthsWindow.length + 6 + (inProgressMonthInfo.isPartial && showPredictionColumn ? 1 : 0)} className="py-8 text-center text-slate-400">
                      No city data found for the selected filters.
                    </td>
                  </tr>
                ) : (
                  cityFullHistoryList.map((city) => {
                    const isLow = city.classification === "LOW";
                    const isHigh = city.classification === "HIGH";

                    return (
                      <tr
                        key={city.city}
                        className="hover:bg-sky-50/50 dark:hover:bg-white/5 transition group"
                      >
                        <td className="py-3 px-4 sticky left-0 z-10 bg-white dark:bg-[#000d38] group-hover:bg-sky-50 dark:group-hover:bg-white/10 shadow-xs">
                          <div className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                            <span>{city.city}</span>
                            {isLow && (
                              <span className="text-[10px] text-rose-500 font-black animate-pulse">
                                🔻 Low
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {city.depo} · {city.state}
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          {isLow ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/10 text-rose-600 border border-rose-500/20">
                              🔻 DE-GROWTH
                            </span>
                          ) : isHigh ? (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                              🚀 SURGING
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-slate-500/10 text-slate-600 border border-slate-500/20">
                              🟡 STAGNANT
                            </span>
                          )}
                        </td>

                        {/* Every Available Month Data Cells */}
                        {filteredMonthsWindow.map((m, idx) => {
                          const dem = city.monthlyDemand[m] || 0;
                          const qty = city.monthlyPoQty[m] || 0;
                          const fr = city.monthlyFr[m] || 0;
                          const growth = city.monthlyMoMGrowth[m] || 0;
                          const isLatest = m === latestMonth;
                          const isPartialThisMonth = isLatest && inProgressMonthInfo.isPartial;
                          const isDecline = idx > 0 && growth < 0 && !isPartialThisMonth;

                          // Run-rate prediction calculation for in-progress month (Formula script: current qty / passed days * remaining days)
                          const pred = calculateMonthPrediction(qty, dem);

                          return (
                            <Fragment key={m}>
                              <td
                                className={`py-3 px-3 text-right ${
                                  isDecline
                                    ? "bg-rose-500/5 dark:bg-rose-500/10"
                                    : isPartialThisMonth
                                    ? "bg-amber-500/5 border-l border-r border-amber-300/30 dark:border-amber-500/20"
                                    : ""
                                }`}
                              >
                                {(metricMode === "value" || metricMode === "both") && (
                                  <div>
                                    <span className="font-bold text-slate-900 dark:text-white">
                                      ₹{L(dem / 100000, 1)}L
                                    </span>
                                    {isPartialThisMonth && showMonthPrediction && dem > 0 && (
                                      <div
                                        className="text-[9px] font-black text-amber-600 dark:text-amber-400 leading-tight"
                                        title={`Month Close Assumption (Demand): ₹${L(pred.estimatedMonthCloseVal / 100000, 2)}L\nActual MTD: ₹${L(dem / 100000, 2)}L\nRemaining Pred: +₹${L(pred.predictedRemainingVal / 100000, 2)}L (formula: current / ${pred.passedDays}d * ${pred.remainingDays}d)`}
                                      >
                                        Est: ₹{L(pred.estimatedMonthCloseVal / 100000, 1)}L
                                      </div>
                                    )}
                                  </div>
                                )}

                                {(metricMode === "qty" || metricMode === "both") && (
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                    <span>{L(qty)} units</span>
                                    {isPartialThisMonth && showMonthPrediction && qty > 0 && (
                                      <div
                                        className="text-[9px] font-extrabold text-amber-700 dark:text-amber-300 leading-tight mt-0.5 flex items-center justify-end gap-1"
                                        title={`Month Close Assumption: ${L(pred.estimatedMonthCloseQty)} units\n• Current MTD: ${L(qty)} units\n• Remaining Pred: +${L(pred.predictedRemainingQty)} units (formula: ${L(qty)} / ${pred.passedDays} * ${pred.remainingDays})\n• Daily Run-rate: ${pred.dailyRunRateQty} units/day`}
                                      >
                                        <span>🎯 Est: {L(pred.estimatedMonthCloseQty)} u</span>
                                        <span className="text-[8px] font-normal text-amber-600/80 dark:text-amber-400/80">
                                          (+{L(pred.predictedRemainingQty)})
                                        </span>
                                      </div>
                                    )}
                                  </div>
                                )}

                                <div className="flex items-center justify-end gap-1 mt-0.5">
                                  <span className={`text-[9px] px-1 rounded font-bold ${frPill(fr)}`}>
                                    {fr}%
                                  </span>
                                  {idx > 0 && (
                                    isPartialThisMonth ? (
                                      <span
                                        className="text-[9px] font-bold text-amber-700 dark:text-amber-300 bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.2 rounded-full cursor-help"
                                        title={`In-Progress Month (Day ${pred.passedDays} of ${inProgressMonthInfo.totalDays}, ${pred.remainingDays}d left)\nFormula Script: current qty (${L(qty)}) / passed days (${pred.passedDays}) * remaining days (${pred.remainingDays}) = +${L(pred.predictedRemainingQty)} predicted remaining.\nOverall Month Close Assumption = ${L(pred.estimatedMonthCloseQty)} units.`}
                                      >
                                        {showMonthPrediction ? "Active · Est Close" : "Active"}
                                      </span>
                                    ) : (
                                      <span
                                        className={`text-[9px] font-black ${
                                          growth < 0 ? "text-rose-600" : "text-emerald-600"
                                        }`}
                                      >
                                        {growth >= 0 ? "+" : ""}{growth}%
                                      </span>
                                    )
                                  )}
                                </div>
                              </td>

                              {/* Optional Dedicated Column for Month Close Assumption */}
                              {isPartialThisMonth && showPredictionColumn && (
                                <td className="py-3 px-3 text-right bg-indigo-500/5 dark:bg-indigo-500/10 border-r border-indigo-400/20">
                                  {(metricMode === "value" || metricMode === "both") && (
                                    <div className="font-extrabold text-indigo-700 dark:text-indigo-300 text-xs">
                                      ₹{L(pred.estimatedMonthCloseVal / 100000, 1)}L
                                    </div>
                                  )}
                                  {(metricMode === "qty" || metricMode === "both") && (
                                    <div className="text-[10px] font-bold text-indigo-800 dark:text-indigo-200">
                                      {L(pred.estimatedMonthCloseQty)} units
                                    </div>
                                  )}
                                  <div className="text-[9px] text-slate-500 dark:text-slate-400 mt-0.5">
                                    +{L(pred.predictedRemainingQty)} rem ({pred.dailyRunRateQty}/d)
                                  </div>
                                </td>
                              )}
                            </Fragment>
                          );
                        })}

                        {/* Latest MoM Growth */}
                        <td className="py-3 px-3 text-right">
                          <span
                            className={`font-black ${
                              city.latestMoMGrowth < 0
                                ? "text-rose-600"
                                : city.latestMoMGrowth > 0
                                ? "text-emerald-600"
                                : "text-slate-500"
                            }`}
                          >
                            {city.latestMoMGrowth >= 0 ? "+" : ""}
                            {city.latestMoMGrowth}%
                          </span>
                          {inProgressMonthInfo.isPartial && showMonthPrediction && (
                            <div
                              className="text-[9px] font-extrabold text-amber-600 dark:text-amber-400 mt-0.5"
                              title={`Projected ${latestMonth} MoM Growth vs ${prevMonth} based on ${L(city.latestProjectedPoQty)} projected units`}
                            >
                              Proj: {city.projectedMoMGrowth !== undefined && city.projectedMoMGrowth >= 0 ? "+" : ""}{city.projectedMoMGrowth}%
                            </div>
                          )}
                        </td>

                        {/* Total Longitudinal Growth across all selected months */}
                        <td className="py-3 px-3 text-right">
                          <span
                            className={`font-black ${
                              city.overallGrowthPct < 0
                                ? "text-rose-600"
                                : city.overallGrowthPct > 0
                                ? "text-emerald-600"
                                : "text-slate-500"
                            }`}
                          >
                            {city.overallGrowthPct >= 0 ? "+" : ""}
                            {city.overallGrowthPct}%
                          </span>
                        </td>

                        {/* Average Fill Rate */}
                        <td className="py-3 px-3 text-right">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${frPill(city.avgFr)}`}>
                            {city.avgFr}%
                          </span>
                        </td>

                        <td className="py-3 px-3 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setActiveDrillCity(city.city);
                                setActiveTab("city-sku");
                                setSkuDrillOption("mom-trend");
                              }}
                              className="px-2.5 py-1 rounded-xl bg-sky-600 hover:bg-sky-500 text-white font-black text-[11px] shadow-xs cursor-pointer transition"
                            >
                              SKU Matrix ➔
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setActiveDrillCity(city.city);
                                setCityGrowthOption("powerbi-tree");
                              }}
                              className="px-2.5 py-1 rounded-xl bg-gradient-to-r from-amber-500 to-indigo-600 hover:opacity-90 text-white font-black text-[11px] shadow-xs cursor-pointer transition flex items-center gap-1"
                              title="Open PowerBI Hierarchical Drill-down for this city"
                            >
                              <span>🌳</span>
                              <span>Drill</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
            </>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 2: CITY SKU DRILL-DOWN (ALL AVAILABLE MONTHS MATRIX)
          ========================================================================= */}
      {activeTab === "city-sku" && (
        <div className="space-y-6">
          {/* Option Switcher: Month-on-Month Trend vs PowerBI Hierarchical Tree */}
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xl">⚡</span>
              <div>
                <div className="text-xs font-bold text-slate-800 flex items-center gap-2">
                  <span>DRILL-DOWN DISPLAY OPTION</span>
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/60">
                    PowerBI Feature Added
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Choose how to view SKU drilldown: Multi-Month MoM trend columns OR hierarchical tree (SKU ➔ City ➔ Day).
                </p>
              </div>
            </div>

            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setSkuDrillOption("mom-trend")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  skuDrillOption === "mom-trend"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>📊</span>
                <span>MoM Trend Matrix</span>
              </button>
              <button
                type="button"
                onClick={() => setSkuDrillOption("powerbi-tree")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  skuDrillOption === "powerbi-tree"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>🌳</span>
                <span>PowerBI Drill-Down (SKU ➔ City ➔ Day)</span>
                <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-amber-100 text-amber-800">
                  NEW
                </span>
              </button>
            </div>
          </div>

          {skuDrillOption === "powerbi-tree" ? (
            <PowerBiDrilldown
              dims={dims}
              rows={rows}
              allCitiesList={allCitiesList}
              allMonthsList={allAvailableMonths}
              selectedTrades={selectedTrades}
              selectedCategories={selectedCategories}
              selectedStatuses={selectedStatuses}
              allStatusesList={dims?.status || []}
              initialCity={activeDrillCity}
              onSelectSkuPopup={(sku) => setPopupSku(sku)}
              onSwitchToMoM={() => setSkuDrillOption("mom-trend")}
            />
          ) : (
            <>
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 bg-white/60 dark:bg-white/5 p-4 rounded-2xl border border-slate-200/60 dark:border-white/10">
            <div className="flex items-center gap-3">
              <span className="text-xl">🏙️</span>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-black text-slate-900 dark:text-white">
                    {activeDrillCity} Multi-Month SKU Matrix
                  </h2>
                  <span className="text-xs text-slate-400">
                    ({filteredMonthsWindow.length} Months: {filteredMonthsWindow.join(", ")})
                  </span>
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Tracking every SKU across all available months in {activeDrillCity} to spot exactly when and why volume declined.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
                City:
              </label>
              <select
                value={activeDrillCity}
                onChange={(e) => setActiveDrillCity(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#000d38] text-xs font-bold focus:outline-none focus:ring-1 focus:ring-sky-500"
              >
                {allCitiesList.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <div className="flex bg-slate-100 dark:bg-white/10 p-1 rounded-xl gap-1 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setCitySkuMode("low")}
                  className={`px-3 py-1 rounded-lg transition ${
                    citySkuMode === "low"
                      ? "bg-rose-500 text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
                  }`}
                >
                  🔻 Underperforming ({activeCitySkuList.lowSkus.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCitySkuMode("growing")}
                  className={`px-3 py-1 rounded-lg transition ${
                    citySkuMode === "growing"
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
                  }`}
                >
                  🚀 Growing SKUs ({activeCitySkuList.growingSkus.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCitySkuMode("all")}
                  className={`px-3 py-1 rounded-lg transition ${
                    citySkuMode === "all"
                      ? "bg-slate-800 text-white dark:bg-white dark:text-slate-900 shadow-xs"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
                  }`}
                >
                  All ({activeCitySkuList.lowSkus.length + activeCitySkuList.growingSkus.length})
                </button>
              </div>
            </div>
          </div>

          {(() => {
            let displayList =
              citySkuMode === "low"
                ? activeCitySkuList.lowSkus
                : citySkuMode === "growing"
                ? activeCitySkuList.growingSkus
                : [...activeCitySkuList.lowSkus, ...activeCitySkuList.growingSkus];

            return (
              <div className="overflow-x-auto rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/90 dark:bg-[#000d38]/90 shadow-xl">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-100/80 dark:bg-white/5 text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-white/10">
                      <th className="py-3 px-4 sticky left-0 z-20 bg-slate-100 dark:bg-[#00072D] shadow-xs">
                        SKU Product &amp; Code
                      </th>
                      <th className="py-3 px-3">Category</th>

                      {filteredMonthsWindow.map((m) => {
                        const isPartialThisMonth = m === latestMonth && inProgressMonthInfo.isPartial;
                        return (
                          <Fragment key={m}>
                            <th className={`py-3 px-3 text-right ${isPartialThisMonth ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-l border-r border-amber-300/40 dark:border-amber-500/30" : ""}`}>
                              <div>{m}</div>
                              {isPartialThisMonth && (
                                <div className="text-[8px] font-bold text-amber-600">
                                  {inProgressMonthInfo.daysRemaining}d left{showMonthPrediction ? " · Est Close" : ""}
                                </div>
                              )}
                            </th>
                            {isPartialThisMonth && showPredictionColumn && (
                              <th className="py-3 px-3 text-right bg-gradient-to-b from-indigo-500/15 to-amber-500/15 text-indigo-800 dark:text-indigo-300 border-r border-indigo-400/30">
                                <div>{m} Est Close</div>
                                <div className="text-[8px] font-bold text-indigo-600">
                                  +{inProgressMonthInfo.daysRemaining}d Pred
                                </div>
                              </th>
                            )}
                          </Fragment>
                        );
                      })}

                      <th className="py-3 px-3 text-right">
                        <div>Latest MoM Diff</div>
                        {inProgressMonthInfo.isPartial && (
                          <div className="text-[8px] text-amber-600 font-bold lowercase">
                            (closed: {prevMonth.slice(0, 3)} vs {filteredMonthsWindow.length >= 3 ? filteredMonthsWindow[filteredMonthsWindow.length - 3].slice(0, 3) : "prior"})
                          </div>
                        )}
                      </th>
                      <th className="py-3 px-3 text-right">
                        <div>Overall Growth</div>
                        {inProgressMonthInfo.isPartial && (
                          <div className="text-[8px] text-slate-400 font-normal">
                            (to {prevMonth.slice(0, 3)})
                          </div>
                        )}
                      </th>
                      <th className="py-3 px-3 text-right">Avg FR %</th>
                      <th className="py-3 px-4">Diagnostic &amp; Cause</th>
                      <th className="py-3 px-3 text-center">Trade</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-white/5 font-semibold text-slate-700 dark:text-slate-200">
                    {displayList.length === 0 ? (
                      <tr>
                        <td colSpan={filteredMonthsWindow.length + 7 + (inProgressMonthInfo.isPartial && showPredictionColumn ? 1 : 0)} className="py-8 text-center text-slate-400">
                          No SKUs found matching this filter for {activeDrillCity}.
                        </td>
                      </tr>
                    ) : (
                      displayList.map((sku) => {
                        return (
                          <tr
                            key={sku.skuName}
                            className="hover:bg-sky-50/50 dark:hover:bg-white/5 transition"
                          >
                            <td className="py-3 px-4 sticky left-0 z-10 bg-white dark:bg-[#000d38] group-hover:bg-sky-50 dark:group-hover:bg-white/10 shadow-xs">
                              <div className="flex items-center gap-2.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPopupSku({
                                      icon: sku.icon,
                                      name: sku.canonicalName,
                                      stats: [
                                        { label: "City", value: sku.city },
                                        { label: "MMD Code", value: sku.mmdCode },
                                        { label: "Category", value: sku.category },
                                        ...(sku.unitsPerBox
                                          ? [
                                              { label: "Units Per Box", value: `${sku.unitsPerBox} units/box` },
                                              { label: `Latest (${latestMonth}) Boxes`, value: `📦 ${formatBoxQty(sku.latestQty, sku.unitsPerBox)}` },
                                            ]
                                          : []),
                                        { label: `Latest (${latestMonth})`, value: `${L(sku.latestQty)} units` },
                                        { label: "Overall Growth", value: `${sku.overallGrowthPct}%` },
                                        { label: "Avg FR %", value: `${sku.avgFr}%` },
                                        { label: "Trades", value: sku.trades.join(", ") },
                                      ],
                                    })
                                  }
                                  className="w-9 h-9 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center shrink-0 overflow-hidden hover:scale-105 transition"
                                >
                                  {sku.icon ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={sku.icon} alt="" className="max-w-full max-h-full object-contain" />
                                  ) : (
                                    <span className="text-base">🥛</span>
                                  )}
                                </button>
                                <div>
                                  <div className="font-extrabold text-slate-900 dark:text-white line-clamp-1 max-w-[260px]">
                                    {sku.canonicalName}
                                  </div>
                                  <div className="text-[10px] text-slate-400 font-bold flex items-center gap-1.5 flex-wrap">
                                    <span>{sku.mmdCode}</span>
                                    {sku.unitsPerBox ? (
                                      <span className="text-[9px] font-bold text-amber-700 dark:text-amber-300 bg-amber-500/15 border border-amber-500/30 px-1 py-0.2 rounded inline-flex items-center gap-0.5">
                                        📦 {sku.unitsPerBox}/bx
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="py-3 px-3">
                              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                                {sku.category}
                              </span>
                            </td>

                            {filteredMonthsWindow.map((m, idx) => {
                              const q = sku.monthlyQty[m] || 0;
                              const v = sku.monthlyVal[m] || 0;
                              const isLatest = m === latestMonth;
                              const isPartialThisMonth = isLatest && inProgressMonthInfo.isPartial;
                              const prevQ = idx > 0 ? (sku.monthlyQty[filteredMonthsWindow[idx - 1]] || 0) : q;
                              const isDrop = idx > 0 && q < prevQ && !isPartialThisMonth;

                              const pred = calculateMonthPrediction(q, v);

                              return (
                                <Fragment key={m}>
                                  <td
                                    className={`py-3 px-3 text-right ${
                                      isDrop
                                        ? "bg-rose-500/5 dark:bg-rose-500/10"
                                        : isPartialThisMonth
                                        ? "bg-amber-500/5 border-l border-r border-amber-300/30 dark:border-amber-500/20"
                                        : ""
                                    }`}
                                  >
                                    {(metricMode === "qty" || metricMode === "both") && (
                                      <div
                                        className={`font-bold ${
                                          q === 0 ? "text-slate-400" : isDrop ? "text-rose-600" : "text-slate-900 dark:text-white"
                                        }`}
                                      >
                                        <div>{L(q)}</div>
                                        {sku.unitsPerBox && q > 0 ? (
                                          <div className="text-[9px] text-indigo-600 dark:text-indigo-400 font-bold whitespace-nowrap">
                                            📦 {formatBoxQty(q, sku.unitsPerBox)}
                                          </div>
                                        ) : null}
                                        {isPartialThisMonth && showMonthPrediction && q > 0 && (
                                          <div
                                            className="text-[9px] font-extrabold text-amber-700 dark:text-amber-300 leading-tight mt-0.5"
                                            title={`Formula: ${L(q)} / ${pred.passedDays} * ${pred.remainingDays} = +${L(pred.predictedRemainingQty)} remaining.\nMonth Close Assumption = ${L(pred.estimatedMonthCloseQty)} units`}
                                          >
                                            Est: {L(pred.estimatedMonthCloseQty)} <span className="text-[8px] font-normal text-amber-600 dark:text-amber-400">(+{L(pred.predictedRemainingQty)})</span>
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    {(metricMode === "value" || metricMode === "both") && (
                                      <div className="text-[10px] text-slate-400">
                                        <div>₹{L(v / 100000, 2)}L</div>
                                        {isPartialThisMonth && showMonthPrediction && v > 0 && (
                                          <div
                                            className="text-[9px] font-semibold text-amber-600 dark:text-amber-400"
                                            title={`Month Close Assumption: ₹${L(pred.estimatedMonthCloseVal / 100000, 2)}L`}
                                          >
                                            Est: ₹{L(pred.estimatedMonthCloseVal / 100000, 2)}L
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    {q > 0 && (
                                      <span className={`text-[9px] px-1 rounded font-bold ${frPill(sku.monthlyFr[m] || 0)}`}>
                                        {sku.monthlyFr[m] || 0}%
                                      </span>
                                    )}
                                  </td>

                                  {isPartialThisMonth && showPredictionColumn && (
                                    <td className="py-3 px-3 text-right bg-indigo-500/5 dark:bg-indigo-500/10 border-r border-indigo-400/20">
                                      {(metricMode === "qty" || metricMode === "both") && (
                                        <div className="font-extrabold text-indigo-700 dark:text-indigo-300 text-xs">
                                          {L(pred.estimatedMonthCloseQty)}
                                        </div>
                                      )}
                                      {(metricMode === "value" || metricMode === "both") && (
                                        <div className="text-[10px] text-slate-400">
                                          ₹{L(pred.estimatedMonthCloseVal / 100000, 2)}L
                                        </div>
                                      )}
                                      <div className="text-[8px] text-slate-500 dark:text-slate-400 mt-0.5">
                                        +{L(pred.predictedRemainingQty)} rem
                                      </div>
                                    </td>
                                  )}
                                </Fragment>
                              );
                            })}

                            <td className="py-3 px-3 text-right">
                              <span
                                className={`font-black ${
                                  sku.latestQtyDiff < 0
                                    ? "text-rose-600"
                                    : sku.latestQtyDiff > 0
                                    ? "text-emerald-600"
                                    : "text-slate-500"
                                }`}
                              >
                                {sku.latestQtyDiff > 0 ? "+" : ""}
                                {L(sku.latestQtyDiff)}
                              </span>
                              <div className="text-[10px] text-slate-400">
                                ({sku.latestQtyGrowthPct >= 0 ? "+" : ""}{sku.latestQtyGrowthPct}%)
                              </div>
                            </td>

                            <td className="py-3 px-3 text-right">
                              <span
                                className={`font-black ${
                                  sku.overallGrowthPct < 0
                                    ? "text-rose-600"
                                    : sku.overallGrowthPct > 0
                                    ? "text-emerald-600"
                                    : "text-slate-500"
                                }`}
                              >
                                {sku.overallGrowthPct >= 0 ? "+" : ""}
                                {sku.overallGrowthPct}%
                              </span>
                            </td>

                            <td className="py-3 px-3 text-right">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${frPill(sku.avgFr)}`}>
                                {sku.avgFr}%
                              </span>
                            </td>

                            <td className="py-3 px-4">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                                  sku.isLow
                                    ? "bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/20"
                                    : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20"
                                }`}
                              >
                                {sku.diagnosis}
                              </span>
                            </td>

                            <td className="py-3 px-3 text-center">
                              <div className="flex gap-1 justify-center">
                                {sku.trades.map((t) => (
                                  <span
                                    key={t}
                                    className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                                      /swiggy/i.test(t)
                                        ? "bg-orange-500/20 text-orange-600"
                                        : "bg-purple-500/20 text-purple-600"
                                    }`}
                                  >
                                    {t.slice(0, 3)}
                                  </span>
                                ))}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            );
          })()}
            </>
          )}
        </div>
      )}

      {/* =========================================================================
          POWERBI HIERARCHICAL DRILL-DOWN (SKU ➔ CITY ➔ DAY) DIRECT TAB
          ========================================================================= */}
      {activeTab === "powerbi-drilldown" && (
        <PowerBiDrilldown
          dims={dims}
          rows={rows}
          allCitiesList={allCitiesList}
          allMonthsList={allAvailableMonths}
          selectedTrades={selectedTrades}
          selectedCategories={selectedCategories}
          selectedStatuses={selectedStatuses}
          allStatusesList={dims?.status || []}
          initialCity={activeDrillCity}
          onSelectSkuPopup={(sku) => setPopupSku(sku)}
          onSwitchToMoM={() => {
            setActiveTab("city-sku");
            setSkuDrillOption("mom-trend");
          }}
        />
      )}

      {/* =========================================================================
          TAB 3: CATEGORY NON-GROWING SKUS ACROSS ALL MONTHS
          ========================================================================= */}
      {activeTab === "category" && (
        <div className="space-y-6">
          {/* Option Switcher: Category Cards vs PowerBI Hierarchical Tree */}
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xl">⚡</span>
              <div>
                <div className="text-xs font-bold text-slate-800 flex items-center gap-2">
                  <span>DRILL-DOWN DISPLAY OPTION</span>
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/60">
                    PowerBI Feature Added
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Choose how to view Category insights: Category Overview Cards OR PowerBI hierarchical tree (Category ➔ SKU ➔ City ➔ Month ➔ Day with calendar day names).
                </p>
              </div>
            </div>

            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setCategoryOption("cards")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  categoryOption === "cards"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>📦</span>
                <span>Category Overview Cards</span>
              </button>
              <button
                type="button"
                onClick={() => setCategoryOption("powerbi-tree")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  categoryOption === "powerbi-tree"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>🌳</span>
                <span>PowerBI Drill-Down (Category ➔ SKU ➔ Day)</span>
                <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-amber-100 text-amber-800">
                  NEW
                </span>
              </button>
            </div>
          </div>

          {categoryOption === "powerbi-tree" ? (
            <PowerBiDrilldown
              dims={dims}
              rows={rows}
              allCitiesList={allCitiesList}
              allMonthsList={allAvailableMonths}
              selectedTrades={selectedTrades}
              selectedCategories={selectedCategories}
              selectedStatuses={selectedStatuses}
              allStatusesList={dims?.status || []}
              initialCity={activeDrillCity}
              initialDimension="category"
              onSelectSkuPopup={(sku) => setPopupSku(sku)}
              onSwitchToMoM={() => setCategoryOption("cards")}
            />
          ) : (
            <>
              <div className="bg-white/60 dark:bg-white/5 p-4 rounded-2xl border border-slate-200/60 dark:border-white/10">
                <h2 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">
                  Category-Wise Non-Growing SKUs (All {filteredMonthsWindow.length} Months Evolution)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Aggregated across all available history months ({filteredMonthsWindow.join(" ➔ ")}).
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {categoryAnalysisList.map((cat) => {
                  const deGrowPct = cat.totalSkusCount > 0
                    ? Math.round((cat.nonGrowingSkusCount / cat.totalSkusCount) * 100)
                    : 0;

                  return (
                    <div
                      key={cat.category}
                      className="bg-white dark:bg-[#000d38] p-4 rounded-3xl border border-slate-200 dark:border-white/10 shadow-lg space-y-3"
                    >
                      <div className="flex items-center justify-between border-b border-slate-100 dark:border-white/10 pb-2">
                        <div>
                          <div className="font-black text-base text-slate-900 dark:text-white flex items-center gap-2">
                            <span>{cat.category}</span>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedCategories([cat.category]);
                                setCategoryOption("powerbi-tree");
                              }}
                              className="px-2 py-0.5 rounded-lg text-[9px] font-extrabold bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border border-indigo-500/20 hover:bg-indigo-500 hover:text-white transition flex items-center gap-1 cursor-pointer"
                              title="PowerBI Drill-down for this category"
                            >
                              <span>🌳</span>
                              <span>Drill</span>
                            </button>
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {cat.totalSkusCount} Active SKUs in Category
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-xs font-black text-rose-600 dark:text-rose-400">
                            ₹{L(cat.nonGrowingValLoss / 100000, 2)}L Loss
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {deGrowPct}% SKUs De-growing
                          </div>
                        </div>
                      </div>

                      <div>
                        <div className="text-[9px] font-black uppercase tracking-wider text-slate-400 mb-1">
                          Historical Demand Progression ({filteredMonthsWindow[0]} ➔ {latestMonth}):
                        </div>
                        <div className="flex items-center gap-1 overflow-x-auto pb-1 text-[10px] font-bold">
                          {filteredMonthsWindow.map((m) => (
                            <div key={m} className="flex-1 bg-slate-50 dark:bg-white/5 p-1 rounded-lg text-center">
                              <div className="text-[9px] text-slate-400">{m.slice(0, 3)}</div>
                              <div className="font-black text-slate-800 dark:text-slate-200">
                                ₹{L((cat.monthlyDemand[m] || 0) / 100000, 1)}L
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5 pt-1">
                        <div className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                          Top Falling SKUs:
                        </div>
                        <div className="space-y-1 max-h-48 overflow-y-auto custom-scrollbar">
                          {cat.nonGrowingSkus.slice(0, 5).map((s) => (
                            <div
                              key={s.skuName}
                              className="flex items-center justify-between p-2 rounded-xl bg-slate-50 dark:bg-white/5 hover:bg-slate-100 dark:hover:bg-white/10 text-xs transition"
                            >
                              <div className="min-w-0 pr-2">
                                <div className="font-extrabold text-slate-900 dark:text-white truncate">
                                  {s.skuName}
                                </div>
                                <div className="text-[9px] text-slate-400 font-bold">
                                  {s.mmdCode} · Qty: {s.latestQty} ({s.latestQtyDiff})
                                </div>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="text-[11px] font-black text-rose-600">
                                  -₹{L(s.valLoss / 100000, 2)}L
                                </div>
                                <div className="text-[9px] font-bold text-slate-400">
                                  {s.overallGrowthPct}%
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 4: NEAR-CITY AVAILABILITY GAP SETUP
          ========================================================================= */}
      {activeTab === "white-space" && (
        <div className="space-y-6">
          {/* Option Switcher: Near-City Gap Grid vs PowerBI Hierarchical Tree */}
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xl">⚡</span>
              <div>
                <div className="text-xs font-bold text-slate-800 flex items-center gap-2">
                  <span>DRILL-DOWN DISPLAY OPTION</span>
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/60">
                    PowerBI Feature Added
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Choose how to view Near-City Gaps: Peer city opportunity matrix OR PowerBI hierarchical tree (Source City ➔ Peer City ➔ Missing SKUs with daily drill-down).
                </p>
              </div>
            </div>

            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setNearCityOption("matrix")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  nearCityOption === "matrix"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>🗺️</span>
                <span>Near-City Gap Setup</span>
              </button>
              <button
                type="button"
                onClick={() => setNearCityOption("powerbi-tree")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  nearCityOption === "powerbi-tree"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>🌳</span>
                <span>PowerBI Drill-Down (Source ➔ Peer ➔ Gaps)</span>
                <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-amber-100 text-amber-800">
                  NEW
                </span>
              </button>
            </div>
          </div>

          {nearCityOption === "powerbi-tree" ? (
            <PowerBiDrilldown
              dims={dims}
              rows={rows}
              allCitiesList={allCitiesList}
              allMonthsList={allAvailableMonths}
              selectedTrades={selectedTrades}
              selectedCategories={selectedCategories}
              selectedStatuses={selectedStatuses}
              allStatusesList={dims?.status || []}
              initialCity={sourceCity || activeDrillCity}
              initialDimension="near-city"
              onSelectSkuPopup={(sku) => setPopupSku(sku)}
              onSwitchToMoM={() => setNearCityOption("matrix")}
            />
          ) : (
            <>
              <div className="bg-gradient-to-r from-orange-500/10 via-amber-500/10 to-indigo-500/10 p-5 rounded-3xl border border-orange-500/20 shadow-xl space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xl">🗺️</span>
                  <h2 className="text-base font-black text-slate-900 dark:text-white">
                    Cross-City &amp; Near-City SKU Availability Opportunity Setup
                  </h2>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Identifies SKUs selling in a Source City with full history volume, but <strong className="text-rose-600">UNLISTED / ZERO ORDERS</strong> in adjacent peer cities.
                </p>
              </div>

              <div className="flex items-center gap-2 bg-white/80 dark:bg-[#000d38] p-1.5 rounded-2xl border border-slate-200 dark:border-white/10 shadow-xs">
                <button
                  type="button"
                  onClick={() => setNearCityAutoMode(true)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
                    nearCityAutoMode
                      ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
                  }`}
                >
                  ⚡ Auto Proximity Peers
                </button>
                <button
                  type="button"
                  onClick={() => setNearCityAutoMode(false)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer ${
                    !nearCityAutoMode
                      ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-sm"
                      : "text-slate-600 dark:text-slate-300 hover:text-slate-900"
                  }`}
                >
                  🎯 Custom City Pair
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-2">
              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                  1. Source City (Where SKU Sells)
                </label>
                <select
                  value={sourceCity}
                  onChange={(e) => setSourceCity(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#000d38] text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500"
                >
                  {allCitiesList.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              {nearCityAutoMode ? (
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                    2. Auto-Detected Near Cities
                  </label>
                  <div className="px-3 py-1.5 rounded-xl border border-slate-300/80 dark:border-white/15 bg-white/70 dark:bg-white/5 text-xs font-bold text-sky-700 dark:text-sky-300 truncate">
                    {nearCitiesForSource.length > 0
                      ? nearCitiesForSource.map((n) => n.city).join(", ")
                      : "No adjacent peers configured"}
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                    2. Target Near City to Check
                  </label>
                  <select
                    value={targetNearCity}
                    onChange={(e) => setTargetNearCity(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#000d38] text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500"
                  >
                    {allCitiesList
                      .filter((c) => c !== sourceCity)
                      .map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-slate-700 dark:text-slate-300 mb-1">
                  3. Min Source Run-rate
                </label>
                <select
                  value={minSourceValLakh}
                  onChange={(e) => setMinSourceValLakh(+e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#000d38] text-xs font-bold text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-sky-500"
                >
                  <option value={0}>All SKUs (&gt; 0)</option>
                  <option value={0.1}>&gt; ₹10,000 in Source City</option>
                  <option value={0.5}>&gt; ₹50,000 in Source City</option>
                  <option value={1.0}>&gt; ₹1 Lakh in Source City (Hero SKUs)</option>
                </select>
              </div>

              <div className="flex items-end">
                <div className="w-full text-center px-3 py-1.5 rounded-xl bg-orange-500/15 border border-orange-500/30 text-orange-700 dark:text-orange-300 text-xs font-black">
                  {whiteSpaceOpportunities.length} White Space Gaps Found!
                </div>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/90 dark:bg-[#000d38]/90 shadow-xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/80 dark:bg-white/5 text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-white/10">
                  <th className="py-3 px-4">SKU Product</th>
                  <th className="py-3 px-3">Category</th>
                  <th className="py-3 px-3">Available In (Source)</th>
                  <th className="py-3 px-3 text-right">Source Run-rate (₹L)</th>
                  <th className="py-3 px-3 text-right">Source Qty</th>
                  <th className="py-3 px-3 text-right">Source FR %</th>
                  <th className="py-3 px-4">Missing In (Near City)</th>
                  <th className="py-3 px-3">Proximity Cluster</th>
                  <th className="py-3 px-3 text-right">Est. Incremental Opp.</th>
                  <th className="py-3 px-4 text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5 font-semibold text-slate-700 dark:text-slate-200">
                {whiteSpaceOpportunities.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-8 text-center text-slate-400">
                      No availability gaps found between {sourceCity} and the target near cities with the selected filters.
                    </td>
                  </tr>
                ) : (
                  whiteSpaceOpportunities.map((opp) => (
                    <tr
                      key={`${opp.skuName}_${opp.targetNearCity}`}
                      className="hover:bg-amber-50/40 dark:hover:bg-white/5 transition"
                    >
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              setPopupSku({
                                icon: opp.icon,
                                name: opp.canonicalName,
                                stats: [
                                  { label: "Category", value: opp.category },
                                  { label: "MMD Code", value: opp.mmdCode },
                                  { label: "Active In", value: opp.sourceCity },
                                  { label: "Missing In", value: opp.targetNearCity },
                                  { label: "Source Runrate", value: `₹${L(opp.sourceLatestDemand / 100000, 2)}L` },
                                  { label: "Source Units", value: `${L(opp.sourceLatestQty)} units` },
                                  { label: "Source FR", value: `${opp.sourceLatestFr}%` },
                                  { label: "Est. Potential", value: `₹${L(opp.estimatedNearCityVal / 100000, 2)}L` },
                                ],
                              })
                            }
                            className="w-9 h-9 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center shrink-0 overflow-hidden hover:scale-105 transition"
                          >
                            {opp.icon ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={opp.icon} alt="" className="max-w-full max-h-full object-contain" />
                            ) : (
                              <span className="text-base">🥛</span>
                            )}
                          </button>
                          <div>
                            <div className="font-extrabold text-slate-900 dark:text-white line-clamp-1 max-w-[260px]">
                              {opp.canonicalName}
                            </div>
                            <div className="text-[10px] text-slate-400 font-bold">
                              {opp.mmdCode}
                            </div>
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3">
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                          {opp.category}
                        </span>
                      </td>

                      <td className="py-3 px-3">
                        <span className="font-bold text-emerald-600 flex items-center gap-1">
                          <span>✅</span> {opp.sourceCity}
                        </span>
                        <div className="text-[10px] text-slate-400">
                          {opp.sourceTrades.join(", ")}
                        </div>
                      </td>

                      <td className="py-3 px-3 text-right font-black text-slate-900 dark:text-white">
                        ₹{L(opp.sourceLatestDemand / 100000, 2)}L
                      </td>

                      <td className="py-3 px-3 text-right">
                        {L(opp.sourceLatestQty)}
                      </td>

                      <td className="py-3 px-3 text-right">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black ${frPill(opp.sourceLatestFr)}`}>
                          {opp.sourceLatestFr}%
                        </span>
                      </td>

                      <td className="py-3 px-4">
                        <span className="font-bold text-rose-600 flex items-center gap-1">
                          <span>❌</span> {opp.targetNearCity}
                        </span>
                        <span className="text-[10px] font-bold text-rose-500 uppercase tracking-wider">
                          0 Orders / Unlisted
                        </span>
                      </td>

                      <td className="py-3 px-3">
                        <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                          {opp.nearReason}
                        </span>
                      </td>

                      <td className="py-3 px-3 text-right font-black text-emerald-600 dark:text-emerald-400">
                        +₹{L(opp.estimatedNearCityVal / 100000, 2)}L
                      </td>

                      <td className="py-3 px-4 text-center">
                        <button
                          type="button"
                          onClick={() => handleCopyPitch(opp)}
                          className="px-3 py-1 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-black text-[11px] shadow-sm cursor-pointer transition flex items-center gap-1 mx-auto"
                        >
                          <span>📋</span>
                          <span>Copy CM Pitch</span>
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
            </>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 5: ALL AVAILABLE MONTHS ORDERED QTY DROP ALERT
          ========================================================================= */}
      {activeTab === "mom-drop" && (
        <div className="space-y-6">
          {/* Option Switcher: Drop Alert Table vs PowerBI Hierarchical Tree */}
          <div className="bg-white p-3.5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xl">⚡</span>
              <div>
                <div className="text-xs font-bold text-slate-800 flex items-center gap-2">
                  <span>DRILL-DOWN DISPLAY OPTION</span>
                  <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200/60">
                    PowerBI Feature Added
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Choose how to view Drop Alerts: Longitudinal cut diagnostics table OR PowerBI hierarchical tree (Drop Severity ➔ SKU ➔ City ➔ Day with calendar day names).
                </p>
              </div>
            </div>

            <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setMomDropOption("table")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  momDropOption === "table"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>📉</span>
                <span>Ordered Qty Drop Alert</span>
              </button>
              <button
                type="button"
                onClick={() => setMomDropOption("powerbi-tree")}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                  momDropOption === "powerbi-tree"
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <span>🌳</span>
                <span>PowerBI Drill-Down (Severity ➔ SKU ➔ Day)</span>
                <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-amber-100 text-amber-800">
                  NEW
                </span>
              </button>
            </div>
          </div>

          {momDropOption === "powerbi-tree" ? (
            <PowerBiDrilldown
              dims={dims}
              rows={rows}
              allCitiesList={allCitiesList}
              allMonthsList={allAvailableMonths}
              selectedTrades={selectedTrades}
              selectedCategories={selectedCategories}
              selectedStatuses={selectedStatuses}
              allStatusesList={dims?.status || []}
              initialCity={activeDrillCity}
              initialDimension="drop-alert"
              onSelectSkuPopup={(sku) => setPopupSku(sku)}
              onSwitchToMoM={() => setMomDropOption("table")}
            />
          ) : (
            <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white/60 dark:bg-white/5 p-4 rounded-2xl border border-slate-200/60 dark:border-white/10">
            <div>
              <h2 className="text-sm font-black uppercase tracking-wider text-slate-900 dark:text-white">
                All Available Months Ordered Quantity Drop Diagnostics
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Displays ordered quantities across all months ({filteredMonthsWindow.join(", ")}).
                {inProgressMonthInfo.isPartial && (
                  <strong className="text-amber-600 dark:text-amber-400 ml-1">
                    (Drop diagnostics evaluate closed completed months; {inProgressMonthInfo.monthName} has {inProgressMonthInfo.daysRemaining}d remaining).
                  </strong>
                )}
              </p>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                Severity:
              </span>
              <div className="flex bg-slate-100 dark:bg-white/10 p-1 rounded-xl gap-1 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => setDropSeverity("all")}
                  className={`px-2.5 py-1 rounded-lg transition ${
                    dropSeverity === "all"
                      ? "bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-xs"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  All ({momQtyDropList.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDropSeverity("wiped")}
                  className={`px-2.5 py-1 rounded-lg transition ${
                    dropSeverity === "wiped"
                      ? "bg-rose-600 text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  🛑 Wiped Out (Zero Orders)
                </button>
                <button
                  type="button"
                  onClick={() => setDropSeverity("severe")}
                  className={`px-2.5 py-1 rounded-lg transition ${
                    dropSeverity === "severe"
                      ? "bg-orange-500 text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  ⚠️ Severe Cut
                </button>
                <button
                  type="button"
                  onClick={() => setDropSeverity("moderate")}
                  className={`px-2.5 py-1 rounded-lg transition ${
                    dropSeverity === "moderate"
                      ? "bg-amber-500 text-white shadow-xs"
                      : "text-slate-600 dark:text-slate-300"
                  }`}
                >
                  📉 Moderate
                </button>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/90 dark:bg-[#000d38]/90 shadow-xl">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100/80 dark:bg-white/5 text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-white/10">
                  <th className="py-3 px-4 sticky left-0 z-20 bg-slate-100 dark:bg-[#00072D] shadow-xs">
                    SKU Product
                  </th>
                  <th className="py-3 px-3">City</th>
                  <th className="py-3 px-3">Trade</th>

                  {filteredMonthsWindow.map((m) => {
                    const isPartialThisMonth = m === latestMonth && inProgressMonthInfo.isPartial;
                    return (
                      <Fragment key={m}>
                        <th className={`py-3 px-3 text-right ${isPartialThisMonth ? "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-l border-r border-amber-300/40 dark:border-amber-500/30" : ""}`}>
                          <div>{m}</div>
                          {isPartialThisMonth && (
                            <div className="text-[8px] font-bold text-amber-600">
                              {inProgressMonthInfo.daysRemaining}d left{showMonthPrediction ? " · Est" : ""}
                            </div>
                          )}
                        </th>
                        {isPartialThisMonth && showPredictionColumn && (
                          <th className="py-3 px-3 text-right bg-gradient-to-b from-indigo-500/15 to-amber-500/15 text-indigo-800 dark:text-indigo-300 border-r border-indigo-400/30">
                            <div>{m} Est Close</div>
                            <div className="text-[8px] font-bold text-indigo-600">
                              +{inProgressMonthInfo.daysRemaining}d Pred
                            </div>
                          </th>
                        )}
                      </Fragment>
                    );
                  })}

                  <th className="py-3 px-3 text-right">Peak Qty</th>
                  <th className="py-3 px-3 text-right">
                    <div>{inProgressMonthInfo.isPartial ? `Closed Drop` : "Latest MoM Cut"}</div>
                    {inProgressMonthInfo.isPartial && (
                      <div className="text-[8px] text-amber-600 font-bold lowercase">
                        ({prevMonth.slice(0, 3)} vs prior)
                      </div>
                    )}
                  </th>
                  <th className="py-3 px-4">Diagnostic Root Cause</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-white/5 font-semibold text-slate-700 dark:text-slate-200">
                {momQtyDropList.length === 0 ? (
                  <tr>
                    <td colSpan={filteredMonthsWindow.length + 6 + (inProgressMonthInfo.isPartial && showPredictionColumn ? 1 : 0)} className="py-8 text-center text-slate-400">
                      No ordered quantity drops found for the selected filter criteria.
                    </td>
                  </tr>
                ) : (
                  momQtyDropList.map((item) => {
                    const isWiped = item.severity === "WIPED_OUT";

                    return (
                      <tr
                        key={`${item.skuName}_${item.city}_${item.trade}`}
                        className="hover:bg-rose-50/40 dark:hover:bg-white/5 transition"
                      >
                        <td className="py-3 px-4 sticky left-0 z-10 bg-white dark:bg-[#000d38] group-hover:bg-rose-50/50 dark:group-hover:bg-white/10 shadow-xs">
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                setPopupSku({
                                  icon: item.icon,
                                  name: item.canonicalName,
                                  stats: [
                                    { label: "City", value: item.city },
                                    { label: "Trade", value: item.trade },
                                    { label: "MMD Code", value: item.mmdCode },
                                    { label: "Category", value: item.category },
                                    { label: "Peak Qty", value: `${L(item.peakQty)} in ${item.peakMonth}` },
                                    { label: `Latest (${latestMonth})`, value: `${L(item.latestQty)}` },
                                    { label: "Latest Drop", value: `-${L(item.latestQtyDrop)} (-${item.latestQtyDropPct}%)` },
                                  ],
                                })
                              }
                              className="w-9 h-9 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center shrink-0 overflow-hidden hover:scale-105 transition"
                            >
                              {item.icon ? (
                                // eslint-disable-next-line @next/next/no-img-element
                                <img src={item.icon} alt="" className="max-w-full max-h-full object-contain" />
                              ) : (
                                <span className="text-base">🥛</span>
                              )}
                            </button>
                            <div>
                              <div className="font-extrabold text-slate-900 dark:text-white line-clamp-1 max-w-[260px]">
                                {item.canonicalName}
                              </div>
                              <div className="text-[10px] text-slate-400 font-bold flex items-center gap-1.5 flex-wrap">
                                <span>{item.mmdCode} · {item.category}</span>
                                {item.unitsPerBox ? (
                                  <span className="text-[9px] font-bold text-amber-700 dark:text-amber-300 bg-amber-500/15 border border-amber-500/30 px-1 py-0.2 rounded inline-flex items-center gap-0.5">
                                    📦 {item.unitsPerBox}/bx
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </div>
                        </td>

                        <td className="py-3 px-3">
                          <span className="font-extrabold text-slate-900 dark:text-white">
                            {item.city}
                          </span>
                        </td>

                        <td className="py-3 px-3">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                              /swiggy/i.test(item.trade)
                                ? "bg-orange-500/20 text-orange-600"
                                : "bg-purple-500/20 text-purple-600"
                            }`}
                          >
                            {item.trade}
                          </span>
                        </td>

                        {filteredMonthsWindow.map((m, idx) => {
                          const q = item.monthlyQty[m] || 0;
                          const isLatest = m === latestMonth;
                          const isPartialThisMonth = isLatest && inProgressMonthInfo.isPartial;
                          const prevQ = idx > 0 ? (item.monthlyQty[filteredMonthsWindow[idx - 1]] || 0) : q;
                          const isCut = idx > 0 && q < prevQ && !isPartialThisMonth;
                          const isPeak = m === item.peakMonth && q > 0;

                          const pred = calculateMonthPrediction(q);

                          return (
                            <Fragment key={m}>
                              <td
                                className={`py-3 px-3 text-right ${
                                  isCut
                                    ? "bg-rose-500/10"
                                    : isPartialThisMonth
                                    ? "bg-amber-500/5 border-l border-r border-amber-300/30 dark:border-amber-500/20"
                                    : ""
                                }`}
                              >
                                <div
                                  className={`font-bold ${
                                    q === 0
                                      ? "text-slate-400"
                                      : isCut
                                      ? "text-rose-600 font-black"
                                      : isPeak
                                      ? "text-emerald-600 font-black"
                                      : "text-slate-800 dark:text-slate-200"
                                  }`}
                                >
                                  {L(q)}
                                </div>
                                {item.unitsPerBox && q > 0 ? (
                                  <div className="text-[9px] text-indigo-600 dark:text-indigo-400 font-bold whitespace-nowrap">
                                    📦 {formatBoxQty(q, item.unitsPerBox)}
                                  </div>
                                ) : null}
                                {isPartialThisMonth && showMonthPrediction && q > 0 && (
                                  <div
                                    className="text-[9px] font-extrabold text-amber-700 dark:text-amber-300 mt-0.5"
                                    title={`Formula: ${L(q)} / ${pred.passedDays} * ${pred.remainingDays} = +${L(pred.predictedRemainingQty)} remaining.\nMonth Close Assumption = ${L(pred.estimatedMonthCloseQty)} units`}
                                  >
                                    Est: {L(pred.estimatedMonthCloseQty)} <span className="text-[8px] font-normal text-amber-600 dark:text-amber-400">(+{L(pred.predictedRemainingQty)})</span>
                                  </div>
                                )}
                                {isPeak && (
                                  <span className="text-[8px] uppercase tracking-wider text-emerald-600 font-bold">
                                    Peak
                                  </span>
                                )}
                              </td>

                              {isPartialThisMonth && showPredictionColumn && (
                                <td className="py-3 px-3 text-right bg-indigo-500/5 dark:bg-indigo-500/10 border-r border-indigo-400/20 font-extrabold text-indigo-700 dark:text-indigo-300 text-xs">
                                  {L(pred.estimatedMonthCloseQty)}
                                  <div className="text-[8px] text-slate-500 font-normal">
                                    +{L(pred.predictedRemainingQty)} rem
                                  </div>
                                </td>
                              )}
                            </Fragment>
                          );
                        })}

                        <td className="py-3 px-3 text-right font-black text-emerald-600">
                          {L(item.peakQty)}
                          <div className="text-[9px] text-slate-400 font-normal">
                            in {item.peakMonth}
                          </div>
                        </td>

                        <td className="py-3 px-3 text-right">
                          <span className="font-black text-rose-600">
                            -{L(item.latestQtyDrop)}
                          </span>
                          <div className="text-[10px] font-bold text-rose-500">
                            -{item.latestQtyDropPct}%
                          </div>
                        </td>

                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-extrabold ${
                              isWiped
                                ? "bg-rose-500 text-white"
                                : item.rootCause.includes("Penalized")
                                ? "bg-amber-500/15 text-amber-700 dark:text-amber-400 border border-amber-500/30"
                                : "bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300"
                            }`}
                          >
                            {item.rootCause}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
            </>
          )}
        </div>
      )}

      {/* ── SKU Image Popup Lightbox ── */}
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
