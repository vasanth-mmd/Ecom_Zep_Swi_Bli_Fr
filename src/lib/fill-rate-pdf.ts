import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { buildFillRateMatrix, frCellText, type FrBasis, type FrBreakdown, type FrColDim, type FrMetric, type FrCell } from "./fill-rate-matrix";

/* Renders the fill-rate heatmap (see fill-rate-matrix.ts) as a landscape PDF,
   coloured like the reference board: blue = fill rate up vs last month,
   red = down, dark red = no orders this month, "NEW" = new this month. */

export interface FillRatePdfOpts {
  basis?: FrBasis;
  breakdown: FrBreakdown;
  colDim?: FrColDim;
  metric?: FrMetric;
  anchorDate?: string;
  fromDate?: string;
  toDate?: string;
  selectedTrade?: string;
  selectedCity?: string;
  selectedRegion?: string;
  selectedCategory?: string;
  selectedSku?: string;
  onlyChannels?: string[];
  onlyStatuses?: string[];
  maxRows?: number; // cap long breakdowns (e.g. SKU) for a readable PDF
  recipientName?: string;
  recipientPhone?: string;
}

const BREAKDOWN_TITLE: Record<FrBreakdown, string> = {
  sku: "SKU",
  city: "City",
  region: "Region",
  day: "Day",
};

type RGB = [number, number, number];
const mix = (t: number, target: RGB): RGB => [
  Math.round(255 + (target[0] - 255) * t),
  Math.round(255 + (target[1] - 255) * t),
  Math.round(255 + (target[2] - 255) * t),
];
const BLUE: RGB = [37, 99, 235];
const RED: RGB = [220, 38, 38];
const GREEN: RGB = [22, 163, 74];

/** Background + text colour for one cell, matching the board's encoding. */
export function frCellStyle(c: FrCell): { fill: RGB | null; text: RGB; bold: boolean } {
  // Empty = no orders: a flat neutral grey with a visible "_" placeholder so it reads as "n/a", not a blank gap.
  if (c.state === "empty") return { fill: [236, 239, 243], text: [148, 163, 184], bold: true };

  // "fillrate" metric: colour by the fill-rate level (red = low, green = high; 90% is neutral).
  if (c.metric === "fillrate") {
    if (c.curFr === null) return { fill: [236, 239, 243], text: [148, 163, 184], bold: true };
    const pct = c.curFr * 100;
    if (pct >= 90) {
      const t = Math.min(1, (pct - 90) / 10);
      return { fill: mix(0.15 + 0.7 * t, GREEN), text: t > 0.6 ? [255, 255, 255] : [20, 83, 45], bold: t > 0.5 };
    }
    const t = Math.min(1, (90 - pct) / 35);
    return { fill: mix(0.15 + 0.8 * t, RED), text: t > 0.5 ? [255, 255, 255] : [153, 27, 27], bold: t > 0.4 };
  }

  if (c.state === "gone") return { fill: [185, 28, 28], text: [255, 255, 255], bold: true };
  if (c.state === "new") return { fill: [219, 234, 254], text: [30, 64, 175], bold: true };
  if (c.deltaPts === null || c.state === "flat") return { fill: null, text: [100, 116, 139], bold: false };
  const t = Math.min(1, Math.abs(c.deltaPts) / 25);
  const target = c.deltaPts > 0 ? BLUE : RED;
  return { fill: mix(0.15 + 0.75 * t, target), text: t > 0.55 ? [255, 255, 255] : (c.deltaPts > 0 ? [30, 58, 138] : [153, 27, 27]), bold: t > 0.4 };
}

export function buildFillRateDoc(data: any, opts: FillRatePdfOpts): jsPDF {
  const m = buildFillRateMatrix(data, opts);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 28;

  if (!m) {
    doc.setFontSize(14);
    doc.text("No fill-rate data for this selection.", marginX, 60);
    return doc;
  }

  const rowsToShow = opts.maxRows && m.rows.length > opts.maxRows ? m.rows.slice(0, opts.maxRows) : m.rows;
  const dimTitle = BREAKDOWN_TITLE[m.breakdown];

  // Header band
  doc.setFillColor(30, 58, 138);
  doc.rect(0, 0, pageW, 56, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(15);
  const colTitle = m.colDim === "category" ? "Category" : "Channel";
  const isFr = m.metric === "fillrate";
  doc.text(`${isFr ? "Fill Rate %" : "Fill-Rate Change"} by ${dimTitle} × ${colTitle}`, marginX, 24);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  const periodTxt = isFr ? `${m.periods.curLabel}` : `${m.periods.curLabel} vs ${m.periods.lastLabel} (points)`;
  doc.text(`${m.basis === "qty" ? "GRN qty ÷ PO qty" : "GRN ₹ ÷ PO ₹"}  ·  ${periodTxt}  ·  ${m.scopeLabel}`, marginX, 40);
  const summaryTxt = `${m.summary.rowsBelow} of ${m.rows.length} ${dimTitle} rows below ${isFr ? "90%" : "last period"}`;
  doc.setFontSize(9);
  doc.text(summaryTxt, pageW - marginX, 24, { align: "right" });
  if (opts.recipientName) doc.text(`For: ${opts.recipientName}${opts.recipientPhone ? " · " + opts.recipientPhone : ""}`, pageW - marginX, 40, { align: "right" });

  // Table: label + value columns + Overall + a "below" count. First body row is the ALL total.
  const head = [[dimTitle, ...m.columns, "OVERALL", "BELOW"]];
  const toRow = (r: typeof m.totalRow) => [r.label, ...r.cells.map(frCellText), frCellText(r.overall), `${r.belowCount}/${r.activeCount}`];
  const body = [toRow(m.totalRow), ...rowsToShow.map(toRow)];
  const overallCol = m.columns.length + 1;
  const belowCol = m.columns.length + 2;
  const narrow = m.columns.length > 9; // many category columns → shrink for fit

  autoTable(doc, {
    startY: 66,
    head,
    body,
    theme: "grid",
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: "bold", fontSize: narrow ? 6.5 : 8, halign: "center" },
    styles: { fontSize: narrow ? 6.5 : 8, cellPadding: narrow ? 2 : 3, halign: "right", lineColor: [226, 232, 240], lineWidth: 0.5, overflow: "linebreak" },
    columnStyles: {
      0: { halign: "left", fontStyle: "bold", cellWidth: m.breakdown === "sku" ? 150 : 86, textColor: [15, 23, 42] },
      [belowCol]: { halign: "center", fontStyle: "bold", textColor: [71, 85, 105], cellWidth: narrow ? 30 : 38 },
    },
    margin: { left: marginX, right: marginX },
    didParseCell: (d) => {
      if (d.section !== "body") return;
      const isTotal = d.row.index === 0;
      if (d.column.index === 0) {
        if (isTotal) {
          d.cell.styles.fillColor = [224, 231, 255];
          d.cell.styles.textColor = [30, 27, 75];
        }
        return;
      }
      if (d.column.index === belowCol) {
        if (isTotal) d.cell.styles.fillColor = [224, 231, 255];
        return;
      }
      const row = isTotal ? m.totalRow : rowsToShow[d.row.index - 1];
      const cell = d.column.index === overallCol ? row.overall : row.cells[d.column.index - 1];
      const st = frCellStyle(cell);
      if (st.fill) d.cell.styles.fillColor = st.fill;
      d.cell.styles.textColor = st.text;
      if (st.bold || d.column.index === overallCol || isTotal) d.cell.styles.fontStyle = "bold";
    },
  });

  // Legend
  let y = (doc as any).lastAutoTable.finalY + 14;
  if (y > doc.internal.pageSize.getHeight() - 24) {
    doc.addPage();
    y = 30;
  }
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    isFr
      ? "Numbers = fill rate % for the period (GRN ÷ PO).   Green = high (90%+) · Red = low · grey = no orders.   Lowest fill rate first."
      : "Numbers = change in fill rate vs last period (points).   Blue = improved · Red = dropped · Dark red “—” = no orders this period · NEW = new.   Biggest drops first.",
    marginX,
    y
  );
  return doc;
}

export function getFillRatePdfBase64(data: any, opts: FillRatePdfOpts): string {
  return buildFillRateDoc(data, opts).output("datauristring").split(",")[1] || "";
}

export function downloadFillRatePdf(data: any, opts: FillRatePdfOpts, filename = "MilkyMist_FillRate.pdf") {
  buildFillRateDoc(data, opts).save(filename);
}
