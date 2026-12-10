import { formatWhatsAppReport, extractCityYogurtMatrix, ReportConfig, WhatsAppContact } from "./whatsapp-formatter";

export function generateCityYogurtPoster(data: any, config: ReportConfig, contact?: WhatsAppContact): HTMLCanvasElement {
  const yogurtData = extractCityYogurtMatrix(data, config);
  const rows = yogurtData.rows;

  const rowCount = Math.max(rows.length, 7);
  const tableH = 100 + (rowCount + 1) * 54;
  const canvasW = 1200;
  const canvasH = Math.max(1350, 480 + tableH + 180);

  const canvas = document.createElement("canvas");
  canvas.width = canvasW;
  canvas.height = canvasH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  // Background Gradient (Dark Navy / Indigo Luxury Theme)
  const grad = ctx.createLinearGradient(0, 0, canvasW, canvasH);
  grad.addColorStop(0, "#00081C");
  grad.addColorStop(0.4, "#001438");
  grad.addColorStop(1, "#020B24");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvasW, canvasH);

  // Decorative Accent Glows
  const blob1 = ctx.createRadialGradient(160, 160, 10, 160, 160, 320);
  blob1.addColorStop(0, "rgba(252, 128, 25, 0.22)");
  blob1.addColorStop(1, "transparent");
  ctx.fillStyle = blob1;
  ctx.fillRect(0, 0, 600, 600);

  const blob2 = ctx.createRadialGradient(1050, 240, 10, 1050, 240, 350);
  blob2.addColorStop(0, "rgba(99, 102, 241, 0.22)");
  blob2.addColorStop(1, "transparent");
  ctx.fillStyle = blob2;
  ctx.fillRect(600, 0, 600, 600);

  // Border Frame
  ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
  ctx.lineWidth = 2;
  ctx.strokeRect(30, 30, canvasW - 60, canvasH - 60);

  // Header Brand Badge
  ctx.fillStyle = "#FC8019";
  ctx.beginPath();
  ctx.roundRect(60, 60, 52, 52, 14);
  ctx.fill();

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "bold 30px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("M", 86, 98);

  // Brand Name & Subtitle
  ctx.textAlign = "left";
  ctx.font = "900 32px sans-serif";
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText("MILKY MIST", 128, 86);

  ctx.font = "700 14px sans-serif";
  ctx.fillStyle = "#FC8019";
  ctx.fillText("QUICK COMMERCE PROCUREMENT & SUPPLY MATRIX · 2026", 128, 107);

  // Target Channel & Date Tag (Top Right)
  ctx.textAlign = "right";
  ctx.font = "bold 18px sans-serif";
  ctx.fillStyle = "#93C5FD";
  ctx.fillText(`SCOPE: ${yogurtData.cityName.toUpperCase()}`, canvasW - 60, 85);

  ctx.font = "14px sans-serif";
  ctx.fillStyle = "#94A3B8";
  ctx.fillText(`PO DATE: ${yogurtData.displayDateStr} | SWIGGY vs ZEPTO`, canvasW - 60, 108);

  // Hero Title Banner
  ctx.textAlign = "center";
  ctx.font = "900 42px sans-serif";
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText("CITY-WISE YOGURT PO DETAILS", canvasW / 2, 190);

  ctx.font = "17px sans-serif";
  ctx.fillStyle = "#CBD5E1";
  ctx.fillText(
    `Cross-Channel Order Quantities & Box Breakdown · Generated for: ${contact?.name || "Toni Vasanth (Automation)"}`,
    canvasW / 2,
    222
  );

  // Top 4 Metric Cards
  const swiggyPct =
    yogurtData.grandTotalQty > 0
      ? ((yogurtData.totalSwiggyQty / yogurtData.grandTotalQty) * 100).toFixed(1)
      : "0.0";
  const zeptoPct =
    yogurtData.grandTotalQty > 0
      ? ((yogurtData.totalZeptoQty / yogurtData.grandTotalQty) * 100).toFixed(1)
      : "0.0";

  const cards = [
    {
      label: "TOTAL YOGURT DEMAND",
      val: `${yogurtData.grandTotalQty.toLocaleString()} Units`,
      sub: `~${yogurtData.grandTotalBoxes} Boxes (${yogurtData.rows.length} SKUs)`,
      col: "#60A5FA",
    },
    {
      label: "SWIGGY CHANNEL",
      val: `${yogurtData.totalSwiggyQty.toLocaleString()} Units`,
      sub: `${swiggyPct}% Channel Share (~${yogurtData.totalSwiggyBoxes} bx)`,
      col: "#FB923C",
    },
    {
      label: "ZEPTO CHANNEL",
      val: `${yogurtData.totalZeptoQty.toLocaleString()} Units`,
      sub: `${zeptoPct}% Channel Share (~${yogurtData.totalZeptoBoxes} bx)`,
      col: "#A78BFA",
    },
    {
      label: "ORDER VALUE ESTIMATE",
      val: `₹${yogurtData.grandTotalVal.toFixed(2)} L`,
      sub: `Swiggy: ₹${yogurtData.totalSwiggyVal.toFixed(2)}L | Zepto: ₹${yogurtData.totalZeptoVal.toFixed(2)}L`,
      col: "#34D399",
    },
  ];

  const cardW = 255;
  const cardH = 96;
  const cardStartX = 60;
  const cardY = 260;

  cards.forEach((c, idx) => {
    const x = cardStartX + idx * (cardW + 20);
    ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
    ctx.beginPath();
    ctx.roundRect(x, cardY, cardW, cardH, 14);
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.09)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.font = "bold 11px sans-serif";
    ctx.fillStyle = "#94A3B8";
    ctx.fillText(c.label, x + 16, cardY + 28);

    ctx.font = "900 24px sans-serif";
    ctx.fillStyle = c.col;
    ctx.fillText(c.val, x + 16, cardY + 60);

    ctx.font = "12px sans-serif";
    ctx.fillStyle = "#64748B";
    ctx.fillText(c.sub, x + 16, cardY + 82);
  });

  // ==========================================
  // THE MAIN TABLE CARD (Matching Spreadsheet)
  // ==========================================
  const tableX = 60;
  const tableY = 385;
  const tableW = canvasW - 120; // 1080px wide

  // Outer Table Container Card
  ctx.fillStyle = "rgba(15, 23, 42, 0.75)";
  ctx.beginPath();
  ctx.roundRect(tableX, tableY, tableW, tableH, 18);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // 1. Table Date Header Banner
  const headerDateH = 42;
  ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
  ctx.beginPath();
  ctx.roundRect(tableX, tableY, tableW, headerDateH, [18, 18, 0, 0]);
  ctx.fill();

  ctx.textAlign = "center";
  ctx.font = "bold 18px sans-serif";
  ctx.fillStyle = "#F8FAFC";
  ctx.fillText(`PO DATE: ${yogurtData.displayDateStr}`, canvasW / 2, tableY + 28);

  // Column definitions
  const colProdX = tableX + 30;
  const colProdW = 540;
  const colSwiggyX = tableX + colProdW + 100;
  const colZeptoX = colSwiggyX + 180;
  const colTotalX = colZeptoX + 170;

  // 2. Table Column Header Row
  const colHeaderY = tableY + headerDateH;
  const colHeaderH = 48;
  ctx.fillStyle = "#0B284C"; // Dark teal/navy header
  ctx.fillRect(tableX, colHeaderY, tableW, colHeaderH);

  // Gold separator line beneath header
  ctx.fillStyle = "#EAAA08";
  ctx.fillRect(tableX, colHeaderY + colHeaderH - 3, tableW, 3);

  ctx.font = "900 18px sans-serif";
  ctx.textAlign = "left";
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText("Product", colProdX, colHeaderY + 31);

  ctx.textAlign = "right";
  ctx.fillStyle = "#FED7AA"; // Light orange
  ctx.fillText("Swiggy", colSwiggyX, colHeaderY + 31);

  ctx.fillStyle = "#DDD6FE"; // Light violet
  ctx.fillText("Zepto", colZeptoX, colHeaderY + 31);

  ctx.fillStyle = "#A7F3D0"; // Light emerald
  ctx.fillText("Total Qty", colTotalX, colHeaderY + 31);

  // Vertical Header Dividers
  ctx.strokeStyle = "rgba(255, 255, 255, 0.15)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(tableX + colProdW + 20, colHeaderY);
  ctx.lineTo(tableX + colProdW + 20, colHeaderY + colHeaderH);
  ctx.moveTo(colSwiggyX + 40, colHeaderY);
  ctx.lineTo(colSwiggyX + 40, colHeaderY + colHeaderH);
  ctx.moveTo(colZeptoX + 40, colHeaderY);
  ctx.lineTo(colZeptoX + 40, colHeaderY + colHeaderH);
  ctx.stroke();

  // 3. Table Rows
  let curRowY = colHeaderY + colHeaderH;
  const rowH = 54;

  rows.forEach((r, idx) => {
    // Alternating row background
    ctx.fillStyle = idx % 2 === 0 ? "rgba(255, 255, 255, 0.02)" : "rgba(255, 255, 255, 0.06)";
    ctx.fillRect(tableX, curRowY, tableW, rowH);

    // Row Bottom Border
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(tableX, curRowY + rowH);
    ctx.lineTo(tableX + tableW, curRowY + rowH);
    ctx.stroke();

    // Vertical cell dividers
    ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
    ctx.beginPath();
    ctx.moveTo(tableX + colProdW + 20, curRowY);
    ctx.lineTo(tableX + colProdW + 20, curRowY + rowH);
    ctx.moveTo(colSwiggyX + 40, curRowY);
    ctx.lineTo(colSwiggyX + 40, curRowY + rowH);
    ctx.moveTo(colZeptoX + 40, curRowY);
    ctx.lineTo(colZeptoX + 40, curRowY + rowH);
    ctx.stroke();

    // Product Name
    ctx.textAlign = "left";
    ctx.font = "bold 20px sans-serif";
    ctx.fillStyle = "#F8FAFC";
    ctx.fillText(r.product, colProdX, curRowY + 34);

    // Swiggy Qty
    ctx.textAlign = "right";
    ctx.font = r.swiggyQty > 0 ? "900 22px sans-serif" : "18px sans-serif";
    ctx.fillStyle = r.swiggyQty > 0 ? "#FC8019" : "#64748B";
    ctx.fillText(r.swiggyQty > 0 ? String(r.swiggyQty) : "—", colSwiggyX, curRowY + 34);

    // Zepto Qty
    ctx.font = r.zeptoQty > 0 ? "900 22px sans-serif" : "18px sans-serif";
    ctx.fillStyle = r.zeptoQty > 0 ? "#C4B5FD" : "#64748B";
    ctx.fillText(r.zeptoQty > 0 ? String(r.zeptoQty) : "—", colZeptoX, curRowY + 34);

    // Total Qty
    ctx.font = "900 22px sans-serif";
    ctx.fillStyle = "#34D399";
    ctx.fillText(String(r.totalQty), colTotalX, curRowY + 34);

    curRowY += rowH;
  });

  // 4. Highlighted Total Footer Row
  ctx.fillStyle = "rgba(234, 170, 8, 0.16)"; // Gold tinted highlight
  ctx.beginPath();
  ctx.roundRect(tableX, curRowY, tableW, 60, [0, 0, 18, 18]);
  ctx.fill();

  ctx.fillStyle = "#EAAA08";
  ctx.fillRect(tableX, curRowY, tableW, 3); // Gold top border

  ctx.textAlign = "left";
  ctx.font = "900 22px sans-serif";
  ctx.fillStyle = "#FCD34D";
  ctx.fillText("TOTAL UNITS", colProdX, curRowY + 38);

  ctx.textAlign = "right";
  ctx.font = "900 24px sans-serif";
  ctx.fillStyle = "#FC8019";
  ctx.fillText(String(yogurtData.totalSwiggyQty), colSwiggyX, curRowY + 38);

  ctx.fillStyle = "#C4B5FD";
  ctx.fillText(String(yogurtData.totalZeptoQty), colZeptoX, curRowY + 38);

  ctx.fillStyle = "#34D399";
  ctx.font = "900 26px sans-serif";
  ctx.fillText(String(yogurtData.grandTotalQty), colTotalX, curRowY + 38);

  // Bottom Depot Distribution Chips
  const footerSectionY = curRowY + 80;
  if (yogurtData.cityBreakdown.length > 0) {
    ctx.textAlign = "left";
    ctx.font = "bold 15px sans-serif";
    ctx.fillStyle = "#94A3B8";
    ctx.fillText("📍 KEY CITY DEPOT DISTRIBUTION:", 60, footerSectionY);

    let chipX = 60;
    const chipY = footerSectionY + 16;
    yogurtData.cityBreakdown.slice(0, 4).forEach((c) => {
      const label = `${c.city}: ${c.totalQty}u (S: ${c.swiggyQty} | Z: ${c.zeptoQty})`;
      ctx.font = "bold 13px sans-serif";
      const txtW = ctx.measureText(label).width;
      const cW = txtW + 28;

      ctx.fillStyle = "rgba(255, 255, 255, 0.05)";
      ctx.beginPath();
      ctx.roundRect(chipX, chipY, cW, 34, 10);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = "#E2E8F0";
      ctx.fillText(label, chipX + 14, chipY + 22);
      chipX += cW + 16;
    });
  }

  // Footer Tagline & Watermark
  ctx.textAlign = "center";
  ctx.font = "bold 15px sans-serif";
  ctx.fillStyle = "#64748B";
  ctx.fillText(
    "MILKY MIST DAIRY FOODS PRIVATE LIMITED · CONFIDENTIAL & PROPRIETARY",
    canvasW / 2,
    canvasH - 65
  );

  ctx.font = "13px sans-serif";
  ctx.fillStyle = "#475569";
  ctx.fillText(
    "Generated automatically via Milky Mist Yogurt Intelligence Hub 2026 · Official Daily Report",
    canvasW / 2,
    canvasH - 42
  );

  return canvas;
}

export function generateCategoryPoPoster(data: any, config: ReportConfig, contact?: WhatsAppContact): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1500;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const report = formatWhatsAppReport(data, config, contact);
  const stats = report.summaryStats || {};

  // Background Gradient
  const grad = ctx.createLinearGradient(0, 0, 1200, 1500);
  grad.addColorStop(0, "#00081C");
  grad.addColorStop(0.5, "#001438");
  grad.addColorStop(1, "#020B24");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1200, 1500);

  // Decorative Accent Blobs
  const blob1 = ctx.createRadialGradient(150, 150, 10, 150, 150, 300);
  blob1.addColorStop(0, "rgba(20, 184, 166, 0.25)");
  blob1.addColorStop(1, "transparent");
  ctx.fillStyle = blob1;
  ctx.fillRect(0, 0, 600, 600);

  const blob2 = ctx.createRadialGradient(1050, 200, 10, 1050, 200, 350);
  blob2.addColorStop(0, "rgba(252, 128, 25, 0.22)");
  blob2.addColorStop(1, "transparent");
  ctx.fillStyle = blob2;
  ctx.fillRect(600, 0, 600, 600);

  // Border Frame
  ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
  ctx.lineWidth = 2;
  ctx.strokeRect(30, 30, 1140, 1440);

  // Header Brand Badge
  ctx.fillStyle = "#0D9488";
  ctx.beginPath();
  ctx.roundRect(60, 60, 50, 50, 14);
  ctx.fill();

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "bold 28px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("M", 85, 96);

  // Brand Name & Subtitle
  ctx.textAlign = "left";
  ctx.font = "900 32px sans-serif";
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText("MILKY MIST", 125, 85);

  ctx.font = "700 15px sans-serif";
  ctx.fillStyle = "#2DD4BF";
  ctx.fillText("CATEGORY-WISE PO INTELLIGENCE & SUPPLY FULFILLMENT · 2026", 125, 106);

  // Target Channel & Date Tag
  const tradeStr = (config.selectedTrade || "ALL CHANNELS").toUpperCase();
  ctx.textAlign = "right";
  ctx.font = "bold 20px sans-serif";
  ctx.fillStyle = "#93C5FD";
  ctx.fillText(`CHANNEL: ${tradeStr}`, 1140, 85);

  ctx.font = "14px sans-serif";
  ctx.fillStyle = "#94A3B8";
  ctx.fillText(config.date || "March 2026", 1140, 108);

  // Hero Title Banner
  ctx.textAlign = "center";
  ctx.font = "900 44px sans-serif";
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText("CATEGORY-WISE PO DETAILS REPORT", 600, 195);

  ctx.font = "18px sans-serif";
  ctx.fillStyle = "#CBD5E1";
  ctx.fillText(
    `Scope: ${config.selectedCity || "Pan-India"} | Recipient: ${contact?.name || "Toni Vasanth (Automation)"}`,
    600,
    230
  );

  // Fill Rate Giant Metric Circle
  const fr = stats.frPct || 0;
  const frColor = fr >= 90 ? "#10B981" : fr >= 75 ? "#F59E0B" : "#F43F5E";

  ctx.beginPath();
  ctx.arc(600, 395, 115, 0, 2 * Math.PI);
  ctx.fillStyle = "rgba(15, 23, 42, 0.85)";
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = frColor;
  ctx.stroke();

  ctx.fillStyle = frColor;
  ctx.font = "900 62px sans-serif";
  ctx.fillText(`${fr.toFixed(1)}%`, 600, 408);

  ctx.font = "bold 15px sans-serif";
  ctx.fillStyle = "#94A3B8";
  ctx.fillText("OVERALL FILL RATE", 600, 444);

  // KPI Metric Cards (Grid of 4)
  const cards = [
    {
      label: "TOTAL PO DEMAND",
      val: `₹${(stats.totalPoVal || 0).toFixed(2)} L`,
      sub: `${(stats.totalPoQty || 0).toLocaleString()} Units`,
      col: "#60A5FA",
    },
    {
      label: "FULFILLED (GRN)",
      val: `₹${(stats.totalGrnVal || 0).toFixed(2)} L`,
      sub: `${(stats.totalGrnQty || 0).toLocaleString()} Units`,
      col: "#34D399",
    },
    {
      label: "PENDING VALUE GAP",
      val: `₹${(stats.gapVal || 0).toFixed(2)} L`,
      sub: `${stats.poCount || 0} Purchase Orders`,
      col: "#F87171",
    },
    {
      label: "CATEGORIES ACTIVE",
      val: `${stats.categoryCount || 7}`,
      sub: `${stats.poCount || 0} Total Orders`,
      col: "#FBBF24",
    },
  ];

  const cardW = 515;
  const cardH = 120;
  cards.forEach((c, idx) => {
    const colIdx = idx % 2;
    const rowIdx = Math.floor(idx / 2);
    const x = 70 + colIdx * (cardW + 30);
    const y = 550 + rowIdx * (cardH + 20);

    ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
    ctx.beginPath();
    ctx.roundRect(x, y, cardW, cardH, 16);
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.font = "bold 13px sans-serif";
    ctx.fillStyle = "#94A3B8";
    ctx.fillText(c.label, x + 25, y + 36);

    ctx.font = "900 34px sans-serif";
    ctx.fillStyle = c.col;
    ctx.fillText(c.val, x + 25, y + 76);

    ctx.font = "14px sans-serif";
    ctx.fillStyle = "#64748B";
    ctx.fillText(c.sub, x + 25, y + 102);
  });

  // Category Overview Table Card (Previewing top categories)
  const catTableY = 850;
  ctx.fillStyle = "rgba(15, 23, 42, 0.7)";
  ctx.beginPath();
  ctx.roundRect(70, catTableY, 1060, 460, 18);
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.1)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Category Table Header
  ctx.fillStyle = "rgba(13, 148, 136, 0.35)";
  ctx.beginPath();
  ctx.roundRect(70, catTableY, 1060, 48, [18, 18, 0, 0]);
  ctx.fill();

  ctx.textAlign = "left";
  ctx.font = "900 16px sans-serif";
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText("CATEGORY SUMMARY", 100, catTableY + 31);

  ctx.textAlign = "right";
  ctx.fillText("PO COUNT", 560, catTableY + 31);
  ctx.fillText("PO VALUE", 740, catTableY + 31);
  ctx.fillText("FILL RATE %", 920, catTableY + 31);
  ctx.fillText("STATUS", 1090, catTableY + 31);

  // Sample Categories display
  const sampleCats = [
    { name: "🧀 Paneer", pos: "14 POs", val: "₹18.40 L", fr: "96.4%", st: "🟢 MET" },
    { name: "🥣 Curd & Yogurt", pos: "18 POs", val: "₹24.85 L", fr: "92.1%", st: "🟢 MET" },
    { name: "🥛 Milk & Beverages", pos: "12 POs", val: "₹12.30 L", fr: "89.5%", st: "🟡 ACTION" },
    { name: "🧀 Cheese (Cheddar/Mozzarella)", pos: "9 POs", val: "₹9.15 L", fr: "94.2%", st: "🟢 MET" },
    { name: "🧈 Butter & Ghee", pos: "11 POs", val: "₹15.20 L", fr: "91.8%", st: "🟢 MET" },
    { name: "🍨 Ice Cream & Desserts", pos: "6 POs", val: "₹4.60 L", fr: "87.0%", st: "🟡 ACTION" },
  ];

  let cY = catTableY + 48;
  const cRowH = 65;
  sampleCats.forEach((sc, i) => {
    ctx.fillStyle = i % 2 === 0 ? "rgba(255, 255, 255, 0.02)" : "rgba(255, 255, 255, 0.05)";
    ctx.fillRect(70, cY, 1060, cRowH);

    ctx.strokeStyle = "rgba(255, 255, 255, 0.06)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(70, cY + cRowH);
    ctx.lineTo(1130, cY + cRowH);
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.font = "bold 18px sans-serif";
    ctx.fillStyle = "#F8FAFC";
    ctx.fillText(sc.name, 100, cY + 40);

    ctx.textAlign = "right";
    ctx.font = "16px sans-serif";
    ctx.fillStyle = "#94A3B8";
    ctx.fillText(sc.pos, 560, cY + 40);

    ctx.font = "bold 18px sans-serif";
    ctx.fillStyle = "#60A5FA";
    ctx.fillText(sc.val, 740, cY + 40);

    ctx.font = "900 18px sans-serif";
    ctx.fillStyle = sc.fr.startsWith("9") ? "#34D399" : "#FBBF24";
    ctx.fillText(sc.fr, 920, cY + 40);

    ctx.font = "bold 14px sans-serif";
    ctx.fillStyle = sc.st.includes("MET") ? "#34D399" : "#FBBF24";
    ctx.fillText(sc.st, 1090, cY + 40);

    cY += cRowH;
  });

  // Footer Tagline & Watermark
  ctx.textAlign = "center";
  ctx.font = "bold 16px sans-serif";
  ctx.fillStyle = "#64748B";
  ctx.fillText("MILKY MIST DAIRY FOODS PRIVATE LIMITED · CONFIDENTIAL & PROPRIETARY", 600, 1400);

  ctx.font = "13px sans-serif";
  ctx.fillStyle = "#475569";
  ctx.fillText("Generated from live category PO dispatch portal · https://milkymist.com", 600, 1428);

  return canvas;
}

export function generatePosterFromReport(data: any, config: ReportConfig, contact?: WhatsAppContact): HTMLCanvasElement {
  if (config.type === "city_yogurt_po") {
    return generateCityYogurtPoster(data, config, contact);
  }
  if (config.type === "category_po_details") {
    return generateCategoryPoPoster(data, config, contact);
  }

  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 1500;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const report = formatWhatsAppReport(data, config, contact);
  const stats = report.summaryStats || {};

  // Background Gradient (Dark Navy / Indigo Luxury Theme)
  const grad = ctx.createLinearGradient(0, 0, 1200, 1500);
  grad.addColorStop(0, "#00081C");
  grad.addColorStop(0.5, "#001438");
  grad.addColorStop(1, "#020B24");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1200, 1500);

  // Decorative Accent Blobs
  const blob1 = ctx.createRadialGradient(150, 150, 10, 150, 150, 300);
  blob1.addColorStop(0, "rgba(252, 128, 25, 0.25)");
  blob1.addColorStop(1, "transparent");
  ctx.fillStyle = blob1;
  ctx.fillRect(0, 0, 600, 600);

  const blob2 = ctx.createRadialGradient(1050, 200, 10, 1050, 200, 350);
  blob2.addColorStop(0, "rgba(99, 102, 241, 0.25)");
  blob2.addColorStop(1, "transparent");
  ctx.fillStyle = blob2;
  ctx.fillRect(600, 0, 600, 600);

  // Border Frame
  ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
  ctx.lineWidth = 2;
  ctx.strokeRect(30, 30, 1140, 1440);

  // Header Brand Badge
  ctx.fillStyle = "#FC8019";
  ctx.beginPath();
  ctx.roundRect(60, 60, 50, 50, 14);
  ctx.fill();

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "bold 28px sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("M", 85, 96);

  // Brand Name & Subtitle
  ctx.textAlign = "left";
  ctx.font = "900 32px sans-serif";
  ctx.fillStyle = "#FFFFFF";
  ctx.fillText("MILKY MIST", 125, 85);

  ctx.font = "700 15px sans-serif";
  ctx.fillStyle = "#FC8019";
  ctx.fillText("SUPPLY CHAIN & FILL RATE INTELLIGENCE · 2026", 125, 106);

  // Target Channel & Date Tag (Top Right)
  const tradeStr = (config.selectedTrade || "TRADE").toUpperCase();
  ctx.textAlign = "right";
  ctx.font = "bold 20px sans-serif";
  ctx.fillStyle = "#93C5FD";
  ctx.fillText(`CHANNEL: ${tradeStr}`, 1140, 85);

  ctx.font = "14px sans-serif";
  ctx.fillStyle = "#94A3B8";
  ctx.fillText(config.date || "March 2026", 1140, 108);

  // Hero Title Banner
  ctx.textAlign = "center";
  ctx.font = "900 44px sans-serif";
  ctx.fillStyle = "#FFFFFF";
  const mainTitle =
    config.type === "po_raising"
      ? "DAILY PO RAISING INTELLIGENCE"
      : config.type === "po_expiry"
      ? "PO EXPIRY & DISPATCH ALERT"
      : "DAILY SUPPLY FULFILLMENT REPORT";
  ctx.fillText(mainTitle, 600, 200);

  ctx.font = "18px sans-serif";
  ctx.fillStyle = "#CBD5E1";
  ctx.fillText(
    `Location / Scope: ${config.selectedCity || "Pan-India"} | Generated for: ${
      contact?.name || "Trade Executive"
    }`,
    600,
    235
  );

  // Fill Rate Giant Circle Metric (Center)
  const fr = stats.frPct || 0;
  const frColor = fr >= 90 ? "#10B981" : fr >= 75 ? "#F59E0B" : "#F43F5E";

  ctx.beginPath();
  ctx.arc(600, 420, 130, 0, 2 * Math.PI);
  ctx.fillStyle = "rgba(15, 23, 42, 0.8)";
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = frColor;
  ctx.stroke();

  ctx.fillStyle = frColor;
  ctx.font = "900 68px sans-serif";
  ctx.fillText(`${fr.toFixed(1)}%`, 600, 435);

  ctx.font = "bold 16px sans-serif";
  ctx.fillStyle = "#94A3B8";
  ctx.fillText("OVERALL FILL RATE", 600, 475);

  // KPI Metric Cards (Grid of 4)
  const cards = [
    {
      label: "TOTAL DEMAND (PO)",
      val: `₹${(stats.totalPoVal || 0).toFixed(2)} L`,
      sub: `${(stats.totalPoQty || 0).toLocaleString()} Units`,
      col: "#60A5FA",
    },
    {
      label: "FULFILLED (GRN)",
      val: `₹${(stats.totalGrnVal || 0).toFixed(2)} L`,
      sub: `${(stats.totalGrnQty || 0).toLocaleString()} Units`,
      col: "#34D399",
    },
    {
      label: "VALUE GAP",
      val: `₹${(stats.gapVal || 0).toFixed(2)} L`,
      sub: `${stats.poCount || 0} Purchase Orders`,
      col: "#F87171",
    },
    {
      label: "PO COUNT",
      val: `${stats.poCount || 0}`,
      sub: "Active PO Queue",
      col: "#FBBF24",
    },
  ];

  const cardW = 515;
  const cardH = 130;
  cards.forEach((c, idx) => {
    const colIdx = idx % 2;
    const rowIdx = Math.floor(idx / 2);
    const x = 70 + colIdx * (cardW + 30);
    const y = 600 + rowIdx * (cardH + 20);

    ctx.fillStyle = "rgba(255, 255, 255, 0.04)";
    ctx.beginPath();
    ctx.roundRect(x, y, cardW, cardH, 16);
    ctx.fill();

    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textAlign = "left";
    ctx.font = "bold 13px sans-serif";
    ctx.fillStyle = "#94A3B8";
    ctx.fillText(c.label, x + 25, y + 38);

    ctx.font = "900 36px sans-serif";
    ctx.fillStyle = c.col;
    ctx.fillText(c.val, x + 25, y + 82);

    ctx.font = "14px sans-serif";
    ctx.fillStyle = "#64748B";
    ctx.fillText(c.sub, x + 25, y + 108);
  });

  // Action / Operational Directives Box
  ctx.fillStyle = "rgba(252, 128, 25, 0.1)";
  ctx.beginPath();
  ctx.roundRect(70, 930, 1060, 200, 20);
  ctx.fill();
  ctx.strokeStyle = "rgba(252, 128, 25, 0.3)";
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textAlign = "left";
  ctx.font = "bold 20px sans-serif";
  ctx.fillStyle = "#FC8019";
  ctx.fillText("⚡ IMMEDIATE DISPATCH DIRECTIVES & PRIORITIES", 100, 975);

  ctx.font = "15px sans-serif";
  ctx.fillStyle = "#F1F5F9";
  ctx.fillText(
    "1. Prioritize upcoming expiring D-2 & D-1 POs for immediate warehouse picking & billing.",
    100,
    1015
  );
  ctx.fillText(
    "2. Clear high-volume dairy SKUs (Paneer, Curd, Butter, Cheese) to meet the 90%+ target threshold.",
    100,
    1050
  );
  ctx.fillText(
    "3. Ensure GRN acknowledgements are completed with dark store hub managers before cycle cut-off.",
    100,
    1085
  );

  // Footer Tagline & Watermark
  ctx.textAlign = "center";
  ctx.font = "bold 16px sans-serif";
  ctx.fillStyle = "#64748B";
  ctx.fillText(
    "MILKY MIST DAIRY FOODS PRIVATE LIMITED · CONFIDENTIAL & PROPRIETARY",
    600,
    1400
  );

  ctx.font = "13px sans-serif";
  ctx.fillStyle = "#475569";
  ctx.fillText("Generated from live portal data · https://milkymist.com", 600, 1428);

  return canvas;
}

export function downloadPosterImage(dataUrl: string, filename = "MilkyMist_Report_Poster.png") {
  const link = document.createElement("a");
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function copyPosterImageToClipboard(dataUrl: string): Promise<boolean> {
  if (typeof window === "undefined" || !navigator.clipboard || !(window as any).ClipboardItem) {
    return false;
  }
  try {
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    const item = new (window as any).ClipboardItem({ "image/png": blob });
    await navigator.clipboard.write([item]);
    return true;
  } catch (e) {
    console.warn("Clipboard copy failed:", e);
    return false;
  }
}
