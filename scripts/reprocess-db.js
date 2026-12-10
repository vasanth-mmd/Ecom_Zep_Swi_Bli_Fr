const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { PrismaClient } = require('@prisma/client');
const prisma = new PrismaClient();

const MONTH_ORDER = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MONTH_ABBR = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

const toYMD = (v) => {
  if (typeof v === "number" && v > 20000 && v < 60000) {
    const days = Math.floor(v);
    const dt = new Date(Date.UTC(1899, 11, 30 + days));
    return dt.getUTCFullYear() * 10000 + (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate();
  }
  if (v instanceof Date && !isNaN(+v)) {
    const istStr = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(v);
    return +istStr.replace(/-/g, "");
  }
  const s = String(v ?? "").trim();
  if (!s) return 0;
  let m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  if (m) return +m[1] * 10000 + +m[2] * 100 + +m[3];
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (m) return +m[3] * 10000 + +m[2] * 100 + +m[1];
  m = s.match(/^(\d{1,2})[- ]([A-Za-z]{3,9})[- ](\d{4})/);
  if (m) {
    const mon = MONTH_ABBR[m[2].slice(0, 3).toLowerCase()];
    if (mon) return +m[3] * 10000 + mon * 100 + +m[1];
  }
  const d = new Date(s);
  if (isNaN(+d)) return 0;
  const istStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  return +istStr.replace(/-/g, "");
};

const fmtYMD = (n) => {
  const s = String(n);
  return s.length === 8 ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : "";
};

const titleCase = (s) => String(s ?? "").trim().toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());

const shiftYmd = (ymd, dayDelta) => {
  if (!ymd || ymd < 19000101) return 0;
  const y = Math.floor(ymd / 10000);
  const m = Math.floor((ymd % 10000) / 100) - 1;
  const d = ymd % 100;
  const dt = new Date(Date.UTC(y, m, d));
  dt.setUTCDate(dt.getUTCDate() + dayDelta);
  return dt.getUTCFullYear() * 10000 + (dt.getUTCMonth() + 1) * 100 + dt.getUTCDate();
};

const standardizeStatus = (rawStatus, poQty, grnQty, expiryYmd, d2Cutoff) => {
  const s = rawStatus.trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (s === "GRN_DONE" || s === "GRN_COMP" || s.includes("GRN_DONE") || s.includes("GRN_COMP")) {
    return "GRN_DONE";
  }
  if (
    s === "COMPLETED" || s.includes("FULLY") ||
    (poQty > 0 && grnQty >= poQty)
  ) {
    return "COMPLETED";
  }
  if (s === "CANCELLED" || s.includes("CANCEL")) return "CANCELLED";
  if (s === "INVALID") return "INVALID";
  if (s === "CONFIRMED") return "CONFIRMED";
  if (s === "ASN_CREATED") return "ASN_CREATED";
  if (s === "PENDING_ACKNOWLEDGEMENT") return "PENDING_ACKNOWLEDGEMENT";
  if (s === "PENDING_GRN") return "PENDING_GRN";

  if (expiryYmd > 0 && expiryYmd <= d2Cutoff) {
    return "EXPIRED";
  }
  return "OPEN";
};

function getVal(o, ...keys) {
  if (!o) return undefined;
  for (const k of keys) {
    if (o[k] !== undefined && o[k] !== null && o[k] !== "") return o[k];
  }
  const objKeys = Object.keys(o);
  for (const target of keys) {
    const cleanTarget = target.toLowerCase().replace(/[\s_-]+/g, "");
    const foundKey = objKeys.find((k) => k.toLowerCase().replace(/[\s_-]+/g, "") === cleanTarget);
    if (foundKey && o[foundKey] !== undefined && o[foundKey] !== null && o[foundKey] !== "") {
      return o[foundKey];
    }
  }
  return undefined;
}

function buildFromRecords(recs) {
  const dims = { month: [], trade: [], region: [], city: [], category: [], status: [], sku: [], po: [] };
  const maps = { month: {}, trade: {}, region: {}, city: {}, category: {}, status: {}, sku: {} };
  const id = (dim, val) => {
    const m = maps[dim];
    if (!(val in m)) { m[val] = dims[dim].length; dims[dim].push(val); }
    return m[val];
  };
  const poMap = {};
  let poN = 0;
  const poId = (v) => {
    const k = String(v ?? "").trim();
    if (!(k in poMap)) { poMap[k] = poN++; dims.po.push(k); }
    return poMap[k];
  };
  const firstRec = recs[0] || {};
  const allKeys = Object.keys(firstRec);
  const explicitPoKey = allKeys.find((k) => /po\s*num/i.test(k) || /po_num/i.test(k) || /po\s*no/i.test(k) || /^po$/i.test(k)) || allKeys[0] || "";

  let maxPoDate = 0;
  for (const o of recs) {
    const ymd = toYMD(getVal(o, "Po Date", "PO Date", "po_date", "PoDate", "PoCreatedAt", "po_created_at", "Date", "CreatedAt"));
    if (ymd > maxPoDate) maxPoDate = ymd;
  }
  const d2Cutoff = shiftYmd(maxPoDate, -2);
  console.log(`Max PO Date: ${maxPoDate}, D-2 Cutoff: ${d2Cutoff}`);

  const rows = [];
  for (const o of recs) {
    const rawStatus = String(getVal(o, "PO Status", "po_status", "POStatus", "Status", "status", "OrderStatus") ?? "").trim();
    const city = titleCase(getVal(o, "City", "city", "Facility", "facility", "Location", "Destination") ?? "General");
    const region = o["Region"] ? titleCase(o["Region"]) : "General";
    const trade = String(getVal(o, "Trade", "trade", "Platform", "platform", "Channel", "Entity", "Customer") || "Swiggy").trim();

    let month = String(getVal(o, "Month", "month") ?? "").trim();
    const poDateVal = getVal(o, "Po Date", "PO Date", "po_date", "PoDate", "PoCreatedAt", "po_created_at", "Date", "CreatedAt");
    const poDateYmd = toYMD(poDateVal);
    if (!month && poDateYmd > 0) {
      const monIdx = Math.floor((poDateYmd % 10000) / 100) - 1;
      if (monIdx >= 0 && monIdx < MONTH_ORDER.length) {
        month = MONTH_ORDER[monIdx];
      }
    }
    if (!month) month = "General";

    const expiryDateVal = getVal(
      o,
      "Po Expiry Date",
      "PO Expiry Date",
      "PoExpiryDate",
      "po_expiry_date",
      "Expiry Date",
      "ExpiryDate",
      "expiry_date",
      "PO Expiry",
      "PoExpiry",
      "Expiry",
      "Exp Date"
    );
    const expiryYmd = toYMD(expiryDateVal);
    const sku = String(getVal(o, "SKU Name", "SKU_Name", "sku_name", "SkuName", "SKU Code", "SkuCode", "Item Name", "Product Name") ?? "").trim();
    const poNum = getVal(o, "PO Number", "PO_Number", "po_number", "PoNumber", "PO No", "PoNo", "PONumber") ?? (explicitPoKey ? o[explicitPoKey] : "") ?? "";
    const poQty = Math.round(+getVal(o, "PO Qty", "PO_Qty", "po_qty", "PoQty", "OrderQty", "OrderedQty", "Quantity", "Qty") || 0);
    const poVal = +(+getVal(o, "Po Value", "PO Value", "PO_Value", "po_value", "PoValue", "PolineValue", "PoLineValue", "PoAmount", "PO Amount", "Amount") || 0).toFixed(4);
    const grnQty = Math.round(+getVal(o, "GRN Qty", "GRN_Qty", "grn_qty", "GrnQty", "ReceivedQty", "DeliveredQty") || 0);
    const grnVal = +(+getVal(o, "GRN Value", "GRN_Value", "grn_value", "GrnValue", "ReceivedValue", "DeliveredValue") || 0).toFixed(4);
    const category = String(getVal(o, "Category", "category", "Category Name", "Item Category") ?? "").trim() || "General";

    // Blinkit keeps its own sheet names, as in src/lib/po-status.ts
    const blinkitName = /blinkit/i.test(trade)
      ? (/fully/i.test(rawStatus) ? "PO Fully Serviced" : /partial/i.test(rawStatus) ? "PO Partially Serviced" : /zero/i.test(rawStatus) ? "Zero Fill PO" : null)
      : null;
    const status = blinkitName || standardizeStatus(rawStatus, poQty, grnQty, expiryYmd, d2Cutoff);

    rows.push([
      id("month", month),
      id("trade", trade),
      id("region", region),
      id("city", city),
      id("category", category),
      id("status", status),
      id("sku", sku),
      poQty,
      poVal,
      grnQty,
      grnVal,
      poDateYmd,
      poId(poNum),
      expiryYmd,
    ]);
  }

  const order = dims.month.map((m) => MONTH_ORDER.indexOf(m));
  const perm = dims.month.map((_, i) => i).sort((a, b) => order[a] - order[b]);
  const remap = {};
  perm.forEach((oldI, newI) => { remap[oldI] = newI; });
  dims.month = perm.map((oldI) => dims.month[oldI]);
  rows.forEach((r) => { r[0] = remap[r[0]]; });

  const ymds = rows.map((r) => r[11]).filter((y) => y > 0);
  let dmin = ymds.length ? ymds[0] : 0;
  let dmax = ymds.length ? ymds[0] : 0;
  for (let i = 1; i < ymds.length; i++) {
    if (ymds[i] < dmin) dmin = ymds[i];
    if (ymds[i] > dmax) dmax = ymds[i];
  }
  return {
    meta: {
      rows: rows.length,
      generated: new Date().toISOString().slice(0, 19).replace("T", " "),
      value_unit: "lakh",
      po_count: poN,
      date_min: fmtYMD(dmin) || "2000-01-01",
      date_max: fmtYMD(dmax) || "2099-12-31",
    },
    dims, rows,
  };
}

async function run() {
  const filePath = path.join(__dirname, '..', 'Verify', 'Trade FR 2026 (31).xlsx');
  console.log('Reading Excel file:', filePath);
  const wb = XLSX.readFile(filePath, { cellDates: true });
  const rawSheet = wb.Sheets['Raw Data'] || wb.Sheets[wb.SheetNames[0]];
  const recs = XLSX.utils.sheet_to_json(rawSheet, { defval: '' });
  console.log('Total Raw records:', recs.length);

  const dataset = buildFromRecords(recs);
  console.log('Dataset generated. Dims status:', dataset.dims.status);
  console.log('Saving to Neon database...');

  const stored = { ...dataset, _source: 'upload' };
  const json = JSON.stringify(stored);
  await prisma.dataset.upsert({
    where: { id: 1 },
    update: { json },
    create: { id: 1, json },
  });
  console.log('Saved to Neon database successfully!');

  // Also save to public/app/data.json as fallback
  const publicPath = path.join(__dirname, '..', 'public', 'app', 'data.json');
  fs.writeFileSync(publicPath, JSON.stringify(dataset));
  console.log('Saved to public/app/data.json successfully!');

  await prisma.$disconnect();
}

run().catch(e => {
  console.error('Error updating database:', e);
  process.exit(1);
});
