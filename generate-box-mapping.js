const XLSX = require("xlsx");
const fs = require("fs");
const path = require("path");

const excelPath = path.join(__dirname, "src/app/dashboard/Box_Qty/SKU_with_Units_per_Box.xlsx");
if (!fs.existsSync(excelPath)) {
  console.error("File not found:", excelPath);
  process.exit(1);
}

const wb = XLSX.readFile(excelPath);
const sheet = wb.Sheets[wb.SheetNames[0]];
const rows = XLSX.utils.sheet_to_json(sheet);

console.log(`Processing ${rows.length} SKU box definitions from Excel...`);

const codeMap = {};
const nameMap = {};

rows.forEach((r) => {
  const code = (r["SKU CODE"] || "").trim().toUpperCase();
  const name = (r["SKU NAME"] || "").trim();
  const units = Number(r["UNITS PER BOX"]);
  if (code && !isNaN(units)) {
    codeMap[code] = { code, name, unitsPerBox: units };
  }
  if (name && !isNaN(units)) {
    nameMap[name.toLowerCase()] = { code, name, unitsPerBox: units };
  }
});

const content = `// Auto-generated from SKU_with_Units_per_Box.xlsx in src/app/dashboard/Box_Qty/
// Defines units per box / carton for each SKU.
// Regenerate via: node generate-box-mapping.js

import { lookupMmd } from "./mmd-mapping";

export interface BoxQtyEntry {
  code: string;
  name: string;
  unitsPerBox: number;
}

export const BOX_QTY_BY_CODE: Record<string, BoxQtyEntry> = ${JSON.stringify(codeMap, null, 2)};

export const BOX_QTY_BY_NAME: Record<string, BoxQtyEntry> = ${JSON.stringify(nameMap, null, 2)};

/**
 * Normalizes SKU string for fuzzy matching
 */
function normalizeSku(str: string): string {
  return (str || "")
    .toLowerCase()
    .replace(/^milky\\s*mist\\s*/i, "")
    .replace(/[\\(\\)\\[\\]\\-_]/g, " ")
    .replace(/\\s+/g, " ")
    .trim();
}

/**
 * Looks up Box Qty details for a given SKU string or SKU Code.
 * Checks direct code, MMD mapped code, normalized name, and partial match.
 */
// Called per row on large tables — cache the answer per input and normalize
// the BOX_QTY_BY_NAME keys only once.
const boxCache = new Map<string, BoxQtyEntry | null>();
let normalizedBoxKeys: { normKey: string; entry: BoxQtyEntry }[] | null = null;

export function lookupBoxQty(skuOrCode: string): BoxQtyEntry | null {
  if (!skuOrCode) return null;
  const cached = boxCache.get(skuOrCode);
  if (cached !== undefined) return cached;
  const result = resolveBoxQty(skuOrCode);
  boxCache.set(skuOrCode, result);
  return result;
}

function resolveBoxQty(skuOrCode: string): BoxQtyEntry | null {
  const raw = skuOrCode.trim();
  const upperCode = raw.toUpperCase();

  // 1. Direct SKU Code match (e.g. ICCAST001, PAN0003)
  if (BOX_QTY_BY_CODE[upperCode]) {
    return BOX_QTY_BY_CODE[upperCode];
  }

  // 2. Direct Name match
  const lowerName = raw.toLowerCase();
  if (BOX_QTY_BY_NAME[lowerName]) {
    return BOX_QTY_BY_NAME[lowerName];
  }

  // 3. Resolve through MMD Mapping first
  const mmd = lookupMmd(raw);
  if (mmd && mmd.code) {
    const mmdUpper = mmd.code.trim().toUpperCase();
    if (BOX_QTY_BY_CODE[mmdUpper]) {
      return BOX_QTY_BY_CODE[mmdUpper];
    }
    if (mmd.name && BOX_QTY_BY_NAME[mmd.name.trim().toLowerCase()]) {
      return BOX_QTY_BY_NAME[mmd.name.trim().toLowerCase()];
    }
  }

  // 4. Normalized fuzzy search across BOX_QTY_BY_NAME
  const normRaw = normalizeSku(raw);
  if (!normalizedBoxKeys) {
    normalizedBoxKeys = Object.entries(BOX_QTY_BY_NAME).map(([key, entry]) => ({ normKey: normalizeSku(key), entry }));
  }
  for (const { normKey, entry } of normalizedBoxKeys) {
    if (normKey === normRaw || normRaw.includes(normKey) || normKey.includes(normRaw)) {
      return entry;
    }
  }

  return null;
}

/**
 * Format the box count given units and unitsPerBox.
 * e.g. 48 units @ 24/bx -> "2 boxes"
 *      50 units @ 24/bx -> "2.1 boxes"
 */
export function formatBoxQty(units: number, unitsPerBox: number | null | undefined): string {
  if (!units || !unitsPerBox || unitsPerBox <= 0) return "—";
  const boxes = units / unitsPerBox;
  if (Number.isInteger(boxes)) {
    return String(boxes) + " " + (boxes === 1 ? "box" : "boxes");
  }
  return boxes.toFixed(1) + " boxes";
}

/**
 * Compact box badge string, e.g. "2 bxs" or "2.1 bxs"
 */
export function formatBoxBadge(units: number, unitsPerBox: number | null | undefined): string {
  if (!units || !unitsPerBox || unitsPerBox <= 0) return "—";
  const boxes = units / unitsPerBox;
  if (Number.isInteger(boxes)) {
    return String(boxes) + " " + (boxes === 1 ? "bx" : "bxs");
  }
  return boxes.toFixed(1) + " bxs";
}

/**
 * Calculate numerical boxes (e.g. for aggregation)
 */
export function calculateBoxCount(units: number, unitsPerBox: number | null | undefined): number {
  if (!units || !unitsPerBox || unitsPerBox <= 0) return 0;
  return +(units / unitsPerBox).toFixed(2);
}
`;

const outputPath = path.join(__dirname, "src/lib/box-mapping.ts");
fs.writeFileSync(outputPath, content);
console.log(`Generated ${outputPath} with ${Object.keys(codeMap).length} codes!`);
