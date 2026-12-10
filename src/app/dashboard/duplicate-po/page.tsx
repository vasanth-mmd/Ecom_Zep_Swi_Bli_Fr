"use client";
import { fmtIN } from "@/lib/format";
import { loadDataset } from "@/lib/use-dataset";
import { facetOptions } from "@/lib/filter-cascade";

import { useEffect, useMemo, useState, useRef } from "react";
import UploadButton from "../upload-button";
import SyncStatus from "../sync-status";
import { matchSkuIcon } from "@/lib/sku-icon";
import { mmdGroup } from "@/lib/mmd-mapping";
import { lookupDepoByCity } from "@/lib/depo-mapping";
import { getTodayYmd, shiftYmd } from "@/lib/date-range";

/* Row shape from /api/data:
   [0: month, 1: trade, 2: region, 3: city, 4: category, 5: status, 6: sku,
    7: poQty, 8: poVal, 9: grnQty, 10: grnVal, 11: poDateYmd, 12: poId, 13: expiryYmd] */

type RawData = {
  meta: any;
  dims: {
    month: string[];
    trade: string[];
    region: string[];
    city: string[];
    category: string[];
    status: string[];
    sku: string[];
    po: string[];
  };
  rows: number[][];
};

// Formatter helpers
const L = (n: number, d = 0) =>
  fmtIN((n || 0), d, d);
const L2 = (n: number) =>
  fmtIN((n || 0), 2, 2);
const LVal = (n: number) =>
  `₹${fmtIN((n || 0), 2, 2)} L`;

// Spreading 100k+ dates into Math.max/Math.min overflows the call stack.
const ymdBounds = (rows: number[][]) => {
  let min = Infinity, max = 0;
  for (const r of rows) {
    const y = r[11];
    if (y > 0) {
      if (y < min) min = y;
      if (y > max) max = y;
    }
  }
  return { min, max };
};

const ymdToDateStr = (n: number) => {
  const s = String(n);
  return s.length === 8 ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : "—";
};

const ymdToDisplayDate = (n: number) => {
  const s = String(n);
  if (s.length !== 8) return { dateStr: "—", dayName: "" };
  const y = +s.slice(0, 4);
  const m = +s.slice(4, 6) - 1;
  const d = +s.slice(6, 8);
  const dt = new Date(Date.UTC(y, m, d));
  const dayName = dt.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
  const monName = dt.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return {
    dateStr: `${d.toString().padStart(2, "0")} ${monName} ${y}`,
    dayName,
  };
};

const dateToYmd = (s: string) => (s ? +s.replaceAll("-", "") : 0);

// Audit Types
export type AuditType =
  | "FULL_PO_DUPE" // 100% of all SKU names and quantities match in the PO!
  | "PARTIAL_PO_DUPE" // Partial / single SKU lines match within the PO
  | "AMENDED_PO" // Same PO Number with modified/revised SKU quantities
  | "CROSS_PO_FULL" // Two distinct PO numbers with 100% identical SKU basket & quantities on same date
  | "CROSS_PO_PARTIAL"; // Two distinct PO numbers with individual SKU duplicate raising

export interface SkuLineDetail {
  skuName: string;
  category: string;
  mmdBrand: string;
  line1Qty: number;
  line1Val: number;
  line2Qty: number;
  line2Val: number;
  line1Status: string;
  line2Status: string;
  isSameQty: boolean;
  qtyDelta: number;
  riskVal: number;
}

export interface PoAuditRecord {
  id: string;
  auditType: AuditType;
  trade: string;
  city: string;
  depo: string;
  state: string;
  poNumber: string;
  secondaryPoNumber?: string;
  poDateYmd: number;
  totalSkusInPo: number;
  matchedSkuCount: number;
  amendedSkuCount: number;
  is100PercentMatch: boolean;
  totalPoQty: number;
  totalPoVal: number;
  riskVal: number; // Value at risk
  isGateRisk: boolean; // True if any line is OPEN
  primarySkuName: string; // Representative SKU name
  skuBreakdown: SkuLineDetail[];
  recommendation: string;
}

export default function DuplicateAndAmendedPoPage() {
  const [data, setData] = useState<RawData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedTrade, setSelectedTrade] = useState<string>("ALL");
  const [selectedCategoryTab, setSelectedCategoryTab] = useState<string>("ALL");
  const [matchingScope, setMatchingScope] = useState<"ALL" | "100_PERCENT" | "PARTIAL">("ALL");
  const [datePreset, setDatePreset] = useState<string>("30D");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [cityFilter, setCityFilter] = useState<string>("ALL");
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [inspectRecord, setInspectRecord] = useState<PoAuditRecord | null>(null);
  const [copySuccess, setCopySuccess] = useState(false);

  // Load Data
  useEffect(() => {
    loadDataset()
      .then((d: RawData | null) => {
        setData(d);
        if (d && d.rows && d.rows.length) {
          const { max: maxD } = ymdBounds(d.rows);
          const min30 = shiftYmd(maxD, -30);
          setStartDate(ymdToDateStr(min30));
          setEndDate(ymdToDateStr(maxD));
        }
      })
      .catch((e) => console.error("Error loading data:", e))
      .finally(() => setLoading(false));
  }, []);

  // Handle Preset Change
  const applyPreset = (preset: string) => {
    setDatePreset(preset);
    if (!data || !data.rows.length) return;
    const { min: minD, max: maxD } = ymdBounds(data.rows);
    if (preset === "7D") {
      setStartDate(ymdToDateStr(shiftYmd(maxD, -7)));
      setEndDate(ymdToDateStr(maxD));
    } else if (preset === "30D") {
      setStartDate(ymdToDateStr(shiftYmd(maxD, -30)));
      setEndDate(ymdToDateStr(maxD));
    } else if (preset === "MTD") {
      const s = String(maxD);
      const mtdStart = +`${s.slice(0, 6)}01`;
      setStartDate(ymdToDateStr(mtdStart));
      setEndDate(ymdToDateStr(maxD));
    } else if (preset === "ALL") {
      setStartDate(ymdToDateStr(minD));
      setEndDate(ymdToDateStr(maxD));
    }
  };

  // Build Comprehensive PO-Level Audit Records
  const allAuditRecords = useMemo(() => {
    if (!data || !data.rows || !data.dims) return [];

    const { dims, rows } = data;
    const records: PoAuditRecord[] = [];
    const getStatusStr = (sIdx: number) => dims.status[sIdx] || "UNKNOWN";

    // ─────────────────────────────────────────────────────────────
    // 1. PO-LEVEL GROUPING (SAME PO NUMBER)
    // ─────────────────────────────────────────────────────────────
    const poGroups = new Map<number, number[]>();
    for (let i = 0; i < rows.length; i++) {
      const poId = rows[i][12];
      if (!poGroups.has(poId)) poGroups.set(poId, []);
      poGroups.get(poId)!.push(i);
    }

    let poCounter = 1;
    for (const [poId, pRows] of poGroups.entries()) {
      const poNumber = dims.po[poId];
      const firstRow = rows[pRows[0]];
      const trade = dims.trade[firstRow[1]] || "Unknown";
      const city = dims.city[firstRow[3]] || "General";
      const depoInfo = lookupDepoByCity(city);
      const state = depoInfo?.state || dims.region[firstRow[2]] || "India";
      const poDateYmd = firstRow[11];

      // Group rows by SKU within this PO
      const skuMap = new Map<number, number[]>();
      for (const idx of pRows) {
        const skuId = rows[idx][6];
        if (!skuMap.has(skuId)) skuMap.set(skuId, []);
        skuMap.get(skuId)!.push(idx);
      }

      const skuBreakdown: SkuLineDetail[] = [];
      let matchedSkuCount = 0;
      let amendedSkuCount = 0;
      let totalPoQty = 0;
      let totalPoVal = 0;
      let riskVal = 0;
      let isGateRisk = false;

      for (const [skuId, indices] of skuMap.entries()) {
        const skuName = dims.sku[skuId];
        const category = dims.category[rows[indices[0]][4]] || "General";
        const mmdBrand = mmdGroup(skuName).name;

        // Sum quantities for this SKU
        for (const idx of indices) {
          totalPoQty += rows[idx][7];
          totalPoVal += rows[idx][8];
          if (rows[idx][5] !== undefined && getStatusStr(rows[idx][5]) === "OPEN") {
            isGateRisk = true;
          }
        }

        // Check if this SKU appears more than once in this PO
        if (indices.length > 1) {
          const r1 = rows[indices[0]];
          const r2 = rows[indices[1]];
          const isSameQty = indices.every((idx) => rows[idx][7] === r1[7]);
          const qtyDelta = r2[7] - r1[7];
          const skuRiskVal = isSameQty ? r2[8] : +Math.abs(r2[8] - r1[8]).toFixed(4);

          if (isSameQty) {
            matchedSkuCount++;
          } else {
            amendedSkuCount++;
          }
          riskVal += skuRiskVal;

          skuBreakdown.push({
            skuName,
            category,
            mmdBrand,
            line1Qty: r1[7],
            line1Val: r1[8],
            line2Qty: r2[7],
            line2Val: r2[8],
            line1Status: getStatusStr(r1[5]),
            line2Status: getStatusStr(r2[5]),
            isSameQty,
            qtyDelta,
            riskVal: skuRiskVal,
          });
        }
      }

      // If this PO has any duplicated or amended SKU lines
      if (skuBreakdown.length > 0) {
        const totalSkusInPo = skuMap.size;
        const is100PercentMatch = matchedSkuCount === totalSkusInPo && totalSkusInPo > 0;

        let auditType: AuditType = "PARTIAL_PO_DUPE";
        if (is100PercentMatch) {
          auditType = "FULL_PO_DUPE";
        } else if (matchedSkuCount === 0 && amendedSkuCount > 0) {
          auditType = "AMENDED_PO";
        }

        records.push({
          id: `PO-AUDIT-${poCounter++}`,
          auditType,
          trade,
          city,
          depo: depoInfo?.depo || `${city} Hub`,
          state,
          poNumber,
          poDateYmd,
          totalSkusInPo,
          matchedSkuCount,
          amendedSkuCount,
          is100PercentMatch,
          totalPoQty,
          totalPoVal: +totalPoVal.toFixed(4),
          riskVal: +riskVal.toFixed(4),
          isGateRisk,
          primarySkuName: skuBreakdown[0]?.skuName || "Multiple SKUs",
          skuBreakdown,
          recommendation: is100PercentMatch
            ? `🌟 100% Full PO Duplicate: ALL ${totalSkusInPo} SKUs and quantities in PO #${poNumber} are completely duplicated! Do not double-pack this order.`
            : matchedSkuCount > 0
            ? `📑 Partial SKU Duplicate: ${matchedSkuCount} of ${totalSkusInPo} SKUs in PO #${poNumber} have repeat identical quantities. Reconcile duplicate lines before packing.`
            : `🔄 Amended PO: ${amendedSkuCount} SKUs in PO #${poNumber} have revised order quantities. Dispatch amended quantities only.`,
        });
      }
    }

    // ─────────────────────────────────────────────────────────────
    // 2. CROSS-PO AUDITING (DISTINCT POS ON SAME DATE & CITY)
    // ─────────────────────────────────────────────────────────────
    const crossMap = new Map<string, number[]>();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r[11] > 0) {
        const crossKey = `${r[1]}|${r[3]}|${r[11]}`;
        if (!crossMap.has(crossKey)) crossMap.set(crossKey, []);
        crossMap.get(crossKey)!.push(i);
      }
    }

    let crossCounter = 1;
    for (const [key, rowIndices] of crossMap.entries()) {
      const poMap = new Map<number, number[]>();
      for (const idx of rowIndices) {
        const poId = rows[idx][12];
        if (!poMap.has(poId)) poMap.set(poId, []);
        poMap.get(poId)!.push(idx);
      }

      if (poMap.size > 1) {
        // Check for pairs of distinct POs with identical SKU basket
        const poEntries = Array.from(poMap.entries());
        for (let i = 0; i < poEntries.length - 1; i++) {
          for (let j = i + 1; j < poEntries.length; j++) {
            const [poAId, rowsA] = poEntries[i];
            const [poBId, rowsB] = poEntries[j];

            const skusA = new Map(rowsA.map((idx) => [rows[idx][6], rows[idx][7]]));
            const skusB = new Map(rowsB.map((idx) => [rows[idx][6], rows[idx][7]]));

            // Check if exact same SKUs and quantities
            let isExactBasketMatch = skusA.size === skusB.size && skusA.size > 0;
            if (isExactBasketMatch) {
              for (const [sId, qA] of skusA.entries()) {
                if (skusB.get(sId) !== qA) {
                  isExactBasketMatch = false;
                  break;
                }
              }
            }

            if (isExactBasketMatch) {
              const poANum = dims.po[poAId];
              const poBNum = dims.po[poBId];
              const r0 = rows[rowsA[0]];
              const city = dims.city[r0[3]] || "General";
              const depoInfo = lookupDepoByCity(city);
              const poDateYmd = r0[11];
              const totalValB = rowsB.reduce((acc, idx) => acc + rows[idx][8], 0);
              const totalQty = rowsA.reduce((acc, idx) => acc + rows[idx][7], 0) + rowsB.reduce((acc, idx) => acc + rows[idx][7], 0);

              const skuBreakdown: SkuLineDetail[] = rowsA.map((idx) => {
                const sId = rows[idx][6];
                const skuName = dims.sku[sId];
                const matchBIdx = rowsB.find((bIdx) => rows[bIdx][6] === sId);
                const rB = matchBIdx !== undefined ? rows[matchBIdx] : rows[idx];
                return {
                  skuName,
                  category: dims.category[rows[idx][4]] || "General",
                  mmdBrand: mmdGroup(skuName).name,
                  line1Qty: rows[idx][7],
                  line1Val: rows[idx][8],
                  line2Qty: rB[7],
                  line2Val: rB[8],
                  line1Status: getStatusStr(rows[idx][5]),
                  line2Status: getStatusStr(rB[5]),
                  isSameQty: true,
                  qtyDelta: 0,
                  riskVal: rB[8],
                };
              });

              records.push({
                id: `CROSS-BASKET-${crossCounter++}`,
                auditType: "CROSS_PO_FULL",
                trade: dims.trade[r0[1]] || "Unknown",
                city,
                depo: depoInfo?.depo || `${city} Hub`,
                state: depoInfo?.state || dims.region[r0[2]] || "India",
                poNumber: poANum,
                secondaryPoNumber: poBNum,
                poDateYmd,
                totalSkusInPo: skusA.size,
                matchedSkuCount: skusA.size,
                amendedSkuCount: 0,
                is100PercentMatch: true,
                totalPoQty: totalQty,
                totalPoVal: +rowsA.reduce((acc, idx) => acc + rows[idx][8], 0).toFixed(4),
                riskVal: +totalValB.toFixed(4),
                isGateRisk: rowsA.some((idx) => getStatusStr(rows[idx][5]) === "OPEN") || rowsB.some((idx) => getStatusStr(rows[idx][5]) === "OPEN"),
                primarySkuName: skuBreakdown[0]?.skuName || "Full Basket",
                skuBreakdown,
                recommendation: `🚨 Cross-PO 100% Basket Duplicate: PO #${poANum} and PO #${poBNum} share the exact same ${skusA.size} SKUs & quantities on the same date! Hold secondary PO at warehouse gate.`,
              });
            }
          }
        }
      }
    }

    records.sort((a, b) => b.poDateYmd - a.poDateYmd);
    return records;
  }, [data]);

  // Extract unique available trades & cities
  const availableTrades = useMemo(() => {
    if (!data || !data.dims.trade) return [];
    return data.dims.trade;
  }, [data]);

  const availableCities = useMemo(() => {
    if (!data || !data.dims.city) return [];
    // Connected filter: only the cities of the chosen platform (the picked city stays listed)
    const left = facetOptions(data, { trade: selectedTrade, city: cityFilter }).city;
    return [...left].sort();
  }, [data, selectedTrade, cityFilter]);

  // Filtered Records based on controls
  const filteredRecords = useMemo(() => {
    const startYmd = dateToYmd(startDate);
    const endYmd = dateToYmd(endDate);
    const qLower = searchQuery.trim().toLowerCase();

    return allAuditRecords.filter((rec) => {
      // 1. Trade filter
      if (selectedTrade !== "ALL" && rec.trade.toLowerCase() !== selectedTrade.toLowerCase()) {
        return false;
      }

      // 2. Matching Scope Filter (User specification: All SKUs vs Partial)
      if (matchingScope === "100_PERCENT" && !rec.is100PercentMatch) return false;
      if (matchingScope === "PARTIAL" && rec.is100PercentMatch) return false;

      // 3. Category Tab Filter
      if (selectedCategoryTab === "FULL_PO_DUPE" && rec.auditType !== "FULL_PO_DUPE" && rec.auditType !== "CROSS_PO_FULL")
        return false;
      if (selectedCategoryTab === "PARTIAL_PO_DUPE" && rec.auditType !== "PARTIAL_PO_DUPE") return false;
      if (selectedCategoryTab === "AMENDED_PO" && rec.auditType !== "AMENDED_PO") return false;
      if (selectedCategoryTab === "OPEN_GATE_RISK" && !rec.isGateRisk) return false;

      // 4. Date range
      if (startYmd > 0 && rec.poDateYmd < startYmd) return false;
      if (endYmd > 0 && rec.poDateYmd > endYmd) return false;

      // 5. City filter
      if (cityFilter !== "ALL" && rec.city.toLowerCase() !== cityFilter.toLowerCase()) return false;

      // 6. Status filter
      if (statusFilter !== "ALL") {
        const hasMatchingStatus = rec.skuBreakdown.some(
          (s) => s.line1Status === statusFilter || s.line2Status === statusFilter
        );
        if (!hasMatchingStatus) return false;
      }

      // 7. Search query
      if (qLower) {
        const inPo1 = rec.poNumber.toLowerCase().includes(qLower);
        const inPo2 = rec.secondaryPoNumber?.toLowerCase().includes(qLower) || false;
        const inCity = rec.city.toLowerCase().includes(qLower);
        const inSku = rec.skuBreakdown.some((s) => s.skuName.toLowerCase().includes(qLower));
        if (!inPo1 && !inPo2 && !inCity && !inSku) return false;
      }

      return true;
    });
  }, [
    allAuditRecords,
    selectedTrade,
    selectedCategoryTab,
    matchingScope,
    startDate,
    endDate,
    cityFilter,
    statusFilter,
    searchQuery,
  ]);

  // Aggregate Metrics for Top KPI Banner
  const metrics = useMemo(() => {
    let fullPoDuplicateCount = 0;
    let partialPoDuplicateCount = 0;
    let amendedPoCount = 0;
    let totalRiskExposureVal = 0;
    let gateRiskCount = 0;

    for (const r of filteredRecords) {
      if (r.is100PercentMatch) {
        fullPoDuplicateCount++;
      } else if (r.matchedSkuCount > 0) {
        partialPoDuplicateCount++;
      }
      if (r.amendedSkuCount > 0) {
        amendedPoCount++;
      }
      if (r.isGateRisk) {
        gateRiskCount++;
      }
      totalRiskExposureVal += r.riskVal;
    }

    return {
      fullPoDuplicateCount,
      partialPoDuplicateCount,
      amendedPoCount,
      totalRiskExposureVal: +totalRiskExposureVal.toFixed(2),
      gateRiskCount,
      totalCount: filteredRecords.length,
    };
  }, [filteredRecords]);

  // Export to Excel
  const handleExport = async () => {
    // Loaded on demand: xlsx is large and only needed when exporting.
    const XLSX = await import("xlsx");
    if (!filteredRecords.length) return;

    const rows = filteredRecords.map((r, idx) => ({
      "Sl No": idx + 1,
      "Audit ID": r.id,
      "Audit Classification": r.is100PercentMatch
        ? "100% Full PO Duplicate (All SKUs & Qtys Match)"
        : r.matchedSkuCount > 0
        ? "Partial SKU Duplicate"
        : "Amended PO (Quantity Revision)",
      Trade: r.trade,
      "PO Number": r.poNumber,
      "Secondary PO": r.secondaryPoNumber || "—",
      City: r.city,
      Depo: r.depo,
      State: r.state,
      "PO Date": ymdToDateStr(r.poDateYmd),
      "Total SKUs in PO": r.totalSkusInPo,
      "Matched SKUs (Same Qty)": r.matchedSkuCount,
      "Amended SKUs (Diff Qty)": r.amendedSkuCount,
      "Match Ratio %": Math.round((r.matchedSkuCount / (r.totalSkusInPo || 1)) * 100) + "%",
      "Total PO Qty": r.totalPoQty,
      "PO Value (₹ L)": r.totalPoVal,
      "Value at Risk (₹ L)": r.riskVal,
      "Open Gate Risk": r.isGateRisk ? "YES (OPEN)" : "NO",
      Recommendation: r.recommendation,
    }));

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "PO Audit");
    XLSX.writeFile(wb, `Duplicate_Amended_PO_Summary_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  // Copy record summary to clipboard
  const handleCopyRecord = (rec: PoAuditRecord) => {
    const text = `*MILKY MIST PO AUDIT*
Category: ${rec.is100PercentMatch ? "100% Full PO Duplicate (All SKUs Match)" : "Partial SKU Duplicate / Amended"}
PO Number: ${rec.poNumber} ${rec.secondaryPoNumber ? `& ${rec.secondaryPoNumber}` : ""}
Trade: ${rec.trade} | Hub: ${rec.city} (${rec.depo})
Date: ${ymdToDateStr(rec.poDateYmd)}
SKU Match: ${rec.matchedSkuCount} of ${rec.totalSkusInPo} SKUs (${Math.round((rec.matchedSkuCount / rec.totalSkusInPo) * 100)}%)
Value at Risk: ₹${rec.riskVal} Lakh
Recommendation: ${rec.recommendation}`;

    navigator.clipboard.writeText(text).then(() => {
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    });
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#070b19] text-slate-800 dark:text-slate-100 p-4 md:p-6 space-y-6">
      {/* ── Top Header & Actions ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800/80">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="p-2 rounded-xl bg-orange-500/10 dark:bg-orange-500/20 text-[#FC8019] text-2xl">
              📑
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl md:text-2xl font-black tracking-tight text-slate-900 dark:text-white">
                  Duplicate &amp; Amended PO Analyzer
                </h1>
                <span className="px-2 py-0.5 text-[10px] font-black uppercase tracking-wider rounded-md bg-gradient-to-r from-orange-500 to-indigo-600 text-white shadow-xs">
                  MULTI-SKU ENGINE
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Matches <strong className="text-slate-700 dark:text-slate-200">all SKU names &amp; quantities</strong> across the entire purchase order to detect 100% full PO duplicates, partial SKU duplicates, and amended quantity orders.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0 flex-wrap">
          <SyncStatus />
          <UploadButton />
          <button
            onClick={handleExport}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm transition-all"
            title="Export filtered records to Excel"
          >
            <span>📥</span>
            <span>Export Audit (.xlsx)</span>
          </button>
        </div>
      </div>

      {/* ── Rule & Scope Definition Banner ── */}
      <div className="p-3.5 rounded-xl bg-gradient-to-r from-orange-500/10 via-indigo-500/10 to-transparent border border-orange-500/20 text-xs flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-2.5">
          <span className="text-lg">🎯</span>
          <div>
            <div className="font-extrabold text-slate-900 dark:text-white">
              Multi-SKU PO Matching Standard Active:
            </div>
            <div className="text-slate-600 dark:text-slate-300 text-[11px] mt-0.5">
              <strong>100% Full PO Duplicate:</strong> Every SKU name and its exact quantity matches across the entire PO basket &nbsp;|&nbsp; <strong>Partial Duplicate:</strong> Single/specific SKU lines match with same quantity &nbsp;|&nbsp; <strong>Amended PO:</strong> Order quantities modified/revised.
            </div>
          </div>
        </div>

        {/* Matching Scope Selector */}
        <div className="flex items-center gap-1 bg-white/80 dark:bg-slate-800/80 p-1 rounded-lg border border-slate-200 dark:border-slate-700">
          <button
            onClick={() => setMatchingScope("ALL")}
            className={`px-2.5 py-1 rounded text-xs font-bold transition-all ${
              matchingScope === "ALL"
                ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
            }`}
          >
            All Duplicates ({allAuditRecords.length})
          </button>
          <button
            onClick={() => setMatchingScope("100_PERCENT")}
            className={`px-2.5 py-1 rounded text-xs font-bold transition-all flex items-center gap-1 ${
              matchingScope === "100_PERCENT"
                ? "bg-emerald-600 text-white shadow-xs"
                : "text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
            }`}
          >
            <span>🌟</span>
            <span>100% All SKUs Match ({allAuditRecords.filter((r) => r.is100PercentMatch).length})</span>
          </button>
          <button
            onClick={() => setMatchingScope("PARTIAL")}
            className={`px-2.5 py-1 rounded text-xs font-bold transition-all ${
              matchingScope === "PARTIAL"
                ? "bg-orange-500 text-white shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
            }`}
          >
            Partial / Single SKU ({allAuditRecords.filter((r) => !r.is100PercentMatch).length})
          </button>
        </div>
      </div>

      {/* ── Quick Trade Stream Selector ── */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-none">
        <span className="text-xs font-bold text-slate-400 dark:text-slate-500 uppercase tracking-wider mr-1 shrink-0">
          Trade Stream:
        </span>
        <button
          onClick={() => setSelectedTrade("ALL")}
          className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all shrink-0 flex items-center gap-1.5 ${
            selectedTrade === "ALL"
              ? "bg-slate-900 dark:bg-white text-white dark:text-slate-900 shadow-md ring-2 ring-slate-400/40"
              : "bg-white dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700/60 hover:bg-slate-100 dark:hover:bg-slate-700/50"
          }`}
        >
          <span>🌐</span>
          <span>All Platforms ({allAuditRecords.length})</span>
        </button>

        {availableTrades.map((trade) => {
          const isSwiggy = /swiggy/i.test(trade);
          const isZepto = /zepto/i.test(trade);
          const isBlinkit = /blinkit/i.test(trade);
          const count = allAuditRecords.filter((r) => r.trade.toLowerCase() === trade.toLowerCase()).length;
          const isSelected = selectedTrade.toLowerCase() === trade.toLowerCase();

          return (
            <button
              key={trade}
              onClick={() => setSelectedTrade(trade)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all shrink-0 flex items-center gap-1.5 ${
                isSelected
                  ? isSwiggy
                    ? "bg-[#FC8019] text-white shadow-md shadow-orange-500/20 ring-2 ring-orange-400"
                    : isZepto
                    ? "bg-[#8B5CF6] text-white shadow-md shadow-purple-500/20 ring-2 ring-purple-400"
                    : isBlinkit
                    ? "bg-yellow-400 text-slate-900 shadow-md shadow-yellow-500/20 ring-2 ring-yellow-300"
                    : "bg-indigo-600 text-white shadow-md ring-2 ring-indigo-400"
                  : "bg-white dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700/60 hover:bg-slate-100 dark:hover:bg-slate-700/50"
              }`}
            >
              <span>{isSwiggy ? "🧡" : isZepto ? "⚡" : isBlinkit ? "💛" : "📦"}</span>
              <span>{trade}</span>
              <span
                className={`ml-1 text-[10px] px-1.5 py-0.2 rounded-full ${
                  isSelected ? (isBlinkit ? "bg-black/10 text-slate-900" : "bg-white/20 text-white") : "bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400"
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* ── Top Executive KPI Cards ── */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        {/* Card 1: 100% Full PO Duplicates */}
        <div className="bg-white dark:bg-slate-900/90 rounded-xl p-4 border border-emerald-500/30 dark:border-emerald-500/40 shadow-xs relative overflow-hidden">
          <div className="absolute top-0 right-0 w-20 h-20 bg-emerald-500/5 rounded-full blur-xl pointer-events-none" />
          <div className="flex items-center justify-between text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
            <span>100% Full PO Duplicates</span>
            <span className="text-sm">🌟</span>
          </div>
          <div className="mt-2 text-2xl font-black text-slate-900 dark:text-white tabular-nums">
            {L(metrics.fullPoDuplicateCount)} POs
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            ALL SKU names &amp; quantities 100% match
          </div>
        </div>

        {/* Card 2: Partial SKU Duplicates */}
        <div className="bg-white dark:bg-slate-900/90 rounded-xl p-4 border border-rose-500/20 dark:border-rose-500/30 shadow-xs relative overflow-hidden">
          <div className="absolute top-0 right-0 w-20 h-20 bg-rose-500/5 rounded-full blur-xl pointer-events-none" />
          <div className="flex items-center justify-between text-xs font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider">
            <span>Partial SKU Duplicates</span>
            <span className="text-sm">📑</span>
          </div>
          <div className="mt-2 text-2xl font-black text-rose-600 dark:text-rose-400 tabular-nums">
            {L(metrics.partialPoDuplicateCount)} POs
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Specific SKU lines repeated in PO
          </div>
        </div>

        {/* Card 3: Value at Risk */}
        <div className="bg-white dark:bg-slate-900/90 rounded-xl p-4 border border-amber-500/20 dark:border-amber-500/30 shadow-xs relative overflow-hidden">
          <div className="absolute top-0 right-0 w-20 h-20 bg-amber-500/5 rounded-full blur-xl pointer-events-none" />
          <div className="flex items-center justify-between text-xs font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider">
            <span>Duplicate Value at Risk</span>
            <span className="text-sm">⚠️</span>
          </div>
          <div className="mt-2 text-2xl font-black text-amber-600 dark:text-amber-400 tabular-nums">
            ₹{L2(metrics.totalRiskExposureVal)} L
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            Total double-fulfillment exposure
          </div>
        </div>

        {/* Card 4: Amended POs */}
        <div className="bg-white dark:bg-slate-900/90 rounded-xl p-4 border border-indigo-500/20 dark:border-indigo-500/30 shadow-xs relative overflow-hidden">
          <div className="absolute top-0 right-0 w-20 h-20 bg-indigo-500/5 rounded-full blur-xl pointer-events-none" />
          <div className="flex items-center justify-between text-xs font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
            <span>Amended Orders</span>
            <span className="text-sm">🔄</span>
          </div>
          <div className="mt-2 text-2xl font-black text-indigo-600 dark:text-indigo-400 tabular-nums">
            {L(metrics.amendedPoCount)} POs
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
            POs with revised SKU order quantities
          </div>
        </div>

        {/* Card 5: Immediate Gate Risk (Open POs) */}
        <div className="col-span-2 lg:col-span-1 bg-white dark:bg-slate-900/90 rounded-xl p-4 border border-rose-500/30 dark:border-rose-500/40 shadow-xs relative overflow-hidden">
          <div className="absolute top-0 right-0 w-20 h-20 bg-rose-500/10 rounded-full blur-xl pointer-events-none" />
          <div className="flex items-center justify-between text-xs font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider">
            <span>Active Gate Risk</span>
            <span className="text-xs px-1.5 py-0.5 rounded-full bg-rose-500 text-white animate-pulse">
              LIVE
            </span>
          </div>
          <div className="mt-2 text-2xl font-black text-rose-600 dark:text-rose-400 tabular-nums">
            {L(metrics.gateRiskCount)} POs
          </div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 font-semibold">
            {metrics.gateRiskCount > 0 ? "⚠️ Open POs risking double dispatch!" : "All duplicates settled/closed"}
          </div>
        </div>
      </div>

      {/* ── Filter Controls ── */}
      <div className="bg-white dark:bg-slate-900/80 rounded-xl p-4 border border-slate-200 dark:border-slate-800 shadow-xs space-y-4">
        {/* Category Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none border-b border-slate-100 dark:border-slate-800">
          {[
            { key: "ALL", label: "All Audit POs", icon: "📑", count: allAuditRecords.length },
            {
              key: "FULL_PO_DUPE",
              label: "100% All SKUs Match",
              icon: "🌟",
              count: allAuditRecords.filter((r) => r.is100PercentMatch).length,
            },
            {
              key: "PARTIAL_PO_DUPE",
              label: "Partial / Single SKU Match",
              icon: "📄",
              count: allAuditRecords.filter((r) => !r.is100PercentMatch && r.matchedSkuCount > 0).length,
            },
            {
              key: "AMENDED_PO",
              label: "Amended POs (Quantity Revisions)",
              icon: "🔄",
              count: allAuditRecords.filter((r) => r.amendedSkuCount > 0).length,
            },
            {
              key: "OPEN_GATE_RISK",
              label: "Active Gate Risk (Open Only)",
              icon: "🛑",
              count: allAuditRecords.filter((r) => r.isGateRisk).length,
            },
          ].map((tab) => (
            <button
              key={tab.key}
              onClick={() => setSelectedCategoryTab(tab.key)}
              className={`px-3 py-2 text-xs font-bold rounded-lg transition-all shrink-0 flex items-center gap-1.5 ${
                selectedCategoryTab === tab.key
                  ? "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-b-2 border-orange-500 font-extrabold"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800/50"
              }`}
            >
              <span>{tab.icon}</span>
              <span>{tab.label}</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-300">
                {tab.count}
              </span>
            </button>
          ))}
        </div>

        {/* Filter Controls Bar */}
        <div className="grid grid-cols-1 md:grid-cols-4 lg:grid-cols-6 gap-3 items-end">
          {/* Date Presets */}
          <div className="md:col-span-2 space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              <span>Date Range</span>
              <div className="flex items-center gap-1">
                {["7D", "30D", "MTD", "ALL"].map((p) => (
                  <button
                    key={p}
                    onClick={() => applyPreset(p)}
                    className={`px-2 py-0.5 rounded text-[10px] font-black transition-all ${
                      datePreset === p
                        ? "bg-orange-500 text-white shadow-xs"
                        : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-200"
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setDatePreset("");
                }}
                className="w-1/2 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 [color-scheme:light]"
              />
              <span className="text-slate-400 text-xs">to</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setDatePreset("");
                }}
                className="w-1/2 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 [color-scheme:light]"
              />
            </div>
          </div>

          {/* City / Hub Selector */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              City / Hub
            </label>
            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
            >
              <option value="ALL">All Hubs &amp; Cities</option>
              {availableCities.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {/* Status Selector */}
          <div className="space-y-1">
            <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              PO Status
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
            >
              <option value="ALL">All Statuses</option>
              <option value="OPEN">OPEN Only</option>
              <option value="COMPLETED">COMPLETED</option>
              <option value="EXPIRED">EXPIRED</option>
            </select>
          </div>

          {/* Search Box */}
          <div className="md:col-span-2 space-y-1">
            <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider">
              Search PO # or SKU
            </label>
            <div className="relative">
              <input
                type="text"
                placeholder="Search PO Number, SKU Name, or City..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-lg text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400"
              />
              <span className="absolute left-2.5 top-2 text-xs text-slate-400">🔍</span>
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-2 text-xs text-slate-400 hover:text-slate-600"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ── Main PO Reconciliation Table ── */}
      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs overflow-hidden">
        {/* Table Header Bar */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-900/50 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Purchase Order Multi-SKU Reconciliation
            </h2>
            <span className="text-xs px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold">
              {filteredRecords.length} orders
            </span>
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400">
            Click &quot;Inspect Basket&quot; to review all SKUs and quantities side-by-side
          </div>
        </div>

        {/* Table Body */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-slate-100/75 dark:bg-slate-800/60 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-800 uppercase tracking-wider text-[10px]">
                <th className="py-3 px-4">Audit Category</th>
                <th className="py-3 px-3">Trade</th>
                <th className="py-3 px-3">PO Number</th>
                <th className="py-3 px-3">Hub &amp; Depo</th>
                <th className="py-3 px-3">PO Date</th>
                <th className="py-3 px-4">SKU Match Ratio</th>
                <th className="py-3 px-3 text-right">Total Ordered Qty</th>
                <th className="py-3 px-3 text-right">Value at Risk</th>
                <th className="py-3 px-3 text-center">Open Gate Risk</th>
                <th className="py-3 px-4">Operational Action</th>
                <th className="py-3 px-3 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
              {filteredRecords.length === 0 ? (
                <tr>
                  <td colSpan={11} className="py-12 text-center text-slate-400">
                    <div className="text-3xl mb-2">🔍</div>
                    <div className="text-sm font-bold">No duplicate or amended POs matching criteria</div>
                    <div className="text-xs mt-1">Try toggling Matching Scope to &quot;All Duplicates&quot; or expanding date range</div>
                  </td>
                </tr>
              ) : (
                filteredRecords.slice(0, 100).map((rec) => {
                  const matchPct = Math.round((rec.matchedSkuCount / (rec.totalSkusInPo || 1)) * 100);

                  return (
                    <tr
                      key={rec.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors group"
                    >
                      {/* 1. Category Tag */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          {rec.is100PercentMatch ? (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                              <span>🌟</span>
                              <span>100% ALL SKUS MATCH</span>
                            </span>
                          ) : rec.matchedSkuCount > 0 ? (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-rose-500/15 text-rose-600 dark:text-rose-400 border border-rose-500/30">
                              📑 PARTIAL SKU DUPLICATE
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-black bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/30">
                              🔄 AMENDED QTY ORDER
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 2. Trade */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-bold ${
                            /swiggy/i.test(rec.trade)
                              ? "bg-orange-500/10 text-orange-600 dark:text-orange-400 border border-orange-500/20"
                              : /zepto/i.test(rec.trade)
                              ? "bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20"
                              : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                          }`}
                        >
                          {rec.trade}
                        </span>
                      </td>

                      {/* 3. PO Number */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-mono text-xs font-bold text-slate-900 dark:text-white bg-slate-100 dark:bg-slate-800/80 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700">
                          {rec.poNumber}
                          {rec.secondaryPoNumber && (
                            <span className="block text-[10px] text-slate-400 font-normal">
                              + {rec.secondaryPoNumber}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 4. Hub & Depo */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-bold text-slate-900 dark:text-white">{rec.city}</div>
                        <div className="text-[10px] text-slate-400 truncate max-w-[120px]" title={rec.depo}>
                          {rec.depo}
                        </div>
                      </td>

                      {/* 5. Date */}
                      <td className="py-3 px-3 whitespace-nowrap">
                        <div className="font-semibold text-slate-800 dark:text-slate-200">
                          {ymdToDisplayDate(rec.poDateYmd).dateStr}
                        </div>
                        <div className="text-[10px] text-slate-400">{ymdToDisplayDate(rec.poDateYmd).dayName}</div>
                      </td>

                      {/* 6. SKU Match Ratio */}
                      <td className="py-3 px-4">
                        <div className="space-y-1 max-w-[200px]">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-bold text-slate-900 dark:text-white">
                              {rec.matchedSkuCount} of {rec.totalSkusInPo} SKUs
                            </span>
                            <span
                              className={`text-[10px] font-black ${
                                rec.is100PercentMatch
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-amber-600 dark:text-amber-400"
                              }`}
                            >
                              {matchPct}% Match
                            </span>
                          </div>
                          <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                rec.is100PercentMatch
                                  ? "bg-emerald-500"
                                  : "bg-gradient-to-r from-orange-500 to-amber-500"
                              }`}
                              style={{ width: `${matchPct}%` }}
                            />
                          </div>
                        </div>
                      </td>

                      {/* 7. Total Ordered Qty */}
                      <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums">
                        <div className="font-bold text-slate-900 dark:text-white">
                          {L(rec.totalPoQty)} units
                        </div>
                        <div className="text-[10px] text-slate-400">Total Value: ₹{L2(rec.totalPoVal)} L</div>
                      </td>

                      {/* 8. Value at Risk */}
                      <td className="py-3 px-3 text-right whitespace-nowrap tabular-nums">
                        <div className="font-black text-rose-600 dark:text-rose-400">₹{L2(rec.riskVal)} L</div>
                        <div className="text-[10px] text-slate-400">duplicate exposure</div>
                      </td>

                      {/* 9. Open Gate Risk */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        {rec.isGateRisk ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500 text-white animate-pulse">
                            🚨 OPEN RISK
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400">
                            SETTLED
                          </span>
                        )}
                      </td>

                      {/* 10. Operational Action */}
                      <td className="py-3 px-4 max-w-[280px]">
                        <p className="text-[11px] leading-tight text-slate-600 dark:text-slate-300 line-clamp-2">
                          {rec.recommendation}
                        </p>
                      </td>

                      {/* 11. Action Button */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <button
                          onClick={() => setInspectRecord(rec)}
                          className="px-2.5 py-1 text-xs font-bold rounded-lg bg-orange-500/10 text-orange-600 hover:bg-orange-500 hover:text-white dark:bg-orange-500/20 dark:text-orange-400 dark:hover:bg-orange-500 dark:hover:text-white transition-all shadow-2xs"
                        >
                          Inspect Basket
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Table Footer info */}
        {filteredRecords.length > 100 && (
          <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
            Showing first 100 of {filteredRecords.length} records. Filter by Date or Hub to drill down, or click &quot;Export Audit&quot; for complete sheet.
          </div>
        )}
      </div>

      {/* ── Multi-SKU Basket Inspection Modal ── */}
      {inspectRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-4xl overflow-hidden shadow-2xl space-y-0">
            {/* Modal Header */}
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/40">
              <div className="flex items-center gap-2.5">
                <span className="text-xl">
                  {inspectRecord.is100PercentMatch ? "🌟" : "📑"}
                </span>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    {inspectRecord.is100PercentMatch
                      ? "100% Full PO Duplicate Reconciliation (All SKUs Match)"
                      : "Purchase Order Multi-SKU Basket Reconciliation"}
                  </h3>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    PO #{inspectRecord.poNumber} {inspectRecord.secondaryPoNumber ? `& #${inspectRecord.secondaryPoNumber}` : ""} · Hub: {inspectRecord.city} ({inspectRecord.depo}) · Trade: {inspectRecord.trade}
                  </div>
                </div>
              </div>

              <button
                onClick={() => setInspectRecord(null)}
                className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-white grid place-items-center text-sm font-bold"
              >
                ✕
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
              {/* Summary Stats Banner */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/60">
                <div>
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">Total SKUs in PO</span>
                  <span className="text-base font-black text-slate-900 dark:text-white">
                    {inspectRecord.totalSkusInPo} SKUs
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">Matched SKU Lines</span>
                  <span className={`text-base font-black ${inspectRecord.is100PercentMatch ? "text-emerald-500" : "text-amber-500"}`}>
                    {inspectRecord.matchedSkuCount} SKUs ({Math.round((inspectRecord.matchedSkuCount / inspectRecord.totalSkusInPo) * 100)}%)
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">Total PO Value</span>
                  <span className="text-base font-black text-slate-900 dark:text-white">
                    ₹{L2(inspectRecord.totalPoVal)} L
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block font-bold uppercase">Duplicate Exposure</span>
                  <span className="text-base font-black text-rose-500">
                    ₹{L2(inspectRecord.riskVal)} L
                  </span>
                </div>
              </div>

              {/* Multi-SKU Breakdown Table */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center justify-between">
                  <span>Line-by-Line SKU Verification:</span>
                  <span className="text-[11px] text-slate-400">Comparing Line 1 vs. Line 2 for every SKU in this PO</span>
                </div>

                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-100/75 dark:bg-slate-800/70 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-800 text-[10px] uppercase">
                        <th className="py-2.5 px-3">SKU Name</th>
                        <th className="py-2.5 px-3 text-right">Line 1 Qty</th>
                        <th className="py-2.5 px-3 text-right">Line 2 Qty</th>
                        <th className="py-2.5 px-3 text-center">Match Status</th>
                        <th className="py-2.5 px-3 text-right">Duplicate Value</th>
                        <th className="py-2.5 px-3 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-medium">
                      {inspectRecord.skuBreakdown.map((item, idx) => {
                        const icon = matchSkuIcon(item.skuName);
                        return (
                          <tr key={idx} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                            {/* SKU Details */}
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2">
                                <div className="w-6 h-6 rounded bg-white border border-slate-200 dark:border-slate-700 shrink-0 grid place-items-center overflow-hidden">
                                  {icon ? (
                                    // eslint-disable-next-line @next/next/no-img-element
                                    <img src={icon} alt="" className="max-w-full max-h-full object-contain" />
                                  ) : (
                                    <span className="text-[10px]">🥛</span>
                                  )}
                                </div>
                                <div>
                                  <div className="font-bold text-slate-900 dark:text-white truncate max-w-[260px]" title={item.skuName}>
                                    {item.skuName}
                                  </div>
                                  <div className="text-[10px] text-slate-400">{item.mmdBrand}</div>
                                </div>
                              </div>
                            </td>

                            {/* Line 1 Qty */}
                            <td className="py-2.5 px-3 text-right font-bold text-slate-900 dark:text-white tabular-nums">
                              {L(item.line1Qty)}
                            </td>

                            {/* Line 2 Qty */}
                            <td className="py-2.5 px-3 text-right font-bold text-slate-900 dark:text-white tabular-nums">
                              {L(item.line2Qty)}
                            </td>

                            {/* Match Status */}
                            <td className="py-2.5 px-3 text-center whitespace-nowrap">
                              {item.isSameQty ? (
                                <span className="px-2 py-0.5 rounded text-[10px] font-black bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                                  ✓ Exact Qty Match ({L(item.line1Qty)})
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded text-[10px] font-black bg-purple-500/15 text-purple-600 dark:text-purple-400 border border-purple-500/30">
                                  🔄 Amended ({item.qtyDelta > 0 ? "+" : ""}{item.qtyDelta} Δ)
                                </span>
                              )}
                            </td>

                            {/* Duplicate Exposure */}
                            <td className="py-2.5 px-3 text-right font-black text-rose-600 dark:text-rose-400 tabular-nums">
                              ₹{L2(item.riskVal)} L
                            </td>

                            {/* Status */}
                            <td className="py-2.5 px-3 text-center whitespace-nowrap">
                              <span
                                className={`px-1.5 py-0.5 text-[9px] font-black rounded ${
                                  item.line1Status === "OPEN" || item.line2Status === "OPEN"
                                    ? "bg-rose-500 text-white animate-pulse"
                                    : "bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                                }`}
                              >
                                {item.line1Status === "OPEN" || item.line2Status === "OPEN" ? "OPEN" : "COMPLETED"}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Actionable Guidance Note */}
              <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-xs space-y-1.5">
                <div className="font-black flex items-center gap-1.5">
                  <span>💡</span>
                  <span>Operational Recommendation &amp; Gate Protocol</span>
                </div>
                <p className="text-[11px] leading-relaxed">{inspectRecord.recommendation}</p>
                <div className="text-[10px] text-amber-700/80 dark:text-amber-400/80">
                  Value exposed to duplicate fulfillment:{" "}
                  <span className="font-black">₹{L2(inspectRecord.riskVal)} Lakh</span>
                </div>
              </div>
            </div>

            {/* Modal Footer Actions */}
            <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800/40">
              <button
                onClick={() => handleCopyRecord(inspectRecord)}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200 hover:bg-slate-300 transition-all"
              >
                <span>{copySuccess ? "✓ Copied!" : "📋 Copy Summary"}</span>
              </button>

              <button
                onClick={() => setInspectRecord(null)}
                className="px-4 py-1.5 text-xs font-bold rounded-lg bg-orange-500 text-white hover:bg-orange-600 transition-all shadow-xs"
              >
                Close Audit
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
