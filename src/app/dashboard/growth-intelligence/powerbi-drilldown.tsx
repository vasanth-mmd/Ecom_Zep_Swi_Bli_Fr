"use client";
import { fmtIN } from "@/lib/format";
import { facetOptions, onlyAvailable, dateRangeFilter } from "@/lib/filter-cascade";
import { FR_STATUSES } from "@/lib/fill-rate-matrix";

import { useMemo, useState, useEffect, useRef, useTransition, useDeferredValue, startTransition } from "react";
import { lookupMmd } from "@/lib/mmd-mapping";
import { matchSkuIcon } from "@/lib/sku-icon";
import { lookupDepoByCity } from "@/lib/depo-mapping";
import { lookupBoxQty, formatBoxQty, formatBoxBadge, calculateBoxCount } from "@/lib/box-mapping";
import { SkuStat } from "../sku-image-popup";

/* ============================================================
   Power BI Multi-Dimensional Hierarchical Drill-Down Engine
   Supports all 5 core dimensions:
   1. SKU Root:         SKU ➔ City ➔ Month ➔ Day (with Sunday/Monday)
   2. City Root:        City ➔ SKU ➔ Month ➔ Day
   3. Category Root:    Category ➔ SKU ➔ City ➔ Month ➔ Day
   4. Drop Alert Root:  Drop Severity / Dropped SKU ➔ City ➔ Month ➔ Day
   5. Near-City Root:   Source City ➔ Target Peer City ➔ Missing SKU ➔ Month ➔ Day
   ============================================================ */

export type DrillDimension = "sku" | "city" | "category" | "drop-alert" | "near-city";

export interface PoDrillRecord {
  poId: number;
  poNumber: string;
  trade: string;
  status: string;
  orderDateYmd: number;
  orderDateFormatted: string;
  expiryYmd: number;
  expiryFormatted: string;
  daysLeft: number | null;
  urgencyLevel: "expired" | "today" | "d1" | "d2" | "soon" | "safe" | "none";
  urgencyLabel: string;
  actionGuidance: string;
  poQty: number;
  grnQty: number;
  gapQty: number;
  frPct: number;
  poVal: number;
  grnVal: number;
  unitsPerBox?: number | null;
}

export interface DayDrillRecord {
  dateYmd: number;
  dayNumber: number;
  dayName: string; // e.g. "Day 1", "Day 19"
  dayOfWeek: string; // e.g. "Sunday", "Monday"
  dayOfWeekShort: string; // e.g. "Sun", "Mon"
  isWeekend: boolean;
  dateFormatted: string; // e.g. "19-Apr-2026"
  monthName: string;
  year: number;
  poQty: number;
  grnQty: number;
  gapQty: number;
  frPct: number;
  poVal: number;
  grnVal: number;
  trades: string[];
  posCount: number;
  pos: PoDrillRecord[];
  nearestExpiryYmd?: number;
  hasExpiringSoonPo?: boolean;
  unitsPerBox?: number | null;
}

export interface MonthDrillRecord {
  monthKey: string;
  monthName: string;
  year: number;
  monthDisplay: string;
  monthWeight: number;
  poQty: number;
  grnQty: number;
  gapQty: number;
  frPct: number;
  poVal: number;
  grnVal: number;
  daysCount: number;
  days: DayDrillRecord[];
  unitsPerBox?: number | null;
}

export interface CityDrillRecord {
  cityName: string;
  cityDisplay: string;
  depo: string;
  state: string;
  poQty: number;
  grnQty: number;
  gapQty: number;
  frPct: number;
  poVal: number;
  grnVal: number;
  monthsCount: number;
  daysCount: number;
  months: MonthDrillRecord[];
  days: DayDrillRecord[];
  unitsPerBox?: number | null;
}

export interface SkuDrillRecord {
  skuName: string;
  canonicalName: string;
  mmdCode: string;
  category: string;
  icon: string | null;
  trades: string[];
  poQty: number;
  grnQty: number;
  gapQty: number;
  frPct: number;
  poVal: number;
  grnVal: number;
  citiesCount: number;
  monthsCount: number;
  daysCount: number;
  cities: CityDrillRecord[];
  unitsPerBox?: number | null;
  // Extra fields for drop alerts
  dropSeverity?: "wiped" | "severe" | "moderate" | "none";
  dropSeverityLabel?: string;
  prevQty?: number;
  latestQty?: number;
  qtyDiff?: number;
  qtyGrowthPct?: number;
  valLoss?: number;
}

export interface CategoryDrillRecord {
  categoryName: string;
  poQty: number;
  grnQty: number;
  gapQty: number;
  frPct: number;
  poVal: number;
  grnVal: number;
  skuCount: number;
  nonGrowingCount: number;
  skus: SkuDrillRecord[];
}

export interface NearCityPeerRecord {
  peerCityName: string;
  peerCityDisplay: string;
  missingSkusCount: number;
  estimatedPotentialVal: number;
  missingSkus: {
    sku: SkuDrillRecord;
    sourceRunRateVal: number;
    sourcePoQty: number;
    sourceGrnQty: number;
    sourceFrPct: number;
  }[];
}

export interface NearCitySourceRecord {
  sourceCityName: string;
  sourceCityDisplay: string;
  totalOpportunityVal: number;
  totalMissingSkusCount: number;
  peers: NearCityPeerRecord[];
}

export interface PowerBiDrilldownProps {
  dims: Record<string, string[]> | undefined;
  rows: number[][];
  allCitiesList: string[];
  allMonthsList: string[];
  selectedTrades: string[];
  selectedCategories: string[];
  selectedStatuses?: string[];
  allStatusesList?: string[];
  initialCity?: string;
  initialDimension?: DrillDimension;
  initialStartDate?: string;
  initialEndDate?: string;
  initialSearchQuery?: string;
  initialExpandedSku?: string;
  onSelectSkuPopup?: (sku: { icon: string | null; name: string; stats: SkuStat[] }) => void;
  onSwitchToMoM?: () => void;
  onBackToSummary?: () => void;
}

const L = (n: number, d = 1) =>
  fmtIN((n || 0), 0, d);

export const frPill = (fr: number) => {
  if (fr >= 90) return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/30";
  if (fr >= 75) return "bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/30";
  if (fr > 0) return "bg-orange-500/10 text-orange-700 dark:text-orange-400 border border-orange-500/30";
  return "bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/30 font-bold";
};

export function FrVisualCell({ fr }: { fr: number }) {
  const clamped = Math.min(100, Math.max(0, fr || 0));
  return (
    <div className="inline-flex flex-col items-end gap-1 min-w-[58px]">
      <span className={`px-2 py-0.2 rounded-full text-[11px] font-black leading-none ${frPill(fr)}`}>
        {L(fr, 1)}%
      </span>
      <div className="w-12 h-1 bg-slate-200/90 dark:bg-white/10 rounded-full overflow-hidden shadow-inner">
        <div
          className={`h-full rounded-full transition-all duration-300 ${
            fr >= 90
              ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]"
              : fr >= 75
              ? "bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]"
              : "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.5)]"
          }`}
          style={{ width: `${clamped}%` }}
        />
      </div>
    </div>
  );
}

const CITY_SHORT_CODES: Record<string, string> = {
  bengaluru: "Blr",
  bangalore: "Blr",
  chennai: "MAA",
  mumbai: "Mum",
  delhi: "Del",
  hyderabad: "Hyd",
  kolkata: "Kol",
  ahmedabad: "Ahmd",
  pune: "Pun",
  coimbatore: "Cbe",
  kochi: "Koc",
  hubli: "Hub",
  mysore: "Mys",
  noida: "Noid",
  gurgaon: "Gurg",
  lucknow: "Lko",
};

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
];

const DAYS_OF_WEEK = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DAYS_OF_WEEK_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function formatCityDisplay(cityName: string): string {
  const norm = cityName.trim().toLowerCase();
  if (norm === "bengaluru" || norm === "bangalore") {
    return "Bengaluru (Blr)";
  }
  const code = CITY_SHORT_CODES[norm];
  if (code && code.toLowerCase() !== norm) {
    return `${cityName} (${code})`;
  }
  return cityName;
}

function formatYmd(ymd: number): string {
  if (!ymd || ymd < 19000000) return "";
  const y = Math.floor(ymd / 10000);
  const m = Math.floor((ymd % 10000) / 100);
  const d = ymd % 100;
  const monthAbbrs = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mStr = monthAbbrs[m - 1] || `${m}`;
  return `${d < 10 ? "0" + d : d}-${mStr}-${y}`;
}

const ymdToUTC = (n: number) => {
  const s = String(n);
  return s.length === 8 ? Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) : null;
};

const diffDays = (fromYmd: number, toYmd: number) => {
  const a = ymdToUTC(fromYmd), b = ymdToUTC(toYmd);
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

function computePoExpiryInfo(
  expiryYmd: number,
  gapQty: number,
  referenceDateYmd?: number
): {
  daysLeft: number | null;
  urgencyLevel: "expired" | "today" | "d1" | "d2" | "soon" | "safe" | "none";
  urgencyLabel: string;
  actionGuidance: string;
} {
  if (!expiryYmd || expiryYmd < 19000000) {
    return {
      daysLeft: null,
      urgencyLevel: "none",
      urgencyLabel: "No Expiry",
      actionGuidance: "",
    };
  }

  // Use today in IST as reference
  const refYmd = referenceDateYmd && referenceDateYmd >= 19000000 ? referenceDateYmd : todayYmd();
  const daysLeft = diffDays(refYmd, expiryYmd);

  if (daysLeft === null) {
    return {
      daysLeft: null,
      urgencyLevel: "none",
      urgencyLabel: "No Expiry",
      actionGuidance: "",
    };
  }

  // Under standard D-2 supply rules
  if (daysLeft <= -2) {
    return {
      daysLeft,
      urgencyLevel: "expired",
      urgencyLabel: `Expired ${Math.abs(daysLeft)}d ago`,
      actionGuidance: gapQty > 0 ? "🛑 Expired · Flag to City Head" : "Expired (Fulfilled)",
    };
  }

  if (daysLeft === -1) {
    return {
      daysLeft,
      urgencyLevel: "expired",
      urgencyLabel: "Open · D-1 Grace",
      actionGuidance: gapQty > 0 ? "⚠️ Grace Expiring · Push Immediately" : "Grace Window",
    };
  }

  if (daysLeft === 0) {
    return {
      daysLeft,
      urgencyLevel: "today",
      urgencyLabel: "Expires Today!",
      actionGuidance: gapQty > 0 ? "🚨 Push SKU Immediately!" : "Expires Today (GRN Done)",
    };
  }

  if (daysLeft === 1) {
    return {
      daysLeft,
      urgencyLevel: "d1",
      urgencyLabel: "1 Day Left (Tomorrow)",
      actionGuidance: gapQty > 0 ? "⚡ Priority: Push SKU Dispatch Today!" : "Expiring Tomorrow",
    };
  }

  if (daysLeft === 2) {
    return {
      daysLeft,
      urgencyLevel: "d2",
      urgencyLabel: "2 Days Left (D-2 Cutoff)",
      actionGuidance: gapQty > 0 ? "⏱️ Fast Track SKU Dispatch" : "Within D-2 Cutoff",
    };
  }

  if (daysLeft <= 7) {
    return {
      daysLeft,
      urgencyLevel: "soon",
      urgencyLabel: `${daysLeft} Days Left`,
      actionGuidance: gapQty > 0 ? `⏳ Push SKU (${daysLeft}d left)` : "Active Window",
    };
  }

  return {
    daysLeft,
    urgencyLevel: "safe",
    urgencyLabel: `${daysLeft} Days Left`,
    actionGuidance: "🟢 Safe Expiry Window",
  };
}

function getDayOfWeekBadge(dayOfWeek: string) {
  const d = dayOfWeek.toLowerCase();
  if (d === "sunday") {
    return "bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 font-black";
  }
  if (d === "saturday") {
    return "bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30 font-black";
  }
  if (d === "friday") {
    return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-bold";
  }
  return "bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30 font-bold";
}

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

function getStatusIcon(status: string): string {
  const norm = status.toUpperCase();
  if (norm.includes("COMPLET") || norm.includes("DONE")) return "✅";
  if (norm.includes("EXPIRE")) return "⏳";
  if (norm.includes("CANCEL")) return "❌";
  if (norm.includes("CONFIRM")) return "📋";
  if (norm.includes("OPEN")) return "🔓";
  if (norm.includes("INVALID")) return "⚠️";
  return "📦";
}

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

function getNearCityPeers(cityName: string, allAvailableCities: string[]): string[] {
  const norm = cityName.trim().toLowerCase();
  const peersSet = new Set<string>();

  for (const cluster of GEOGRAPHIC_CLUSTERS) {
    const hubNorm = cluster.hub.toLowerCase();
    const peerNorms = cluster.peers.map((p) => p.toLowerCase());

    if (norm === hubNorm || peerNorms.includes(norm)) {
      if (norm !== hubNorm) {
        const found = allAvailableCities.find((c) => c.toLowerCase() === hubNorm);
        if (found) peersSet.add(found);
      }
      for (const p of cluster.peers) {
        if (p.toLowerCase() !== norm) {
          const found = allAvailableCities.find((c) => c.toLowerCase() === p.toLowerCase());
          if (found) peersSet.add(found);
        }
      }
    }
  }

  const currentDepo = lookupDepoByCity(cityName);
  if (currentDepo) {
    for (const c of allAvailableCities) {
      if (c.toLowerCase() === norm) continue;
      if (peersSet.has(c)) continue;
      const d = lookupDepoByCity(c);
      if (d) {
        if (d.depo && d.depo.toLowerCase() === currentDepo.depo.toLowerCase()) {
          peersSet.add(c);
        } else if (d.state && d.state.toLowerCase() === currentDepo.state.toLowerCase()) {
          peersSet.add(c);
        }
      }
    }
  }

  return Array.from(peersSet);
}

/* ============================================================
   Custom Reusable Dropdown Components with Checkbox Format
   ============================================================ */

interface MultiSelectFilterProps {
  label: string;
  icon?: string;
  options: { key: string; label: string; icon?: string; badge?: string }[];
  selected: string[];
  onChange: (selected: string[]) => void;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  placeholder?: string;
  allLabel?: string;
  extraQuickActions?: { label: string; onClick: () => void; className?: string }[];
}

function MultiSelectFilter({
  label,
  icon,
  options,
  selected,
  onChange,
  open,
  onToggle,
  onClose,
  placeholder,
  allLabel,
  extraQuickActions,
}: MultiSelectFilterProps) {
  const [q, setQ] = useState("");
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Instant local state for 0ms UI responsiveness
  const [localSelected, setLocalSelected] = useState<string[]>(selected);
  const debounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const latestLocalRef = useRef<string[]>(selected);
  latestLocalRef.current = localSelected;

  // Keep localSelected in sync when parent selected updates externally
  useEffect(() => {
    setLocalSelected(selected);
    latestLocalRef.current = selected;
  }, [selected]);

  // Cleanup pending debounce timer on unmount
  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, []);

  const selSet = useMemo(() => new Set(localSelected.map((s) => s.toLowerCase())), [localSelected]);

  const filteredOptions = useMemo(() => {
    if (!q.trim()) return options;
    const lower = q.toLowerCase();
    return options.filter((o) => o.label.toLowerCase().includes(lower) || o.key.toLowerCase().includes(lower));
  }, [options, q]);

  // Non-blocking commit to parent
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
    const keyLower = key.toLowerCase();
    const next = selSet.has(keyLower)
      ? localSelected.filter((k) => k.toLowerCase() !== keyLower)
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
  const isFiltered = activeSelected.length > 0 && activeSelected.length < options.length;

  let buttonText = allLabel || `All (${options.length})`;
  if (activeSelected.length > 0 && activeSelected.length < options.length) {
    if (activeSelected.length === 1) {
      const found = options.find((o) => o.key.toLowerCase() === activeSelected[0].toLowerCase());
      buttonText = found ? found.label : activeSelected[0];
    } else {
      const firstFound = options.find((o) => o.key.toLowerCase() === activeSelected[0].toLowerCase());
      const firstName = firstFound ? firstFound.label : activeSelected[0];
      buttonText = `${firstName} +${activeSelected.length - 1}`;
    }
  }

  return (
    <div className={`relative inline-block text-left ${open ? "z-50" : "z-20"}`} ref={dropdownRef}>
      <button
        type="button"
        onClick={handleToggleClick}
        className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border font-bold text-xs shadow-xs transition cursor-pointer max-w-[220px] ${
          isFiltered
            ? "border-indigo-500 bg-indigo-50/90 text-indigo-900 dark:bg-indigo-950/70 dark:text-indigo-200 dark:border-indigo-500 ring-1 ring-indigo-500"
            : "border-slate-300 dark:border-white/15 bg-white dark:bg-[#000d38] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
        }`}
        title={`${label}: ${buttonText}`}
      >
        <span className="font-bold text-slate-500 shrink-0">{label}</span>
        {icon && <span className="shrink-0">{icon}</span>}
        <span className="truncate max-w-[120px]">{buttonText}</span>
        <span className="text-[10px] text-slate-400 shrink-0">▾</span>
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 w-64 rounded-xl shadow-2xl bg-white dark:bg-[#000d38] border border-slate-200 dark:border-white/15 p-2 z-50 text-xs backdrop-blur-xl animate-in fade-in duration-100">
          <div className="flex items-center justify-between px-1 pb-1 mb-1.5 border-b border-slate-100 dark:border-white/10">
            <span className="font-extrabold text-slate-800 dark:text-slate-100">
              {label.replace(":", "")} ({activeSelected.length === 0 ? "All" : activeSelected.length}/{options.length})
            </span>
            <div className="flex items-center gap-2">
              {extraQuickActions?.map((act) => (
                <button
                  key={act.label}
                  type="button"
                  onClick={() => {
                    act.onClick();
                  }}
                  className={`text-[10px] font-bold hover:underline cursor-pointer ${
                    act.className || "text-amber-600 dark:text-amber-400"
                  }`}
                >
                  {act.label}
                </button>
              ))}
              <button
                type="button"
                onClick={handleSelectAll}
                className="text-[10px] text-indigo-600 dark:text-indigo-400 hover:underline font-bold cursor-pointer"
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

          {options.length > 5 && (
            <input
              type="text"
              placeholder={placeholder || `Search ${label.replace(":", "")}...`}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="w-full px-2 py-1 mb-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-white/5 text-xs text-slate-800 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              autoFocus
            />
          )}

          <div className="max-h-56 overflow-y-auto space-y-0.5 custom-scrollbar">
            {filteredOptions.length === 0 ? (
              <div className="text-center py-2 text-slate-400 text-[11px]">No match</div>
            ) : (
              filteredOptions.map((o) => {
                const checked = selSet.has(o.key.toLowerCase());
                return (
                  <label
                    key={o.key}
                    className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer select-none"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleItem(o.key)}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
                    />
                    {o.icon && <span className="shrink-0">{o.icon}</span>}
                    <span className="truncate flex-1">{o.label}</span>
                    {o.badge && (
                      <span className="ml-auto text-[10px] text-slate-400 font-semibold shrink-0">
                        {o.badge}
                      </span>
                    )}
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

export type SortByType =
  | "qty-desc"
  | "qty-asc"
  | "grn-desc"
  | "grn-asc"
  | "gap-desc"
  | "gap-asc"
  | "fr-asc"
  | "fr-desc"
  | "poval-desc"
  | "poval-asc"
  | "grnval-desc"
  | "grnval-asc"
  | "name-asc"
  | "name-desc";

export function compareDrillItems(a: any, b: any, sortKey: SortByType): number {
  switch (sortKey) {
    case "qty-desc": {
      const aVal = a.poQty ?? a.totalOpportunityVal ?? 0;
      const bVal = b.poQty ?? b.totalOpportunityVal ?? 0;
      return bVal - aVal;
    }
    case "qty-asc": {
      const aVal = a.poQty ?? a.totalOpportunityVal ?? 0;
      const bVal = b.poQty ?? b.totalOpportunityVal ?? 0;
      return aVal - bVal;
    }
    case "grn-desc": {
      const aVal = a.grnQty ?? 0;
      const bVal = b.grnQty ?? 0;
      return bVal - aVal;
    }
    case "grn-asc": {
      const aVal = a.grnQty ?? 0;
      const bVal = b.grnQty ?? 0;
      return aVal - bVal;
    }
    case "gap-desc": {
      const aVal = a.gapQty ?? a.valLoss ?? 0;
      const bVal = b.gapQty ?? b.valLoss ?? 0;
      return bVal - aVal;
    }
    case "gap-asc": {
      const aVal = a.gapQty ?? a.valLoss ?? 0;
      const bVal = b.gapQty ?? b.valLoss ?? 0;
      return aVal - bVal;
    }
    case "fr-asc": {
      const aFr = a.frPct ?? 0;
      const bFr = b.frPct ?? 0;
      return aFr - bFr;
    }
    case "fr-desc": {
      const aFr = a.frPct ?? 0;
      const bFr = b.frPct ?? 0;
      return bFr - aFr;
    }
    case "poval-desc": {
      const aVal = a.poVal ?? a.totalOpportunityVal ?? 0;
      const bVal = b.poVal ?? b.totalOpportunityVal ?? 0;
      return bVal - aVal;
    }
    case "poval-asc": {
      const aVal = a.poVal ?? a.totalOpportunityVal ?? 0;
      const bVal = b.poVal ?? b.totalOpportunityVal ?? 0;
      return aVal - bVal;
    }
    case "grnval-desc": {
      const aVal = a.grnVal ?? 0;
      const bVal = b.grnVal ?? 0;
      return bVal - aVal;
    }
    case "grnval-asc": {
      const aVal = a.grnVal ?? 0;
      const bVal = b.grnVal ?? 0;
      return aVal - bVal;
    }
    case "name-asc": {
      const aName = a.canonicalName || a.cityDisplay || a.cityName || a.categoryName || a.sourceCityName || a.skuName || "";
      const bName = b.canonicalName || b.cityDisplay || b.cityName || b.categoryName || b.sourceCityName || b.skuName || "";
      return aName.localeCompare(bName);
    }
    case "name-desc": {
      const aName = a.canonicalName || a.cityDisplay || a.cityName || a.categoryName || a.sourceCityName || a.skuName || "";
      const bName = b.canonicalName || b.cityDisplay || b.cityName || b.categoryName || b.sourceCityName || b.skuName || "";
      return bName.localeCompare(aName);
    }
    default:
      return 0;
  }
}

interface SortableThProps {
  label: React.ReactNode;
  activeDir: "asc" | "desc" | null;
  onClick: () => void;
  align?: "left" | "right" | "center";
  title?: string;
  className?: string;
  stickyLeft?: boolean;
}

function SortableTh({
  label,
  activeDir,
  onClick,
  align = "right",
  title,
  className = "",
  stickyLeft = false,
}: SortableThProps) {
  const isActive = activeDir !== null;
  return (
    <th
      onClick={onClick}
      title={title || "Click to sort by this column"}
      className={`py-3 px-3 cursor-pointer select-none transition-all group ${
        align === "right" ? "text-right" : align === "left" ? "text-left" : "text-center"
      } ${
        stickyLeft ? "sticky left-0 z-20 shadow-xs" : ""
      } ${
        isActive
          ? "bg-indigo-100/90 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 font-black border-b-2 border-indigo-600 dark:border-indigo-400"
          : "hover:bg-slate-200/70 dark:hover:bg-white/10 text-slate-600 dark:text-slate-300"
      } ${className}`}
    >
      <div
        className={`inline-flex items-center gap-1.5 ${
          align === "right"
            ? "justify-end w-full"
            : align === "left"
            ? "justify-between w-full"
            : "justify-center w-full"
        }`}
      >
        <span className="truncate">{label}</span>
        <span
          className={`inline-flex items-center justify-center shrink-0 w-4 h-4 rounded text-[9px] font-black transition-all ${
            isActive
              ? "bg-indigo-600 text-white shadow-xs scale-105"
              : "opacity-0 group-hover:opacity-70 text-slate-400 dark:text-slate-500 bg-slate-200/50 dark:bg-white/10"
          }`}
        >
          {activeDir === "asc" ? "▲" : activeDir === "desc" ? "▼" : "⇅"}
        </span>
      </div>
    </th>
  );
}

interface SingleSelectCheckboxOption {
  key: string;
  label: string;
  icon?: string;
}

interface SingleSelectCheckboxDropdownProps {
  label: string;
  options: SingleSelectCheckboxOption[];
  selectedKey: string;
  onSelect: (key: string) => void;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  title?: string;
  widthClass?: string;
}

function SingleSelectCheckboxDropdown({
  label,
  options,
  selectedKey,
  onSelect,
  open,
  onToggle,
  onClose,
  title,
  widthClass = "w-64",
}: SingleSelectCheckboxDropdownProps) {
  const dropdownRef = useRef<HTMLDivElement>(null);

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

  const selectedOpt = options.find((o) => o.key === selectedKey) || options[0];

  return (
    <div className={`relative inline-block text-left ${open ? "z-50" : "z-20"}`} ref={dropdownRef}>
      <button
        type="button"
        onClick={onToggle}
        title={title || label}
        className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-[#000d38] font-bold text-xs text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 transition cursor-pointer max-w-[240px]"
      >
        <span className="font-bold text-slate-500 shrink-0">{label}</span>
        {selectedOpt?.icon && <span className="shrink-0">{selectedOpt.icon}</span>}
        <span className="truncate max-w-[140px]">{selectedOpt?.label || "Select"}</span>
        <span className="text-[10px] text-slate-400 shrink-0">▾</span>
      </button>

      {open && (
        <div className={`absolute left-0 top-full mt-1.5 ${widthClass} rounded-xl shadow-2xl bg-white dark:bg-[#000d38] border border-slate-200 dark:border-white/15 p-2 z-50 text-xs backdrop-blur-xl animate-in fade-in duration-100`}>
          <div className="px-1 pb-1 mb-1.5 border-b border-slate-100 dark:border-white/10 font-extrabold text-slate-800 dark:text-slate-100">
            {label.replace(":", "")}
          </div>
          <div className="space-y-0.5 max-h-80 overflow-y-auto pr-1">
            {options.map((opt) => {
              const checked = opt.key === selectedKey;
              return (
                <label
                  key={opt.key}
                  className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-slate-100 dark:hover:bg-white/10 cursor-pointer select-none"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => {
                      onSelect(opt.key);
                      onClose();
                    }}
                    className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer shrink-0"
                  />
                  {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                  <span className={`truncate flex-1 ${checked ? "font-bold text-indigo-600 dark:text-indigo-400" : ""}`}>
                    {opt.label}
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export default function PowerBiDrilldown({
  dims,
  rows,
  allCitiesList,
  allMonthsList,
  selectedTrades,
  selectedCategories,
  selectedStatuses,
  allStatusesList,
  initialCity,
  initialDimension = "sku",
  initialStartDate,
  initialEndDate,
  initialSearchQuery,
  initialExpandedSku,
  onSelectSkuPopup,
  onSwitchToMoM,
  onBackToSummary,
}: PowerBiDrilldownProps) {
  // Active Primary Drill Dimension
  const [primaryDimension, setPrimaryDimension] = useState<DrillDimension>(initialDimension);

  useEffect(() => {
    if (initialDimension) {
      setPrimaryDimension(initialDimension);
    }
  }, [initialDimension]);

  // Local drill-down filters (Multi-select arrays with checkboxes)
  const [selectedCityFilters, setSelectedCityFilters] = useState<string[]>(
    initialCity && initialCity !== "ALL" ? [initialCity] : []
  );
  const [selectedMonthFilters, setSelectedMonthFilters] = useState<string[]>([]);
  const [selectedStatusFilters, setSelectedStatusFilters] = useState<string[]>([]);
  const [openDropdown, setOpenDropdown] = useState<"city" | "month" | "status" | "sort" | "preset" | null>(null);

  // Deferred filter values for non-blocking concurrent dataset calculations
  const deferredCityFilters = useDeferredValue(selectedCityFilters);
  const deferredMonthFilters = useDeferredValue(selectedMonthFilters);
  const deferredStatusFilters = useDeferredValue(selectedStatusFilters);

  useEffect(() => {
    if (initialCity && initialCity !== "ALL") {
      setSelectedCityFilters([initialCity]);
    }
  }, [initialCity]);

  const [startDate, setStartDate] = useState<string>(initialStartDate || "");
  const [endDate, setEndDate] = useState<string>(initialEndDate || "");
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery || "");

  useEffect(() => {
    if (initialSearchQuery !== undefined) {
      setSearchQuery(initialSearchQuery);
    }
  }, [initialSearchQuery]);

  useEffect(() => {
    if (initialStartDate) setStartDate(initialStartDate);
  }, [initialStartDate]);

  useEffect(() => {
    if (initialEndDate) setEndDate(initialEndDate);
  }, [initialEndDate]);

  const [sortBy, setSortBy] = useState<SortByType>("qty-desc");
  const [metricUnit, setMetricUnit] = useState<"qty" | "val" | "both">("both");
  const [pageSize, setPageSize] = useState<number>(25);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Column header sort direction helper
  const getSortDirection = (col: "hierarchy" | "poQty" | "grnQty" | "gap" | "fr" | "poVal" | "grnVal"): "asc" | "desc" | null => {
    switch (col) {
      case "poQty":
        return sortBy === "qty-desc" ? "desc" : sortBy === "qty-asc" ? "asc" : null;
      case "grnQty":
        return sortBy === "grn-desc" ? "desc" : sortBy === "grn-asc" ? "asc" : null;
      case "gap":
        return sortBy === "gap-desc" ? "desc" : sortBy === "gap-asc" ? "asc" : null;
      case "fr":
        return sortBy === "fr-desc" ? "desc" : sortBy === "fr-asc" ? "asc" : null;
      case "poVal":
        return sortBy === "poval-desc" ? "desc" : sortBy === "poval-asc" ? "asc" : null;
      case "grnVal":
        return sortBy === "grnval-desc" ? "desc" : sortBy === "grnval-asc" ? "asc" : null;
      case "hierarchy":
        return sortBy === "name-asc" ? "asc" : sortBy === "name-desc" ? "desc" : null;
      default:
        return null;
    }
  };

  // Toggle sort order when clicking table headers
  const handleToggleColumnSort = (col: "hierarchy" | "poQty" | "grnQty" | "gap" | "fr" | "poVal" | "grnVal") => {
    switch (col) {
      case "poQty":
        setSortBy((prev) => (prev === "qty-desc" ? "qty-asc" : "qty-desc"));
        break;
      case "grnQty":
        setSortBy((prev) => (prev === "grn-desc" ? "grn-asc" : "grn-desc"));
        break;
      case "gap":
        setSortBy((prev) => (prev === "gap-desc" ? "gap-asc" : "gap-desc"));
        break;
      case "fr":
        setSortBy((prev) => (prev === "fr-asc" ? "fr-desc" : "fr-asc"));
        break;
      case "poVal":
        setSortBy((prev) => (prev === "poval-desc" ? "poval-asc" : "poval-desc"));
        break;
      case "grnVal":
        setSortBy((prev) => (prev === "grnval-desc" ? "grnval-asc" : "grnval-desc"));
        break;
      case "hierarchy":
        setSortBy((prev) => (prev === "name-asc" ? "name-desc" : "name-asc"));
        break;
    }
  };

  // Available status options from props or dataset dims
  const allStatuses = useMemo(() => {
    if (allStatusesList && allStatusesList.length > 0) return allStatusesList;
    return (dims?.status || []).filter(Boolean);
  }, [allStatusesList, dims?.status]);

  // Available min/max date bounds computed from active rows
  const { minDateStr, maxDateStr } = useMemo(() => {
    let min = 99999999;
    let max = 0;
    for (let i = 0; i < rows.length; i++) {
      const d = rows[i][11];
      if (d > 19000101) {
        if (d < min) min = d;
        if (d > max) max = d;
      }
    }
    const fmt = (n: number) => {
      if (!n || n === 99999999) return "";
      const y = Math.floor(n / 10000);
      const m = String(Math.floor((n % 10000) / 100)).padStart(2, "0");
      const day = String(n % 100).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };
    return { minDateStr: fmt(min), maxDateStr: fmt(max) };
  }, [rows]);

  // Convert string dates to YYYYMMDD integers for ultra-fast filtering
  const { startYmd, endYmd } = useMemo(() => {
    const s = startDate ? Number(startDate.replace(/-/g, "")) : 0;
    const e = endDate ? Number(endDate.replace(/-/g, "")) : 0;
    if (s > 0 && e > 0 && s > e) {
      return { startYmd: e, endYmd: s };
    }
    return { startYmd: s, endYmd: e };
  }, [startDate, endDate]);

  // Connected filters: each list holds only the values left by the other filters
  // (the page's trade / category / status picks and the date range included)
  const facets = useMemo(() => {
    const parentStatuses = selectedStatuses && selectedStatuses.length > 0 ? new Set(selectedStatuses) : null;
    const statusNames = dims?.status || [];
    const inRange = dateRangeFilter(
      startYmd ? String(startYmd) : "",
      endYmd ? String(endYmd) : ""
    );
    return facetOptions(
      { dims, rows },
      {
        trade: selectedTrades,
        category: selectedCategories,
        city: selectedCityFilters.length < allCitiesList.length ? selectedCityFilters : null,
        month: selectedMonthFilters.length < allMonthsList.length ? selectedMonthFilters : null,
        status: selectedStatusFilters.length < allStatuses.length ? selectedStatusFilters : null,
      },
      (r) => (!parentStatuses || parentStatuses.has(statusNames[r[5]] || "")) && (!inRange || inRange(r))
    );
  }, [dims, rows, selectedTrades, selectedCategories, selectedStatuses, selectedCityFilters, selectedMonthFilters, selectedStatusFilters, allCitiesList.length, allMonthsList.length, allStatuses.length, startYmd, endYmd]);

  // Memoized options for City multi-select with checkboxes
  const cityOptions = useMemo(() => {
    return onlyAvailable(allCitiesList, facets.city).map((c) => ({
      key: c,
      label: formatCityDisplay(c),
      icon: "🏙️",
    }));
  }, [allCitiesList, facets]);

  // Memoized options for Month multi-select with checkboxes
  const monthOptions = useMemo(() => {
    return onlyAvailable(allMonthsList, facets.month).map((m) => ({
      key: m,
      label: m,
      icon: "📅",
    }));
  }, [allMonthsList, facets]);

  // Memoized options for Status multi-select with checkboxes
  const statusOptions = useMemo(() => {
    return onlyAvailable(allStatuses, facets.status).map((s) => ({
      key: s,
      label: formatStatusDisplay(s),
      icon: getStatusIcon(s),
    }));
  }, [allStatuses, facets]);

  // Quick Action for Core 3 Active statuses
  const statusQuickActions = useMemo(() => {
    return [
      {
        label: "Core",
        onClick: () => {
          setSelectedStatusFilters([...FR_STATUSES]);
        },
        className: "text-amber-600 dark:text-amber-400 font-extrabold",
      },
    ];
  }, []);

  // Sort dropdown options with checkbox format
  const sortOptions = useMemo(
    () => [
      { key: "qty-desc", label: "PO Qty (High to Low)", icon: "📦" },
      { key: "qty-asc", label: "PO Qty (Low to High)", icon: "📦" },
      { key: "grn-desc", label: "GRN Qty (High to Low)", icon: "🚚" },
      { key: "grn-asc", label: "GRN Qty (Low to High)", icon: "🚚" },
      { key: "gap-desc", label: "Gap (Highest Shortfall First)", icon: "⚠️" },
      { key: "gap-asc", label: "Gap (Lowest Shortfall First)", icon: "✅" },
      { key: "fr-asc", label: "Fill Rate % (Lowest First - Alerts)", icon: "🚨" },
      { key: "fr-desc", label: "Fill Rate % (Highest First)", icon: "✨" },
      { key: "poval-desc", label: "PO Val ₹ (High to Low)", icon: "💰" },
      { key: "poval-asc", label: "PO Val ₹ (Low to High)", icon: "💰" },
      { key: "grnval-desc", label: "GRN Val ₹ (High to Low)", icon: "💵" },
      { key: "grnval-asc", label: "GRN Val ₹ (Low to High)", icon: "💵" },
      { key: "name-asc", label: "Name (A to Z)", icon: "🔤" },
      { key: "name-desc", label: "Name (Z to A)", icon: "🔤" },
    ],
    []
  );

  // Date Presets dropdown options with checkbox format
  const presetOptions = useMemo(
    () => [
      { key: "OCT", label: "October (MTD)", icon: "🍂" },
      { key: "7D", label: "Last 7 Days", icon: "⏱️" },
      { key: "14D", label: "Last 14 Days", icon: "📅" },
      { key: "SEP", label: "September Full", icon: "🗓️" },
      { key: "ALL", label: "All Dates (Clear)", icon: "🔄" },
    ],
    []
  );

  const handleSelectPreset = (val: string) => {
    if (val === "ALL") {
      setStartDate("");
      setEndDate("");
    } else if (val === "7D" && maxDateStr) {
      const maxDt = new Date(maxDateStr);
      maxDt.setDate(maxDt.getDate() - 6);
      setStartDate(maxDt.toISOString().slice(0, 10));
      setEndDate(maxDateStr);
    } else if (val === "14D" && maxDateStr) {
      const maxDt = new Date(maxDateStr);
      maxDt.setDate(maxDt.getDate() - 13);
      setStartDate(maxDt.toISOString().slice(0, 10));
      setEndDate(maxDateStr);
    } else if (val === "OCT") {
      setStartDate("2026-10-01");
      setEndDate("2026-10-15");
    } else if (val === "SEP") {
      setStartDate("2026-09-01");
      setEndDate("2026-09-30");
    }
  };

  const activePreset = useMemo(() => {
    if (!startDate && !endDate) return "ALL";
    if (startDate === "2026-10-01" && endDate === "2026-10-15") return "OCT";
    if (startDate === "2026-09-01" && endDate === "2026-09-30") return "SEP";
    if (maxDateStr && endDate === maxDateStr) {
      const maxDt = new Date(maxDateStr);
      maxDt.setDate(maxDt.getDate() - 6);
      if (startDate === maxDt.toISOString().slice(0, 10)) return "7D";
      const maxDt14 = new Date(maxDateStr);
      maxDt14.setDate(maxDt14.getDate() - 13);
      if (startDate === maxDt14.toISOString().slice(0, 10)) return "14D";
    }
    return "";
  }, [startDate, endDate, maxDateStr]);

  // Universal Unified Expansion State (tracks node keys: e.g. "key", "key___sub", "key___sub___sub")
  const [expandedNodes, setExpandedNodes] = useState<Set<string>>(
    new Set(initialExpandedSku ? [initialExpandedSku] : [])
  );

  useEffect(() => {
    if (initialExpandedSku) {
      setExpandedNodes((prev) => new Set([...prev, initialExpandedSku]));
    }
  }, [initialExpandedSku]);

  const toggleNode = (nodeKey: string) => {
    setExpandedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(nodeKey)) {
        next.delete(nodeKey);
      } else {
        next.add(nodeKey);
      }
      return next;
    });
  };

  // 1. Calculate Base SKU Hierarchical Dataset
  const baseSkuHierarchy: SkuDrillRecord[] = useMemo(() => {
    if (!dims?.sku || rows.length === 0) return [];

    type PoBucket = {
      poId: number;
      poNum: string;
      trade: string;
      status: string;
      orderDateYmd: number;
      expiryYmd: number;
      poQty: number;
      grnQty: number;
      poVal: number;
      grnVal: number;
    };

    type DayBucket = {
      poQty: number;
      grnQty: number;
      poVal: number;
      grnVal: number;
      monthName: string;
      year: number;
      trades: Set<string>;
      poMap: Map<string, PoBucket>;
    };

    const skuAgg = new Map<
      string,
      {
        canonicalName: string;
        mmdCode: string;
        category: string;
        icon: string | null;
        unitsPerBox: number | null;
        cityMap: Map<string, Map<number, DayBucket>>;
      }
    >();

    const hasCityFilter = deferredCityFilters.length > 0 && deferredCityFilters.length < allCitiesList.length;
    const cityFilterSet = new Set(hasCityFilter ? deferredCityFilters.map((c) => c.toLowerCase()) : []);

    const hasMonthFilter = deferredMonthFilters.length > 0 && deferredMonthFilters.length < allMonthsList.length;
    const monthFilterSet = new Set(hasMonthFilter ? deferredMonthFilters.map((m) => m.toLowerCase()) : []);

    const hasStatusFilter = deferredStatusFilters.length > 0 && deferredStatusFilters.length < allStatuses.length;
    const statusFilterSet = new Set(hasStatusFilter ? deferredStatusFilters.map((s) => s.toLowerCase()) : []);

    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const sName = dims.sku[r[6]];
      const cName = dims.city[r[3]];
      const mName = dims.month[r[0]];
      const tName = dims.trade ? dims.trade[r[1]] : "";
      const catName = dims.category ? dims.category[r[4]] : "Dairy";
      const statusName = dims.status ? dims.status[r[5]] || "" : "";
      const dateYmd = r[11] || 0;
      const poId = r[12] ?? 0;
      const rawPoNum = dims.po?.[poId] || (poId > 0 ? `PO#${poId}` : `PO-${i + 1}`);
      const expiryYmd = r[13] || 0;

      if (!sName || !cName) continue;

      if (selectedTrades.length > 0 && !selectedTrades.includes(tName)) continue;
      if (selectedCategories.length > 0 && !selectedCategories.includes(catName)) continue;
      if (selectedStatuses && selectedStatuses.length > 0 && !selectedStatuses.includes(statusName)) continue;

      // Multi-Select Filters (Checkbox format)
      if (hasCityFilter && !cityFilterSet.has(cName.toLowerCase())) continue;
      if (hasMonthFilter && !monthFilterSet.has(mName.toLowerCase())) continue;
      if (hasStatusFilter && !statusFilterSet.has(statusName.toLowerCase())) continue;

      // Manual Date Range Filter (From Date -> To Date)
      if (startYmd > 0 && dateYmd > 0 && dateYmd < startYmd) continue;
      if (endYmd > 0 && dateYmd > 0 && dateYmd > endYmd) continue;
      if ((startYmd > 0 || endYmd > 0) && dateYmd === 0) continue;

      const poQty = r[7] || 0;
      const grnQty = r[9] || 0;
      const poVal = r[8] < 1000 ? r[8] * 100000 : r[8];
      const grnVal = r[10] < 1000 ? r[10] * 100000 : r[10];

      const y = dateYmd > 0 ? Math.floor(dateYmd / 10000) : 2026;
      const mNum = dateYmd > 0 ? Math.floor((dateYmd % 10000) / 100) : 1;
      const monthCalName = MONTH_NAMES[mNum - 1] || mName;

      if (!skuAgg.has(sName)) {
        const mmd = lookupMmd(sName);
        const mmdCode = mmd?.code || "SKU";
        const canonicalName = mmd?.name || sName;
        const icon = matchSkuIcon(canonicalName);
        const boxInfo = lookupBoxQty(mmdCode) || lookupBoxQty(canonicalName) || lookupBoxQty(sName);
        const unitsPerBox = boxInfo?.unitsPerBox || null;

        skuAgg.set(sName, {
          canonicalName,
          mmdCode,
          category: catName,
          icon,
          unitsPerBox,
          cityMap: new Map(),
        });
      }

      const skuEntry = skuAgg.get(sName)!;
      if (!skuEntry.cityMap.has(cName)) {
        skuEntry.cityMap.set(cName, new Map());
      }

      const cityEntry = skuEntry.cityMap.get(cName)!;
      if (!cityEntry.has(dateYmd)) {
        cityEntry.set(dateYmd, {
          poQty: 0,
          grnQty: 0,
          poVal: 0,
          grnVal: 0,
          monthName: monthCalName,
          year: y,
          trades: new Set(),
          poMap: new Map(),
        });
      }

      const dayEntry = cityEntry.get(dateYmd)!;
      dayEntry.poQty += poQty;
      dayEntry.grnQty += grnQty;
      dayEntry.poVal += poVal;
      dayEntry.grnVal += grnVal;
      if (tName) dayEntry.trades.add(tName);

      const poKey = `${poId}_${rawPoNum}_${tName}`;
      if (!dayEntry.poMap.has(poKey)) {
        dayEntry.poMap.set(poKey, {
          poId,
          poNum: rawPoNum,
          trade: tName,
          status: statusName,
          orderDateYmd: dateYmd,
          expiryYmd,
          poQty: 0,
          grnQty: 0,
          poVal: 0,
          grnVal: 0,
        });
      }
      const poBucket = dayEntry.poMap.get(poKey)!;
      poBucket.poQty += poQty;
      poBucket.grnQty += grnQty;
      poBucket.poVal += poVal;
      poBucket.grnVal += grnVal;
      if (expiryYmd > 0 && poBucket.expiryYmd === 0) {
        poBucket.expiryYmd = expiryYmd;
      }
      if (statusName && !poBucket.status) {
        poBucket.status = statusName;
      }
    }

    const results: SkuDrillRecord[] = [];

    skuAgg.forEach((val, skuName) => {
      let skuPoQty = 0;
      let skuGrnQty = 0;
      let skuPoVal = 0;
      let skuGrnVal = 0;
      const skuTrades = new Set<string>();
      let totalDaysCount = 0;
      let totalMonthsCount = 0;

      const cities: CityDrillRecord[] = [];

      val.cityMap.forEach((dateMap, cName) => {
        let cityPoQty = 0;
        let cityGrnQty = 0;
        let cityPoVal = 0;
        let cityGrnVal = 0;
        const allCityDays: DayDrillRecord[] = [];

        const cityMonthMap = new Map<
          string,
          {
            monthName: string;
            year: number;
            monthSortWeight: number;
            poQty: number;
            grnQty: number;
            poVal: number;
            grnVal: number;
            days: DayDrillRecord[];
          }
        >();

        dateMap.forEach((dayData, dateYmd) => {
          const y = Math.floor(dateYmd / 10000);
          const mNum = Math.floor((dateYmd % 10000) / 100);
          const dNum = dateYmd % 100;
          const dt = new Date(Date.UTC(y, mNum - 1, dNum));

          const dayOfWeek = DAYS_OF_WEEK[dt.getUTCDay()] || "Sunday";
          const dayOfWeekShort = DAYS_OF_WEEK_SHORT[dt.getUTCDay()] || "Sun";
          const isWeekend = dt.getUTCDay() === 0 || dt.getUTCDay() === 6;
          const dayName = `Day ${dNum}`;
          const dateFormatted = formatYmd(dateYmd);
          const gapQty = Math.max(0, dayData.poQty - dayData.grnQty);
          const frPct = dayData.poQty > 0 ? +((dayData.grnQty / dayData.poQty) * 100).toFixed(1) : 0;

          cityPoQty += dayData.poQty;
          cityGrnQty += dayData.grnQty;
          cityPoVal += dayData.poVal;
          cityGrnVal += dayData.grnVal;

          dayData.trades.forEach((t) => skuTrades.add(t));

          const dayPos: PoDrillRecord[] = [];
          let hasExpiringSoonPo = false;
          let nearestExpiryYmd: number | undefined = undefined;

          dayData.poMap.forEach((pb) => {
            const pGapQty = Math.max(0, pb.poQty - pb.grnQty);
            const pFrPct = pb.poQty > 0 ? +((pb.grnQty / pb.poQty) * 100).toFixed(1) : 0;
            const expiryInfo = computePoExpiryInfo(pb.expiryYmd, pGapQty);

            if (pb.expiryYmd > 0) {
              if (!nearestExpiryYmd || pb.expiryYmd < nearestExpiryYmd) {
                nearestExpiryYmd = pb.expiryYmd;
              }
            }
            if (
              expiryInfo.urgencyLevel === "today" ||
              expiryInfo.urgencyLevel === "d1" ||
              expiryInfo.urgencyLevel === "d2" ||
              expiryInfo.urgencyLevel === "soon"
            ) {
              if (pGapQty > 0) {
                hasExpiringSoonPo = true;
              }
            }

            dayPos.push({
              poId: pb.poId,
              poNumber: pb.poNum,
              trade: pb.trade,
              status: pb.status,
              orderDateYmd: pb.orderDateYmd,
              orderDateFormatted: formatYmd(pb.orderDateYmd),
              expiryYmd: pb.expiryYmd,
              expiryFormatted: pb.expiryYmd > 0 ? formatYmd(pb.expiryYmd) : "No Expiry Date",
              daysLeft: expiryInfo.daysLeft,
              urgencyLevel: expiryInfo.urgencyLevel,
              urgencyLabel: expiryInfo.urgencyLabel,
              actionGuidance: expiryInfo.actionGuidance,
              poQty: pb.poQty,
              grnQty: pb.grnQty,
              gapQty: pGapQty,
              frPct: pFrPct,
              poVal: pb.poVal,
              grnVal: pb.grnVal,
              unitsPerBox: val.unitsPerBox,
            });
          });

          // Sort POs: unfulfilled with earliest expiry first, then highest shortfall
          dayPos.sort((a, b) => {
            if ((a.gapQty > 0) !== (b.gapQty > 0)) {
              return a.gapQty > 0 ? -1 : 1;
            }
            if (a.expiryYmd > 0 && b.expiryYmd > 0) {
              if (a.expiryYmd !== b.expiryYmd) return a.expiryYmd - b.expiryYmd;
            } else if (a.expiryYmd > 0) {
              return -1;
            } else if (b.expiryYmd > 0) {
              return 1;
            }
            return b.gapQty - a.gapQty;
          });

          const dayRecord: DayDrillRecord = {
            dateYmd,
            dayNumber: dNum,
            dayName,
            dayOfWeek,
            dayOfWeekShort,
            isWeekend,
            dateFormatted,
            monthName: dayData.monthName,
            year: y,
            poQty: dayData.poQty,
            grnQty: dayData.grnQty,
            gapQty,
            frPct,
            poVal: dayData.poVal,
            grnVal: dayData.grnVal,
            trades: Array.from(dayData.trades),
            posCount: dayPos.length,
            pos: dayPos,
            nearestExpiryYmd,
            hasExpiringSoonPo,
            unitsPerBox: val.unitsPerBox,
          };

          allCityDays.push(dayRecord);

          const monthKey = `${y}-${mNum < 10 ? "0" + mNum : mNum}`;
          if (!cityMonthMap.has(monthKey)) {
            cityMonthMap.set(monthKey, {
              monthName: dayData.monthName,
              year: y,
              monthSortWeight: y * 100 + mNum,
              poQty: 0,
              grnQty: 0,
              poVal: 0,
              grnVal: 0,
              days: [],
            });
          }

          const mBucket = cityMonthMap.get(monthKey)!;
          mBucket.poQty += dayData.poQty;
          mBucket.grnQty += dayData.grnQty;
          mBucket.poVal += dayData.poVal;
          mBucket.grnVal += dayData.grnVal;
          mBucket.days.push(dayRecord);
        });

        allCityDays.sort((a, b) => a.dateYmd - b.dateYmd);

        const months: MonthDrillRecord[] = [];
        cityMonthMap.forEach((mBucket, monthKey) => {
          mBucket.days.sort((a, b) => a.dateYmd - b.dateYmd);
          const mGapQty = Math.max(0, mBucket.poQty - mBucket.grnQty);
          const mFrPct = mBucket.poQty > 0 ? +((mBucket.grnQty / mBucket.poQty) * 100).toFixed(1) : 0;

          months.push({
            monthKey,
            monthName: mBucket.monthName,
            year: mBucket.year,
            monthDisplay: `${mBucket.monthName} ${mBucket.year}`,
            monthWeight: mBucket.monthSortWeight,
            poQty: mBucket.poQty,
            grnQty: mBucket.grnQty,
            gapQty: mGapQty,
            frPct: mFrPct,
            poVal: mBucket.poVal,
            grnVal: mBucket.grnVal,
            daysCount: mBucket.days.length,
            days: mBucket.days,
            unitsPerBox: val.unitsPerBox,
          });
        });

        months.sort((a, b) => b.monthWeight - a.monthWeight);

        const cityGapQty = Math.max(0, cityPoQty - cityGrnQty);
        const cityFrPct = cityPoQty > 0 ? +((cityGrnQty / cityPoQty) * 100).toFixed(1) : 0;
        const depoInfo = lookupDepoByCity(cName);

        cities.push({
          cityName: cName,
          cityDisplay: formatCityDisplay(cName),
          depo: depoInfo?.depo || "Depot",
          state: depoInfo?.state || "",
          poQty: cityPoQty,
          grnQty: cityGrnQty,
          gapQty: cityGapQty,
          frPct: cityFrPct,
          poVal: cityPoVal,
          grnVal: cityGrnVal,
          monthsCount: months.length,
          daysCount: allCityDays.length,
          months,
          days: allCityDays,
          unitsPerBox: val.unitsPerBox,
        });

        skuPoQty += cityPoQty;
        skuGrnQty += cityGrnQty;
        skuPoVal += cityPoVal;
        skuGrnVal += cityGrnVal;
        totalDaysCount += allCityDays.length;
        totalMonthsCount += months.length;
      });

      cities.sort((a, b) => b.poQty - a.poQty);

      const skuGapQty = Math.max(0, skuPoQty - skuGrnQty);
      const skuFrPct = skuPoQty > 0 ? +((skuGrnQty / skuPoQty) * 100).toFixed(1) : 0;

      // Calculate recent month drop metrics
      let prevQty = 0;
      let latestQty = 0;
      const sortedAllMonths = Array.from(
        new Set(cities.flatMap((c) => c.months.map((m) => m.monthKey)))
      ).sort();

      if (sortedAllMonths.length >= 2) {
        const lastKey = sortedAllMonths[sortedAllMonths.length - 1];
        const prevKey = sortedAllMonths[sortedAllMonths.length - 2];
        cities.forEach((c) => {
          c.months.forEach((m) => {
            if (m.monthKey === lastKey) latestQty += m.poQty;
            if (m.monthKey === prevKey) prevQty += m.poQty;
          });
        });
      }

      const qtyDiff = latestQty - prevQty;
      const qtyGrowthPct = prevQty > 0 ? +(((latestQty - prevQty) / prevQty) * 100).toFixed(1) : 0;
      const valLoss = qtyDiff < 0 ? Math.abs(qtyDiff) * (skuPoQty > 0 ? skuPoVal / skuPoQty : 150) : 0;

      let dropSeverity: "wiped" | "severe" | "moderate" | "none" = "none";
      let dropSeverityLabel = "Stable";
      if (prevQty > 0 && latestQty === 0) {
        dropSeverity = "wiped";
        dropSeverityLabel = "🛑 Wiped Out (Zero Orders)";
      } else if (qtyGrowthPct <= -40) {
        dropSeverity = "severe";
        dropSeverityLabel = "⚠️ Severe Cut (<= -40%)";
      } else if (qtyGrowthPct < 0) {
        dropSeverity = "moderate";
        dropSeverityLabel = "🔻 Moderate De-growth";
      }

      results.push({
        skuName,
        canonicalName: val.canonicalName,
        mmdCode: val.mmdCode,
        category: val.category,
        icon: val.icon,
        unitsPerBox: val.unitsPerBox,
        trades: Array.from(skuTrades),
        poQty: skuPoQty,
        grnQty: skuGrnQty,
        gapQty: skuGapQty,
        frPct: skuFrPct,
        poVal: skuPoVal,
        grnVal: skuGrnVal,
        citiesCount: cities.length,
        monthsCount: totalMonthsCount,
        daysCount: totalDaysCount,
        cities,
        dropSeverity,
        dropSeverityLabel,
        prevQty,
        latestQty,
        qtyDiff,
        qtyGrowthPct,
        valLoss,
      });
    });

    return results;
  }, [dims, rows, selectedTrades, selectedCategories, selectedStatuses, deferredCityFilters, deferredMonthFilters, deferredStatusFilters, allCitiesList.length, allMonthsList.length, allStatuses.length, startYmd, endYmd]);

  // 2. City Root Hierarchy (City ➔ SKU ➔ Month ➔ Day) - Lazy computed only when active
  const cityRootHierarchy: (CityDrillRecord & { skus: SkuDrillRecord[] })[] = useMemo(() => {
    if (primaryDimension !== "city") return [];

    const cityMap = new Map<string, { skus: SkuDrillRecord[]; poQty: number; grnQty: number; poVal: number; grnVal: number }>();

    baseSkuHierarchy.forEach((sku) => {
      sku.cities.forEach((c) => {
        if (!cityMap.has(c.cityName)) {
          cityMap.set(c.cityName, { skus: [], poQty: 0, grnQty: 0, poVal: 0, grnVal: 0 });
        }
        const bucket = cityMap.get(c.cityName)!;
        bucket.skus.push({
          ...sku,
          poQty: c.poQty,
          grnQty: c.grnQty,
          gapQty: c.gapQty,
          frPct: c.frPct,
          poVal: c.poVal,
          grnVal: c.grnVal,
          monthsCount: c.monthsCount,
          daysCount: c.daysCount,
          cities: [c], // scoped to this city
        });
        bucket.poQty += c.poQty;
        bucket.grnQty += c.grnQty;
        bucket.poVal += c.poVal;
        bucket.grnVal += c.grnVal;
      });
    });

    const results: (CityDrillRecord & { skus: SkuDrillRecord[] })[] = [];
    cityMap.forEach((b, cName) => {
      b.skus.sort((a, b) => b.poQty - a.poQty);
      const depoInfo = lookupDepoByCity(cName);
      const gapQty = Math.max(0, b.poQty - b.grnQty);
      const frPct = b.poQty > 0 ? +((b.grnQty / b.poQty) * 100).toFixed(1) : 0;

      results.push({
        cityName: cName,
        cityDisplay: formatCityDisplay(cName),
        depo: depoInfo?.depo || "Depot",
        state: depoInfo?.state || "",
        poQty: b.poQty,
        grnQty: b.grnQty,
        gapQty,
        frPct,
        poVal: b.poVal,
        grnVal: b.grnVal,
        monthsCount: 0,
        daysCount: 0,
        months: [],
        days: [],
        skus: b.skus,
      });
    });

    results.sort((a, b) => b.poQty - a.poQty);
    return results;
  }, [baseSkuHierarchy, primaryDimension]);

  // 3. Category Root Hierarchy (Category ➔ SKU ➔ City ➔ Month ➔ Day) - Lazy computed only when active
  const categoryRootHierarchy: CategoryDrillRecord[] = useMemo(() => {
    if (primaryDimension !== "category") return [];

    const catMap = new Map<string, { skus: SkuDrillRecord[]; poQty: number; grnQty: number; poVal: number; grnVal: number }>();

    baseSkuHierarchy.forEach((sku) => {
      const cat = sku.category || "Dairy";
      if (!catMap.has(cat)) {
        catMap.set(cat, { skus: [], poQty: 0, grnQty: 0, poVal: 0, grnVal: 0 });
      }
      const b = catMap.get(cat)!;
      b.skus.push(sku);
      b.poQty += sku.poQty;
      b.grnQty += sku.grnQty;
      b.poVal += sku.poVal;
      b.grnVal += sku.grnVal;
    });

    const results: CategoryDrillRecord[] = [];
    catMap.forEach((b, catName) => {
      b.skus.sort((a, b) => b.poQty - a.poQty);
      const gapQty = Math.max(0, b.poQty - b.grnQty);
      const frPct = b.poQty > 0 ? +((b.grnQty / b.poQty) * 100).toFixed(1) : 0;
      const nonGrowingCount = b.skus.filter((s) => (s.qtyGrowthPct || 0) <= 0).length;

      results.push({
        categoryName: catName,
        poQty: b.poQty,
        grnQty: b.grnQty,
        gapQty,
        frPct,
        poVal: b.poVal,
        grnVal: b.grnVal,
        skuCount: b.skus.length,
        nonGrowingCount,
        skus: b.skus,
      });
    });

    results.sort((a, b) => b.poQty - a.poQty);
    return results;
  }, [baseSkuHierarchy, primaryDimension]);

  // 4. Drop Alert Root Hierarchy (Filtered to Dropped SKUs ➔ City ➔ Month ➔ Day) - Lazy computed
  const dropAlertRootHierarchy: SkuDrillRecord[] = useMemo(() => {
    if (primaryDimension !== "drop-alert") return [];
    return baseSkuHierarchy
      .filter((s) => s.dropSeverity && s.dropSeverity !== "none")
      .sort((a, b) => (a.qtyDiff || 0) - (b.qtyDiff || 0));
  }, [baseSkuHierarchy, primaryDimension]);

  // 5. Near-City White Space Gap Root Hierarchy (Source City ➔ Target Peer City ➔ Missing SKUs) - Lazy & O(1) indexed
  const nearCityRootHierarchy: NearCitySourceRecord[] = useMemo(() => {
    if (primaryDimension !== "near-city" || !dims?.city || baseSkuHierarchy.length === 0) return [];

    // Map: cityName -> Map of SKUs with cityRec sold in this city (O(1) lookup, no array scans)
    const citySoldSkus = new Map<string, Map<string, { sku: SkuDrillRecord; cityRec: CityDrillRecord }>>();
    allCitiesList.forEach((c) => citySoldSkus.set(c, new Map()));

    baseSkuHierarchy.forEach((sku) => {
      sku.cities.forEach((c) => {
        if (!citySoldSkus.has(c.cityName)) citySoldSkus.set(c.cityName, new Map());
        citySoldSkus.get(c.cityName)!.set(sku.skuName, { sku, cityRec: c });
      });
    });

    const results: NearCitySourceRecord[] = [];

    allCitiesList.forEach((sCity) => {
      const sourceSkus = citySoldSkus.get(sCity) || new Map<string, { sku: SkuDrillRecord; cityRec: CityDrillRecord }>();
      if (sourceSkus.size === 0) return;

      const peerCityNames = getNearCityPeers(sCity, allCitiesList);
      const peers: NearCityPeerRecord[] = [];
      let sourceTotalVal = 0;
      let sourceTotalMissing = 0;

      peerCityNames.forEach((pCity) => {
        const peerSkus = citySoldSkus.get(pCity) || new Map<string, { sku: SkuDrillRecord; cityRec: CityDrillRecord }>();
        const missingList: {
          sku: SkuDrillRecord;
          sourceRunRateVal: number;
          sourcePoQty: number;
          sourceGrnQty: number;
          sourceFrPct: number;
        }[] = [];

        sourceSkus.forEach(({ sku, cityRec }, sName: string) => {
          if (!peerSkus.has(sName)) {
            const sourcePoQty = cityRec?.poQty || 0;
            const sourceGrnQty = cityRec?.grnQty || 0;
            const sourceFrPct = cityRec?.frPct || 0;
            const sourceRunRateVal = cityRec?.poVal || 0;

            if (sourcePoQty > 0) {
              missingList.push({
                sku,
                sourceRunRateVal,
                sourcePoQty,
                sourceGrnQty,
                sourceFrPct,
              });
            }
          }
        });

        if (missingList.length > 0) {
          missingList.sort((a, b) => b.sourceRunRateVal - a.sourceRunRateVal);
          const peerVal = missingList.reduce((acc, m) => acc + m.sourceRunRateVal, 0);

          peers.push({
            peerCityName: pCity,
            peerCityDisplay: formatCityDisplay(pCity),
            missingSkusCount: missingList.length,
            estimatedPotentialVal: peerVal,
            missingSkus: missingList,
          });

          sourceTotalVal += peerVal;
          sourceTotalMissing += missingList.length;
        }
      });

      if (peers.length > 0) {
        peers.sort((a, b) => b.estimatedPotentialVal - a.estimatedPotentialVal);
        results.push({
          sourceCityName: sCity,
          sourceCityDisplay: formatCityDisplay(sCity),
          totalOpportunityVal: sourceTotalVal,
          totalMissingSkusCount: sourceTotalMissing,
          peers,
        });
      }
    });

    results.sort((a, b) => b.totalOpportunityVal - a.totalOpportunityVal);
    return results;
  }, [dims, allCitiesList, baseSkuHierarchy, primaryDimension]);

  // Filtered dataset according to active dimension and search query
  const displayItems = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();

    let list: any[] = [];

    if (primaryDimension === "sku") {
      list = baseSkuHierarchy;
      if (q) {
        list = list.filter(
          (s) =>
            s.canonicalName.toLowerCase().includes(q) ||
            s.skuName.toLowerCase().includes(q) ||
            s.mmdCode.toLowerCase().includes(q) ||
            s.category.toLowerCase().includes(q)
        );
      }
    } else if (primaryDimension === "city") {
      list = cityRootHierarchy;
      if (q) {
        list = list.filter(
          (c) =>
            c.cityName.toLowerCase().includes(q) ||
            c.cityDisplay.toLowerCase().includes(q) ||
            c.depo.toLowerCase().includes(q)
        );
      }
    } else if (primaryDimension === "category") {
      list = categoryRootHierarchy;
      if (q) {
        list = list.filter((c) => c.categoryName.toLowerCase().includes(q));
      }
    } else if (primaryDimension === "drop-alert") {
      list = dropAlertRootHierarchy;
      if (q) {
        list = list.filter(
          (s) =>
            s.canonicalName.toLowerCase().includes(q) ||
            s.skuName.toLowerCase().includes(q) ||
            s.mmdCode.toLowerCase().includes(q)
        );
      }
    } else if (primaryDimension === "near-city") {
      list = nearCityRootHierarchy;
      if (q) {
        list = list.filter(
          (s) =>
            s.sourceCityName.toLowerCase().includes(q) ||
            s.peers.some((p: any) => p.peerCityName.toLowerCase().includes(q))
        );
      }
    } else {
      list = baseSkuHierarchy;
    }

    // Dynamic sorting based on active sortBy
    const sorted = [...list].sort((a, b) => compareDrillItems(a, b, sortBy));

    return sorted;
  }, [primaryDimension, searchQuery, baseSkuHierarchy, cityRootHierarchy, categoryRootHierarchy, dropAlertRootHierarchy, nearCityRootHierarchy, sortBy]);

  // Pagination
  const totalPages = Math.max(1, Math.ceil(displayItems.length / pageSize));
  const paginatedItems = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return displayItems.slice(start, start + pageSize);
  }, [displayItems, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
    setExpandedNodes(new Set());
  }, [primaryDimension, searchQuery, selectedCityFilters, selectedMonthFilters, selectedStatusFilters, sortBy, pageSize, startYmd, endYmd]);

  // Expand / Collapse Helpers
  const expandAll = () => {
    const all = new Set<string>();

    if (primaryDimension === "sku" || primaryDimension === "drop-alert") {
      (paginatedItems as SkuDrillRecord[]).forEach((sku) => {
        all.add(sku.skuName);
        sku.cities.forEach((c) => {
          all.add(`${sku.skuName}___${c.cityName}`);
          c.months.forEach((m) => {
            const mKey = `${sku.skuName}___${c.cityName}___${m.monthKey}`;
            all.add(mKey);
            m.days.forEach((d) => {
              all.add(`${mKey}___${d.dateYmd}`);
            });
          });
        });
      });
    } else if (primaryDimension === "city") {
      (paginatedItems as (CityDrillRecord & { skus: SkuDrillRecord[] })[]).forEach((city) => {
        all.add(city.cityName);
        city.skus.forEach((sku) => {
          all.add(`${city.cityName}___${sku.skuName}`);
          const c = sku.cities[0];
          if (c) {
            c.months.forEach((m) => {
              const mKey = `${city.cityName}___${sku.skuName}___${m.monthKey}`;
              all.add(mKey);
              m.days.forEach((d) => {
                all.add(`${mKey}___${d.dateYmd}`);
              });
            });
          }
        });
      });
    } else if (primaryDimension === "category") {
      (paginatedItems as CategoryDrillRecord[]).forEach((cat) => {
        all.add(cat.categoryName);
        cat.skus.forEach((sku) => {
          all.add(`${cat.categoryName}___${sku.skuName}`);
          sku.cities.forEach((c) => {
            all.add(`${cat.categoryName}___${sku.skuName}___${c.cityName}`);
            c.months.forEach((m) => {
              const mKey = `${cat.categoryName}___${sku.skuName}___${c.cityName}___${m.monthKey}`;
              all.add(mKey);
              m.days.forEach((d) => {
                all.add(`${mKey}___${d.dateYmd}`);
              });
            });
          });
        });
      });
    } else if (primaryDimension === "near-city") {
      (paginatedItems as NearCitySourceRecord[]).forEach((src) => {
        all.add(src.sourceCityName);
        src.peers.forEach((p) => {
          all.add(`${src.sourceCityName}___${p.peerCityName}`);
        });
      });
    }

    setExpandedNodes(all);
  };

  const collapseAll = () => {
    setExpandedNodes(new Set());
  };

  // KPI calculations
  const summaryKpis = useMemo(() => {
    let totalPoQty = 0;
    let totalGrnQty = 0;
    let totalPoVal = 0;
    let totalGrnVal = 0;
    let totalPoBoxes = 0;
    let totalGrnBoxes = 0;
    let totalGapBoxes = 0;
    let dropAlertCount = 0;
    const distinctCities = new Set<string>();
    const distinctCategories = new Set<string>();
    const citySkuSets = new Map<string, Set<string>>();

    baseSkuHierarchy.forEach((sku) => {
      totalPoQty += sku.poQty;
      totalGrnQty += sku.grnQty;
      totalPoVal += sku.poVal;
      totalGrnVal += sku.grnVal;
      if (sku.unitsPerBox) {
        totalPoBoxes += calculateBoxCount(sku.poQty, sku.unitsPerBox);
        totalGrnBoxes += calculateBoxCount(sku.grnQty, sku.unitsPerBox);
        totalGapBoxes += calculateBoxCount(sku.gapQty, sku.unitsPerBox);
      }
      if (sku.dropSeverity && sku.dropSeverity !== "none") {
        dropAlertCount++;
      }
      distinctCategories.add(sku.category || "Dairy");
      sku.cities.forEach((c) => {
        distinctCities.add(c.cityName);
        if (c.poQty > 0) {
          let s = citySkuSets.get(c.cityName);
          if (!s) {
            s = new Set();
            citySkuSets.set(c.cityName, s);
          }
          s.add(sku.skuName);
        }
      });
    });

    const totalGapQty = Math.max(0, totalPoQty - totalGrnQty);
    const overallFr = totalPoQty > 0 ? +((totalGrnQty / totalPoQty) * 100).toFixed(1) : 0;

    // Fast O(1) Set calculation for near-city gaps count badge (runs in <1ms)
    let nearCityGapsCount = 0;
    allCitiesList.forEach((sCity) => {
      const sSet = citySkuSets.get(sCity);
      if (!sSet || sSet.size === 0) return;
      const peerCityNames = getNearCityPeers(sCity, allCitiesList);
      peerCityNames.forEach((pCity) => {
        const pSet = citySkuSets.get(pCity);
        sSet.forEach((sku) => {
          if (!pSet || !pSet.has(sku)) {
            nearCityGapsCount++;
          }
        });
      });
    });

    return {
      totalPoQty,
      totalGrnQty,
      totalGapQty,
      totalPoVal,
      totalGrnVal,
      totalPoBoxes: Math.round(totalPoBoxes),
      totalGrnBoxes: Math.round(totalGrnBoxes),
      totalGapBoxes: Math.round(totalGapBoxes),
      overallFr,
      skuCount: baseSkuHierarchy.length,
      cityCount: distinctCities.size,
      categoryCount: distinctCategories.size,
      dropAlertCount,
      nearCityGapsCount,
    };
  }, [baseSkuHierarchy, allCitiesList]);

  // Export to Excel for active dimension
  const handleExportExcel = async () => {
    // Loaded on demand: xlsx is large and only needed when exporting.
    const XLSX = await import("xlsx");
    const rowsExport: any[] = [];

    if (primaryDimension === "sku" || primaryDimension === "drop-alert") {
      (displayItems as SkuDrillRecord[]).forEach((sku) => {
        rowsExport.push({
          "Hierarchy Level": "1. SKU Summary",
          "Primary Dimension": sku.canonicalName,
          "MMD Code": sku.mmdCode,
          Category: sku.category,
          "Units / Box": sku.unitsPerBox ?? "",
          City: `All Cities Combined (${sku.citiesCount})`,
          Month: `All Months (${sku.monthsCount})`,
          "Day of Week": "",
          "Date / Day": `Total (${sku.daysCount} Days)`,
          "PO Qty": sku.poQty,
          "PO Box Qty": sku.unitsPerBox ? formatBoxQty(sku.poQty, sku.unitsPerBox) : "",
          "GRN Qty": sku.grnQty,
          "GRN Box Qty": sku.unitsPerBox ? formatBoxQty(sku.grnQty, sku.unitsPerBox) : "",
          "Gap (PO - GRN)": sku.gapQty,
          "Gap Box Qty": sku.unitsPerBox && sku.gapQty > 0 ? formatBoxQty(sku.gapQty, sku.unitsPerBox) : "",
          "Fill Rate %": `${sku.frPct}%`,
          "PO Value (₹)": Math.round(sku.poVal),
          "GRN Value (₹)": Math.round(sku.grnVal),
        });

        sku.cities.forEach((city) => {
          rowsExport.push({
            "Hierarchy Level": "2. City Breakdown",
            "Primary Dimension": sku.canonicalName,
            "MMD Code": sku.mmdCode,
            Category: sku.category,
            "Units / Box": sku.unitsPerBox ?? "",
            City: city.cityDisplay,
            Month: `City Total (${city.monthsCount} Months)`,
            "Day of Week": "",
            "Date / Day": `City Rollup (${city.daysCount} Days)`,
            "PO Qty": city.poQty,
            "PO Box Qty": sku.unitsPerBox ? formatBoxQty(city.poQty, sku.unitsPerBox) : "",
            "GRN Qty": city.grnQty,
            "GRN Box Qty": sku.unitsPerBox ? formatBoxQty(city.grnQty, sku.unitsPerBox) : "",
            "Gap (PO - GRN)": city.gapQty,
            "Gap Box Qty": sku.unitsPerBox && city.gapQty > 0 ? formatBoxQty(city.gapQty, sku.unitsPerBox) : "",
            "Fill Rate %": `${city.frPct}%`,
            "PO Value (₹)": Math.round(city.poVal),
            "GRN Value (₹)": Math.round(city.grnVal),
          });

          city.months.forEach((month) => {
            rowsExport.push({
              "Hierarchy Level": "3. Month Rollup",
              "Primary Dimension": sku.canonicalName,
              "MMD Code": sku.mmdCode,
              Category: sku.category,
              "Units / Box": sku.unitsPerBox ?? "",
              City: city.cityDisplay,
              Month: month.monthDisplay,
              "Day of Week": "",
              "Date / Day": `Month Rollup (${month.daysCount} Days)`,
              "PO Qty": month.poQty,
              "PO Box Qty": sku.unitsPerBox ? formatBoxQty(month.poQty, sku.unitsPerBox) : "",
              "GRN Qty": month.grnQty,
              "GRN Box Qty": sku.unitsPerBox ? formatBoxQty(month.grnQty, sku.unitsPerBox) : "",
              "Gap (PO - GRN)": month.gapQty,
              "Gap Box Qty": sku.unitsPerBox && month.gapQty > 0 ? formatBoxQty(month.gapQty, sku.unitsPerBox) : "",
              "Fill Rate %": `${month.frPct}%`,
              "PO Value (₹)": Math.round(month.poVal),
              "GRN Value (₹)": Math.round(month.grnVal),
            });

            month.days.forEach((day) => {
              rowsExport.push({
                "Hierarchy Level": "4. Daily Detail",
                "Primary Dimension": sku.canonicalName,
                "MMD Code": sku.mmdCode,
                Category: sku.category,
                "Units / Box": sku.unitsPerBox ?? "",
                City: city.cityDisplay,
                Month: month.monthDisplay,
                "Day of Week": day.dayOfWeek,
                "Date / Day": `${day.dayName} (${day.dateFormatted})`,
                "PO Qty": day.poQty,
                "PO Box Qty": sku.unitsPerBox ? formatBoxQty(day.poQty, sku.unitsPerBox) : "",
                "GRN Qty": day.grnQty,
                "GRN Box Qty": sku.unitsPerBox ? formatBoxQty(day.grnQty, sku.unitsPerBox) : "",
                "Gap (PO - GRN)": day.gapQty,
                "Gap Box Qty": sku.unitsPerBox && day.gapQty > 0 ? formatBoxQty(day.gapQty, sku.unitsPerBox) : "",
                "Fill Rate %": `${day.frPct}%`,
                "PO Value (₹)": Math.round(day.poVal),
                "GRN Value (₹)": Math.round(day.grnVal),
              });

              day.pos?.forEach((po) => {
                rowsExport.push({
                  "Hierarchy Level": "5. PO & Expiry Detail",
                  "Primary Dimension": sku.canonicalName,
                  "MMD Code": sku.mmdCode,
                  Category: sku.category,
                  "Units / Box": sku.unitsPerBox ?? "",
                  City: city.cityDisplay,
                  Month: month.monthDisplay,
                  "Day of Week": day.dayOfWeek,
                  "Date / Day": `${day.dayName} (${day.dateFormatted})`,
                  "PO Number": po.poNumber,
                  "Trade Platform": po.trade,
                  "PO Status": po.status,
                  "Expiry Date": po.expiryFormatted,
                  "Days Left": po.daysLeft ?? "",
                  "Urgency / Action": po.actionGuidance || po.urgencyLabel,
                  "PO Qty": po.poQty,
                  "PO Box Qty": sku.unitsPerBox ? formatBoxQty(po.poQty, sku.unitsPerBox) : "",
                  "GRN Qty": po.grnQty,
                  "GRN Box Qty": sku.unitsPerBox ? formatBoxQty(po.grnQty, sku.unitsPerBox) : "",
                  "Gap (PO - GRN)": po.gapQty,
                  "Gap Box Qty": sku.unitsPerBox && po.gapQty > 0 ? formatBoxQty(po.gapQty, sku.unitsPerBox) : "",
                  "Fill Rate %": `${po.frPct}%`,
                  "PO Value (₹)": Math.round(po.poVal),
                  "GRN Value (₹)": Math.round(po.grnVal),
                });
              });
            });
          });
        });
      });
    } else if (primaryDimension === "city") {
      (displayItems as (CityDrillRecord & { skus: SkuDrillRecord[] })[]).forEach((city) => {
        rowsExport.push({
          "Hierarchy Level": "1. City Summary",
          City: city.cityDisplay,
          Depot: city.depo,
          SKU: `All SKUs Combined (${city.skus.length})`,
          Month: "All Months",
          "Day of Week": "",
          "Date / Day": "City Rollup",
          "PO Qty": city.poQty,
          "GRN Qty": city.grnQty,
          "Gap (PO - GRN)": city.gapQty,
          "Fill Rate %": `${city.frPct}%`,
          "PO Value (₹)": Math.round(city.poVal),
          "GRN Value (₹)": Math.round(city.grnVal),
        });

        city.skus.forEach((sku) => {
          rowsExport.push({
            "Hierarchy Level": "2. SKU in City",
            City: city.cityDisplay,
            Depot: city.depo,
            SKU: sku.canonicalName,
            "Units / Box": sku.unitsPerBox ?? "",
            Month: "All Months",
            "Day of Week": "",
            "Date / Day": "SKU Rollup",
            "PO Qty": sku.poQty,
            "PO Box Qty": sku.unitsPerBox ? formatBoxQty(sku.poQty, sku.unitsPerBox) : "",
            "GRN Qty": sku.grnQty,
            "GRN Box Qty": sku.unitsPerBox ? formatBoxQty(sku.grnQty, sku.unitsPerBox) : "",
            "Gap (PO - GRN)": sku.gapQty,
            "Gap Box Qty": sku.unitsPerBox && sku.gapQty > 0 ? formatBoxQty(sku.gapQty, sku.unitsPerBox) : "",
            "Fill Rate %": `${sku.frPct}%`,
            "PO Value (₹)": Math.round(sku.poVal),
            "GRN Value (₹)": Math.round(sku.grnVal),
          });

          const c = sku.cities[0];
          if (c) {
            c.months.forEach((month) => {
              rowsExport.push({
                "Hierarchy Level": "3. Month Rollup",
                City: city.cityDisplay,
                Depot: city.depo,
                SKU: sku.canonicalName,
                "Units / Box": sku.unitsPerBox ?? "",
                Month: month.monthDisplay,
                "Day of Week": "",
                "Date / Day": `Month Rollup (${month.daysCount} Days)`,
                "PO Qty": month.poQty,
                "PO Box Qty": sku.unitsPerBox ? formatBoxQty(month.poQty, sku.unitsPerBox) : "",
                "GRN Qty": month.grnQty,
                "GRN Box Qty": sku.unitsPerBox ? formatBoxQty(month.grnQty, sku.unitsPerBox) : "",
                "Gap (PO - GRN)": month.gapQty,
                "Gap Box Qty": sku.unitsPerBox && month.gapQty > 0 ? formatBoxQty(month.gapQty, sku.unitsPerBox) : "",
                "Fill Rate %": `${month.frPct}%`,
                "PO Value (₹)": Math.round(month.poVal),
                "GRN Value (₹)": Math.round(month.grnVal),
              });

              month.days.forEach((day) => {
                rowsExport.push({
                  "Hierarchy Level": "4. Daily Detail",
                  City: city.cityDisplay,
                  Depot: city.depo,
                  SKU: sku.canonicalName,
                  "Units / Box": sku.unitsPerBox ?? "",
                  Month: month.monthDisplay,
                  "Day of Week": day.dayOfWeek,
                  "Date / Day": `${day.dayName} (${day.dateFormatted})`,
                  "PO Qty": day.poQty,
                  "PO Box Qty": sku.unitsPerBox ? formatBoxQty(day.poQty, sku.unitsPerBox) : "",
                  "GRN Qty": day.grnQty,
                  "GRN Box Qty": sku.unitsPerBox ? formatBoxQty(day.grnQty, sku.unitsPerBox) : "",
                  "Gap (PO - GRN)": day.gapQty,
                  "Gap Box Qty": sku.unitsPerBox && day.gapQty > 0 ? formatBoxQty(day.gapQty, sku.unitsPerBox) : "",
                  "Fill Rate %": `${day.frPct}%`,
                  "PO Value (₹)": Math.round(day.poVal),
                  "GRN Value (₹)": Math.round(day.grnVal),
                });

                day.pos?.forEach((po) => {
                  rowsExport.push({
                    "Hierarchy Level": "5. PO & Expiry Detail",
                    City: city.cityDisplay,
                    Depot: city.depo,
                    SKU: sku.canonicalName,
                    "Units / Box": sku.unitsPerBox ?? "",
                    Month: month.monthDisplay,
                    "Day of Week": day.dayOfWeek,
                    "Date / Day": `${day.dayName} (${day.dateFormatted})`,
                    "PO Number": po.poNumber,
                    "Trade Platform": po.trade,
                    "PO Status": po.status,
                    "Expiry Date": po.expiryFormatted,
                    "Days Left": po.daysLeft ?? "",
                    "Urgency / Action": po.actionGuidance || po.urgencyLabel,
                    "PO Qty": po.poQty,
                    "PO Box Qty": sku.unitsPerBox ? formatBoxQty(po.poQty, sku.unitsPerBox) : "",
                    "GRN Qty": po.grnQty,
                    "GRN Box Qty": sku.unitsPerBox ? formatBoxQty(po.grnQty, sku.unitsPerBox) : "",
                    "Gap (PO - GRN)": po.gapQty,
                    "Gap Box Qty": sku.unitsPerBox && po.gapQty > 0 ? formatBoxQty(po.gapQty, sku.unitsPerBox) : "",
                    "Fill Rate %": `${po.frPct}%`,
                    "PO Value (₹)": Math.round(po.poVal),
                    "GRN Value (₹)": Math.round(po.grnVal),
                  });
                });
              });
            });
          }
        });
      });
    }

    const ws = XLSX.utils.json_to_sheet(rowsExport);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "PowerBI_Export");
    XLSX.writeFile(wb, `PowerBI_${primaryDimension.toUpperCase()}_DrillDown_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* ── Top Header Option Banner ── */}
      <div className="bg-white p-5 rounded-2xl border border-slate-200/80 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-xl shrink-0 text-indigo-600">
            🌳
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold text-slate-800 tracking-tight">
                Power BI Unified Hierarchical Drill-Down Matrix
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                All Dashboard Options Supported
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              Explore drilldowns across SKU, City, Category, Drop Alerts, or Near-City gaps with calendar day-of-week detail.
            </p>
          </div>
        </div>

        {/* Global Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {onBackToSummary && (
            <button
              type="button"
              onClick={onBackToSummary}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 transition cursor-pointer border border-indigo-200 shadow-xs"
              title="Return to Summary Tables"
            >
              <span>←</span>
              <span>Back to Summary Matrix</span>
            </button>
          )}

          {onSwitchToMoM && (
            <button
              type="button"
              onClick={onSwitchToMoM}
              className="flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer border border-slate-200 shadow-xs"
              title="Switch back to Classic View"
            >
              <span>📊</span>
              <span>Classic View</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white transition cursor-pointer shadow-xs"
          >
            <span>📥</span>
            <span>Export Excel (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* ── PRIMARY DIMENSION SELECTOR TABS ── */}
      <div className="flex flex-wrap items-center gap-2 p-2 rounded-2xl bg-white border border-slate-200/80 shadow-xs">
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 px-2 hidden sm:inline">
          Drill Dimension:
        </span>
        <button
          type="button"
          onClick={() => setPrimaryDimension("sku")}
          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            primaryDimension === "sku"
              ? "bg-slate-800 text-white shadow-xs"
              : "bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/60"
          }`}
        >
          <span>📦</span>
          <span>SKU Drill-Down</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${primaryDimension === "sku" ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"}`}>
            {summaryKpis.skuCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setPrimaryDimension("city")}
          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            primaryDimension === "city"
              ? "bg-slate-800 text-white shadow-xs"
              : "bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/60"
          }`}
        >
          <span>🏙️</span>
          <span>City Growth Drill-Down</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${primaryDimension === "city" ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"}`}>
            {summaryKpis.cityCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setPrimaryDimension("category")}
          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            primaryDimension === "category"
              ? "bg-slate-800 text-white shadow-xs"
              : "bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/60"
          }`}
        >
          <span>🏷️</span>
          <span>Category Non-Growing Drill-Down</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${primaryDimension === "category" ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"}`}>
            {summaryKpis.categoryCount}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setPrimaryDimension("drop-alert")}
          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            primaryDimension === "drop-alert"
              ? "bg-slate-800 text-white shadow-xs"
              : "bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/60"
          }`}
        >
          <span>📉</span>
          <span>Drop Alert Diagnostics</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${primaryDimension === "drop-alert" ? "bg-rose-500 text-white" : "bg-rose-100 text-rose-700"}`}>
            {summaryKpis.dropAlertCount} Cuts
          </span>
        </button>

        <button
          type="button"
          onClick={() => setPrimaryDimension("near-city")}
          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition cursor-pointer ${
            primaryDimension === "near-city"
              ? "bg-slate-800 text-white shadow-xs"
              : "bg-slate-50 hover:bg-slate-100 text-slate-600 border border-slate-200/60"
          }`}
        >
          <span>🗺️</span>
          <span>Near-City Availability Gaps</span>
          <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${primaryDimension === "near-city" ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"}`}>
            {summaryKpis.nearCityGapsCount} Gaps
          </span>
        </button>
      </div>

      {/* ── KPI Summary Cards ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-1">
            <span>Total PO Demand</span>
            <span>📦</span>
          </div>
          <div className="text-lg sm:text-xl font-bold text-slate-800 flex items-baseline gap-1.5 flex-wrap">
            <span>{L(summaryKpis.totalPoQty)} <span className="text-xs font-normal text-slate-400">units</span></span>
            {summaryKpis.totalPoBoxes > 0 && (
              <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 px-1.5 py-0.5 rounded">
                📦 {L(summaryKpis.totalPoBoxes)} bxs
              </span>
            )}
          </div>
          <div className="text-[11px] font-medium text-slate-500 mt-0.5">
            ₹{L(summaryKpis.totalPoVal / 100000, 2)} Lakhs
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-1">
            <span>Total GRN Supplied</span>
            <span>🚚</span>
          </div>
          <div className="text-lg sm:text-xl font-bold text-emerald-700 flex items-baseline gap-1.5 flex-wrap">
            <span>{L(summaryKpis.totalGrnQty)} <span className="text-xs font-normal text-slate-400">units</span></span>
            {summaryKpis.totalGrnBoxes > 0 && (
              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-1.5 py-0.5 rounded">
                📦 {L(summaryKpis.totalGrnBoxes)} bxs
              </span>
            )}
          </div>
          <div className="text-[11px] font-medium text-slate-500 mt-0.5">
            ₹{L(summaryKpis.totalGrnVal / 100000, 2)} Lakhs
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-1">
            <span>Supply Gap / Loss</span>
            <span>⚠️</span>
          </div>
          <div className={`text-lg sm:text-xl font-bold flex items-baseline gap-1.5 flex-wrap ${summaryKpis.totalGapQty > 0 ? "text-rose-700" : "text-emerald-700"}`}>
            <span>{summaryKpis.totalGapQty > 0 ? `-${L(summaryKpis.totalGapQty)}` : "0"} <span className="text-xs font-normal text-slate-400">units</span></span>
            {summaryKpis.totalGapBoxes > 0 && (
              <span className="text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 px-1.5 py-0.5 rounded">
                📦 -{L(summaryKpis.totalGapBoxes)} bxs
              </span>
            )}
          </div>
          <div className="text-[11px] font-medium text-slate-500 mt-0.5">
            {summaryKpis.totalPoQty > 0
              ? `${+(((summaryKpis.totalGapQty) / summaryKpis.totalPoQty) * 100).toFixed(1)}% Shortage`
              : "0%"}
          </div>
        </div>

        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-1">
            <span>Weighted Fill Rate</span>
            <span>🎯</span>
          </div>
          <div className="flex items-center gap-2">
            <span className={`px-2.5 py-0.5 rounded-full text-base font-bold ${frPill(summaryKpis.overallFr)}`}>
              {summaryKpis.overallFr}%
            </span>
          </div>
          <div className="text-[11px] font-medium text-slate-500 mt-1">
            GRN vs PO fulfillment
          </div>
        </div>

        <div className="col-span-2 sm:col-span-1 bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs">
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-1">
            <span>Active View Scope</span>
            <span>🌐</span>
          </div>
          <div className="text-lg sm:text-xl font-bold text-slate-800 capitalize">
            {primaryDimension} Mode
          </div>
          <div className="text-[11px] font-medium text-indigo-700 mt-0.5 space-y-0.5">
            <div>{displayItems.length} primary nodes</div>
            {selectedStatusFilters.length > 0 && selectedStatusFilters.length < allStatuses.length && (
              <span className="block text-[10px] text-amber-700 font-bold">
                ⚡ Status: {selectedStatusFilters.length === 1 ? formatStatusDisplay(selectedStatusFilters[0]) : `${selectedStatusFilters.length} active`}
              </span>
            )}
            {selectedCityFilters.length > 0 && selectedCityFilters.length < allCitiesList.length && (
              <span className="block text-[10px] text-sky-700 font-bold">
                🏙️ Cities: {selectedCityFilters.length === 1 ? formatCityDisplay(selectedCityFilters[0]) : `${selectedCityFilters.length} selected`}
              </span>
            )}
            {selectedMonthFilters.length > 0 && selectedMonthFilters.length < allMonthsList.length && (
              <span className="block text-[10px] text-indigo-700 font-bold">
                📅 Months: {selectedMonthFilters.length === 1 ? selectedMonthFilters[0] : `${selectedMonthFilters.length} selected`}
              </span>
            )}
            {(startDate || endDate) && (
              <span className="block text-[10px] text-slate-500 font-medium">
                🗓️ {startDate && endDate ? `${startDate} → ${endDate}` : startDate ? `From ${startDate}` : `To ${endDate}`}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* ── Toolbar: Power BI Drill Controls & Filters ── */}
      <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Search Box */}
          <div className="relative flex-1 min-w-[260px]">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${primaryDimension.replace("-", " ")} items...`}
              className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 text-xs font-bold placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <span className="absolute left-3 top-2.5 text-xs text-slate-400">🔍</span>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-2.5 text-xs text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                ✕
              </button>
            )}
          </div>

          {/* Drill Controls (Power BI Style) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-black uppercase tracking-wider text-slate-400 mr-1 hidden sm:inline">
              Drill Controls:
            </span>
            <button
              type="button"
              onClick={expandAll}
              className="px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 text-xs font-bold border border-indigo-200 dark:border-indigo-800 transition cursor-pointer flex items-center gap-1.5"
              title="Expand all levels"
            >
              <span>⊞</span>
              <span>Expand All</span>
            </button>
            <button
              type="button"
              onClick={collapseAll}
              className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-white/10 text-slate-700 dark:text-slate-300 hover:bg-slate-200 text-xs font-bold transition cursor-pointer flex items-center gap-1.5"
              title="Collapse all rows back to top level"
            >
              <span>⊟</span>
              <span>Collapse All</span>
            </button>
          </div>
        </div>

        {/* Slicers & Unit Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 dark:border-white/5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            {/* City Selector (Multi-Select with Checkboxes) */}
            <MultiSelectFilter
              label="City:"
              icon="🏙️"
              options={cityOptions}
              selected={selectedCityFilters}
              onChange={setSelectedCityFilters}
              open={openDropdown === "city"}
              onToggle={() => setOpenDropdown(openDropdown === "city" ? null : "city")}
              onClose={() => setOpenDropdown(null)}
              placeholder="Search cities..."
              allLabel={`All Cities (${allCitiesList.length})`}
            />

            {/* Month Selector (Multi-Select with Checkboxes) */}
            <MultiSelectFilter
              label="Month:"
              icon="📅"
              options={monthOptions}
              selected={selectedMonthFilters}
              onChange={setSelectedMonthFilters}
              open={openDropdown === "month"}
              onToggle={() => setOpenDropdown(openDropdown === "month" ? null : "month")}
              onClose={() => setOpenDropdown(null)}
              placeholder="Search months..."
              allLabel={`All Months (${allMonthsList.length})`}
            />

            {/* Status Selector (Multi-Select with Checkboxes) */}
            <MultiSelectFilter
              label="Status:"
              icon="⚡"
              options={statusOptions}
              selected={selectedStatusFilters}
              onChange={setSelectedStatusFilters}
              open={openDropdown === "status"}
              onToggle={() => setOpenDropdown(openDropdown === "status" ? null : "status")}
              onClose={() => setOpenDropdown(null)}
              placeholder="Search statuses..."
              allLabel={`All Statuses (${allStatuses.length})`}
              extraQuickActions={statusQuickActions}
            />

            {/* Sort Dropdown (Checkbox Format) */}
            <SingleSelectCheckboxDropdown
              label="Sort:"
              options={sortOptions}
              selectedKey={sortBy}
              onSelect={(key) => setSortBy(key as any)}
              open={openDropdown === "sort"}
              onToggle={() => setOpenDropdown(openDropdown === "sort" ? null : "sort")}
              onClose={() => setOpenDropdown(null)}
              title="Matrix Sorting"
              widthClass="w-80"
            />

            {/* Manual Date Range Selection (From Date -> To Date) */}
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-slate-300 dark:border-white/15 bg-slate-50/80 dark:bg-[#000d38]/80 text-xs shadow-xs">
              <span className="font-bold text-slate-500 flex items-center gap-1">
                <span>🗓️</span>
                <span>Date Range:</span>
              </span>
              <input
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                min={minDateStr}
                max={maxDateStr}
                title="Start Date (From)"
                className="px-2 py-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#000a2a] text-slate-800 dark:text-slate-100 font-bold text-xs focus:ring-1 focus:ring-indigo-500 focus:outline-none cursor-pointer dark:[color-scheme:dark]"
              />
              <span className="text-slate-400 font-bold text-xs">→</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                min={startDate || minDateStr}
                max={maxDateStr}
                title="End Date (To)"
                className="px-2 py-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#000a2a] text-slate-800 dark:text-slate-100 font-bold text-xs focus:ring-1 focus:ring-indigo-500 focus:outline-none cursor-pointer dark:[color-scheme:dark]"
              />
              {(startDate || endDate) && (
                <button
                  type="button"
                  onClick={() => {
                    setStartDate("");
                    setEndDate("");
                  }}
                  title="Clear Date Range"
                  className="px-1.5 py-0.5 rounded-md text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-black text-xs transition cursor-pointer"
                >
                  ✕
                </button>
              )}
            </div>

            {/* Quick Presets Dropdown (Checkbox Format) */}
            <SingleSelectCheckboxDropdown
              label="Presets:"
              options={presetOptions}
              selectedKey={activePreset || "ALL"}
              onSelect={handleSelectPreset}
              open={openDropdown === "preset"}
              onToggle={() => setOpenDropdown(openDropdown === "preset" ? null : "preset")}
              onClose={() => setOpenDropdown(null)}
              title="Quick Date Range Presets"
              widthClass="w-56"
            />
          </div>

          {/* Unit Toggle */}
          <div className="flex items-center bg-slate-100 dark:bg-white/10 p-1 rounded-xl gap-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => setMetricUnit("qty")}
              className={`px-2.5 py-1 rounded-lg transition ${
                metricUnit === "qty" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              Units
            </button>
            <button
              type="button"
              onClick={() => setMetricUnit("val")}
              className={`px-2.5 py-1 rounded-lg transition ${
                metricUnit === "val" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              Value (₹)
            </button>
            <button
              type="button"
              onClick={() => setMetricUnit("both")}
              className={`px-2.5 py-1 rounded-lg transition ${
                metricUnit === "both" ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
              }`}
            >
              Both
            </button>
          </div>
        </div>
      </div>

      {/* ── Hierarchical Power BI Drill-Down Table ── */}
      <div className="overflow-x-auto rounded-3xl border border-slate-200/80 dark:border-white/10 bg-white/90 dark:bg-[#000d38]/90 shadow-xl">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="bg-slate-100/90 dark:bg-[#00072D] text-[10px] font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-white/10">
              <SortableTh
                label={
                  <>
                    {primaryDimension === "sku" && "Hierarchy: SKU ➔ City ➔ Month ➔ Date ➔ PO# & Expiry (Push SKU)"}
                    {primaryDimension === "city" && "Hierarchy: City ➔ SKU ➔ Month ➔ Date ➔ PO# & Expiry (Push SKU)"}
                    {primaryDimension === "category" && "Hierarchy: Category ➔ SKU ➔ City ➔ Month ➔ Date ➔ PO# & Expiry"}
                    {primaryDimension === "drop-alert" && "Hierarchy: Dropped SKU ➔ City ➔ Month ➔ Date ➔ PO# & Expiry"}
                    {primaryDimension === "near-city" && "Hierarchy: Source City ➔ Peer City ➔ Missing SKU"}
                  </>
                }
                activeDir={getSortDirection("hierarchy")}
                onClick={() => handleToggleColumnSort("hierarchy")}
                align="left"
                title="Sort by Hierarchy Name (A to Z / Z to A)"
                className="min-w-[380px] bg-slate-100 dark:bg-[#00072D]"
                stickyLeft={true}
              />
              <SortableTh
                label="PO Qty"
                activeDir={getSortDirection("poQty")}
                onClick={() => handleToggleColumnSort("poQty")}
                align="right"
                title="Sort by PO Quantity (High to Low / Low to High)"
              />
              <SortableTh
                label="GRN Qty"
                activeDir={getSortDirection("grnQty")}
                onClick={() => handleToggleColumnSort("grnQty")}
                align="right"
                title="Sort by GRN Fulfilled Quantity (High to Low / Low to High)"
              />
              <SortableTh
                label="Gap (PO - GRN)"
                activeDir={getSortDirection("gap")}
                onClick={() => handleToggleColumnSort("gap")}
                align="right"
                title="Sort by Shortfall / Gap (Highest Shortfall First / Lowest Shortfall First)"
              />
              <SortableTh
                label="Fill Rate %"
                activeDir={getSortDirection("fr")}
                onClick={() => handleToggleColumnSort("fr")}
                align="right"
                title="Sort by Fill Rate % (Lowest First - Alerts / Highest First)"
              />
              {(metricUnit === "val" || metricUnit === "both") && (
                <>
                  <SortableTh
                    label="PO Val (₹)"
                    activeDir={getSortDirection("poVal")}
                    onClick={() => handleToggleColumnSort("poVal")}
                    align="right"
                    title="Sort by PO Demand Value (High to Low / Low to High)"
                  />
                  <SortableTh
                    label="GRN Val (₹)"
                    activeDir={getSortDirection("grnVal")}
                    onClick={() => handleToggleColumnSort("grnVal")}
                    align="right"
                    title="Sort by GRN Delivered Value (High to Low / Low to High)"
                  />
                </>
              )}
              <th className="py-3 px-4 text-center">Status / Channel</th>
            </tr>
          </thead>

          <tbody className="divide-y divide-slate-100 dark:divide-white/5 font-semibold text-slate-700 dark:text-slate-200">
            {paginatedItems.length === 0 ? (
              <tr>
                <td colSpan={metricUnit === "both" ? 8 : 6} className="py-12 text-center text-slate-400">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <span className="text-3xl">🔍</span>
                    <span className="text-sm font-bold">No records found matching your filters.</span>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery("");
                        setSelectedCityFilters([]);
                        setSelectedMonthFilters([]);
                        setSelectedStatusFilters([]);
                        setStartDate("");
                        setEndDate("");
                      }}
                      className="mt-2 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-xs font-bold shadow-sm"
                    >
                      Reset Filters
                    </button>
                  </div>
                </td>
              </tr>
            ) : (
              // ── 1. SKU OR DROP ALERT ROOT RENDER ──
              (primaryDimension === "sku" || primaryDimension === "drop-alert") &&
              (paginatedItems as SkuDrillRecord[]).map((sku) => {
                const isSkuExpanded = expandedNodes.has(sku.skuName);

                return (
                  <SkuRowBlock
                    key={sku.skuName}
                    sku={sku}
                    isExpanded={isSkuExpanded}
                    onToggle={() => toggleNode(sku.skuName)}
                    expandedNodes={expandedNodes}
                    onToggleSubNode={toggleNode}
                    metricUnit={metricUnit}
                    onSelectSkuPopup={onSelectSkuPopup}
                    sortBy={sortBy}
                  />
                );
              })
            )}

            {/* ── 2. CITY ROOT RENDER ── */}
            {primaryDimension === "city" &&
              (paginatedItems as (CityDrillRecord & { skus: SkuDrillRecord[] })[]).map((city) => {
                const isCityExpanded = expandedNodes.has(city.cityName);

                return (
                  <CityRootRowBlock
                    key={city.cityName}
                    city={city}
                    isExpanded={isCityExpanded}
                    onToggle={() => toggleNode(city.cityName)}
                    expandedNodes={expandedNodes}
                    onToggleSubNode={toggleNode}
                    metricUnit={metricUnit}
                    onSelectSkuPopup={onSelectSkuPopup}
                    sortBy={sortBy}
                  />
                );
              })}

            {/* ── 3. CATEGORY ROOT RENDER ── */}
            {primaryDimension === "category" &&
              (paginatedItems as CategoryDrillRecord[]).map((cat) => {
                const isCatExpanded = expandedNodes.has(cat.categoryName);

                return (
                  <CategoryRootRowBlock
                    key={cat.categoryName}
                    category={cat}
                    isExpanded={isCatExpanded}
                    onToggle={() => toggleNode(cat.categoryName)}
                    expandedNodes={expandedNodes}
                    onToggleSubNode={toggleNode}
                    metricUnit={metricUnit}
                    onSelectSkuPopup={onSelectSkuPopup}
                    sortBy={sortBy}
                  />
                );
              })}

            {/* ── 4. NEAR-CITY GAP ROOT RENDER ── */}
            {primaryDimension === "near-city" &&
              (paginatedItems as NearCitySourceRecord[]).map((src) => {
                const isSrcExpanded = expandedNodes.has(src.sourceCityName);

                return (
                  <NearCityRootRowBlock
                    key={src.sourceCityName}
                    source={src}
                    isExpanded={isSrcExpanded}
                    onToggle={() => toggleNode(src.sourceCityName)}
                    expandedNodes={expandedNodes}
                    onToggleSubNode={toggleNode}
                    metricUnit={metricUnit}
                    onSelectSkuPopup={onSelectSkuPopup}
                  />
                );
              })}
          </tbody>
        </table>
      </div>

      {/* ── Pagination Controls ── */}
      {displayItems.length > 0 && (
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-2 text-xs font-bold text-slate-500">
          <div>
            Showing <span className="text-slate-900 dark:text-white">{(currentPage - 1) * pageSize + 1}</span> to{" "}
            <span className="text-slate-900 dark:text-white">
              {Math.min(currentPage * pageSize, displayItems.length)}
            </span>{" "}
            of <span className="text-slate-900 dark:text-white">{displayItems.length}</span> items
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span>Per page:</span>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                className="px-2 py-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-[#000d38] font-bold text-xs"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed hover:bg-slate-50"
              >
                Previous
              </button>
              <span className="px-2 font-black text-slate-900 dark:text-white">
                {currentPage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1 rounded-lg border border-slate-300 dark:border-white/15 bg-white dark:bg-white/5 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed hover:bg-slate-50"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================
   ROW BLOCKS:
   1. SkuRowBlock (SKU ➔ City ➔ Month ➔ Day)
   ============================================================ */

function SkuRowBlock({
  sku,
  isExpanded,
  onToggle,
  expandedNodes,
  onToggleSubNode,
  metricUnit,
  onSelectSkuPopup,
  sortBy,
}: {
  sku: SkuDrillRecord;
  isExpanded: boolean;
  onToggle: () => void;
  expandedNodes: Set<string>;
  onToggleSubNode: (key: string) => void;
  metricUnit: "qty" | "val" | "both";
  onSelectSkuPopup?: (sku: { icon: string | null; name: string; stats: SkuStat[] }) => void;
  sortBy?: SortByType;
}) {
  return (
    <>
      <tr
        className={`group transition border-l-4 ${
          isExpanded
            ? "border-indigo-600 bg-indigo-50/50 dark:bg-indigo-950/20"
            : "border-transparent hover:bg-slate-50/80 dark:hover:bg-white/5"
        }`}
      >
        <td className="py-3 px-4 sticky left-0 z-10 bg-white dark:bg-[#000d38] group-hover:bg-indigo-50/40 dark:group-hover:bg-indigo-950/30 shadow-xs">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onToggle}
              className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black transition cursor-pointer shrink-0 ${
                isExpanded
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "bg-slate-100 hover:bg-slate-200 dark:bg-white/10 dark:hover:bg-white/20 text-slate-700 dark:text-slate-300"
              }`}
              title={isExpanded ? "Collapse Cities" : "Drill Down into Cities"}
            >
              <span className={`transform transition-transform duration-200 ${isExpanded ? "rotate-90" : ""}`}>
                ▶
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                onSelectSkuPopup?.({
                  icon: sku.icon,
                  name: sku.canonicalName,
                  stats: [
                    { label: "MMD Code", value: sku.mmdCode },
                    { label: "Category", value: sku.category },
                    ...(sku.unitsPerBox
                      ? [
                          { label: "Units Per Box", value: `${sku.unitsPerBox} units/box` },
                          { label: "PO Demand (Boxes)", value: `📦 ${formatBoxQty(sku.poQty, sku.unitsPerBox)}` },
                          { label: "GRN Supply (Boxes)", value: `📦 ${formatBoxQty(sku.grnQty, sku.unitsPerBox)}` },
                          ...(sku.gapQty > 0
                            ? [{ label: "Gap in Boxes", value: `📦 ${formatBoxQty(sku.gapQty, sku.unitsPerBox)}` }]
                            : []),
                        ]
                      : []),
                    { label: "PO Demand", value: `${L(sku.poQty)} units` },
                    { label: "GRN Fulfilled", value: `${L(sku.grnQty)} units` },
                    { label: "Supply Gap", value: `${L(sku.gapQty)} units` },
                    { label: "Fill Rate", value: `${sku.frPct}%` },
                    { label: "Active Cities", value: `${sku.citiesCount} cities` },
                  ],
                })
              }
              className="w-9 h-9 rounded-xl bg-white border border-slate-200 shadow-xs flex items-center justify-center shrink-0 overflow-hidden hover:scale-105 transition cursor-pointer"
            >
              {sku.icon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={sku.icon} alt="" className="max-w-full max-h-full object-contain" />
              ) : (
                <span className="text-base">🥛</span>
              )}
            </button>

            <div className="min-w-0">
              <div
                onClick={onToggle}
                className="font-extrabold text-slate-900 dark:text-white line-clamp-1 max-w-[280px] hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                title={sku.canonicalName}
              >
                {sku.canonicalName}
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                <span className="text-[10px] font-black text-slate-400 bg-slate-100 dark:bg-white/10 px-1.5 py-0.2 rounded">
                  {sku.mmdCode}
                </span>
                <span className="text-[10px] text-slate-400">{sku.category}</span>
                {sku.unitsPerBox ? (
                  <span className="text-[10px] font-bold text-amber-700 dark:text-amber-300 bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.2 rounded inline-flex items-center gap-0.5">
                    📦 {sku.unitsPerBox}/bx
                  </span>
                ) : null}
                <span className="text-[10px] text-indigo-500 font-bold">
                  ({sku.citiesCount} {sku.citiesCount === 1 ? "City" : "Cities"})
                </span>
                {sku.dropSeverity && sku.dropSeverity !== "none" && (
                  <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-rose-500/15 text-rose-600">
                    {sku.dropSeverityLabel}
                  </span>
                )}
              </div>
            </div>
          </div>
        </td>

        <td className="py-3 px-3 text-right">
          <div className="font-extrabold text-slate-900 dark:text-white text-xs">{L(sku.poQty)}</div>
          {sku.unitsPerBox ? (
            <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold whitespace-nowrap">
              📦 {formatBoxQty(sku.poQty, sku.unitsPerBox)}
            </div>
          ) : null}
          {metricUnit === "both" && (
            <div className="text-[10px] text-slate-400">₹{L(sku.poVal / 100000, 2)}L</div>
          )}
        </td>

        <td className="py-3 px-3 text-right">
          <div className="font-extrabold text-emerald-600 dark:text-emerald-400 text-xs">{L(sku.grnQty)}</div>
          {sku.unitsPerBox ? (
            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-bold whitespace-nowrap">
              📦 {formatBoxQty(sku.grnQty, sku.unitsPerBox)}
            </div>
          ) : null}
          {metricUnit === "both" && (
            <div className="text-[10px] text-slate-400">₹{L(sku.grnVal / 100000, 2)}L</div>
          )}
        </td>

        <td className="py-3 px-3 text-right">
          {sku.gapQty > 0 ? (
            <div>
              <span className="px-2 py-0.5 rounded font-black text-rose-600 dark:text-rose-400 bg-rose-500/10 text-xs inline-block">
                -{L(sku.gapQty)}
              </span>
              {sku.unitsPerBox ? (
                <div className="text-[10px] text-rose-500 dark:text-rose-400 font-bold mt-0.5 whitespace-nowrap">
                  📦 {formatBoxQty(sku.gapQty, sku.unitsPerBox)}
                </div>
              ) : null}
            </div>
          ) : (
            <span className="text-emerald-600 text-xs font-bold">✓ 0</span>
          )}
        </td>

        <td className="py-3 px-3 text-right">
          <FrVisualCell fr={sku.frPct} />
        </td>

        {(metricUnit === "val" || metricUnit === "both") && (
          <>
            <td className="py-3 px-3 text-right font-bold text-slate-700 dark:text-slate-300">
              ₹{L(sku.poVal / 100000, 2)}L
            </td>
            <td className="py-3 px-3 text-right font-bold text-slate-700 dark:text-slate-300">
              ₹{L(sku.grnVal / 100000, 2)}L
            </td>
          </>
        )}

        <td className="py-3 px-4 text-center">
          <div className="flex flex-wrap items-center justify-center gap-1">
            {sku.trades.map((t) => (
              <span
                key={t}
                className={`px-1.5 py-0.2 rounded text-[9px] font-bold ${
                  /swiggy/i.test(t)
                    ? "bg-orange-500/15 text-orange-600 dark:text-orange-400"
                    : "bg-purple-500/15 text-purple-600 dark:text-purple-400"
                }`}
              >
                {t}
              </span>
            ))}
          </div>
        </td>
      </tr>

      {/* Sub-Cities */}
      {isExpanded &&
        (sortBy ? [...sku.cities].sort((a, b) => compareDrillItems(a, b, sortBy)) : sku.cities).map((city, cIdx) => {
          const isLastCity = cIdx === sku.cities.length - 1;
          const cityKey = `${sku.skuName}___${city.cityName}`;
          const isCityExpanded = expandedNodes.has(cityKey);

          return (
            <CitySubRowBlock
              key={city.cityName}
              parentKey={sku.skuName}
              city={city}
              isLast={isLastCity}
              isExpanded={isCityExpanded}
              onToggle={() => onToggleSubNode(cityKey)}
              expandedNodes={expandedNodes}
              onToggleSubNode={onToggleSubNode}
              metricUnit={metricUnit}
            />
          );
        })}
    </>
  );
}

function CitySubRowBlock({
  parentKey,
  city,
  isLast,
  isExpanded,
  onToggle,
  expandedNodes,
  onToggleSubNode,
  metricUnit,
}: {
  parentKey: string;
  city: CityDrillRecord;
  isLast: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  expandedNodes: Set<string>;
  onToggleSubNode: (key: string) => void;
  metricUnit: "qty" | "val" | "both";
}) {
  return (
    <>
      <tr
        className={`group transition ${
          isExpanded
            ? "bg-sky-50/60 dark:bg-sky-950/20"
            : "bg-slate-50/40 dark:bg-white/[0.02] hover:bg-sky-50/40 dark:hover:bg-white/5"
        }`}
      >
        <td className="py-2.5 px-4 sticky left-0 z-10 bg-inherit shadow-xs">
          <div className="flex items-center pl-6 sm:pl-8">
            <span className="font-mono text-indigo-400 dark:text-indigo-500 mr-2 text-sm select-none">
              {isLast ? "└──" : "├──"}
            </span>

            <button
              type="button"
              onClick={onToggle}
              className={`w-6 h-6 rounded-md flex items-center justify-center text-[10px] font-black transition cursor-pointer mr-2 shrink-0 ${
                isExpanded
                  ? "bg-sky-600 text-white shadow-xs"
                  : "bg-slate-200/80 hover:bg-slate-300 dark:bg-white/10 dark:hover:bg-white/20 text-slate-700 dark:text-slate-200"
              }`}
              title={isExpanded ? "Collapse Months" : "Drill Down into Month-wise breakdown"}
            >
              <span className={`transform transition-transform duration-200 ${isExpanded ? "rotate-90" : ""}`}>
                ▶
              </span>
            </button>

            <div className="min-w-0">
              <div
                onClick={onToggle}
                className="font-black text-slate-800 dark:text-slate-100 text-xs flex items-center gap-1.5 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer"
              >
                <span>🏙️</span>
                <span>{city.cityDisplay}</span>
                <span className="text-[10px] font-normal text-slate-400">({city.depo})</span>
              </div>
              <div className="text-[9px] text-slate-400 pl-5">
                {city.monthsCount} Months • {city.daysCount} active daily PO entries
              </div>
            </div>
          </div>
        </td>

        <td className="py-2.5 px-3 text-right">
          <div className="font-bold text-slate-800 dark:text-slate-200 text-xs">{L(city.poQty)}</div>
          {city.unitsPerBox ? (
            <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold whitespace-nowrap">
              📦 {formatBoxQty(city.poQty, city.unitsPerBox)}
            </div>
          ) : null}
          {metricUnit === "both" && (
            <div className="text-[9px] text-slate-400">₹{L(city.poVal / 100000, 2)}L</div>
          )}
        </td>

        <td className="py-2.5 px-3 text-right">
          <div className="font-bold text-emerald-600 dark:text-emerald-400 text-xs">{L(city.grnQty)}</div>
          {city.unitsPerBox ? (
            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold whitespace-nowrap">
              📦 {formatBoxQty(city.grnQty, city.unitsPerBox)}
            </div>
          ) : null}
          {metricUnit === "both" && (
            <div className="text-[9px] text-slate-400">₹{L(city.grnVal / 100000, 2)}L</div>
          )}
        </td>

        <td className="py-2.5 px-3 text-right">
          {city.gapQty > 0 ? (
            <div>
              <span className="px-1.5 py-0.2 rounded font-bold text-rose-600 dark:text-rose-400 bg-rose-500/10 text-xs inline-block">
                -{L(city.gapQty)}
              </span>
              {city.unitsPerBox ? (
                <div className="text-[9px] text-rose-500 dark:text-rose-400 font-semibold mt-0.5 whitespace-nowrap">
                  📦 {formatBoxQty(city.gapQty, city.unitsPerBox)}
                </div>
              ) : null}
            </div>
          ) : (
            <span className="text-emerald-600 text-xs font-bold">✓ 0</span>
          )}
        </td>

        <td className="py-2.5 px-3 text-right">
          <FrVisualCell fr={city.frPct} />
        </td>

        {(metricUnit === "val" || metricUnit === "both") && (
          <>
            <td className="py-2.5 px-3 text-right text-xs font-semibold text-slate-600 dark:text-slate-400">
              ₹{L(city.poVal / 100000, 2)}L
            </td>
            <td className="py-2.5 px-3 text-right text-xs font-semibold text-slate-600 dark:text-slate-400">
              ₹{L(city.grnVal / 100000, 2)}L
            </td>
          </>
        )}

        <td className="py-2.5 px-4 text-center">
          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-sky-500/10 text-sky-700 dark:text-sky-300">
            City Rollup
          </span>
        </td>
      </tr>

      {/* Sub-Months */}
      {isExpanded &&
        city.months.map((month, mIdx) => {
          const isLastMonth = mIdx === city.months.length - 1;
          const monthNodeKey = `${parentKey}___${city.cityName}___${month.monthKey}`;
          const isMonthExpanded = expandedNodes.has(monthNodeKey);

          return (
            <MonthSubRowBlock
              key={month.monthKey}
              month={month}
              monthNodeKey={monthNodeKey}
              expandedNodes={expandedNodes}
              onToggleSubNode={onToggleSubNode}
              isParentLast={isLast}
              isLast={isLastMonth}
              isExpanded={isMonthExpanded}
              onToggle={() => onToggleSubNode(monthNodeKey)}
              metricUnit={metricUnit}
            />
          );
        })}
    </>
  );
}

function MonthSubRowBlock({
  month,
  monthNodeKey,
  expandedNodes,
  onToggleSubNode,
  isParentLast,
  isLast,
  isExpanded,
  onToggle,
  metricUnit,
}: {
  month: MonthDrillRecord;
  monthNodeKey: string;
  expandedNodes: Set<string>;
  onToggleSubNode: (key: string) => void;
  isParentLast: boolean;
  isLast: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  metricUnit: "qty" | "val" | "both";
}) {
  return (
    <>
      <tr
        className={`group transition ${
          isExpanded
            ? "bg-violet-50/60 dark:bg-violet-950/20"
            : "bg-slate-50/20 dark:bg-white/[0.01] hover:bg-violet-50/30 dark:hover:bg-white/5"
        }`}
      >
        <td className="py-2.5 px-4 sticky left-0 z-10 bg-inherit shadow-xs">
          <div className="flex items-center pl-12 sm:pl-16">
            <span className="font-mono text-sky-400 dark:text-sky-500 mr-2 text-sm select-none">
              {isParentLast ? " " : "│"} &nbsp; {isLast ? "└──" : "├──"}
            </span>

            <button
              type="button"
              onClick={onToggle}
              className={`w-5 h-5 rounded flex items-center justify-center text-[9px] font-black transition cursor-pointer mr-2 shrink-0 ${
                isExpanded
                  ? "bg-violet-600 text-white shadow-xs"
                  : "bg-slate-200/80 hover:bg-slate-300 dark:bg-white/10 dark:hover:bg-white/20 text-slate-700 dark:text-slate-200"
              }`}
              title={isExpanded ? "Collapse Dates" : "Drill Down into Day 1, Day 2 with Day-of-Week"}
            >
              <span className={`transform transition-transform duration-200 ${isExpanded ? "rotate-90" : ""}`}>
                ▶
              </span>
            </button>

            <div className="min-w-0">
              <div
                onClick={onToggle}
                className="font-extrabold text-slate-800 dark:text-slate-200 text-xs flex items-center gap-1.5 hover:text-violet-600 dark:hover:text-violet-400 cursor-pointer"
              >
                <span>🗓️</span>
                <span>{month.monthDisplay}</span>
                <span className="text-[10px] font-bold text-violet-600 dark:text-violet-400 bg-violet-500/10 px-1.5 py-0.2 rounded-md">
                  {month.daysCount} {month.daysCount === 1 ? "Day" : "Days"}
                </span>
              </div>
            </div>
          </div>
        </td>

        <td className="py-2 px-3 text-right">
          <div className="font-bold text-slate-800 dark:text-slate-200 text-xs">{L(month.poQty)}</div>
          {month.unitsPerBox ? (
            <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold whitespace-nowrap">
              📦 {formatBoxQty(month.poQty, month.unitsPerBox)}
            </div>
          ) : null}
          {metricUnit === "both" && (
            <div className="text-[9px] text-slate-400">₹{L(month.poVal / 100000, 2)}L</div>
          )}
        </td>

        <td className="py-2 px-3 text-right">
          <div className="font-bold text-emerald-600 dark:text-emerald-400 text-xs">{L(month.grnQty)}</div>
          {month.unitsPerBox ? (
            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold whitespace-nowrap">
              📦 {formatBoxQty(month.grnQty, month.unitsPerBox)}
            </div>
          ) : null}
          {metricUnit === "both" && (
            <div className="text-[9px] text-slate-400">₹{L(month.grnVal / 100000, 2)}L</div>
          )}
        </td>

        <td className="py-2 px-3 text-right">
          {month.gapQty > 0 ? (
            <div>
              <span className="px-1.5 py-0.2 rounded font-bold text-rose-600 dark:text-rose-400 bg-rose-500/10 text-xs inline-block">
                -{L(month.gapQty)}
              </span>
              {month.unitsPerBox ? (
                <div className="text-[9px] text-rose-500 dark:text-rose-400 font-semibold mt-0.5 whitespace-nowrap">
                  📦 {formatBoxQty(month.gapQty, month.unitsPerBox)}
                </div>
              ) : null}
            </div>
          ) : (
            <span className="text-emerald-600 text-xs font-bold">✓ 0</span>
          )}
        </td>

        <td className="py-2 px-3 text-right">
          <FrVisualCell fr={month.frPct} />
        </td>

        {(metricUnit === "val" || metricUnit === "both") && (
          <>
            <td className="py-2 px-3 text-right text-xs font-medium text-slate-500">
              ₹{L(month.poVal / 100000, 2)}L
            </td>
            <td className="py-2 px-3 text-right text-xs font-medium text-slate-500">
              ₹{L(month.grnVal / 100000, 2)}L
            </td>
          </>
        )}

        <td className="py-2 px-4 text-center">
          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-violet-500/10 text-violet-700 dark:text-violet-300">
            Month Rollup
          </span>
        </td>
      </tr>

      {/* Sub-Days */}
      {isExpanded &&
        month.days.map((day, dIdx) => {
          const isLastDay = dIdx === month.days.length - 1;
          const dayNodeKey = `${monthNodeKey}___${day.dateYmd}`;
          const isDayExpanded = expandedNodes.has(dayNodeKey);

          return (
            <DaySubRowBlock
              key={`${day.dateYmd}_${dIdx}`}
              day={day}
              dayNodeKey={dayNodeKey}
              expandedNodes={expandedNodes}
              onToggleSubNode={onToggleSubNode}
              isGrandparentLast={isParentLast}
              isParentLast={isLast}
              isLast={isLastDay}
              isExpanded={isDayExpanded}
              onToggle={() => onToggleSubNode(dayNodeKey)}
              metricUnit={metricUnit}
            />
          );
        })}
    </>
  );
}

function DaySubRowBlock({
  day,
  dayNodeKey,
  expandedNodes,
  onToggleSubNode,
  isGrandparentLast,
  isParentLast,
  isLast,
  isExpanded,
  onToggle,
  metricUnit,
}: {
  day: DayDrillRecord;
  dayNodeKey: string;
  expandedNodes: Set<string>;
  onToggleSubNode: (key: string) => void;
  isGrandparentLast: boolean;
  isParentLast: boolean;
  isLast: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  metricUnit: "qty" | "val" | "both";
}) {
  return (
    <>
      <tr
        className={`group transition text-[11px] ${
          isExpanded
            ? "bg-amber-100/50 dark:bg-amber-950/30"
            : "bg-amber-50/20 dark:bg-amber-950/10 hover:bg-amber-50/40 dark:hover:bg-amber-950/20"
        }`}
      >
        <td className="py-2 px-4 sticky left-0 z-10 bg-inherit shadow-xs">
          <div className="flex items-center pl-18 sm:pl-24">
            <span className="font-mono text-amber-500/80 mr-2 text-xs select-none">
              {isGrandparentLast ? " " : "│"} &nbsp; {isParentLast ? " " : "│"} &nbsp; {isLast ? "└──" : "├──"}
            </span>

            {/* Drill Down Chevron for PO Details */}
            <button
              type="button"
              onClick={onToggle}
              className={`w-5 h-5 rounded flex items-center justify-center text-[9px] font-black transition cursor-pointer mr-2 shrink-0 ${
                isExpanded
                  ? "bg-amber-600 text-white shadow-xs"
                  : "bg-amber-200/80 hover:bg-amber-300 dark:bg-white/10 dark:hover:bg-white/20 text-amber-900 dark:text-amber-200"
              }`}
              title={isExpanded ? "Collapse PO Numbers & Expiry Dates" : "Click to view PO Numbers with Expiry Dates & Push SKU Alerts"}
            >
              <span className={`transform transition-transform duration-200 ${isExpanded ? "rotate-90" : ""}`}>
                ▶
              </span>
            </button>

            <div
              onClick={onToggle}
              className="flex items-center gap-2 flex-wrap cursor-pointer group-hover:text-amber-800 dark:group-hover:text-amber-200 transition"
              title="Click date to view PO numbers and expiry dates"
            >
              <span className="text-xs">📅</span>
              <span className="font-black text-slate-900 dark:text-white text-xs hover:underline">
                {day.dayName}
              </span>
              <span className={`px-2 py-0.2 rounded-md text-[10px] tracking-wide ${getDayOfWeekBadge(day.dayOfWeek)}`}>
                {day.dayOfWeek}
              </span>
              <span className="text-[10px] text-slate-400 font-normal">
                ({day.dateFormatted})
              </span>

              {/* PO Count Badge */}
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-black border transition ${
                  isExpanded
                    ? "bg-amber-500 text-white border-amber-600 shadow-xs"
                    : "bg-amber-500/10 hover:bg-amber-500/20 text-amber-800 dark:text-amber-300 border-amber-500/30"
                }`}
              >
                📦 {day.posCount} {day.posCount === 1 ? "PO" : "POs"}
              </span>

              {/* Expiry / Push SKU indicator on Date row */}
              {day.hasExpiringSoonPo && (
                <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 animate-pulse">
                  ⚠️ Push SKU (Expiring Soon)
                </span>
              )}
            </div>
          </div>
        </td>

        <td className="py-2 px-3 text-right">
          <div className="font-semibold text-slate-800 dark:text-slate-200">{L(day.poQty)}</div>
          {day.unitsPerBox ? (
            <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold whitespace-nowrap">
              📦 {formatBoxQty(day.poQty, day.unitsPerBox)}
            </div>
          ) : null}
          {metricUnit === "both" && (
            <div className="text-[9px] text-slate-400">₹{L(day.poVal / 100000, 2)}L</div>
          )}
        </td>

        <td className="py-2 px-3 text-right">
          <div className="font-semibold text-emerald-600 dark:text-emerald-400">{L(day.grnQty)}</div>
          {day.unitsPerBox ? (
            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold whitespace-nowrap">
              📦 {formatBoxQty(day.grnQty, day.unitsPerBox)}
            </div>
          ) : null}
          {metricUnit === "both" && (
            <div className="text-[9px] text-slate-400">₹{L(day.grnVal / 100000, 2)}L</div>
          )}
        </td>

        <td className="py-2 px-3 text-right">
          {day.gapQty > 0 ? (
            <div>
              <span className="px-1.5 py-0.2 rounded font-bold text-rose-600 dark:text-rose-400 bg-rose-500/10 inline-block">
                -{L(day.gapQty)}
              </span>
              {day.unitsPerBox ? (
                <div className="text-[9px] text-rose-500 dark:text-rose-400 font-semibold mt-0.5 whitespace-nowrap">
                  📦 {formatBoxQty(day.gapQty, day.unitsPerBox)}
                </div>
              ) : null}
            </div>
          ) : (
            <span className="text-emerald-600 font-bold">✓ 0</span>
          )}
        </td>

        <td className="py-2 px-3 text-right">
          <FrVisualCell fr={day.frPct} />
        </td>

        {(metricUnit === "val" || metricUnit === "both") && (
          <>
            <td className="py-2 px-3 text-right text-slate-500">
              ₹{L(day.poVal / 100000, 2)}L
            </td>
            <td className="py-2 px-3 text-right text-slate-500">
              ₹{L(day.grnVal / 100000, 2)}L
            </td>
          </>
        )}

        <td className="py-2 px-4 text-center">
          {day.gapQty === 0 ? (
            <span className="px-1.5 py-0.2 rounded text-[9px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-500/10">
              100% Fulfilled
            </span>
          ) : (
            <span className="px-1.5 py-0.2 rounded text-[9px] font-bold text-rose-700 dark:text-rose-300 bg-rose-500/10">
              Shortage Alert
            </span>
          )}
        </td>
      </tr>

      {/* Sub-POs under Day */}
      {isExpanded &&
        day.pos &&
        day.pos.map((po, pIdx) => {
          const isLastPo = pIdx === day.pos.length - 1;

          return (
            <PoSubRowBlock
              key={`${po.poId}_${po.poNumber}_${pIdx}`}
              po={po}
              isGreatGrandparentLast={isGrandparentLast}
              isGrandparentLast={isParentLast}
              isParentLast={isLast}
              isLast={isLastPo}
              metricUnit={metricUnit}
            />
          );
        })}

      {isExpanded && (!day.pos || day.pos.length === 0) && (
        <tr className="bg-amber-50/10 dark:bg-amber-950/5 text-[11px]">
          <td
            colSpan={metricUnit === "both" ? 8 : metricUnit === "val" ? 7 : 6}
            className="py-2.5 px-4 pl-28 text-slate-400 italic text-[10px]"
          >
            No individual PO breakdown available for this date.
          </td>
        </tr>
      )}
    </>
  );
}

function PoSubRowBlock({
  po,
  isGreatGrandparentLast,
  isGrandparentLast,
  isParentLast,
  isLast,
  metricUnit,
}: {
  po: PoDrillRecord;
  isGreatGrandparentLast: boolean;
  isGrandparentLast: boolean;
  isParentLast: boolean;
  isLast: boolean;
  metricUnit: "qty" | "val" | "both";
}) {
  return (
    <tr className="bg-amber-50/30 dark:bg-[#000d38]/60 hover:bg-amber-100/40 dark:hover:bg-amber-950/20 transition text-[11px] border-b border-slate-100 dark:border-white/5">
      <td className="py-2.5 px-4 sticky left-0 z-10 bg-inherit shadow-xs">
        <div className="flex items-start pl-22 sm:pl-28">
          <span className="font-mono text-amber-500/50 mr-2 text-xs select-none pt-0.5">
            {isGreatGrandparentLast ? " " : "│"} &nbsp; {isGrandparentLast ? " " : "│"} &nbsp; {isParentLast ? " " : "│"} &nbsp; {isLast ? "└──" : "├──"}
          </span>

          <div className="flex flex-col gap-1 min-w-0">
            {/* Top row: PO Number, Trade platform, Status */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs">📦</span>
              <span className="font-mono font-black text-xs text-slate-900 dark:text-white bg-slate-100 dark:bg-white/10 px-2 py-0.5 rounded border border-slate-300 dark:border-white/20 select-all cursor-text tracking-wide shadow-2xs">
                {po.poNumber}
              </span>

              {po.trade && (
                <span
                  className={`px-1.5 py-0.2 rounded text-[9px] font-black ${
                    /swiggy/i.test(po.trade)
                      ? "bg-orange-500/15 text-orange-700 dark:text-orange-300 border border-orange-500/30"
                      : "bg-purple-500/15 text-purple-700 dark:text-purple-300 border border-purple-500/30"
                  }`}
                >
                  {po.trade}
                </span>
              )}

              {po.status && (
                <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-slate-200/80 dark:bg-white/10 text-slate-700 dark:text-slate-300">
                  {po.status}
                </span>
              )}
            </div>

            {/* Bottom row: Expiry Date + Urgency Badge + Action */}
            <div className="flex items-center gap-2 flex-wrap text-[10px] pl-4">
              <div className="flex items-center gap-1">
                <span className="text-slate-400 font-semibold">🗓️ Expiry:</span>
                {po.expiryYmd > 0 ? (
                  <span className="font-mono font-black text-slate-900 dark:text-slate-100 bg-amber-100/70 dark:bg-amber-950/40 px-1.5 py-0.2 rounded border border-amber-300/80 dark:border-amber-700/60">
                    {po.expiryFormatted}
                  </span>
                ) : (
                  <span className="text-slate-400 italic">No Expiry Date</span>
                )}
              </div>

              {/* Urgency Badge */}
              {po.urgencyLevel === "expired" && (
                <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/40">
                  🛑 {po.urgencyLabel}
                </span>
              )}
              {po.urgencyLevel === "today" && (
                <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-rose-600 text-white shadow-xs animate-pulse">
                  ⚠️ {po.urgencyLabel}
                </span>
              )}
              {po.urgencyLevel === "d1" && (
                <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-amber-500/25 text-amber-800 dark:text-amber-200 border border-amber-500/40 animate-pulse">
                  ⚡ {po.urgencyLabel}
                </span>
              )}
              {po.urgencyLevel === "d2" && (
                <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
                  ⏱️ {po.urgencyLabel}
                </span>
              )}
              {po.urgencyLevel === "soon" && (
                <span className="px-1.5 py-0.2 rounded text-[9px] font-medium bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-400 border border-amber-300/40">
                  ⏳ {po.urgencyLabel}
                </span>
              )}
              {po.urgencyLevel === "safe" && (
                <span className="px-1.5 py-0.2 rounded text-[9px] font-medium bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20">
                  🟢 {po.urgencyLabel}
                </span>
              )}

              {/* Push SKU Action Callout */}
              {po.gapQty > 0 && po.actionGuidance && (
                <span className="px-2 py-0.2 rounded-full text-[9px] font-black bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/30 tracking-tight">
                  {po.actionGuidance}
                </span>
              )}
            </div>
          </div>
        </div>
      </td>

      <td className="py-2.5 px-3 text-right">
        <div className="font-semibold text-slate-800 dark:text-slate-200 text-xs">{L(po.poQty)}</div>
        {po.unitsPerBox ? (
          <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold whitespace-nowrap">
            📦 {formatBoxQty(po.poQty, po.unitsPerBox)}
          </div>
        ) : null}
        {metricUnit === "both" && (
          <div className="text-[9px] text-slate-400">₹{L(po.poVal / 100000, 2)}L</div>
        )}
      </td>

      <td className="py-2.5 px-3 text-right">
        <div className="font-semibold text-emerald-600 dark:text-emerald-400 text-xs">{L(po.grnQty)}</div>
        {po.unitsPerBox ? (
          <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold whitespace-nowrap">
            📦 {formatBoxQty(po.grnQty, po.unitsPerBox)}
          </div>
        ) : null}
        {metricUnit === "both" && (
          <div className="text-[9px] text-slate-400">₹{L(po.grnVal / 100000, 2)}L</div>
        )}
      </td>

      <td className="py-2.5 px-3 text-right">
        {po.gapQty > 0 ? (
          <div>
            <span className="px-1.5 py-0.2 rounded font-black text-rose-600 dark:text-rose-400 bg-rose-500/15 border border-rose-500/30 text-xs inline-block">
              -{L(po.gapQty)}
            </span>
            {po.unitsPerBox ? (
              <div className="text-[9px] text-rose-500 dark:text-rose-400 font-semibold mt-0.5 whitespace-nowrap">
                📦 {formatBoxQty(po.gapQty, po.unitsPerBox)}
              </div>
            ) : null}
          </div>
        ) : (
          <span className="text-emerald-600 text-xs font-bold">✓ 0</span>
        )}
      </td>

      <td className="py-2.5 px-3 text-right">
        <FrVisualCell fr={po.frPct} />
      </td>

      {(metricUnit === "val" || metricUnit === "both") && (
        <>
          <td className="py-2.5 px-3 text-right text-xs font-medium text-slate-500">
            ₹{L(po.poVal / 100000, 2)}L
          </td>
          <td className="py-2.5 px-3 text-right text-xs font-medium text-slate-500">
            ₹{L(po.grnVal / 100000, 2)}L
          </td>
        </>
      )}

      <td className="py-2.5 px-4 text-center">
        {po.gapQty === 0 ? (
          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/20">
            ✓ GRN Done
          </span>
        ) : po.urgencyLevel === "today" || po.urgencyLevel === "d1" || po.urgencyLevel === "expired" ? (
          <span className="px-2 py-0.5 rounded-full text-[9px] font-black text-rose-700 dark:text-rose-200 bg-rose-500/20 border border-rose-500/40 animate-pulse shadow-2xs">
            🚨 Push SKU Now!
          </span>
        ) : (
          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold text-amber-700 dark:text-amber-300 bg-amber-500/15 border border-amber-500/30">
            ⚡ Push Ordered SKU
          </span>
        )}
      </td>
    </tr>
  );
}

/* ============================================================
   2. CityRootRowBlock (City ➔ SKU ➔ Month ➔ Day)
   ============================================================ */

function CityRootRowBlock({
  city,
  isExpanded,
  onToggle,
  expandedNodes,
  onToggleSubNode,
  metricUnit,
  onSelectSkuPopup,
  sortBy,
}: {
  city: CityDrillRecord & { skus: SkuDrillRecord[] };
  isExpanded: boolean;
  onToggle: () => void;
  expandedNodes: Set<string>;
  onToggleSubNode: (key: string) => void;
  metricUnit: "qty" | "val" | "both";
  onSelectSkuPopup?: (sku: { icon: string | null; name: string; stats: SkuStat[] }) => void;
  sortBy?: SortByType;
}) {
  return (
    <>
      <tr
        className={`group transition border-l-4 ${
          isExpanded
            ? "border-sky-600 bg-sky-50/50 dark:bg-sky-950/20"
            : "border-transparent hover:bg-slate-50/80 dark:hover:bg-white/5"
        }`}
      >
        <td className="py-3 px-4 sticky left-0 z-10 bg-white dark:bg-[#000d38] group-hover:bg-sky-50/40 dark:group-hover:bg-sky-950/30 shadow-xs">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onToggle}
              className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black transition cursor-pointer shrink-0 ${
                isExpanded
                  ? "bg-sky-600 text-white shadow-xs"
                  : "bg-slate-100 hover:bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300"
              }`}
              title={isExpanded ? "Collapse SKUs" : "Drill Down into SKUs in this city"}
            >
              <span className={`transform transition-transform duration-200 ${isExpanded ? "rotate-90" : ""}`}>
                ▶
              </span>
            </button>

            <div className="min-w-0">
              <div
                onClick={onToggle}
                className="font-extrabold text-slate-900 dark:text-white text-xs flex items-center gap-1.5 hover:text-sky-600 cursor-pointer"
              >
                <span>🏙️</span>
                <span>{city.cityDisplay}</span>
                <span className="text-[10px] font-normal text-slate-400">({city.depo})</span>
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">
                {city.skus.length} Active SKUs Ordered
              </div>
            </div>
          </div>
        </td>

        <td className="py-3 px-3 text-right font-black text-xs">{L(city.poQty)}</td>
        <td className="py-3 px-3 text-right font-black text-emerald-600 text-xs">{L(city.grnQty)}</td>
        <td className="py-3 px-3 text-right">
          {city.gapQty > 0 ? (
            <span className="px-2 py-0.5 rounded font-black text-rose-600 bg-rose-500/10 text-xs">
              -{L(city.gapQty)}
            </span>
          ) : (
            <span className="text-emerald-600 text-xs font-bold">✓ 0</span>
          )}
        </td>
        <td className="py-3 px-3 text-right">
          <FrVisualCell fr={city.frPct} />
        </td>

        {(metricUnit === "val" || metricUnit === "both") && (
          <>
            <td className="py-3 px-3 text-right font-bold text-slate-700 dark:text-slate-300">
              ₹{L(city.poVal / 100000, 2)}L
            </td>
            <td className="py-3 px-3 text-right font-bold text-slate-700 dark:text-slate-300">
              ₹{L(city.grnVal / 100000, 2)}L
            </td>
          </>
        )}

        <td className="py-3 px-4 text-center">
          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-sky-500/10 text-sky-700 dark:text-sky-300">
            City Hub
          </span>
        </td>
      </tr>

      {/* Sub SKUs under City */}
      {isExpanded &&
        (sortBy ? [...city.skus].sort((a, b) => compareDrillItems(a, b, sortBy)) : city.skus).map((sku, sIdx) => {
          const isLastSku = sIdx === city.skus.length - 1;
          const skuNodeKey = `${city.cityName}___${sku.skuName}`;
          const isSkuNodeExpanded = expandedNodes.has(skuNodeKey);
          const cityRec = sku.cities[0];

          return (
            <CitySkuSubRowBlock
              key={sku.skuName}
              parentCityName={city.cityName}
              sku={sku}
              cityRec={cityRec}
              isLast={isLastSku}
              isExpanded={isSkuNodeExpanded}
              onToggle={() => onToggleSubNode(skuNodeKey)}
              expandedNodes={expandedNodes}
              onToggleSubNode={onToggleSubNode}
              metricUnit={metricUnit}
              onSelectSkuPopup={onSelectSkuPopup}
            />
          );
        })}
    </>
  );
}

function CitySkuSubRowBlock({
  parentCityName,
  sku,
  cityRec,
  isLast,
  isExpanded,
  onToggle,
  expandedNodes,
  onToggleSubNode,
  metricUnit,
  onSelectSkuPopup,
}: {
  parentCityName: string;
  sku: SkuDrillRecord;
  cityRec?: CityDrillRecord;
  isLast: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  expandedNodes: Set<string>;
  onToggleSubNode: (key: string) => void;
  metricUnit: "qty" | "val" | "both";
  onSelectSkuPopup?: (sku: { icon: string | null; name: string; stats: SkuStat[] }) => void;
}) {
  return (
    <>
      <tr className="bg-slate-50/50 dark:bg-white/[0.02] hover:bg-slate-100/50 transition">
        <td className="py-2.5 px-4 sticky left-0 z-10 bg-inherit shadow-xs">
          <div className="flex items-center pl-6 sm:pl-8">
            <span className="font-mono text-sky-400 mr-2 text-sm select-none">
              {isLast ? "└──" : "├──"}
            </span>

            <button
              type="button"
              onClick={onToggle}
              className={`w-6 h-6 rounded-md flex items-center justify-center text-[10px] font-black transition cursor-pointer mr-2 shrink-0 ${
                isExpanded
                  ? "bg-indigo-600 text-white shadow-xs"
                  : "bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300"
              }`}
              title={isExpanded ? "Collapse Months" : "Drill Down into Month & Days"}
            >
              <span className={`transform transition-transform duration-200 ${isExpanded ? "rotate-90" : ""}`}>
                ▶
              </span>
            </button>

            <button
              type="button"
              onClick={() =>
                onSelectSkuPopup?.({
                  icon: sku.icon,
                  name: sku.canonicalName,
                  stats: [
                    { label: "MMD Code", value: sku.mmdCode },
                    { label: "Category", value: sku.category },
                    ...(sku.unitsPerBox
                      ? [
                          { label: "Units Per Box", value: `${sku.unitsPerBox} units/box` },
                          { label: "City Demand (Boxes)", value: `📦 ${formatBoxQty(sku.poQty, sku.unitsPerBox)}` },
                          { label: "City Supply (Boxes)", value: `📦 ${formatBoxQty(sku.grnQty, sku.unitsPerBox)}` },
                          ...(sku.gapQty > 0
                            ? [{ label: "Gap in Boxes", value: `📦 ${formatBoxQty(sku.gapQty, sku.unitsPerBox)}` }]
                            : []),
                        ]
                      : []),
                    { label: "City Demand", value: `${L(sku.poQty)} units` },
                    { label: "City Supply", value: `${L(sku.grnQty)} units` },
                    { label: "City Fill Rate", value: `${sku.frPct}%` },
                  ],
                })
              }
              className="w-7 h-7 rounded-lg bg-white border border-slate-200 shadow-xs flex items-center justify-center shrink-0 overflow-hidden mr-2 cursor-pointer"
            >
              {sku.icon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={sku.icon} alt="" className="max-w-full max-h-full object-contain" />
              ) : (
                <span className="text-xs">🥛</span>
              )}
            </button>

            <div className="min-w-0">
              <div
                onClick={onToggle}
                className="font-bold text-slate-900 dark:text-white text-xs truncate max-w-[260px] hover:text-indigo-600 cursor-pointer"
              >
                {sku.canonicalName}
              </div>
              <div className="text-[9px] text-slate-400 font-bold flex items-center gap-1.5 flex-wrap">
                <span>{sku.mmdCode} · {sku.category}</span>
                {sku.unitsPerBox ? (
                  <span className="text-[9px] font-bold text-amber-700 dark:text-amber-300 bg-amber-500/15 border border-amber-500/30 px-1 py-0.2 rounded inline-flex items-center gap-0.5">
                    📦 {sku.unitsPerBox}/bx
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        </td>

        <td className="py-2 px-3 text-right">
          <div className="font-bold text-xs">{L(sku.poQty)}</div>
          {sku.unitsPerBox ? (
            <div className="text-[10px] text-indigo-600 dark:text-indigo-400 font-semibold whitespace-nowrap">
              📦 {formatBoxQty(sku.poQty, sku.unitsPerBox)}
            </div>
          ) : null}
        </td>
        <td className="py-2 px-3 text-right">
          <div className="font-bold text-emerald-600 text-xs">{L(sku.grnQty)}</div>
          {sku.unitsPerBox ? (
            <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold whitespace-nowrap">
              📦 {formatBoxQty(sku.grnQty, sku.unitsPerBox)}
            </div>
          ) : null}
        </td>
        <td className="py-2 px-3 text-right">
          {sku.gapQty > 0 ? (
            <div>
              <span className="px-1.5 py-0.2 rounded font-bold text-rose-600 bg-rose-500/10 text-xs inline-block">
                -{L(sku.gapQty)}
              </span>
              {sku.unitsPerBox ? (
                <div className="text-[9px] text-rose-500 dark:text-rose-400 font-semibold mt-0.5 whitespace-nowrap">
                  📦 {formatBoxQty(sku.gapQty, sku.unitsPerBox)}
                </div>
              ) : null}
            </div>
          ) : (
            <span className="text-emerald-600 text-xs font-bold">✓ 0</span>
          )}
        </td>
        <td className="py-2 px-3 text-right">
          <FrVisualCell fr={sku.frPct} />
        </td>

        {(metricUnit === "val" || metricUnit === "both") && (
          <>
            <td className="py-2 px-3 text-right text-xs font-medium text-slate-500">
              ₹{L(sku.poVal / 100000, 2)}L
            </td>
            <td className="py-2 px-3 text-right text-xs font-medium text-slate-500">
              ₹{L(sku.grnVal / 100000, 2)}L
            </td>
          </>
        )}

        <td className="py-2 px-4 text-center">
          <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300">
            SKU in City
          </span>
        </td>
      </tr>

      {/* Sub Months under SKU in City */}
      {isExpanded &&
        cityRec &&
        cityRec.months.map((month, mIdx) => {
          const isLastMonth = mIdx === cityRec.months.length - 1;
          const monthNodeKey = `${parentCityName}___${sku.skuName}___${month.monthKey}`;
          const isMonthExpanded = expandedNodes.has(monthNodeKey);

          return (
            <MonthSubRowBlock
              key={month.monthKey}
              month={month}
              monthNodeKey={monthNodeKey}
              expandedNodes={expandedNodes}
              onToggleSubNode={onToggleSubNode}
              isParentLast={isLast}
              isLast={isLastMonth}
              isExpanded={isMonthExpanded}
              onToggle={() => onToggleSubNode(monthNodeKey)}
              metricUnit={metricUnit}
            />
          );
        })}
    </>
  );
}

/* ============================================================
   3. CategoryRootRowBlock (Category ➔ SKU ➔ City ➔ Day)
   ============================================================ */

function CategoryRootRowBlock({
  category,
  isExpanded,
  onToggle,
  expandedNodes,
  onToggleSubNode,
  metricUnit,
  onSelectSkuPopup,
  sortBy,
}: {
  category: CategoryDrillRecord;
  isExpanded: boolean;
  onToggle: () => void;
  expandedNodes: Set<string>;
  onToggleSubNode: (key: string) => void;
  metricUnit: "qty" | "val" | "both";
  onSelectSkuPopup?: (sku: { icon: string | null; name: string; stats: SkuStat[] }) => void;
  sortBy?: SortByType;
}) {
  return (
    <>
      <tr
        className={`group transition border-l-4 ${
          isExpanded
            ? "border-amber-500 bg-amber-50/50 dark:bg-amber-950/20"
            : "border-transparent hover:bg-slate-50/80 dark:hover:bg-white/5"
        }`}
      >
        <td className="py-3 px-4 sticky left-0 z-10 bg-white dark:bg-[#000d38] group-hover:bg-amber-50/40 dark:group-hover:bg-amber-950/30 shadow-xs">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onToggle}
              className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black transition cursor-pointer shrink-0 ${
                isExpanded
                  ? "bg-amber-500 text-white shadow-xs"
                  : "bg-slate-100 hover:bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300"
              }`}
              title={isExpanded ? "Collapse SKUs" : "Drill Down into SKUs in this Category"}
            >
              <span className={`transform transition-transform duration-200 ${isExpanded ? "rotate-90" : ""}`}>
                ▶
              </span>
            </button>

            <div className="min-w-0">
              <div
                onClick={onToggle}
                className="font-extrabold text-slate-900 dark:text-white text-xs flex items-center gap-1.5 hover:text-amber-600 cursor-pointer"
              >
                <span>📦</span>
                <span>{category.categoryName}</span>
                <span className="text-[10px] font-bold text-amber-600 bg-amber-500/10 px-1.5 py-0.2 rounded">
                  {category.skuCount} SKUs ({category.nonGrowingCount} Non-Growing)
                </span>
              </div>
            </div>
          </div>
        </td>

        <td className="py-3 px-3 text-right font-black text-xs">{L(category.poQty)}</td>
        <td className="py-3 px-3 text-right font-black text-emerald-600 text-xs">{L(category.grnQty)}</td>
        <td className="py-3 px-3 text-right">
          {category.gapQty > 0 ? (
            <span className="px-2 py-0.5 rounded font-black text-rose-600 bg-rose-500/10 text-xs">
              -{L(category.gapQty)}
            </span>
          ) : (
            <span className="text-emerald-600 text-xs font-bold">✓ 0</span>
          )}
        </td>
        <td className="py-3 px-3 text-right">
          <FrVisualCell fr={category.frPct} />
        </td>

        {(metricUnit === "val" || metricUnit === "both") && (
          <>
            <td className="py-3 px-3 text-right font-bold text-slate-700 dark:text-slate-300">
              ₹{L(category.poVal / 100000, 2)}L
            </td>
            <td className="py-3 px-3 text-right font-bold text-slate-700 dark:text-slate-300">
              ₹{L(category.grnVal / 100000, 2)}L
            </td>
          </>
        )}

        <td className="py-3 px-4 text-center">
          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/10 text-amber-700 dark:text-amber-300">
            Category Rollup
          </span>
        </td>
      </tr>

      {/* Sub SKUs under Category */}
      {isExpanded &&
        (sortBy ? [...category.skus].sort((a, b) => compareDrillItems(a, b, sortBy)) : category.skus).map((sku) => {
          const skuKey = `${category.categoryName}___${sku.skuName}`;
          const isSkuExpanded = expandedNodes.has(skuKey);

          return (
            <SkuRowBlock
              key={sku.skuName}
              sku={sku}
              isExpanded={isSkuExpanded}
              onToggle={() => onToggleSubNode(skuKey)}
              expandedNodes={expandedNodes}
              onToggleSubNode={onToggleSubNode}
              metricUnit={metricUnit}
              onSelectSkuPopup={onSelectSkuPopup}
              sortBy={sortBy}
            />
          );
        })}
    </>
  );
}

/* ============================================================
   4. NearCityRootRowBlock (Source City ➔ Peer City ➔ Missing SKU)
   ============================================================ */

function NearCityRootRowBlock({
  source,
  isExpanded,
  onToggle,
  expandedNodes,
  onToggleSubNode,
  metricUnit,
  onSelectSkuPopup,
}: {
  source: NearCitySourceRecord;
  isExpanded: boolean;
  onToggle: () => void;
  expandedNodes: Set<string>;
  onToggleSubNode: (key: string) => void;
  metricUnit: "qty" | "val" | "both";
  onSelectSkuPopup?: (sku: { icon: string | null; name: string; stats: SkuStat[] }) => void;
}) {
  return (
    <>
      <tr
        className={`group transition border-l-4 ${
          isExpanded
            ? "border-orange-500 bg-orange-50/50 dark:bg-orange-950/20"
            : "border-transparent hover:bg-slate-50/80 dark:hover:bg-white/5"
        }`}
      >
        <td className="py-3 px-4 sticky left-0 z-10 bg-white dark:bg-[#000d38] group-hover:bg-orange-50/40 dark:group-hover:bg-orange-950/30 shadow-xs">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onToggle}
              className={`w-7 h-7 rounded-lg flex items-center justify-center text-xs font-black transition cursor-pointer shrink-0 ${
                isExpanded
                  ? "bg-orange-500 text-white shadow-xs"
                  : "bg-slate-100 hover:bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-300"
              }`}
              title={isExpanded ? "Collapse Peers" : "Drill Down into Adjacent Peer Cities"}
            >
              <span className={`transform transition-transform duration-200 ${isExpanded ? "rotate-90" : ""}`}>
                ▶
              </span>
            </button>

            <div className="min-w-0">
              <div
                onClick={onToggle}
                className="font-extrabold text-slate-900 dark:text-white text-xs flex items-center gap-1.5 hover:text-orange-600 cursor-pointer"
              >
                <span>🗺️</span>
                <span>Source City: {source.sourceCityDisplay}</span>
                <span className="text-[10px] font-bold text-orange-600 bg-orange-500/10 px-1.5 py-0.2 rounded">
                  {source.peers.length} Adjacent Peers ({source.totalMissingSkusCount} Missing Gaps)
                </span>
              </div>
            </div>
          </div>
        </td>

        <td className="py-3 px-3 text-right font-black text-xs">
          {source.totalMissingSkusCount} SKUs Missing
        </td>
        <td className="py-3 px-3 text-right font-black text-slate-400 text-xs">Unlisted</td>
        <td className="py-3 px-3 text-right font-black text-rose-600 text-xs">Opportunity Gap</td>
        <td className="py-3 px-3 text-right">
          <span className="px-2 py-0.5 rounded-full text-xs font-black bg-orange-500/10 text-orange-700">
            White Space
          </span>
        </td>

        {(metricUnit === "val" || metricUnit === "both") && (
          <>
            <td className="py-3 px-3 text-right font-bold text-emerald-600">
              +₹{L(source.totalOpportunityVal / 100000, 2)}L
            </td>
            <td className="py-3 px-3 text-right font-bold text-slate-400">-</td>
          </>
        )}

        <td className="py-3 px-4 text-center">
          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-orange-500/10 text-orange-700">
            Source Hub
          </span>
        </td>
      </tr>

      {/* Peer Cities */}
      {isExpanded &&
        source.peers.map((peer, pIdx) => {
          const isLastPeer = pIdx === source.peers.length - 1;
          const peerKey = `${source.sourceCityName}___${peer.peerCityName}`;
          const isPeerExpanded = expandedNodes.has(peerKey);

          return (
            <NearCityPeerSubBlock
              key={peer.peerCityName}
              sourceCityName={source.sourceCityName}
              peer={peer}
              isLast={isLastPeer}
              isExpanded={isPeerExpanded}
              onToggle={() => onToggleSubNode(peerKey)}
              expandedNodes={expandedNodes}
              onToggleSubNode={onToggleSubNode}
              metricUnit={metricUnit}
              onSelectSkuPopup={onSelectSkuPopup}
            />
          );
        })}
    </>
  );
}

function NearCityPeerSubBlock({
  sourceCityName,
  peer,
  isLast,
  isExpanded,
  onToggle,
  expandedNodes,
  onToggleSubNode,
  metricUnit,
  onSelectSkuPopup,
}: {
  sourceCityName: string;
  peer: NearCityPeerRecord;
  isLast: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  expandedNodes: Set<string>;
  onToggleSubNode: (key: string) => void;
  metricUnit: "qty" | "val" | "both";
  onSelectSkuPopup?: (sku: { icon: string | null; name: string; stats: SkuStat[] }) => void;
}) {
  return (
    <>
      <tr className="bg-orange-50/30 dark:bg-orange-950/10 hover:bg-orange-50/50 transition">
        <td className="py-2.5 px-4 sticky left-0 z-10 bg-inherit shadow-xs">
          <div className="flex items-center pl-6 sm:pl-8">
            <span className="font-mono text-orange-400 mr-2 text-sm select-none">
              {isLast ? "└──" : "├──"}
            </span>

            <button
              type="button"
              onClick={onToggle}
              className={`w-6 h-6 rounded-md flex items-center justify-center text-[10px] font-black transition cursor-pointer mr-2 shrink-0 ${
                isExpanded
                  ? "bg-orange-600 text-white shadow-xs"
                  : "bg-slate-200 dark:bg-white/10 text-slate-700 dark:text-slate-200"
              }`}
              title={isExpanded ? "Collapse Missing SKUs" : "Drill Down into Missing SKUs"}
            >
              <span className={`transform transition-transform duration-200 ${isExpanded ? "rotate-90" : ""}`}>
                ▶
              </span>
            </button>

            <div className="min-w-0">
              <div
                onClick={onToggle}
                className="font-black text-slate-800 dark:text-slate-100 text-xs flex items-center gap-1.5 hover:text-orange-600 cursor-pointer"
              >
                <span>🏙️</span>
                <span>Target Peer: {peer.peerCityDisplay}</span>
                <span className="text-[10px] font-bold text-rose-600 bg-rose-500/10 px-1.5 py-0.2 rounded">
                  {peer.missingSkusCount} Missing SKUs (0 Orders)
                </span>
              </div>
            </div>
          </div>
        </td>

        <td className="py-2.5 px-3 text-right font-bold text-xs">
          {peer.missingSkusCount} SKUs Missing
        </td>
        <td className="py-2.5 px-3 text-right font-bold text-slate-400 text-xs">0 Orders</td>
        <td className="py-2.5 px-3 text-right font-bold text-rose-600 text-xs">100% Gap</td>
        <td className="py-2.5 px-3 text-right">
          <FrVisualCell fr={0} />
        </td>

        {(metricUnit === "val" || metricUnit === "both") && (
          <>
            <td className="py-2.5 px-3 text-right font-black text-emerald-600">
              +₹{L(peer.estimatedPotentialVal / 100000, 2)}L
            </td>
            <td className="py-2.5 px-3 text-right font-medium text-slate-400">₹0L</td>
          </>
        )}

        <td className="py-2.5 px-4 text-center">
          <span className="px-2 py-0.5 rounded-full text-[9px] font-bold bg-orange-500/15 text-orange-700">
            Target Peer
          </span>
        </td>
      </tr>

      {/* Missing SKUs in Peer City */}
      {isExpanded &&
        peer.missingSkus.map((m, mIdx) => {
          const isLastMissing = mIdx === peer.missingSkus.length - 1;
          const missingKey = `${sourceCityName}___${peer.peerCityName}___${m.sku.skuName}`;
          const isMissingExpanded = expandedNodes.has(missingKey);

          return (
            <SkuRowBlock
              key={m.sku.skuName}
              sku={m.sku}
              isExpanded={isMissingExpanded}
              onToggle={() => onToggleSubNode(missingKey)}
              expandedNodes={expandedNodes}
              onToggleSubNode={onToggleSubNode}
              metricUnit={metricUnit}
              onSelectSkuPopup={onSelectSkuPopup}
            />
          );
        })}
    </>
  );
}
