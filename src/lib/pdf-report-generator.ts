import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { mmdGroup } from "./mmd-mapping";
import { lookupBoxQty, formatBoxBadge } from "./box-mapping";
import {
  getPoNumberStr,
  parseDateToYmd,
  shiftYmd,
  ReportConfig,
  WhatsAppContact,
  extractCityYogurtMatrix,
  CityYogurtMatrixData,
} from "./whatsapp-formatter";

export interface CategorySummaryItem {
  category: string;
  poCount: number;
  poNumbers: string[];
  cities: string[];
  poCountAndNumbers: string;
  locations: string;
  qty: number;
  val: number;
  sharePct: number;
}

export interface YoghurtCitySummaryItem {
  city: string;
  greekQty: number;
  greekVal: number;
  skyrQty: number;
  skyrVal: number;
  fruitOtherQty: number;
  fruitVal: number;
  specialtyVal: number;
  totalQty: number;
  totalVal: number;
  sharePct: number;
}

export interface PoOverviewItem {
  poNumber: string;
  city: string;
  channel: string;
  validity: string;
  itemsCount: number;
  totalQty: number;
  orderVal: number;
}

export interface PoDetailItem {
  poNumber: string;
  city: string;
  channel: string;
  validity: string;
  skus: Array<{
    name: string;
    code: string;
    category: string;
    qty: number;
    val: number;
  }>;
  totalQty: number;
  poVal: number;
}

export interface ExtractedPdfTablesData {
  docTitle: string;
  targetCity: string;
  tradeStr: string;
  cityStr: string;
  displayDateStr: string;
  recipientName: string;
  recipientPhone: string;
  recipientTrade: string;
  totalOrdersCount: number;
  totalOrderValueLakhs: number;
  totalVolumeUnits: number;
  avgTicketSizeLakhs: number;
  auxMetricLabel: string;
  auxMetricValue: string;
  categorySummaryItems: CategorySummaryItem[];
  totalOrderQty: number;
  totalPoCount: number;
  totalDepotsCount: number;
  yoghurtCitySummaryItems: YoghurtCitySummaryItem[];
  yoghurtGrandGreekQty: number;
  yoghurtGrandGreekVal: number;
  yoghurtGrandSkyrQty: number;
  yoghurtGrandSkyrVal: number;
  yoghurtGrandFruitOtherQty: number;
  yoghurtGrandFruitVal: number;
  yoghurtTotalQty: number;
  yoghurtTotalVal: number;
  poOverviewItems: PoOverviewItem[];
  poDetails: PoDetailItem[];
  totalSkusCount: number;
  poSummaryRows: any[][];
  summarySectionTitle: string;
  summaryHeaders: string[];
  poDetailTables: Array<{
    bannerTitle: string;
    headers: string[];
    rows: any[][];
  }>;
  detailSectionTitle: string;
  yogurtMatrix?: CityYogurtMatrixData;
  /** Render the cross-channel matrix section (yogurt, a chosen category, or one SKU). */
  matrixMode?: boolean;
  /** Heading word(s) for that section, e.g. "Greek Yogurt & Skyr", "Milk", or a SKU name. */
  matrixLabel?: string;
}

function formatDisplayDate(dateInput?: string | number): string {
  if (!dateInput) {
    const today = new Date();
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const d = today.getDate();
    const dStr = d < 10 ? `0${d}` : `${d}`;
    return `${dStr}-${monthNames[today.getMonth()]}-${today.getFullYear()} (${dayNames[today.getDay()]})`;
  }
  const clean = String(dateInput).replace(/[^0-9]/g, "");
  if (clean.length === 8) {
    const y = parseInt(clean.slice(0, 4), 10);
    const m = parseInt(clean.slice(4, 6), 10) - 1;
    const d = parseInt(clean.slice(6, 8), 10);
    const dt = new Date(Date.UTC(y, m, d));
    const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const dStr = d < 10 ? `0${d}` : `${d}`;
    return `${dStr}-${monthNames[m]}-${y} (${dayNames[dt.getUTCDay()]})`;
  }
  return String(dateInput);
}

function formatValidityDate(ymdInput?: string | number): string {
  if (!ymdInput) return "—";
  const str = String(ymdInput).replace(/[^0-9]/g, "");
  if (str.length === 8) {
    const y = parseInt(str.slice(0, 4), 10);
    const m = parseInt(str.slice(4, 6), 10) - 1;
    const d = parseInt(str.slice(6, 8), 10);
    const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const dStr = d < 10 ? `0${d}` : `${d}`;
    return `${dStr}-${monthNames[m]}-${y}`;
  }
  return String(ymdInput);
}

export function extractPdfTablesData(
  data: any,
  config: ReportConfig,
  contact?: WhatsAppContact
): ExtractedPdfTablesData {
  const dateStr = config.date || data?.meta?.date_max || "2026-10-28";
  const tradeStr = (config.selectedTrade && config.selectedTrade !== "All" ? config.selectedTrade : "Zepto").toUpperCase();
  const targetCity = config.selectedCity && config.selectedCity !== "All" ? config.selectedCity : "All";
  const cityStr = targetCity !== "All" ? `${targetCity} Depo` : "All Depots / Pan-India";
  const displayDateStr = formatDisplayDate(dateStr);

  const ym = extractCityYogurtMatrix(data, config);
  const isCityYogurt =
    config.type === "city_yogurt_po" ||
    config.selectedCategory === "Yogurt" ||
    (config.selectedCategory && config.selectedCategory.toLowerCase().trim() === "yogurt");

  // Show the cross-channel matrix for yogurt, any chosen category, or a single SKU.
  const matrixMode =
    isCityYogurt || Boolean(config.selectedSku) || Boolean(config.selectedCategory && config.selectedCategory !== "All");
  const matrixLabel = ym.categoryLabel;
  const matrixSectionTitle = `${matrixLabel} Cross-Channel PO Details`;

  const docTitle =
    config.selectedSku
      ? `${matrixLabel.toUpperCase()} — SKU PO DETAILS (SWIGGY vs ZEPTO)`
      : isCityYogurt
      ? "CITY-WISE YOGURT PO DETAILS (SWIGGY vs ZEPTO)"
      : config.selectedCategory && config.selectedCategory !== "All"
      ? `${config.selectedCategory.toUpperCase()} CATEGORY PO DISPATCH REPORT`
      : config.type === "category_po_details"
      ? "CATEGORY-WISE PO DISPATCH REPORT"
      : config.type === "po_expiry"
      ? "PO EXPIRY & DISPATCH FULFILLMENT REPORT"
      : "PO RAISING INFORMATION REPORT";

  const recipientName = contact?.name || "Toni Vasanth (Automation)";
  const recipientPhone = contact?.phone || "+918925937156";
  const recipientTrade = contact?.trade || config.selectedTrade || (isCityYogurt ? "Swiggy & Zepto" : "Zepto");

  if (isCityYogurt) {
    return {
      docTitle,
      targetCity,
      tradeStr: "Swiggy & Zepto",
      cityStr: ym.cityName,
      displayDateStr: ym.displayDateStr,
      recipientName,
      recipientPhone,
      recipientTrade: "Swiggy & Zepto",
      totalOrdersCount: ym.rows.length,
      totalOrderValueLakhs: ym.grandTotalVal,
      totalVolumeUnits: ym.grandTotalQty,
      avgTicketSizeLakhs: ym.totalSwiggyQty,
      auxMetricLabel: "Zepto Demand",
      auxMetricValue: `${ym.totalZeptoQty} Units`,
      categorySummaryItems: [],
      totalOrderQty: ym.grandTotalQty,
      totalPoCount: ym.rows.length,
      totalDepotsCount: ym.cityBreakdown.length || 1,
      yoghurtCitySummaryItems: [],
      yoghurtGrandGreekQty: ym.totalSwiggyQty,
      yoghurtGrandGreekVal: ym.totalSwiggyVal,
      yoghurtGrandSkyrQty: ym.totalZeptoQty,
      yoghurtGrandSkyrVal: ym.totalZeptoVal,
      yoghurtGrandFruitOtherQty: 0,
      yoghurtGrandFruitVal: 0,
      yoghurtTotalQty: ym.grandTotalQty,
      yoghurtTotalVal: ym.grandTotalVal,
      poOverviewItems: [],
      poDetails: [],
      totalSkusCount: ym.rows.length,
      poSummaryRows: ym.rows.map((r) => [
        r.product,
        ym.cityName,
        "Swiggy vs Zepto",
        ym.displayDateStr,
        r.totalBoxes > 0 ? `~${r.totalBoxes} bx` : "—",
        r.totalQty.toLocaleString(),
        `Rs. ${r.totalVal.toFixed(2)}L`,
      ]),
      summarySectionTitle: matrixSectionTitle,
      summaryHeaders: ["Product Name", "Depot", "Channels", "Date", "Boxes", "Total Qty", "Order Value"],
      poDetailTables: [],
      detailSectionTitle: "City Depot Distribution",
      yogurtMatrix: ym,
      matrixMode: true,
      matrixLabel,
    };
  }

  if (!data || !data.rows) {
    return {
      docTitle,
      targetCity,
      tradeStr,
      cityStr,
      displayDateStr,
      recipientName,
      recipientPhone,
      recipientTrade,
      totalOrdersCount: 0,
      totalOrderValueLakhs: 0,
      totalVolumeUnits: 0,
      avgTicketSizeLakhs: 0,
      auxMetricLabel: "Channel / Scope",
      auxMetricValue: `${tradeStr} · ${cityStr}`,
      categorySummaryItems: [],
      totalOrderQty: 0,
      totalPoCount: 0,
      totalDepotsCount: 0,
      yoghurtCitySummaryItems: [],
      yoghurtGrandGreekQty: 0,
      yoghurtGrandGreekVal: 0,
      yoghurtGrandSkyrQty: 0,
      yoghurtGrandSkyrVal: 0,
      yoghurtGrandFruitOtherQty: 0,
      yoghurtGrandFruitVal: 0,
      yoghurtTotalQty: 0,
      yoghurtTotalVal: 0,
      poOverviewItems: [],
      poDetails: [],
      totalSkusCount: 0,
      poSummaryRows: [],
      summarySectionTitle: "PO Dispatch & Fulfillment Overview",
      summaryHeaders: ["PO Number", "Depot / City", "Channel", "Validity", "Items", "Total Qty", "Order Value"],
      poDetailTables: [],
      detailSectionTitle: "Each PO Number-Wise SKU Details & Specifications",
      yogurtMatrix: ym,
      matrixMode,
      matrixLabel,
    };
  }

  const targetYmd = parseDateToYmd(dateStr);
  const rows = data.rows.filter((r: number[]) => {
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
    if (targetYmd > 0 && r[11]) {
      if (r[11] !== targetYmd) return false;
    }
    return true;
  });

  // Aggregation containers
  let totalVal = 0;
  let totalQty = 0;
  let totalSkus = 0;
  const allPosSet = new Set<number>();
  const allDepotsSet = new Set<string>();

  const catMap = new Map<string, { poMap: Set<string>; cities: Set<string>; qty: number; val: number }>();
  const yoghurtMap = new Map<string, YoghurtCitySummaryItem>();
  const poMap = new Map<
    number,
    {
      date: number;
      expiryYmd: number;
      city: string;
      trade: string;
      poVal: number;
      totalQty: number;
      skus: Array<{ name: string; code: string; category: string; qty: number; val: number }>;
    }
  >();

  let gGreekQty = 0, gGreekVal = 0;
  let gSkyrQty = 0, gSkyrVal = 0;
  let gFruitOtherQty = 0, gFruitOtherVal = 0;
  let gYoghurtQty = 0, gYoghurtVal = 0;

  for (const r of rows) {
    const poQty = r[7] || 0;
    const poVal = r[8] || 0;
    const poId = r[12];
    const poNum = getPoNumberStr(poId, data.dims);
    const cat = data.dims?.category?.[r[4]] || "General";
    const city = data.dims?.city?.[r[3]] || "Unknown";
    const trade = data.dims?.trade?.[r[1]] || config.selectedTrade || "ZEPTO";
    const skuRaw = data.dims?.sku?.[r[6]] || "";
    const g = mmdGroup(skuRaw);
    const expiryYmd = r[13] || (r[11] ? shiftYmd(r[11], 5) : 0);

    totalVal += poVal;
    totalQty += poQty;
    totalSkus += 1;
    allPosSet.add(poId);
    allDepotsSet.add(city);

    // 1. Category Breakdown
    const cEntry = catMap.get(cat) || { poMap: new Set(), cities: new Set(), qty: 0, val: 0 };
    cEntry.poMap.add(poNum);
    cEntry.cities.add(city);
    cEntry.qty += poQty;
    cEntry.val += poVal;
    catMap.set(cat, cEntry);

    // 2. Yoghurt Breakdown (Strictly Greek, Skyr, Fruit Yoghurt - NEVER Curd)
    const skuLower = g.name.toLowerCase();
    const codeLower = g.code.toLowerCase();
    const isCurd = cat.toLowerCase().includes("curd") || skuLower.includes("curd") || skuLower.includes("dahi");
    const isGreek = codeLower.startsWith("gry") || skuLower.includes("greek") || skuLower.includes("gy ");
    const isSkyr = codeLower.startsWith("skyr") || skuLower.includes("skyr");
    const isFruit = codeLower.startsWith("fyb") || codeLower.startsWith("fys") || codeLower.startsWith("fym");
    const isYoghurtCat =
      !isCurd &&
      (cat.toLowerCase().includes("yoghurt") ||
        cat.toLowerCase().includes("yogurt") ||
        isGreek ||
        isSkyr ||
        isFruit ||
        skuLower.includes("yogurt") ||
        skuLower.includes("yoghurt"));

    if (isYoghurtCat) {
      const yItem = yoghurtMap.get(city) || {
        city,
        greekQty: 0,
        greekVal: 0,
        skyrQty: 0,
        skyrVal: 0,
        fruitOtherQty: 0,
        fruitVal: 0,
        specialtyVal: 0,
        totalQty: 0,
        totalVal: 0,
        sharePct: 0,
      };

      if (isGreek) {
        yItem.greekQty += poQty;
        yItem.greekVal += poVal;
        gGreekQty += poQty;
        gGreekVal += poVal;
      } else if (isSkyr) {
        yItem.skyrQty += poQty;
        yItem.skyrVal += poVal;
        gSkyrQty += poQty;
        gSkyrVal += poVal;
      } else {
        yItem.fruitOtherQty += poQty;
        yItem.fruitVal += poVal;
        gFruitOtherQty += poQty;
        gFruitOtherVal += poVal;
      }

      yItem.totalQty += poQty;
      yItem.totalVal += poVal;
      gYoghurtQty += poQty;
      gYoghurtVal += poVal;
      yoghurtMap.set(city, yItem);
    }

    // 3. PO Details
    const existingPo = poMap.get(poId);
    if (!existingPo) {
      poMap.set(poId, {
        date: r[11],
        expiryYmd,
        city,
        trade: String(trade).toUpperCase(),
        poVal,
        totalQty: poQty,
        skus: [
          {
            name: g.name,
            code: g.code,
            category: cat,
            qty: poQty,
            val: poVal,
          },
        ],
      });
    } else {
      existingPo.poVal += poVal;
      existingPo.totalQty += poQty;
      existingPo.skus.push({
        name: g.name,
        code: g.code,
        category: cat,
        qty: poQty,
        val: poVal,
      });
    }
  }

  // Format Category summary items
  const categorySummaryItems: CategorySummaryItem[] = Array.from(catMap.entries())
    .map(([category, d]) => {
      const poNumsArr = Array.from(d.poMap);
      const citiesArr = Array.from(d.cities);

      let poCountAndNumbers = `${poNumsArr.length} POs`;
      if (poNumsArr.length <= 2) {
        poCountAndNumbers += ` (${poNumsArr.join(", ")})`;
      } else {
        poCountAndNumbers += ` (${poNumsArr[0]}, ${poNumsArr[1]}, +${poNumsArr.length - 2} more)`;
      }

      let locations = "";
      if (citiesArr.length <= 3) {
        locations = citiesArr.join(", ");
      } else {
        locations = `${citiesArr[0]}, ${citiesArr[1]}, ${citiesArr[2]}, +${citiesArr.length - 3} more`;
      }

      return {
        category,
        poCount: poNumsArr.length,
        poNumbers: poNumsArr,
        cities: citiesArr,
        poCountAndNumbers,
        locations,
        qty: d.qty,
        val: d.val,
        sharePct: totalVal > 0 ? (d.val / totalVal) * 100 : 0,
      };
    })
    .sort((a, b) => b.val - a.val);

  // Format Yoghurt summary items
  const yoghurtCitySummaryItems: YoghurtCitySummaryItem[] = Array.from(yoghurtMap.values())
    .map((y) => ({
      ...y,
      sharePct: gYoghurtVal > 0 ? (y.totalVal / gYoghurtVal) * 100 : 0,
    }))
    .sort((a, b) => b.totalVal - a.totalVal);

  // Format PO Overview & Details
  const poOverviewItems: PoOverviewItem[] = [];
  const poDetails: PoDetailItem[] = [];

  for (const [poId, p] of poMap.entries()) {
    const poNum = getPoNumberStr(poId, data.dims);
    const validityStr = formatValidityDate(p.expiryYmd);

    poOverviewItems.push({
      poNumber: poNum,
      city: p.city,
      channel: p.trade,
      validity: validityStr,
      itemsCount: p.skus.length,
      totalQty: p.totalQty,
      orderVal: p.poVal,
    });

    poDetails.push({
      poNumber: poNum,
      city: p.city,
      channel: p.trade,
      validity: validityStr,
      skus: p.skus,
      totalQty: p.totalQty,
      poVal: p.poVal,
    });
  }

  // Sort POs by Order Value descending
  poOverviewItems.sort((a, b) => b.orderVal - a.orderVal);
  poDetails.sort((a, b) => b.poVal - a.poVal);

  const totalOrdersCount = allPosSet.size;
  const avgTicketSizeLakhs = totalOrdersCount > 0 ? totalVal / totalOrdersCount : 0;

  // Build legacy poSummaryRows & poDetailTables for dashboard web-preview backward-compatibility
  const poSummaryRows = poOverviewItems.map((p) => [
    p.poNumber,
    p.city,
    p.channel,
    p.validity,
    `${p.itemsCount} SKUs`,
    p.totalQty.toLocaleString(),
    `Rs. ${p.orderVal.toFixed(2)}L`,
  ]);

  const poDetailTables = poDetails.map((p) => ({
    bannerTitle: `PO: ${p.poNumber} | Depot: ${p.city} | Channel: ${p.channel} | Validity: ${p.validity} | ${p.skus.length} SKUs (Total: ${p.totalQty.toLocaleString()} Units - Rs. ${p.poVal.toFixed(2)} Lakhs)`,
    headers: ["#", "Full SKU Specification Name", "Category / Code", "PO Quantity", "PO Value"],
    rows: p.skus.map((s, idx) => [
      idx + 1,
      s.name,
      s.code || s.category,
      `${s.qty.toLocaleString()} Units`,
      `Rs. ${s.val.toFixed(2)}L`,
    ]),
  }));

  return {
    docTitle,
    targetCity,
    tradeStr,
    cityStr,
    displayDateStr,
    recipientName,
    recipientPhone,
    recipientTrade,
    totalOrdersCount,
    totalOrderValueLakhs: totalVal,
    totalVolumeUnits: totalQty,
    avgTicketSizeLakhs,
    auxMetricLabel: "Channel / Scope",
    auxMetricValue: `${tradeStr} · ${cityStr}`,
    categorySummaryItems,
    totalOrderQty: totalQty,
    totalPoCount: totalOrdersCount,
    totalDepotsCount: allDepotsSet.size,
    yoghurtCitySummaryItems,
    yoghurtGrandGreekQty: gGreekQty,
    yoghurtGrandGreekVal: gGreekVal,
    yoghurtGrandSkyrQty: gSkyrQty,
    yoghurtGrandSkyrVal: gSkyrVal,
    yoghurtGrandFruitOtherQty: gFruitOtherQty,
    yoghurtGrandFruitVal: gFruitOtherVal,
    yoghurtTotalQty: gYoghurtQty,
    yoghurtTotalVal: gYoghurtVal,
    poOverviewItems,
    poDetails,
    totalSkusCount: totalSkus,
    poSummaryRows,
    summarySectionTitle: "3. Purchase Order (PO) Dispatch Overview",
    summaryHeaders: ["PO Number", "Depot / City", "Channel", "Validity", "Items", "Total Qty", "Order Value"],
    poDetailTables,
    detailSectionTitle: "4. Each PO Number-Wise SKU Details & Specifications",
    yogurtMatrix: ym,
    matrixMode,
    matrixLabel,
  };
}

export function buildPdfDoc(params: {
  data: any;
  config: ReportConfig;
  contact?: WhatsAppContact;
  report?: any;
}): jsPDF {
  const { data, config, contact } = params;
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const tables = extractPdfTablesData(data, config, contact);

  const pageW = 595.28;
  const marginX = 35;
  const contentW = pageW - marginX * 2; // 525.28 pt

  // ==========================================
  // PAGE 1: HEADER, METRIC CARDS & SUMMARIES
  // ==========================================

  // 1. Top Header Banner
  doc.setFillColor(7, 94, 84); // #075E54 Dark Teal
  doc.rect(0, 0, pageW, 68, "F");

  doc.setFillColor(234, 170, 8); // #EAAA08 Gold Stripe
  doc.rect(0, 68, pageW, 3.5, "F");

  // Left Titles
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text("MILKY MIST DAIRY FOODS LTD", marginX, 28);

  doc.setFontSize(8.5);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(225, 245, 240);
  doc.text("TRADE INTELLIGENCE & QUICK COMMERCE FULFILLMENT PORTAL", marginX, 45);

  // Right Metadata
  doc.setFontSize(10.5);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(255, 255, 255);
  doc.text(tables.docTitle, pageW - marginX, 26, { align: "right" });

  doc.setFontSize(8);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(225, 245, 240);
  doc.text(`Scope / Date: ${tables.displayDateStr}`, pageW - marginX, 41, { align: "right" });
  doc.text(`Trade: ${tables.tradeStr} | Scope: ${tables.cityStr}`, pageW - marginX, 55, { align: "right" });

  // 2. Recipient Banner
  let curY = 82;
  doc.setFillColor(248, 250, 252); // #F8FAFC
  doc.setDrawColor(226, 232, 240); // #E2E8F0
  doc.setLineWidth(0.8);
  doc.roundedRect(marginX, curY, contentW, 20, 3, 3, "FD");

  doc.setFontSize(8);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(30, 41, 59);
  doc.text(`Recipient: ${tables.recipientName}`, marginX + 10, curY + 13);

  doc.setFont("helvetica", "normal");
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Phone: ${tables.recipientPhone} | Assigned Trade: ${tables.recipientTrade}`,
    pageW - marginX - 10,
    curY + 13,
    { align: "right" }
  );

  curY += 28;

  // 3. Four KPI Metric Cards
  const gap = 8;
  const cardW = (contentW - gap * 3) / 4;
  const cardH = 42;

  const drawKpiCard = (
    x: number,
    y: number,
    label: string,
    value: string,
    borderRgb: [number, number, number],
    fillRgb: [number, number, number],
    labelRgb: [number, number, number],
    valueRgb: [number, number, number]
  ) => {
    doc.setFillColor(...fillRgb);
    doc.setDrawColor(...borderRgb);
    doc.setLineWidth(0.8);
    doc.roundedRect(x, y, cardW, cardH, 4, 4, "FD");

    doc.setFontSize(7.5);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...labelRgb);
    doc.text(label, x + 8, y + 14);

    doc.setFontSize(11.5);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...valueRgb);
    doc.text(value, x + 8, y + 31);
  };

  if (tables.yogurtMatrix && tables.matrixMode) {
    const ym = tables.yogurtMatrix;
    const mLabel = tables.matrixLabel || ym.categoryLabel || "Greek Yogurt & Skyr";
    const mLabelUpper = mLabel.toUpperCase();
    drawKpiCard(
      marginX,
      curY,
      `TOTAL ${mLabelUpper} DEMAND`,
      `${ym.grandTotalQty.toLocaleString()} Units`,
      [139, 92, 246],
      [245, 243, 255],
      [109, 40, 217],
      [76, 29, 149]
    );
    drawKpiCard(
      marginX + cardW + gap,
      curY,
      "SWIGGY CHANNEL",
      `${ym.totalSwiggyQty.toLocaleString()} Units`,
      [249, 115, 22],
      [255, 247, 237],
      [194, 65, 12],
      [154, 52, 18]
    );
    drawKpiCard(
      marginX + (cardW + gap) * 2,
      curY,
      "ZEPTO CHANNEL",
      `${ym.totalZeptoQty.toLocaleString()} Units`,
      [99, 102, 241],
      [238, 242, 255],
      [67, 56, 202],
      [49, 46, 129]
    );
    drawKpiCard(
      marginX + (cardW + gap) * 3,
      curY,
      "ESTIMATED PO VALUE",
      `Rs. ${ym.grandTotalVal.toFixed(2)} Lakhs`,
      [16, 185, 129],
      [236, 253, 245],
      [4, 120, 87],
      [6, 95, 70]
    );

    curY += cardH + 16;

    // 4. Section 1: Greek Yogurt & Skyr Cross-Channel PO Matrix (Swiggy vs Zepto)
    doc.setTextColor(6, 78, 59);
    doc.setFontSize(9.5);
    doc.setFont("helvetica", "bold");
    doc.text(`1. ${mLabelUpper} CROSS-CHANNEL PO DETAILS (SWIGGY vs ZEPTO)`, marginX, curY);
    curY += 6;

    const yMatrixRows: any[][] = ym.rows.map((r, i) => [
      i + 1,
      r.product,
      r.swiggyQty > 0 ? r.swiggyQty.toLocaleString() : "—",
      r.zeptoQty > 0 ? r.zeptoQty.toLocaleString() : "—",
      r.totalQty.toLocaleString(),
      r.totalBoxes > 0 ? `~${r.totalBoxes} bx` : "—",
      r.totalVal > 0 ? `Rs. ${r.totalVal.toFixed(2)}L` : "—",
    ]);

    yMatrixRows.push([
      "",
      "TOTAL PROCUREMENT UNITS:",
      ym.totalSwiggyQty.toLocaleString(),
      ym.totalZeptoQty.toLocaleString(),
      ym.grandTotalQty.toLocaleString(),
      `~${ym.grandTotalBoxes} bx`,
      `Rs. ${ym.grandTotalVal.toFixed(2)}L`,
    ]);

    autoTable(doc, {
      startY: curY,
      head: [["#", "Product Name / SKU", "Swiggy (Qty)", "Zepto (Qty)", "Total Units", "Box Qty (~bx)", "Value (Rs. Lakhs)"]],
      body: yMatrixRows,
      theme: "grid",
      headStyles: {
        fillColor: [7, 94, 84],
        textColor: [255, 255, 255],
        fontStyle: "bold",
        fontSize: 7.5,
        halign: "center",
      },
      styles: {
        fontSize: 7.5,
        cellPadding: 3.5,
        overflow: "linebreak",
        lineColor: [226, 232, 240],
        lineWidth: 0.5,
      },
      columnStyles: {
        0: { halign: "center", cellWidth: 22 },
        1: { fontStyle: "bold", cellWidth: 190 },
        2: { halign: "right", fontStyle: "bold", textColor: [194, 65, 12], cellWidth: 70 },
        3: { halign: "right", fontStyle: "bold", textColor: [67, 56, 202], cellWidth: 70 },
        4: { halign: "right", fontStyle: "bold", textColor: [4, 120, 87], cellWidth: 65 },
        5: { halign: "right", cellWidth: 55 },
        6: { halign: "right", fontStyle: "bold", cellWidth: 53 },
      },
      didParseCell: (dataCell) => {
        if (dataCell.row.index === yMatrixRows.length - 1) {
          dataCell.cell.styles.fillColor = [254, 243, 199];
          dataCell.cell.styles.fontStyle = "bold";
          dataCell.cell.styles.textColor = [120, 53, 15];
        }
      },
      margin: { left: marginX, right: marginX },
    });

    curY = (doc as any).lastAutoTable.finalY + 14;

    // Section 2: City / Depot-Wise Distribution
    if (ym.cityBreakdown.length > 0) {
      if (curY > 480 || ym.rows.length > 10) {
        doc.addPage();
        curY = 44;
      }
      doc.setTextColor(30, 27, 75);
      doc.setFontSize(9.5);
      doc.setFont("helvetica", "bold");
      doc.text(`2. CITY / DEPOT-WISE ${mLabelUpper} PROCUREMENT DISTRIBUTION`, marginX, curY);
      curY += 6;

      const cityTableRows = ym.cityBreakdown.map((c, i) => [
        i + 1,
        c.city,
        c.swiggyQty.toLocaleString(),
        c.zeptoQty.toLocaleString(),
        c.totalQty.toLocaleString(),
        c.totalVal > 0 ? `Rs. ${c.totalVal.toFixed(2)}L` : "—",
        `${ym.grandTotalQty > 0 ? ((c.totalQty / ym.grandTotalQty) * 100).toFixed(1) : 0}%`,
      ]);

      cityTableRows.push([
        "",
        "TOTAL DEPOT FULFILLMENT:",
        ym.totalSwiggyQty.toLocaleString(),
        ym.totalZeptoQty.toLocaleString(),
        ym.grandTotalQty.toLocaleString(),
        `Rs. ${ym.grandTotalVal.toFixed(2)}L`,
        "100.0%",
      ]);

      autoTable(doc, {
        startY: curY,
        head: [["#", "City Depot Location", "Swiggy Demand (Units)", "Zepto Demand (Units)", "Total Yoghurt (Units)", "Order Value (Rs. L)", "Share %"]],
        body: cityTableRows,
        theme: "grid",
        headStyles: {
          fillColor: [30, 27, 75],
          textColor: [255, 255, 255],
          fontStyle: "bold",
          fontSize: 7.2,
          halign: "center",
        },
        styles: {
          fontSize: 7.2,
          cellPadding: 3,
          lineColor: [226, 232, 240],
          lineWidth: 0.5,
        },
        columnStyles: {
          0: { halign: "center", cellWidth: 22 },
          1: { fontStyle: "bold", cellWidth: 150 },
          2: { halign: "right", cellWidth: 75 },
          3: { halign: "right", cellWidth: 75 },
          4: { halign: "right", fontStyle: "bold", cellWidth: 80 },
          5: { halign: "right", cellWidth: 65 },
          6: { halign: "right", cellWidth: 58 },
        },
        didParseCell: (dataCell) => {
          if (dataCell.row.index === cityTableRows.length - 1) {
            dataCell.cell.styles.fillColor = [30, 27, 75];
            dataCell.cell.styles.fontStyle = "bold";
            dataCell.cell.styles.textColor = [255, 255, 255];
          }
        },
        margin: { left: marginX, right: marginX },
      });
      curY = (doc as any).lastAutoTable.finalY + 14;
    }
  } else {
    drawKpiCard(
      marginX,
      curY,
      "TOTAL ORDERS",
      `${tables.totalOrdersCount} Orders`,
      [139, 92, 246],
      [245, 243, 255],
      [109, 40, 217],
      [76, 29, 149]
    );
    drawKpiCard(
      marginX + cardW + gap,
      curY,
      "TOTAL PO VALUE",
      `Rs. ${tables.totalOrderValueLakhs.toFixed(2)} Lakhs`,
      [16, 185, 129],
      [236, 253, 245],
      [4, 120, 87],
      [6, 95, 70]
    );
    drawKpiCard(
      marginX + (cardW + gap) * 2,
      curY,
      "TOTAL VOLUME",
      `${tables.totalVolumeUnits.toLocaleString()} Units`,
      [245, 158, 11],
      [255, 251, 235],
      [180, 83, 9],
      [120, 53, 15]
    );
    drawKpiCard(
      marginX + (cardW + gap) * 3,
      curY,
      "AVG TICKET SIZE",
      `Rs. ${tables.avgTicketSizeLakhs.toFixed(2)} L / PO`,
      [236, 72, 153],
      [253, 242, 248],
      [190, 24, 93],
      [131, 24, 67]
    );

    curY += cardH + 16;

    // 4. Section 1: Category-Wise Purchase Order & Location Summary
    doc.setTextColor(6, 78, 59);
    doc.setFontSize(9.5);
    doc.setFont("helvetica", "bold");
    doc.text("1. CATEGORY-WISE PURCHASE ORDER (PO) & LOCATION SUMMARY", marginX, curY);
    curY += 6;

    const catRows = tables.categorySummaryItems.map((c, i) => [
      i + 1,
      c.category,
      c.poCountAndNumbers,
      c.locations,
      c.qty.toLocaleString(),
      `Rs. ${c.val.toFixed(2)}L`,
      `${c.sharePct.toFixed(1)}%`,
    ]);

    catRows.push([
      "",
      `TOTAL (${tables.categorySummaryItems.length} Categories · ${tables.totalOrdersCount} POs):`,
      "",
      `${tables.totalDepotsCount} Depots`,
      tables.totalVolumeUnits.toLocaleString(),
      `Rs. ${tables.totalOrderValueLakhs.toFixed(2)}L`,
      "100.0%",
    ]);

    autoTable(doc, {
      startY: curY,
      head: [["#", "Product Category", "PO Count & Numbers", "Depots / Locations", "Total Qty", "Total Value", "Share %"]],
      body: catRows,
      theme: "grid",
      headStyles: {
        fillColor: [7, 94, 84],
        textColor: [255, 255, 255],
        fontStyle: "bold",
        fontSize: 7.5,
        halign: "center",
      },
      styles: {
        fontSize: 7,
        cellPadding: 2.8,
        overflow: "linebreak",
        lineColor: [226, 232, 240],
        lineWidth: 0.5,
      },
      columnStyles: {
        0: { halign: "center", cellWidth: 20 },
        1: { fontStyle: "bold", cellWidth: 80 },
        2: { cellWidth: 135 },
        3: { cellWidth: 125 },
        4: { halign: "right", cellWidth: 55 },
        5: { halign: "right", fontStyle: "bold", cellWidth: 60 },
        6: { halign: "right", cellWidth: 50 },
      },
      didParseCell: (dataCell) => {
        if (dataCell.row.index === catRows.length - 1) {
          dataCell.cell.styles.fillColor = [240, 253, 250];
          dataCell.cell.styles.fontStyle = "bold";
          dataCell.cell.styles.textColor = [6, 78, 59];
        }
      },
      margin: { left: marginX, right: marginX },
    });

    curY = (doc as any).lastAutoTable.finalY + 14;

    // 5. Section 2: City / Depot-Wise Yogurt Procurement Distribution
    const hasYogurtMatrix = tables.yogurtMatrix?.cityBreakdown && tables.yogurtMatrix.cityBreakdown.length > 0;
    const hasYoghurtSummary = tables.yoghurtCitySummaryItems && tables.yoghurtCitySummaryItems.length > 0;

    if (hasYogurtMatrix || hasYoghurtSummary) {
      if (curY > 480) {
        doc.addPage();
        curY = 44;
      }
      doc.setTextColor(30, 27, 75);
      doc.setFontSize(9.5);
      doc.setFont("helvetica", "bold");
      doc.text("2. CITY / DEPOT-WISE YOGURT PROCUREMENT DISTRIBUTION", marginX, curY);
      curY += 6;

      if (hasYogurtMatrix && tables.yogurtMatrix) {
        const ym = tables.yogurtMatrix;
        const cityTableRows = ym.cityBreakdown.map((c, i) => [
          i + 1,
          c.city,
          c.swiggyQty.toLocaleString(),
          c.zeptoQty.toLocaleString(),
          c.totalQty.toLocaleString(),
          c.totalVal > 0 ? `Rs. ${c.totalVal.toFixed(2)}L` : "—",
          `${ym.grandTotalQty > 0 ? ((c.totalQty / ym.grandTotalQty) * 100).toFixed(1) : 0}%`,
        ]);

        cityTableRows.push([
          "",
          "TOTAL DEPOT FULFILLMENT:",
          ym.totalSwiggyQty.toLocaleString(),
          ym.totalZeptoQty.toLocaleString(),
          ym.grandTotalQty.toLocaleString(),
          `Rs. ${ym.grandTotalVal.toFixed(2)}L`,
          "100.0%",
        ]);

        autoTable(doc, {
          startY: curY,
          head: [["#", "City Depot Location", "Swiggy Demand (Units)", "Zepto Demand (Units)", "Total Yoghurt (Units)", "Order Value (Rs. L)", "Share %"]],
          body: cityTableRows,
          theme: "grid",
          headStyles: {
            fillColor: [30, 27, 75],
            textColor: [255, 255, 255],
            fontStyle: "bold",
            fontSize: 7.2,
            halign: "center",
          },
          styles: {
            fontSize: 7.2,
            cellPadding: 3,
            lineColor: [226, 232, 240],
            lineWidth: 0.5,
          },
          columnStyles: {
            0: { halign: "center", cellWidth: 22 },
            1: { fontStyle: "bold", cellWidth: 150 },
            2: { halign: "right", cellWidth: 75 },
            3: { halign: "right", cellWidth: 75 },
            4: { halign: "right", fontStyle: "bold", cellWidth: 80 },
            5: { halign: "right", cellWidth: 65 },
            6: { halign: "right", cellWidth: 58 },
          },
          didParseCell: (dataCell) => {
            if (dataCell.row.index === cityTableRows.length - 1) {
              dataCell.cell.styles.fillColor = [30, 27, 75];
              dataCell.cell.styles.fontStyle = "bold";
              dataCell.cell.styles.textColor = [255, 255, 255];
            }
          },
          margin: { left: marginX, right: marginX },
        });
      } else {
        const yRows = tables.yoghurtCitySummaryItems.map((y, i) => [
          i + 1,
          y.city,
          y.greekQty.toLocaleString(),
          `Rs. ${y.greekVal.toFixed(2)}L`,
          y.skyrQty.toLocaleString(),
          `Rs. ${y.skyrVal.toFixed(2)}L`,
          y.fruitOtherQty.toLocaleString(),
          y.totalQty.toLocaleString(),
          `Rs. ${y.totalVal.toFixed(2)}L`,
          `${y.sharePct.toFixed(1)}%`,
        ]);

        yRows.push([
          "",
          "TOTAL GREEK, SKYR & YOGHURT DISPATCHES:",
          tables.yoghurtGrandGreekQty.toLocaleString(),
          `Rs. ${tables.yoghurtGrandGreekVal.toFixed(2)}L`,
          tables.yoghurtGrandSkyrQty.toLocaleString(),
          `Rs. ${tables.yoghurtGrandSkyrVal.toFixed(2)}L`,
          tables.yoghurtGrandFruitOtherQty.toLocaleString(),
          tables.yoghurtTotalQty.toLocaleString(),
          `Rs. ${tables.yoghurtTotalVal.toFixed(2)}L`,
          "100.0%",
        ]);

        autoTable(doc, {
          startY: curY,
          head: [
            [
              "#",
              "City / Depot Location",
              "Greek Yoghurt (Qty)",
              "Greek (₹ L)",
              "Skyr (Qty)",
              "Skyr (₹ L)",
              "Fruit & Other (Qty)",
              "Total Yoghurt (Units)",
              "Total Value (₹ Lakhs)",
              "Share %",
            ],
          ],
          body: yRows,
          theme: "grid",
          headStyles: {
            fillColor: [30, 27, 75],
            textColor: [255, 255, 255],
            fontStyle: "bold",
            fontSize: 6.8,
            halign: "center",
          },
          styles: {
            fontSize: 6.8,
            cellPadding: 2.4,
            lineColor: [226, 232, 240],
            lineWidth: 0.5,
          },
          columnStyles: {
            0: { halign: "center", cellWidth: 18 },
            1: { fontStyle: "bold", cellWidth: 80 },
            2: { halign: "right", cellWidth: 50 },
            3: { halign: "right", cellWidth: 46 },
            4: { halign: "right", cellWidth: 45 },
            5: { halign: "right", cellWidth: 46 },
            6: { halign: "right", cellWidth: 55 },
            7: { halign: "right", cellWidth: 55 },
            8: { halign: "right", fontStyle: "bold", cellWidth: 65 },
            9: { halign: "right", cellWidth: 45 },
          },
          didParseCell: (dataCell) => {
            if (dataCell.row.index === yRows.length - 1) {
              dataCell.cell.styles.fillColor = [30, 27, 75];
              dataCell.cell.styles.fontStyle = "bold";
              dataCell.cell.styles.textColor = [255, 255, 255];
            }
          },
          margin: { left: marginX, right: marginX },
        });
      }
    }
  }

  // ==========================================
  // PAGE 2: PURCHASE ORDER (PO) DISPATCH OVERVIEW (Only if PO Overview items exist)
  // ==========================================
  if (tables.poOverviewItems.length > 0) {
    doc.addPage();
    curY = 44;

  doc.setTextColor(6, 78, 59);
  doc.setFontSize(9.5);
  doc.setFont("helvetica", "bold");
  doc.text("3. PURCHASE ORDER (PO) DISPATCH OVERVIEW", marginX, curY);
  curY += 7;

  const poOverviewRows = tables.poOverviewItems.map((p) => [
    p.poNumber,
    p.city,
    p.channel,
    p.validity,
    `${p.itemsCount} SKUs`,
    p.totalQty.toLocaleString(),
    `Rs. ${p.orderVal.toFixed(2)}L`,
  ]);

  poOverviewRows.push([
    `TOTAL (${tables.totalOrdersCount} POs):`,
    "",
    "",
    "",
    `${tables.totalSkusCount} SKUs`,
    tables.totalVolumeUnits.toLocaleString(),
    `Rs. ${tables.totalOrderValueLakhs.toFixed(2)}L`,
  ]);

  autoTable(doc, {
    startY: curY,
    head: [["PO Number", "Depot / City", "Channel", "Validity", "Items", "Total Qty", "Order Value"]],
    body: poOverviewRows,
    theme: "grid",
    headStyles: {
      fillColor: [7, 94, 84],
      textColor: [255, 255, 255],
      fontStyle: "bold",
      fontSize: 7.5,
      halign: "center",
    },
    styles: {
      fontSize: 7,
      cellPadding: 3,
      lineColor: [226, 232, 240],
      lineWidth: 0.5,
    },
    columnStyles: {
      0: { fontStyle: "bold", cellWidth: 85, textColor: [15, 76, 129] },
      1: { cellWidth: 85 },
      2: { cellWidth: 70 },
      3: { cellWidth: 75 },
      4: { cellWidth: 65 },
      5: { halign: "right", cellWidth: 70 },
      6: { halign: "right", fontStyle: "bold", cellWidth: 70 },
    },
    didParseCell: (dataCell) => {
      if (dataCell.row.index === poOverviewRows.length - 1) {
        dataCell.cell.styles.fillColor = [241, 245, 249];
        dataCell.cell.styles.fontStyle = "bold";
        dataCell.cell.styles.textColor = [15, 23, 42];
      }
    },
    margin: { left: marginX, right: marginX },
  });
  }

  // ==========================================
  // PAGES 3+: EACH PO NUMBER-WISE SKU DETAILS
  // ==========================================
  if (tables.poDetails.length > 0) {
    doc.addPage();
    curY = 44;

  doc.setTextColor(6, 78, 59);
  doc.setFontSize(9.5);
  doc.setFont("helvetica", "bold");
  doc.text("4. EACH PO NUMBER-WISE SKU DETAILS & SPECIFICATIONS", marginX, curY);
  curY += 9;

  for (let idx = 0; idx < tables.poDetails.length; idx++) {
    const po = tables.poDetails[idx];

    const estimatedHeight = 16 + 14 + po.skus.length * 12 + 14;
    if (curY + Math.min(estimatedHeight, 80) > 780) {
      doc.addPage();
      curY = 44;
    }

    // Banner Bar
    doc.setFillColor(0, 34, 68); // Dark Navy #002244
    doc.rect(marginX, curY, contentW, 16, "F");

    doc.setTextColor(255, 255, 255);
    doc.setFontSize(7.5);
    doc.setFont("helvetica", "bold");
    const bannerTitle = `PO: ${po.poNumber} | Depot: ${po.city} | Channel: ${po.channel} | Validity: ${po.validity} | ${po.skus.length} SKUs (Total: ${po.totalQty.toLocaleString()} Units - Rs. ${po.poVal.toFixed(2)} Lakhs)`;
    doc.text(bannerTitle, marginX + 6, curY + 11);
    curY += 16;

    const skuRows = po.skus.map((s, sIdx) => [
      sIdx + 1,
      s.name,
      s.code || s.category,
      `${s.qty.toLocaleString()} Units`,
      `Rs. ${s.val.toFixed(2)}L`,
    ]);

    skuRows.push([
      "",
      `Subtotal for PO ${po.poNumber} (${po.skus.length} SKUs):`,
      "",
      `${po.totalQty.toLocaleString()} Units`,
      `Rs. ${po.poVal.toFixed(2)}L`,
    ]);

    autoTable(doc, {
      startY: curY,
      head: [["#", "Full SKU Specification Name", "Category / Code", "PO Quantity", "PO Value"]],
      body: skuRows,
      theme: "grid",
      headStyles: {
        fillColor: [15, 76, 129],
        textColor: [255, 255, 255],
        fontStyle: "bold",
        fontSize: 7,
        halign: "center",
      },
      styles: {
        fontSize: 6.8,
        cellPadding: 2.2,
        lineColor: [226, 232, 240],
        lineWidth: 0.5,
      },
      columnStyles: {
        0: { halign: "center", cellWidth: 22 },
        1: { cellWidth: 240, fontStyle: "bold" },
        2: { cellWidth: 95 },
        3: { halign: "right", cellWidth: 85 },
        4: { halign: "right", fontStyle: "bold", cellWidth: 83 },
      },
      didParseCell: (dataCell) => {
        if (dataCell.row.index === skuRows.length - 1) {
          dataCell.cell.styles.fillColor = [248, 250, 252];
          dataCell.cell.styles.fontStyle = "bold";
          dataCell.cell.styles.textColor = [15, 23, 42];
        }
      },
      margin: { left: marginX, right: marginX },
    });

    curY = (doc as any).lastAutoTable.finalY + 12;
  }

  // Grand Dispatch Total Banner at the end
  if (curY > 770) {
    doc.addPage();
    curY = 44;
  }

  doc.setFillColor(0, 18, 38); // Midnight Navy #001226
  doc.rect(marginX, curY, contentW, 18, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(8.5);
  doc.setFont("helvetica", "bold");
  doc.text(`GRAND DISPATCH TOTAL (${tables.totalOrdersCount} POs):`, marginX + 8, curY + 12);
  doc.text(`${tables.totalVolumeUnits.toLocaleString()} Units`, pageW - marginX - 110, curY + 12, {
    align: "right",
  });
  doc.text(`Rs. ${tables.totalOrderValueLakhs.toFixed(2)} Lakhs`, pageW - marginX - 10, curY + 12, {
    align: "right",
  });
  }

  // ==========================================
  // RUNNING HEADERS (PAGE 2+) & RUNNING FOOTERS
  // ==========================================
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);

    // Running Header for Page 2 and above
    if (i > 1) {
      doc.setFillColor(7, 94, 84); // #075E54 Dark Teal
      doc.rect(0, 0, pageW, 24, "F");

      doc.setFillColor(234, 170, 8); // #EAAA08 Gold Stripe
      doc.rect(0, 24, pageW, 2.5, "F");

      doc.setTextColor(255, 255, 255);
      doc.setFontSize(8);
      doc.setFont("helvetica", "bold");
      doc.text("MILKY MIST DAIRY FOODS LTD", marginX, 15);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(7.5);
      doc.text("PO INTELLIGENCE HUB", pageW / 2, 15, { align: "center" });

      doc.setFont("helvetica", "bold");
      doc.setTextColor(255, 255, 255);
      doc.text(`${tables.docTitle} | ${tables.tradeStr}`, pageW - marginX, 15, { align: "right" });
    }

    // Running Footer on ALL Pages
    doc.setDrawColor(203, 213, 225); // #CBD5E1
    doc.setLineWidth(0.5);
    doc.line(marginX, 818, pageW - marginX, 818);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text("Milky Mist Dairy Foods Ltd | Trade Intelligence Hub | Confidential", marginX, 829);
    doc.text(`Page ${i} of ${totalPages}`, pageW - marginX, 829, { align: "right" });
  }

  return doc;
}

export function downloadMilkyMistPdfReport(
  params: { data: any; config: ReportConfig; contact?: WhatsAppContact; report?: any },
  filename = "MilkyMist_Report.pdf"
) {
  const doc = buildPdfDoc(params);
  doc.save(filename);
}

export function getPdfBlobUrl(params: {
  data: any;
  config: ReportConfig;
  contact?: WhatsAppContact;
  report?: any;
}): string {
  const doc = buildPdfDoc(params);
  const blob = doc.output("blob");
  return URL.createObjectURL(blob);
}

export function getPdfBase64(params: {
  data: any;
  config: ReportConfig;
  contact?: WhatsAppContact;
  report?: any;
}): string {
  const doc = buildPdfDoc(params);
  return doc.output("datauristring").split(",")[1] || "";
}
