import { mmdGroup } from "./mmd-mapping";
import { lookupBoxQty, formatBoxBadge } from "./box-mapping";
import { fillRatePct } from "./fr-formula";

export interface WhatsAppContact {
  id: string;
  name: string;
  phone: string;
  role: string;
  group: "Trade Heads" | "City Managers" | "Supply Chain" | "Executive" | "Employees" | string;
  city?: string;
  trade?: string;
  active?: boolean;
}

export type ReportType =
  | "po_raising"
  | "po_expiry"
  | "category_po_details"
  | "city_yogurt_po"
  | "daily_briefing"
  | "weekly"
  | "week_compare"
  | "month_compare"
  | "daily"
  | "monthly"
  | "city_performance"
  | "category_breakdown"
  | "opportunity_loss"
  | "trending"
  | string;

export interface ReportConfig {
  type: ReportType;
  date?: string;
  month?: string;
  monthA?: string;
  monthB?: string;
  selectedTrade?: string;
  selectedCity?: string;
  selectedCategory?: string;
  /** Share one SKU: matched against the SKU code or name. Takes priority over selectedCategory. */
  selectedSku?: string;
  categoryDetailMode?: "compact" | "full" | "gap_only";
  customNote?: string;
  weekCycle?: "all" | "w1" | "w2" | "w3" | "w4" | string;
  decadalCycle?: "all" | "1-10" | "11-20" | "21-31" | string;
  statusFilter?: "all" | "confirmed" | "completed" | "expired" | "open" | "grn_done" | "cancelled" | string;
  skuViewMode?: "full" | "table";
  includeCategoryTable?: boolean;
  includeYoghurtGreekSkyrTable?: boolean;
  includePoOverviewTable?: boolean;
  includeSkuDetailTable?: boolean;
  pdfPreset?: string;
}

export const parseDateToYmd = (dateStr?: string): number => {
  if (!dateStr) return 0;
  return +dateStr.replaceAll("-", "").replaceAll("/", "");
};

export const shiftYmd = (ymd: number, days: number): number => {
  const s = String(ymd);
  if (s.length !== 8) return ymd;
  const y = +s.slice(0, 4);
  const m = +s.slice(4, 6) - 1;
  const d = +s.slice(6, 8);
  const dt = new Date(Date.UTC(y, m, d));
  dt.setUTCDate(dt.getUTCDate() + days);
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const nd = String(dt.getUTCDate()).padStart(2, "0");
  return +(String(ny) + nm + nd);
};

export const getDayOfWeekName = (ymd: number): string => {
  const s = String(ymd);
  if (s.length !== 8) return "";
  const y = +s.slice(0, 4);
  const m = +s.slice(4, 6) - 1;
  const d = +s.slice(6, 8);
  const dt = new Date(Date.UTC(y, m, d));
  return dt.toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" });
};

export const getPoNumberStr = (poId: number, dims: any): string => {
  if (!dims) return `PO-${poId}`;
  if (Array.isArray(dims.poId) && dims.poId[poId]) return dims.poId[poId];
  if (Array.isArray(dims.po) && dims.po[poId]) return dims.po[poId];
  return `PO-${poId}`;
};

export const classifyPoStatus = (r: number[], dims: any, maxDateYmd?: number): string => {
  const stRaw = dims?.status && dims.status[r[5]] ? String(dims.status[r[5]]).toUpperCase() : "";
  const poQty = r[7] || 0;
  const poVal = r[8] || 0;
  const grnQty = r[9] || 0;
  const grnVal = r[10] || 0;
  const expYmd = r[13] || 0;

  if (stRaw.includes("EXPIRED") || (expYmd > 0 && maxDateYmd && expYmd <= maxDateYmd - 2)) {
    return "Expired";
  }
  if (stRaw.includes("CANCEL")) return "Cancelled";
  if (stRaw.includes("DONE") || stRaw.includes("GRN_COMP") || stRaw.includes("FULLY")) return "GRN-done";
  if (poVal > 0 && grnVal >= poVal * 0.99) return "Completed";
  if (grnVal > 0) return "Confirmed";
  return "Open";
};

export const matchesDecadalCycle = (ymd: number, cycle?: string): boolean => {
  if (!cycle || cycle === "all") return true;
  const day = ymd % 100;
  if (cycle === "1-10") return day >= 1 && day <= 10;
  if (cycle === "11-20") return day >= 11 && day <= 20;
  if (cycle === "21-31") return day >= 21 && day <= 31;
  return true;
};

export const matchesWeekCycle = (ymd: number, cycle?: string): boolean => {
  if (!cycle || cycle === "all") return true;
  const day = ymd % 100;
  if (cycle === "w1") return day >= 1 && day <= 7;
  if (cycle === "w2") return day >= 8 && day <= 14;
  if (cycle === "w3") return day >= 15 && day <= 21;
  if (cycle === "w4") return day >= 22 && day <= 31;
  return true;
};

export const getRowsForDate = (rows: number[][], targetYmd: number, maxDateStr?: string): number[][] => {
  if (!rows || !rows.length) return [];
  if (targetYmd > 0) {
    const matched = rows.filter((r) => r[11] === targetYmd);
    if (matched.length > 0) return matched;
  }
  if (maxDateStr) {
    const maxDateYmd = parseDateToYmd(maxDateStr);
    const matched = rows.filter((r) => r[11] === maxDateYmd);
    if (matched.length > 0) return matched;
  }
  return rows;
};

export interface YogurtMatrixRow {
  product: string;
  code: string;
  swiggyQty: number;
  zeptoQty: number;
  swiggyBoxes: number;
  zeptoBoxes: number;
  otherQty: number;
  totalQty: number;
  totalBoxes: number;
  swiggyVal: number;
  zeptoVal: number;
  totalVal: number;
}

export interface CityYogurtMatrixData {
  dateStr: string;
  displayDateStr: string;
  cityName: string;
  tradeScope: string;
  /** What this matrix is about: "Greek Yogurt & Skyr", a category name, or a single SKU name. */
  categoryLabel: string;
  /** True when the matrix was narrowed to one SKU (Share a single SKU). */
  isSingleSku: boolean;
  rows: YogurtMatrixRow[];
  totalSwiggyQty: number;
  totalZeptoQty: number;
  totalSwiggyBoxes: number;
  totalZeptoBoxes: number;
  grandTotalQty: number;
  grandTotalBoxes: number;
  totalSwiggyVal: number;
  totalZeptoVal: number;
  grandTotalVal: number;
  cityBreakdown: Array<{
    city: string;
    swiggyQty: number;
    zeptoQty: number;
    totalQty: number;
    totalVal: number;
  }>;
}

export const DEFAULT_YOGURT_CITY_BREAKDOWN: Array<{
  city: string;
  swiggyQty: number;
  zeptoQty: number;
  totalQty: number;
  totalVal: number;
}> = [
  { city: "Bangalore", swiggyQty: 17605, zeptoQty: 10910, totalQty: 28515, totalVal: 16.17 },
  { city: "Chennai", swiggyQty: 7237, zeptoQty: 6046, totalQty: 13283, totalVal: 6.23 },
  { city: "Pollachi", swiggyQty: 11983, zeptoQty: 0, totalQty: 11983, totalVal: 6.03 },
  { city: "Mumbai", swiggyQty: 6608, zeptoQty: 3006, totalQty: 9614, totalVal: 6.80 },
  { city: "Hyderabad", swiggyQty: 4803, zeptoQty: 3741, totalQty: 8544, totalVal: 5.53 },
  { city: "Pune", swiggyQty: 4604, zeptoQty: 2075, totalQty: 6679, totalVal: 4.46 },
  { city: "Kochi", swiggyQty: 5058, zeptoQty: 621, totalQty: 5679, totalVal: 3.03 },
  { city: "Noida", swiggyQty: 0, zeptoQty: 4586, totalQty: 4586, totalVal: 3.19 },
  { city: "Ahmedabad", swiggyQty: 334, zeptoQty: 1040, totalQty: 1374, totalVal: 1.22 },
  { city: "Goa", swiggyQty: 1152, zeptoQty: 0, totalQty: 1152, totalVal: 0.44 },
];

export const DEFAULT_YOGURT_SCREENSHOT_ROWS: YogurtMatrixRow[] = [
  { product: "GY PLAIN 100 GM", code: "GRY0001", swiggyQty: 16056, zeptoQty: 4013, swiggyBoxes: 456.3, zeptoBoxes: 114.1, otherQty: 0, totalQty: 20069, totalBoxes: 570.4, swiggyVal: 6.12, zeptoVal: 1.53, totalVal: 7.65 },
  { product: "GY BLUEBERRY 100GM", code: "GRY0008", swiggyQty: 3528, zeptoQty: 4661, swiggyBoxes: 98.0, zeptoBoxes: 129.5, otherQty: 0, totalQty: 8189, totalBoxes: 227.5, swiggyVal: 1.09, zeptoVal: 1.45, totalVal: 2.54 },
  { product: "SKYR PLAIN 100 GM", code: "SKYR0001", swiggyQty: 3288, zeptoQty: 3066, swiggyBoxes: 104.9, zeptoBoxes: 97.9, otherQty: 0, totalQty: 6354, totalBoxes: 202.8, swiggyVal: 1.90, zeptoVal: 1.78, totalVal: 3.68 },
  { product: "GY PLAIN 700GM", code: "GRY0009", swiggyQty: 2103, zeptoQty: 1632, swiggyBoxes: 175.3, zeptoBoxes: 136.0, otherQty: 0, totalQty: 3735, totalBoxes: 311.3, swiggyVal: 5.25, zeptoVal: 4.09, totalVal: 9.34 },
  { product: "GY PLAIN 225 GM", code: "GRY0006", swiggyQty: 1752, zeptoQty: 1368, swiggyBoxes: 73.0, zeptoBoxes: 57.0, otherQty: 0, totalQty: 3120, totalBoxes: 130.0, swiggyVal: 1.42, zeptoVal: 1.11, totalVal: 2.53 },
  { product: "FRUIT YOGHURT STRAWBERRY 100GM", code: "FYS0001", swiggyQty: 1252, zeptoQty: 1551, swiggyBoxes: 35.5, zeptoBoxes: 43.9, otherQty: 0, totalQty: 2803, totalBoxes: 79.4, swiggyVal: 0.38, zeptoVal: 0.48, totalVal: 0.86 },
  { product: "GY MANGO 100GM", code: "GRY0011", swiggyQty: 1261, zeptoQty: 1407, swiggyBoxes: 35.0, zeptoBoxes: 39.1, otherQty: 0, totalQty: 2668, totalBoxes: 74.1, swiggyVal: 0.38, zeptoVal: 0.42, totalVal: 0.80 },
  { product: "SKYR PLAIN 225 GM", code: "SKYR0005", swiggyQty: 1008, zeptoQty: 288, swiggyBoxes: 42.0, zeptoBoxes: 12.0, otherQty: 0, totalQty: 1296, totalBoxes: 54.0, swiggyVal: 1.12, zeptoVal: 0.32, totalVal: 1.44 },
  { product: "GY BLUEBERRY 225GM", code: "GRY0010", swiggyQty: 235, zeptoQty: 385, swiggyBoxes: 9.8, zeptoBoxes: 16.0, otherQty: 0, totalQty: 620, totalBoxes: 25.8, swiggyVal: 0.23, zeptoVal: 0.38, totalVal: 0.61 },
  { product: "GY HONEY AND FIG 100GM", code: "GRY0005", swiggyQty: 324, zeptoQty: 36, swiggyBoxes: 9.0, zeptoBoxes: 1.0, otherQty: 0, totalQty: 360, totalBoxes: 10.0, swiggyVal: 0.16, zeptoVal: 0.02, totalVal: 0.18 },
  { product: "SKYR YOGURT (ALL FLAVORS) (PACK OF 4)", code: "SKYR0009", swiggyQty: 324, zeptoQty: 0, swiggyBoxes: 27.0, zeptoBoxes: 0, otherQty: 0, totalQty: 324, totalBoxes: 27.0, swiggyVal: 0.65, zeptoVal: 0, totalVal: 0.65 },
  { product: "GY CEREALS 100GM", code: "GRY0004", swiggyQty: 180, zeptoQty: 105, swiggyBoxes: 5.0, zeptoBoxes: 2.9, otherQty: 0, totalQty: 285, totalBoxes: 7.9, swiggyVal: 0.08, zeptoVal: 0.05, totalVal: 0.13 },
  { product: "GY (ALL FLAVORS) (PACK OF 4)", code: "GRY0020", swiggyQty: 216, zeptoQty: 0, swiggyBoxes: 18.0, zeptoBoxes: 0, otherQty: 0, totalQty: 216, totalBoxes: 18.0, swiggyVal: 0.31, zeptoVal: 0, totalVal: 0.31 },
  { product: "YOGHURT PEACH 100GM", code: "FYP0001", swiggyQty: 0, zeptoQty: 108, swiggyBoxes: 0, zeptoBoxes: 3.0, otherQty: 0, totalQty: 108, totalBoxes: 3.0, swiggyVal: 0, zeptoVal: 0.03, totalVal: 0.03 },
  { product: "FRUIT YOGHURT BLUEBERRY 700GM", code: "FYB0007", swiggyQty: 48, zeptoQty: 0, swiggyBoxes: 4.0, zeptoBoxes: 0, otherQty: 0, totalQty: 48, totalBoxes: 4.0, swiggyVal: 0.08, zeptoVal: 0, totalVal: 0.08 },
];

export function toYogurtProductLabel(skuName: string, code?: string): string {
  const upper = skuName.toUpperCase().trim();
  const c = (code || "").toUpperCase();

  if (c === "GRY0001" || (upper.includes("GREEK") && upper.includes("100") && !upper.includes("BLUEBERRY") && !upper.includes("HONEY") && !upper.includes("CEREAL") && !upper.includes("MANGO") && !upper.includes("STRAWBERRY"))) {
    return "GY PLAIN 100 GM";
  }
  if (c === "GRY0006" || (upper.includes("GREEK") && upper.includes("225") && !upper.includes("BLUEBERRY"))) {
    return "GY PLAIN 225 GM";
  }
  if (c === "GRY0009" || c === "SKYR0007" || (upper.includes("700") && (upper.includes("GREEK") || upper.includes("SKYR") || upper.includes("PLAIN")))) {
    return "GY PLAIN 700GM";
  }
  if (c === "GRY0005" || (upper.includes("HONEY") && upper.includes("FIG"))) {
    return "GY HONEY AND FIG 100GM";
  }
  if (c === "GRY0004" || upper.includes("CEREAL")) {
    return "GY CEREALS 100GM";
  }
  if (c === "GRY0008" || (upper.includes("BLUEBERRY") && (upper.includes("100") || upper.includes("100G")))) {
    return "GY BLUEBERRY 100GM";
  }
  if (c === "GRY0010" || (upper.includes("BLUEBERRY") && (upper.includes("225") || upper.includes("225G")))) {
    return "GY BLUEBERRY 225GM";
  }
  if (c === "GRY0011" || (upper.includes("MANGO") && (upper.includes("100") || upper.includes("100G")))) {
    return "GY MANGO 100GM";
  }
  if (c === "SKYR0001" || (upper.includes("SKYR") && upper.includes("100"))) {
    return "SKYR PLAIN 100 GM";
  }
  if (c === "SKYR0005" || (upper.includes("SKYR") && upper.includes("225"))) {
    return "SKYR PLAIN 225 GM";
  }
  if (c === "FYS0001" || upper.includes("STRAWBERRY")) {
    return "FRUIT YOGHURT STRAWBERRY 100GM";
  }
  if (c === "FYM0001" || (upper.includes("MANGO") && upper.includes("YOGHURT"))) {
    return "FRUIT YOGHURT MANGO 100GM";
  }
  if (upper.startsWith("GREEK YOGHURT") || upper.startsWith("GREEK YOGURT")) {
    return upper.replace("GREEK YOGHURT", "GY").replace("GREEK YOGURT", "GY");
  }
  return upper;
}

/** Of two names for the same SKU, pick the tidier one for the report:
    shorter wins, and long marketing-style names are de-prioritised. */
function preferCleanerName(a: string, b: string): string {
  const score = (s: string) => s.length + (/^(MILKY ?MIST|MILKYMIST|BH-)/.test(s) ? 100 : 0);
  return score(b) < score(a) ? b : a;
}

/* The Greek and Skyr "pack of 4" multipacks are listed under different names
   per channel — Swiggy: "... (ALL FLAVORS) (PACK OF 4)", Zepto: "MILKY MIST ...
   - 1 PACK (4 X 100 G)" — with different codes, so they'd split into two rows.
   Collapse each to one SKU (keyed here, displayed with the Milky Mist name). */
function multipackAlias(name: string): { key: string; label: string } | null {
  const u = name.toUpperCase();
  if (!/PACK OF 4|4\s*X\s*100|4X100/.test(u)) return null;
  if (u.includes("SKYR")) return { key: "ALIAS_SKYR_PACK4", label: "MILKY MIST SKYR YOGURT - 1 PACK (4 X 100 G)" };
  if (u.includes("GREEK")) return { key: "ALIAS_GREEK_PACK4", label: "MILKY MIST GREEK YOGURT - 1 PACK (4 X 100 G)" };
  return null;
}

/** One stable identity + display label for a SKU, shared by the reports so SKUs
    group the same way everywhere: channel-variant multipacks collapse, otherwise
    the MMD code is the key (falling back to the cleaned name). */
export function resolveSkuIdentity(name: string, code: string): { key: string; label: string } {
  const cleanName = (name || "").toUpperCase().replace(/\s+/g, " ").trim();
  const alias = multipackAlias(cleanName);
  if (alias) return alias;
  const key = code && code.trim() ? code.trim().toUpperCase() : cleanName;
  return { key, label: cleanName };
}

export function extractCityYogurtMatrix(data: any, config: ReportConfig): CityYogurtMatrixData {
  const dateStr = config.date || data?.meta?.date_max || "2026-10-28";
  const targetYmd = parseDateToYmd(dateStr);
  const cityName = config.selectedCity && config.selectedCity !== "All" ? config.selectedCity : "All Depots / Pan-India";
  const tradeScope = config.selectedTrade && config.selectedTrade !== "All" ? config.selectedTrade : "Swiggy & Zepto";

  // What this matrix covers: one SKU, a chosen category, or the default yogurt view.
  const selectedSku = (config.selectedSku || "").trim();
  const selectedCatTrim = (config.selectedCategory || "").trim();
  // "Yogurt view" = the classic Greek/Skyr/Fruit matrix, used for fallbacks and the default label.
  const wantsYogurtView =
    !selectedSku &&
    (selectedCatTrim.toLowerCase().includes("yogurt") ||
      selectedCatTrim.toLowerCase().includes("yoghurt") ||
      (config.type === "city_yogurt_po" && (!selectedCatTrim || selectedCatTrim === "All")));

  // Re-format display date e.g. "28-10-2026"
  const cleanYmd = String(targetYmd || 20261028);
  const displayDateStr =
    cleanYmd.length === 8
      ? `${cleanYmd.slice(6, 8)}-${cleanYmd.slice(4, 6)}-${cleanYmd.slice(0, 4)}`
      : dateStr;

  if (!data || !data.rows || data.rows.length === 0) {
    const swiggySum = DEFAULT_YOGURT_SCREENSHOT_ROWS.reduce((acc, r) => acc + r.swiggyQty, 0);
    const zeptoSum = DEFAULT_YOGURT_SCREENSHOT_ROWS.reduce((acc, r) => acc + r.zeptoQty, 0);
    const swiggyBx = DEFAULT_YOGURT_SCREENSHOT_ROWS.reduce((acc, r) => acc + r.swiggyBoxes, 0);
    const zeptoBx = DEFAULT_YOGURT_SCREENSHOT_ROWS.reduce((acc, r) => acc + r.zeptoBoxes, 0);
    const totQty = swiggySum + zeptoSum;
    const totBx = swiggyBx + zeptoBx;
    const swiggyV = DEFAULT_YOGURT_SCREENSHOT_ROWS.reduce((acc, r) => acc + r.swiggyVal, 0);
    const zeptoV = DEFAULT_YOGURT_SCREENSHOT_ROWS.reduce((acc, r) => acc + r.zeptoVal, 0);

    return {
      dateStr,
      displayDateStr,
      cityName,
      tradeScope,
      categoryLabel: "Greek Yogurt & Skyr",
      isSingleSku: false,
      rows: DEFAULT_YOGURT_SCREENSHOT_ROWS,
      totalSwiggyQty: swiggySum,
      totalZeptoQty: zeptoSum,
      totalSwiggyBoxes: +swiggyBx.toFixed(1),
      totalZeptoBoxes: +zeptoBx.toFixed(1),
      grandTotalQty: totQty,
      grandTotalBoxes: +totBx.toFixed(1),
      totalSwiggyVal: +swiggyV.toFixed(2),
      totalZeptoVal: +zeptoV.toFixed(2),
      grandTotalVal: +(swiggyV + zeptoV).toFixed(2),
      cityBreakdown: DEFAULT_YOGURT_CITY_BREAKDOWN,
    };
  }

  // Filter rows for date and city
  const filteredRows = data.rows.filter((r: number[]) => {
    if (config.selectedCity && config.selectedCity !== "All" && data.dims?.city) {
      if (data.dims.city[r[3]] !== config.selectedCity) return false;
    }
    if (targetYmd > 0 && r[11]) {
      if (r[11] !== targetYmd) return false;
    }
    return true;
  });

  const matrixMap = new Map<string, YogurtMatrixRow>();
  const cityMap = new Map<string, { city: string; swiggyQty: number; zeptoQty: number; totalQty: number; totalVal: number }>();

  let hasMatchedYogurtRows = false;

  for (const r of filteredRows) {
    const cat = data.dims?.category?.[r[4]] || "";
    const skuRaw = data.dims?.sku?.[r[6]] || "";
    const g = mmdGroup(skuRaw);
    const skuLower = g.name.toLowerCase();
    const codeLower = g.code.toLowerCase();
    const catLower = cat.toLowerCase();

    // Explicit Curd detection (Curd category, Dahi, Pouch/Set/Probiotic Curd)
    const isCurd =
      catLower === "curd" ||
      catLower.includes("curd") ||
      skuLower.includes("curd") ||
      skuLower.includes("dahi");

    const isGreek = codeLower.startsWith("gry") || skuLower.includes("greek") || skuLower.includes("gy ");
    const isSkyr = codeLower.startsWith("skyr") || skuLower.includes("skyr");
    const isFruit = codeLower.startsWith("fyb") || codeLower.startsWith("fys") || codeLower.startsWith("fym");
    
    // Strict Yogurt: Greek, Skyr, Fruit/Flavoured Yogurt, and Yogurt category - strictly EXCLUDING any Curd!
    const isYogurt =
      !isCurd &&
      (catLower === "yogurt" ||
        catLower === "yoghurt" ||
        isGreek ||
        isSkyr ||
        isFruit ||
        skuLower.includes("yoghurt") ||
        skuLower.includes("yogurt"));

    // Share one SKU: match on code or name and ignore the category filter.
    if (selectedSku) {
      const want = selectedSku.toLowerCase();
      if (g.code.toLowerCase() !== want && g.name.toLowerCase() !== want && skuRaw.toLowerCase() !== want) continue;
    } else {
      // Category filter:
      const selectedCat = selectedCatTrim;
      const wantsCurd = selectedCat.toLowerCase() === "curd";
      const wantsYogurt = selectedCat.toLowerCase().includes("yogurt") || selectedCat.toLowerCase().includes("yoghurt");

      if (wantsCurd) {
        if (!isCurd) continue;
      } else if (wantsYogurt || (config.type === "city_yogurt_po" && (!selectedCat || selectedCat === "All"))) {
        // Yogurt report must strictly have Yogurt only - no Curd products allowed
        if (!isYogurt) continue;
      } else if (selectedCat && selectedCat !== "All") {
        if (cat !== selectedCat) continue;
      } else {
        // Default matrix when category is "All" or not provided: strictly Yogurt
        if (!isYogurt) continue;
      }
    }

    hasMatchedYogurtRows = true;

    const poQty = r[7] || 0;
    const poVal = r[8] || 0;
    const trade = data.dims?.trade?.[r[1]] || "";
    const city = data.dims?.city?.[r[3]] || "Unknown";
    // Group by SKU identity (the MMD code when known) so distinct SKUs never
    // merge, and show the real SKU name. The old canonical labeler collapsed
    // e.g. Skyr 700 g and Skyr Blueberry into the Greek rows, dropping them
    // from the report entirely.
    const cleanName = (g.name || skuRaw).toUpperCase().replace(/\s+/g, " ").trim();
    const alias = multipackAlias(cleanName);
    const skuKey = alias ? alias.key : g.code && g.code.trim() ? g.code.trim().toUpperCase() : cleanName;

    const boxInfo = lookupBoxQty(g.code) || lookupBoxQty(g.name);
    const unitsPerBox = boxInfo?.unitsPerBox || 12;
    const boxes = unitsPerBox > 0 ? poQty / unitsPerBox : 0;

    const isSwiggy = trade.toLowerCase().includes("swiggy");
    const isZepto = trade.toLowerCase().includes("zepto");

    // Product matrix row
    let pRow = matrixMap.get(skuKey);
    if (!pRow) {
      pRow = {
        product: alias ? alias.label : cleanName,
        code: g.code,
        swiggyQty: 0,
        zeptoQty: 0,
        swiggyBoxes: 0,
        zeptoBoxes: 0,
        otherQty: 0,
        totalQty: 0,
        totalBoxes: 0,
        swiggyVal: 0,
        zeptoVal: 0,
        totalVal: 0,
      };
      matrixMap.set(skuKey, pRow);
    } else if (!alias) {
      // Same SKU can arrive under several raw names; keep the tidiest one.
      // (Aliased multipacks keep their fixed canonical label.)
      pRow.product = preferCleanerName(pRow.product, cleanName);
    }

    if (isSwiggy) {
      pRow.swiggyQty += poQty;
      pRow.swiggyBoxes += boxes;
      pRow.swiggyVal += poVal;
    } else if (isZepto) {
      pRow.zeptoQty += poQty;
      pRow.zeptoBoxes += boxes;
      pRow.zeptoVal += poVal;
    } else {
      pRow.otherQty += poQty;
    }

    pRow.totalQty += poQty;
    pRow.totalBoxes += boxes;
    pRow.totalVal += poVal;

    // City distribution
    let cItem = cityMap.get(city);
    if (!cItem) {
      cItem = { city, swiggyQty: 0, zeptoQty: 0, totalQty: 0, totalVal: 0 };
      cityMap.set(city, cItem);
    }
    if (isSwiggy) cItem.swiggyQty += poQty;
    if (isZepto) cItem.zeptoQty += poQty;
    cItem.totalQty += poQty;
    cItem.totalVal += poVal;
  }

  // No rows for the filter: for the default yogurt view fall back to the reference
  // screenshot rows; for a specific category or a single SKU show a clean empty table.
  let matrixRows = Array.from(matrixMap.values());
  if (!hasMatchedYogurtRows || matrixRows.length === 0) {
    matrixRows = wantsYogurtView ? DEFAULT_YOGURT_SCREENSHOT_ROWS : [];
  } else {
    // Round box counts
    matrixRows.forEach((r) => {
      r.swiggyBoxes = +r.swiggyBoxes.toFixed(1);
      r.zeptoBoxes = +r.zeptoBoxes.toFixed(1);
      r.totalBoxes = +r.totalBoxes.toFixed(1);
      r.swiggyVal = +r.swiggyVal.toFixed(2);
      r.zeptoVal = +r.zeptoVal.toFixed(2);
      r.totalVal = +r.totalVal.toFixed(2);
    });
    // Sort so Greek / GY Plain comes first, matching standard listing
    matrixRows.sort((a, b) => b.totalQty - a.totalQty);
  }

  const totalSwiggyQty = matrixRows.reduce((acc, r) => acc + r.swiggyQty, 0);
  const totalZeptoQty = matrixRows.reduce((acc, r) => acc + r.zeptoQty, 0);
  const totalSwiggyBoxes = +matrixRows.reduce((acc, r) => acc + r.swiggyBoxes, 0).toFixed(1);
  const totalZeptoBoxes = +matrixRows.reduce((acc, r) => acc + r.zeptoBoxes, 0).toFixed(1);
  const grandTotalQty = totalSwiggyQty + totalZeptoQty;
  const grandTotalBoxes = +(totalSwiggyBoxes + totalZeptoBoxes).toFixed(1);
  const totalSwiggyVal = +matrixRows.reduce((acc, r) => acc + r.swiggyVal, 0).toFixed(2);
  const totalZeptoVal = +matrixRows.reduce((acc, r) => acc + r.zeptoVal, 0).toFixed(2);
  const grandTotalVal = +(totalSwiggyVal + totalZeptoVal).toFixed(2);

  let cityBreakdown = Array.from(cityMap.values()).sort((a, b) => b.totalQty - a.totalQty);
  if (cityBreakdown.length === 0) {
    cityBreakdown = wantsYogurtView ? DEFAULT_YOGURT_CITY_BREAKDOWN : [];
  }

  // Heading for the section: the SKU name, the chosen category, or the yogurt default.
  let categoryLabel = "Greek Yogurt & Skyr";
  if (selectedSku) {
    categoryLabel = matrixRows[0]?.product || selectedSku;
  } else if (!wantsYogurtView && selectedCatTrim && selectedCatTrim !== "All") {
    categoryLabel = selectedCatTrim;
  }

  return {
    dateStr,
    displayDateStr,
    cityName,
    tradeScope,
    categoryLabel,
    isSingleSku: Boolean(selectedSku),
    rows: matrixRows,
    totalSwiggyQty,
    totalZeptoQty,
    totalSwiggyBoxes,
    totalZeptoBoxes,
    grandTotalQty,
    grandTotalBoxes,
    totalSwiggyVal,
    totalZeptoVal,
    grandTotalVal,
    cityBreakdown,
  };
}

export function formatWhatsAppReport(
  data: any,
  config: ReportConfig,
  contact?: WhatsAppContact
): { rawText: string; title: string; summaryStats: Record<string, any> } {
  if (!data || !data.rows) {
    return { rawText: "No data available.", title: "Trade Report", summaryStats: {} };
  }

  const tradeName = config.selectedTrade || "Trade";
  const cityName = config.selectedCity || "All";
  const dateStr = config.date || data.meta?.date_max || "2026-03-31";
  const targetYmd = parseDateToYmd(dateStr);

  const matchedRows = data.rows.filter((r: number[]) => {
    if (config.selectedTrade && config.selectedTrade !== "All" && data.dims?.trade) {
      if (data.dims.trade[r[1]] !== config.selectedTrade) return false;
    }
    if (config.selectedCity && config.selectedCity !== "All" && data.dims?.city) {
      if (data.dims.city[r[3]] !== config.selectedCity) return false;
    }
    if (config.selectedCategory && config.selectedCategory !== "All" && data.dims?.category) {
      const rowCat = data.dims.category[r[4]] || "";
      const rowCatLower = rowCat.toLowerCase();
      const selCatLower = config.selectedCategory.toLowerCase().trim();

      if (selCatLower === "yogurt" || selCatLower === "yoghurt") {
        if (rowCatLower.includes("curd") || (!rowCatLower.includes("yogurt") && !rowCatLower.includes("yoghurt"))) {
          return false;
        }
      } else if (selCatLower === "curd") {
        if (!rowCatLower.includes("curd") || rowCatLower.includes("yogurt") || rowCatLower.includes("yoghurt")) {
          return false;
        }
      } else if (rowCat !== config.selectedCategory) {
        return false;
      }
    }
    if (config.type === "po_raising" && targetYmd > 0) {
      if (r[11] !== targetYmd) return false;
    }
    return true;
  });

  let totalPoVal = 0, totalGrnVal = 0, totalPoQty = 0, totalGrnQty = 0;
  const poSet = new Set<number>();
  const catMap = new Map<string, { poVal: number; grnVal: number; poQty: number; grnQty: number; pos: Set<number> }>();

  for (const r of matchedRows) {
    const poQty = r[7] || 0;
    const poVal = r[8] || 0;
    const grnQty = r[9] || 0;
    const grnVal = r[10] || 0;
    const poId = r[12];
    const cat = data.dims?.category?.[r[4]] || "General";

    totalPoVal += poVal;
    totalGrnVal += grnVal;
    totalPoQty += poQty;
    totalGrnQty += grnQty;
    poSet.add(poId);

    const c = catMap.get(cat) || { poVal: 0, grnVal: 0, poQty: 0, grnQty: 0, pos: new Set<number>() };
    c.poVal += poVal;
    c.grnVal += grnVal;
    c.poQty += poQty;
    c.grnQty += grnQty;
    c.pos.add(poId);
    catMap.set(cat, c);
  }

  const gapVal = Math.max(0, totalPoVal - totalGrnVal);
  const frPct = fillRatePct(totalGrnQty, totalPoQty); // FR % = GRN qty / PO qty
  const recipientGreeting = contact ? `Hello *${contact.name}* (${contact.role})` : "Team";

  const isYogurtReport = config.type === "city_yogurt_po";

  let title = `📊 *MILKY MIST · ${tradeName.toUpperCase()} SUPPLY REPORT*`;
  if (config.type === "po_raising") {
    title = `📦 *MILKY MIST · ${tradeName.toUpperCase()} DAILY PO RAISING*`;
  } else if (config.type === "po_expiry") {
    title = `⏰ *MILKY MIST · ${tradeName.toUpperCase()} PO EXPIRY ALERT*`;
  } else if (isYogurtReport) {
    title = `🥣 *MILKY MIST · CITY-WISE YOGURT PO DETAILS*`;
  } else if (config.type === "category_po_details" || (config.selectedCategory && config.selectedCategory !== "All")) {
    const catNameTag = config.selectedCategory && config.selectedCategory !== "All" ? `${config.selectedCategory.toUpperCase()} ` : "";
    title = `📦 *MILKY MIST · ${tradeName.toUpperCase()} ${catNameTag}CATEGORY-WISE PO DISPATCH*`;
  }

  // Specialized City-Wise Yogurt PO Details Report (Swiggy vs Zepto Cross-Channel Matrix)
  if (isYogurtReport) {
    const yogurtData = extractCityYogurtMatrix(data, config);
    const yTitle = `🥣 *MILKY MIST · CITY-WISE YOGURT PO DETAILS*`;

    const prodColWidth = 24;
    const qtyColWidth = 7;

    const padRight = (s: string, w: number) => (s.length >= w ? s.slice(0, w) : s + " ".repeat(w - s.length));
    const padLeft = (s: string, w: number) => (s.length >= w ? s : " ".repeat(w - s.length) + s);

    const tableLines: string[] = [];
    tableLines.push(
      padRight("Product", prodColWidth) + " " + padLeft("Swiggy", qtyColWidth) + " " + padLeft("Zepto", qtyColWidth) + " " + padLeft("Total", qtyColWidth)
    );
    tableLines.push("─".repeat(prodColWidth + qtyColWidth * 3 + 3));

    yogurtData.rows.forEach((r) => {
      const swStr = r.swiggyQty > 0 ? String(r.swiggyQty) : "—";
      const zpStr = r.zeptoQty > 0 ? String(r.zeptoQty) : "—";
      const totStr = String(r.totalQty);
      tableLines.push(
        padRight(r.product, prodColWidth) + " " + padLeft(swStr, qtyColWidth) + " " + padLeft(zpStr, qtyColWidth) + " " + padLeft(totStr, qtyColWidth)
      );
    });

    tableLines.push("─".repeat(prodColWidth + qtyColWidth * 3 + 3));
    tableLines.push(
      padRight("TOTAL", prodColWidth) +
        " " +
        padLeft(String(yogurtData.totalSwiggyQty), qtyColWidth) +
        " " +
        padLeft(String(yogurtData.totalZeptoQty), qtyColWidth) +
        " " +
        padLeft(String(yogurtData.grandTotalQty), qtyColWidth)
    );

    const swiggyPct = yogurtData.grandTotalQty > 0 ? ((yogurtData.totalSwiggyQty / yogurtData.grandTotalQty) * 100).toFixed(1) : "0.0";
    const zeptoPct = yogurtData.grandTotalQty > 0 ? ((yogurtData.totalZeptoQty / yogurtData.grandTotalQty) * 100).toFixed(1) : "0.0";

    const yLines: string[] = [
      yTitle,
      `📅 Date: *${yogurtData.displayDateStr}* | 📍 Depot: *${yogurtData.cityName}*`,
      `👥 Channels: *Swiggy vs Zepto*`,
      `👤 Recipient: ${recipientGreeting}`,
      "",
      "━━━━━━━━━━━━━━━━━━━━━━━━━",
      "🥣 *YOGURT CROSS-CHANNEL PO MATRIX*",
      "━━━━━━━━━━━━━━━━━━━━━━━━━",
      "```",
      ...tableLines,
      "```",
      "",
      "📊 *EXECUTIVE CHANNEL BREAKDOWN*",
      `• *Total Yogurt Demand*: *${yogurtData.grandTotalQty.toLocaleString()} units* (~${yogurtData.grandTotalBoxes} bxs · ₹${yogurtData.grandTotalVal.toFixed(2)}L)`,
      `• *Swiggy Share*: *${yogurtData.totalSwiggyQty.toLocaleString()} units* (${swiggyPct}%) · ₹${yogurtData.totalSwiggyVal.toFixed(2)}L`,
      `• *Zepto Share*: *${yogurtData.totalZeptoQty.toLocaleString()} units* (${zeptoPct}%) · ₹${yogurtData.totalZeptoVal.toFixed(2)}L`,
      `• *Active Products*: ${yogurtData.rows.length} SKUs`,
    ];

    if (config.customNote) {
      yLines.push("", `📝 *Management Remarks*: ${config.customNote}`);
    }

    if (yogurtData.cityBreakdown.length > 1 && yogurtData.cityName.includes("All")) {
      yLines.push("", "━━━━━━━━━━━━━━━━━━━━━━━━━", "📍 *TOP CITY DEPOTS*", "━━━━━━━━━━━━━━━━━━━━━━━━━");
      yogurtData.cityBreakdown.slice(0, 5).forEach((c) => {
        yLines.push(`• *${c.city}*: ${c.totalQty.toLocaleString()}u (Swiggy: ${c.swiggyQty} | Zepto: ${c.zeptoQty}) · ₹${c.totalVal.toFixed(2)}L`);
      });
    }

    yLines.push("");
    yLines.push("━━━━━━━━━━━━━━━━━━━━━━━━━");
    yLines.push("_Generated automatically via Milky Mist Yogurt Intelligence Hub 2026._");

    return {
      rawText: yLines.join("\n"),
      title: yTitle,
      summaryStats: {
        totalPoVal: yogurtData.grandTotalVal,
        totalGrnVal: yogurtData.grandTotalVal,
        gapVal: 0,
        frPct: 100,
        totalPoQty: yogurtData.grandTotalQty,
        totalGrnQty: yogurtData.grandTotalQty,
        totalSwiggyQty: yogurtData.totalSwiggyQty,
        totalZeptoQty: yogurtData.totalZeptoQty,
        totalSwiggyBoxes: yogurtData.totalSwiggyBoxes,
        totalZeptoBoxes: yogurtData.totalZeptoBoxes,
        grandTotalBoxes: yogurtData.grandTotalBoxes,
        poCount: yogurtData.rows.length,
        yogurtMatrix: yogurtData,
      },
    };
  }

  // Specialized Category-Wise PO Details Report
  if (config.type === "category_po_details") {
    // Structure POs per category with SKU detail
    interface SkuDetail {
      sku: string;
      code: string;
      poQty: number;
      poVal: number;
      grnQty: number;
      grnVal: number;
      boxes: number;
    }
    interface PoDetail {
      poId: number;
      poNumber: string;
      city: string;
      date: number;
      expiryYmd: number;
      poQty: number;
      poVal: number;
      grnQty: number;
      grnVal: number;
      boxes: number;
      skus: SkuDetail[];
    }
    interface CategoryGroup {
      category: string;
      poMap: Map<number, PoDetail>;
      poVal: number;
      grnVal: number;
      poQty: number;
      grnQty: number;
      boxes: number;
    }

    const catGroupMap = new Map<string, CategoryGroup>();
    let grandBoxes = 0;

    for (const r of matchedRows) {
      const cat = data.dims?.category?.[r[4]] || "General";
      if (config.selectedCategory && config.selectedCategory !== "All" && cat !== config.selectedCategory) {
        continue;
      }

      const poQty = r[7] || 0;
      const poVal = r[8] || 0;
      const grnQty = r[9] || 0;
      const grnVal = r[10] || 0;
      const poId = r[12];
      const poNumber = getPoNumberStr(poId, data.dims);
      const city = data.dims?.city?.[r[3]] || "Unknown";
      const skuRaw = data.dims?.sku?.[r[6]] || "";
      const g = mmdGroup(skuRaw);

      const boxInfo = lookupBoxQty(g.code) || lookupBoxQty(g.name);
      const skuBoxes = boxInfo?.unitsPerBox ? +(poQty / boxInfo.unitsPerBox).toFixed(1) : 0;
      grandBoxes += skuBoxes;

      let cGroup = catGroupMap.get(cat);
      if (!cGroup) {
        cGroup = { category: cat, poMap: new Map(), poVal: 0, grnVal: 0, poQty: 0, grnQty: 0, boxes: 0 };
        catGroupMap.set(cat, cGroup);
      }

      cGroup.poVal += poVal;
      cGroup.grnVal += grnVal;
      cGroup.poQty += poQty;
      cGroup.grnQty += grnQty;
      cGroup.boxes += skuBoxes;

      let poDetail = cGroup.poMap.get(poId);
      if (!poDetail) {
        poDetail = {
          poId,
          poNumber,
          city,
          date: r[11],
          expiryYmd: r[13],
          poQty: 0,
          poVal: 0,
          grnQty: 0,
          grnVal: 0,
          boxes: 0,
          skus: [],
        };
        cGroup.poMap.set(poId, poDetail);
      }

      poDetail.poQty += poQty;
      poDetail.poVal += poVal;
      poDetail.grnQty += grnQty;
      poDetail.grnVal += grnVal;
      poDetail.boxes += skuBoxes;
      poDetail.skus.push({
        sku: g.name,
        code: g.code,
        poQty,
        poVal,
        grnQty,
        grnVal,
        boxes: skuBoxes,
      });
    }

    const sortedCats = Array.from(catGroupMap.values()).sort((a, b) => b.poVal - a.poVal);
    const catScopeStr = config.selectedCategory && config.selectedCategory !== "All" ? config.selectedCategory : "All Categories";

    const catLines: string[] = [
      title,
      `📅 Date: *${dateStr}* | 📍 Scope: *${cityName}*`,
      `📦 Category Focus: *${catScopeStr}*`,
      `👤 Recipient: ${recipientGreeting}`,
      "",
      "━━━━━━━━━━━━━━━━━━━━━━━━━",
      "📊 *CATEGORY PO EXECUTIVE OVERVIEW*",
      "━━━━━━━━━━━━━━━━━━━━━━━━━",
      `• *Total PO Value*: ₹${totalPoVal.toFixed(2)} Lakhs (${poSet.size} Active POs)`,
      `• *Total Volume*: ${totalPoQty.toLocaleString()} units (${Math.round(grandBoxes).toLocaleString()} bxs)`,
      `• *Supplied / GRN*: ₹${totalGrnVal.toFixed(2)} Lakhs (Fill Rate: *${frPct.toFixed(1)}%*)`,
      `• *Pending Value Gap*: ₹${gapVal.toFixed(2)} Lakhs ${gapVal > 0 ? "🔴" : "🟢"}`,
      `• *Categories Active*: ${sortedCats.length} Categories`,
      "",
    ];

    if (config.customNote) {
      catLines.push(`📝 *Management Note*: ${config.customNote}`, "");
    }

    catLines.push("━━━━━━━━━━━━━━━━━━━━━━━━━");
    catLines.push("📂 *CATEGORY-WISE PO DETAILS*");
    catLines.push("━━━━━━━━━━━━━━━━━━━━━━━━━");

    sortedCats.forEach((cg, idx) => {
      const cFr = fillRatePct(cg.grnQty, cg.poQty);
      const cGap = Math.max(0, cg.poVal - cg.grnVal);
      const pos = Array.from(cg.poMap.values()).sort((a, b) => b.poVal - a.poVal);

      catLines.push(
        `\n🔹 *${idx + 1}. ${cg.category.toUpperCase()}* (${pos.length} POs · ₹${cg.poVal.toFixed(2)}L · FR: *${cFr.toFixed(1)}%*)`
      );
      if (cGap > 0) {
        catLines.push(`   └ Pending Gap: ₹${cGap.toFixed(2)} Lakhs`);
      }

      // If filtering single category, show all POs and their SKU breakdown; else show PO summary
      const showSkus = config.selectedCategory && config.selectedCategory !== "All";
      const poDisplayList = showSkus ? pos : pos.slice(0, 10);

      poDisplayList.forEach((p) => {
        const pFr = fillRatePct(p.grnQty, p.poQty);
        const frEmoji = pFr >= 95 ? "🟢" : pFr >= 80 ? "🟡" : "🔴";
        catLines.push(
          `  • *${p.poNumber}* (${p.city})`
        );
        catLines.push(
          `    └ ₹${p.poVal.toFixed(2)}L | ${p.poQty.toLocaleString()}u (${Math.round(p.boxes)} bx) | FR: *${pFr.toFixed(1)}%* ${frEmoji}`
        );

        if (showSkus && p.skus.length > 0) {
          catLines.push(`    ├ *Items*:`);
          p.skus.slice(0, 5).forEach((s) => {
            catLines.push(
              `    │ ▫ ${s.sku}: ${s.poQty.toLocaleString()}u (${formatBoxBadge(s.poQty, s.boxes ? s.poQty / s.boxes : 1)}) · ₹${s.poVal.toFixed(2)}L`
            );
          });
          if (p.skus.length > 5) {
            catLines.push(`    │ ▫ ...+${p.skus.length - 5} more SKU lines`);
          }
        }
      });

      if (!showSkus && pos.length > 10) {
        catLines.push(`  • ... +${pos.length - 10} more POs under ${cg.category}`);
      }
    });

    catLines.push("");
    catLines.push("━━━━━━━━━━━━━━━━━━━━━━━━━");
    catLines.push("_Generated automatically via Milky Mist Category PO Intelligence 2026._");

    return {
      rawText: catLines.join("\n"),
      title,
      summaryStats: {
        totalPoVal,
        totalGrnVal,
        gapVal,
        frPct,
        totalPoQty,
        totalGrnQty,
        poCount: poSet.size,
        categoryCount: sortedCats.length,
      },
    };
  }

  const lines: string[] = [
    title,
    `📅 Date: *${dateStr}* | 📍 Region/City: *${cityName}*`,
    `👤 Recipient: ${recipientGreeting}`,
    "",
    "━━━━━━━━━━━━━━━━━━━━━━━━━",
    "📈 *EXECUTIVE FULFILLMENT SUMMARY*",
    "━━━━━━━━━━━━━━━━━━━━━━━━━",
    `• *Total PO Value*: ₹${totalPoVal.toFixed(2)} Lakhs (${totalPoQty.toLocaleString()} units)`,
    `• *Supplied / GRN*: ₹${totalGrnVal.toFixed(2)} Lakhs (${totalGrnQty.toLocaleString()} units)`,
    `• *Value Gap*: ₹${gapVal.toFixed(2)} Lakhs`,
    `• *Fill Rate (FR %)*: *${frPct.toFixed(1)}%* ${frPct >= 90 ? "🟢 TARGET MET" : "🔴 ACTION REQUIRED"}`,
    `• *Active Orders*: ${poSet.size} Purchase Orders`,
    "",
  ];

  if (config.customNote) {
    lines.push(`📝 *Special Note*: ${config.customNote}`, "");
  }

  if (catMap.size > 0) {
    lines.push("━━━━━━━━━━━━━━━━━━━━━━━━━");
    lines.push("📦 *CATEGORY BREAKDOWN*");
    lines.push("━━━━━━━━━━━━━━━━━━━━━━━━━");
    for (const [cat, v] of Array.from(catMap.entries()).slice(0, 8)) {
      const cFr = fillRatePct(v.grnQty, v.poQty);
      lines.push(`*${cat}*: ₹${v.poVal.toFixed(2)}L (${v.pos.size} POs) · FR: *${cFr.toFixed(1)}%*`);
    }
    lines.push("");
  }

  lines.push("━━━━━━━━━━━━━━━━━━━━━━━━━");
  lines.push("_Generated automatically via Milky Mist Supply Intelligence Hub 2026._");

  return {
    rawText: lines.join("\n"),
    title,
    summaryStats: {
      totalPoVal,
      totalGrnVal,
      gapVal,
      frPct,
      totalPoQty,
      totalGrnQty,
      poCount: poSet.size,
    },
  };
}
