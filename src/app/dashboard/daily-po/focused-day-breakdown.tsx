"use client";
import { fillRatePct } from "@/lib/fr-formula";
import { fmtIN } from "@/lib/format";

import React, { useState, useMemo } from "react";
import { matchSkuIcon } from "@/lib/sku-icon";
import { formatBoxQty, formatBoxBadge } from "@/lib/box-mapping";

const L = (n: number, d = 1) =>
  fmtIN(n, 0, d);
const L2 = (n: number) =>
  fmtIN(n, 2, 2);

function getFillRatePill(fr: number) {
  if (fr >= 98) return "bg-emerald-100 text-emerald-800 border-emerald-200";
  if (fr >= 80) return "bg-amber-100 text-amber-800 border-amber-200";
  if (fr > 0) return "bg-orange-100 text-orange-800 border-orange-200";
  return "bg-rose-100 text-rose-800 border-rose-200";
}

export interface PoItemSku {
  skuName: string;
  skuCode?: string;
  category: string;
  unitsPerBox?: number | null;
  boxQty: number;
  grnBoxQty: number;
  gapBoxQty: number;
  poQty: number;
  poVal: number;
  grnQty: number;
  grnVal: number;
  gapQty: number;
  gapVal: number;
  frVal: number;
}

export interface PoDetailItem {
  poNumber: string;
  city: string;
  region: string;
  depo: string;
  poQty: number;
  poVal: number;
  grnQty: number;
  grnVal: number;
  gapQty: number;
  gapVal: number;
  totalBoxes: number;
  grnBoxes: number;
  gapBoxes: number;
  frVal: number;
  expiryDate: string;
  daysLeft: number | null;
  status: string;
  skus: PoItemSku[];
  gapSkus: PoItemSku[];
}

export interface SkuSummaryItem {
  skuName: string;
  category: string;
  unitsPerBox: number | null;
  totalBoxes: number;
  grnBoxes: number;
  gapBoxes: number;
  poQty: number;
  poVal: number;
  grnQty: number;
  grnVal: number;
  gapQty: number;
  gapVal: number;
  frVal: number;
  numPos: number;
}

export interface FlatLineItem {
  id: string;
  poNumber: string;
  city: string;
  region: string;
  depo: string;
  skuName: string;
  category: string;
  unitsPerBox: number | null;
  poQty: number;
  poBoxes: number;
  grnQty: number;
  grnBoxes: number;
  gapQty: number;
  gapBoxes: number;
  poVal: number;
  grnVal: number;
  gapVal: number;
  frVal: number;
  status: string;
}

interface FocusedDayBreakdownProps {
  focusedDate: string;
  onClose: () => void;
  activeFocusedPoList: PoDetailItem[];
  activeFocusedSkuList: SkuSummaryItem[];
  activeFocusedFlatRows: FlatLineItem[];
  onOpenSkuLightbox: (sku: { icon: string | null; name: string; stats: any[] }) => void;
  onOpenUnfulfilledModal: (data: any) => void;
}

export default function FocusedDayBreakdown({
  focusedDate,
  onClose,
  activeFocusedPoList,
  activeFocusedSkuList,
  activeFocusedFlatRows,
  onOpenSkuLightbox,
  onOpenUnfulfilledModal,
}: FocusedDayBreakdownProps) {
  const [panelTab, setPanelTab] = useState<"pos" | "skus" | "all-skus">("pos");
  const [expandedPoNumbers, setExpandedPoNumbers] = useState<Set<string>>(new Set());
  const [poSearch, setPoSearch] = useState("");
  const [flatSearch, setFlatSearch] = useState("");
  const [skuSearch, setSkuSearch] = useState("");
  const [flatCategoryFilter, setFlatCategoryFilter] = useState("all");

  // Toggle single PO expansion
  const togglePoExpand = (poNum: string) => {
    setExpandedPoNumbers((prev) => {
      const next = new Set(prev);
      if (next.has(poNum)) next.delete(poNum);
      else next.add(poNum);
      return next;
    });
  };

  // Expand all / Collapse all
  const isAllExpanded =
    activeFocusedPoList.length > 0 &&
    expandedPoNumbers.size === activeFocusedPoList.length;

  const toggleExpandAll = () => {
    if (isAllExpanded) {
      setExpandedPoNumbers(new Set());
    } else {
      setExpandedPoNumbers(new Set(activeFocusedPoList.map((p) => p.poNumber)));
    }
  };

  // Filtered PO list
  const filteredPoList = useMemo(() => {
    if (!poSearch.trim()) return activeFocusedPoList;
    const q = poSearch.toLowerCase();
    return activeFocusedPoList.filter(
      (p) =>
        p.poNumber.toLowerCase().includes(q) ||
        p.city.toLowerCase().includes(q) ||
        p.depo.toLowerCase().includes(q) ||
        p.skus.some((s) => s.skuName.toLowerCase().includes(q))
    );
  }, [activeFocusedPoList, poSearch]);

  // Filtered Flat SKU rows
  const filteredFlatRows = useMemo(() => {
    return activeFocusedFlatRows.filter((item) => {
      if (flatCategoryFilter !== "all" && item.category !== flatCategoryFilter) {
        return false;
      }
      if (!flatSearch.trim()) return true;
      const q = flatSearch.toLowerCase();
      return (
        item.skuName.toLowerCase().includes(q) ||
        item.poNumber.toLowerCase().includes(q) ||
        item.city.toLowerCase().includes(q) ||
        item.depo.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [activeFocusedFlatRows, flatSearch, flatCategoryFilter]);

  // Available categories for flat table
  const availableCategories = useMemo(() => {
    const cats = new Set<string>();
    activeFocusedFlatRows.forEach((r) => {
      if (r.category) cats.add(r.category);
    });
    return Array.from(cats).sort();
  }, [activeFocusedFlatRows]);

  // Filtered Aggregated SKU list
  const filteredSkuList = useMemo(() => {
    if (!skuSearch.trim()) return activeFocusedSkuList;
    const q = skuSearch.toLowerCase();
    return activeFocusedSkuList.filter(
      (s) =>
        s.skuName.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q)
    );
  }, [activeFocusedSkuList, skuSearch]);

  // Export CSV for flat SKU rows
  const exportFlatCsv = () => {
    const headers = [
      "#",
      "PO Number",
      "City",
      "Depo",
      "SKU Name",
      "Category",
      "Units Per Box",
      "PO Qty",
      "PO Boxes",
      "GRN Qty",
      "Gap Qty",
      "Gap Boxes",
      "PO Val (Lakhs)",
      "GRN Val (Lakhs)",
      "Gap Val (Lakhs)",
      "Fill Rate %",
      "Status",
    ];
    const rows = filteredFlatRows.map((r, idx) => [
      idx + 1,
      r.poNumber,
      `"${r.city.replace(/"/g, '""')}"`,
      `"${r.depo.replace(/"/g, '""')}"`,
      `"${r.skuName.replace(/"/g, '""')}"`,
      `"${(r.category || "").replace(/"/g, '""')}"`,
      r.unitsPerBox || "",
      r.poQty,
      r.unitsPerBox ? (r.poQty / r.unitsPerBox).toFixed(1) : "",
      r.grnQty,
      r.gapQty,
      r.unitsPerBox ? (r.gapQty / r.unitsPerBox).toFixed(1) : "",
      L2(r.poVal),
      L2(r.grnVal),
      L2(r.gapVal),
      r.frVal.toFixed(1),
      r.gapQty > 0 ? "Gap" : "Fulfilled",
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `All-SKUs-Breakdown-${focusedDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Export CSV for a specific PO
  const exportPoCsv = (po: PoDetailItem) => {
    const headers = [
      "#",
      "PO Number",
      "City",
      "SKU Name",
      "Category",
      "Units/Box",
      "PO Qty",
      "PO Boxes",
      "GRN Qty",
      "Gap Qty",
      "PO Val (Lakhs)",
      "GRN Val (Lakhs)",
      "Gap Val (Lakhs)",
      "Fill Rate %",
      "Status",
    ];
    const rows = po.skus.map((s, idx) => [
      idx + 1,
      po.poNumber,
      `"${po.city.replace(/"/g, '""')}"`,
      `"${s.skuName.replace(/"/g, '""')}"`,
      `"${(s.category || "").replace(/"/g, '""')}"`,
      s.unitsPerBox || "",
      s.poQty,
      s.unitsPerBox ? (s.poQty / s.unitsPerBox).toFixed(1) : "",
      s.grnQty,
      s.gapQty,
      L2(s.poVal),
      L2(s.grnVal),
      L2(s.gapVal),
      s.frVal.toFixed(1),
      s.gapQty > 0 ? "Gap" : "Fulfilled",
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `PO-${po.poNumber}-All-SKUs-${focusedDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="bg-slate-50/95 rounded-2xl border-2 border-purple-300 p-4 space-y-3.5 shadow-sm animate-in fade-in zoom-in-98 duration-150">
      {/* ── Top Header Strip ── */}
      <div className="flex items-center justify-between flex-wrap gap-3 pb-3 border-b border-slate-200">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-black text-sm text-slate-900 tracking-tight">
              📅 Day Breakdown: {focusedDate}
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-purple-600 text-white text-xs font-extrabold shadow-2xs">
              {activeFocusedPoList.length} POs
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-xs font-bold border border-emerald-200">
              {activeFocusedPoList.filter((p) => p.grnVal > 0 || p.grnQty > 0).length} GRNs Received
            </span>
            <span className="px-2.5 py-0.5 rounded-full bg-indigo-100 text-indigo-900 text-xs font-bold border border-indigo-200">
              {activeFocusedFlatRows.length} SKU Line Items
            </span>
          </div>
          <p className="text-xs font-semibold text-slate-500 mt-1">
            Complete PO details & itemized SKU table breakdown for {focusedDate}
          </p>
        </div>

        {/* Action Controls & View Mode Toggles */}
        <div className="flex items-center gap-2 flex-wrap">
          {panelTab === "pos" && (
            <button
              type="button"
              onClick={toggleExpandAll}
              className="px-3 py-1.5 rounded-xl border border-purple-300 bg-white hover:bg-purple-50 text-purple-900 font-extrabold text-xs transition-all cursor-pointer shadow-2xs flex items-center gap-1.5 active:scale-95"
              title="Expand or collapse all PO rows to show every SKU table at once"
            >
              <span>{isAllExpanded ? "▲ Collapse All SKUs" : `▼ Expand All (${activeFocusedPoList.length} POs)`}</span>
            </button>
          )}

          {/* Tab Selector */}
          <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 text-xs font-bold shadow-2xs">
            <button
              type="button"
              onClick={() => setPanelTab("pos")}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                panelTab === "pos"
                  ? "bg-purple-700 text-white font-extrabold shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              📋 PO View ({activeFocusedPoList.length})
            </button>
            <button
              type="button"
              onClick={() => setPanelTab("all-skus")}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                panelTab === "all-skus"
                  ? "bg-purple-700 text-white font-extrabold shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              📑 All Day SKUs Table ({activeFocusedFlatRows.length})
            </button>
            <button
              type="button"
              onClick={() => setPanelTab("skus")}
              className={`px-3 py-1 rounded-lg transition-all cursor-pointer ${
                panelTab === "skus"
                  ? "bg-purple-700 text-white font-extrabold shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              🥛 SKU Summary ({activeFocusedSkuList.length})
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="text-xs font-bold text-slate-500 hover:text-slate-800 px-2.5 py-1.5 rounded-xl hover:bg-slate-200 transition cursor-pointer"
          >
            Close ✕
          </button>
        </div>
      </div>

      {/* ── TAB 1: PO VIEW (With Expandable Inline SKU Tables) ── */}
      {panelTab === "pos" && (
        <div className="space-y-3">
          {/* Sub bar: Search within POs */}
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="relative w-72 max-w-full">
              <input
                type="text"
                placeholder="Search PO number, city, or SKU..."
                value={poSearch}
                onChange={(e) => setPoSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-purple-500 shadow-2xs"
              />
              <span className="absolute left-2.5 top-1.5 text-xs text-slate-400">🔍</span>
            </div>
            <div className="text-[11px] font-semibold text-slate-500">
              Showing {filteredPoList.length} of {activeFocusedPoList.length} POs · Click{" "}
              <strong className="text-purple-800">"Table Format"</strong> or{" "}
              <strong className="text-purple-800">PO Number</strong> to expand all SKU details
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white max-h-[480px] overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100/90 text-slate-700 uppercase font-extrabold tracking-wider sticky top-0 z-10 border-b border-slate-200 text-[10px]">
                <tr>
                  <th className="p-2.5">PO Number</th>
                  <th className="p-2.5">Location / City</th>
                  <th className="p-2.5 text-center">PO Qty</th>
                  <th className="p-2.5 text-center bg-purple-50/50 text-purple-900">Boxes (PO)</th>
                  <th className="p-2.5 text-center">GRN Qty</th>
                  <th className="p-2.5 text-center">Gap Qty</th>
                  <th className="p-2.5 text-right">PO Val (₹L)</th>
                  <th className="p-2.5 text-right">GRN Val (₹L)</th>
                  <th className="p-2.5 text-right">Gap Val (₹L)</th>
                  <th className="p-2.5 text-center">FR %</th>
                  <th className="p-2.5 min-w-[220px]">SKU Details & Table Breakdown</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredPoList.map((po) => {
                  const isExpanded = expandedPoNumbers.has(po.poNumber);
                  return (
                    <React.Fragment key={po.poNumber}>
                      <tr className={`hover:bg-purple-50/40 transition-colors ${isExpanded ? "bg-purple-50/25" : ""}`}>
                        {/* PO Number with click-to-expand */}
                        <td className="p-2.5 font-black text-purple-900">
                          <button
                            type="button"
                            onClick={() => togglePoExpand(po.poNumber)}
                            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg hover:bg-purple-100 text-purple-950 font-black text-xs transition cursor-pointer text-left"
                            title={isExpanded ? "Collapse SKU table" : "Expand all SKUs in table format"}
                          >
                            <span
                              className={`inline-block transition-transform duration-150 text-[10px] ${
                                isExpanded ? "rotate-90 text-purple-700 font-black" : "text-slate-400"
                              }`}
                            >
                              ▶
                            </span>
                            <span>{po.poNumber}</span>
                          </button>
                        </td>

                        {/* Location */}
                        <td className="p-2.5 font-bold text-slate-800">
                          {po.city} <span className="text-[10px] font-semibold text-slate-400">({po.depo})</span>
                        </td>

                        {/* PO Qty */}
                        <td className="p-2.5 text-center font-semibold text-slate-700">{L(po.poQty, 0)}</td>

                        {/* Boxes */}
                        <td className="p-2.5 text-center bg-purple-50/20">
                          <span className="font-bold text-indigo-700 font-mono text-xs px-2 py-0.5 rounded-full bg-indigo-50 border border-indigo-200">
                            📦 {L(Math.round(po.totalBoxes), 0)} bxs
                          </span>
                          {po.gapBoxes > 0 && (
                            <div className="text-[10px] text-rose-600 font-bold mt-0.5">
                              {L(Math.round(po.gapBoxes), 0)} gap bxs
                            </div>
                          )}
                        </td>

                        {/* GRN Qty */}
                        <td className="p-2.5 text-center font-bold text-emerald-700">{L(po.grnQty, 0)}</td>

                        {/* Gap Qty */}
                        <td className="p-2.5 text-center font-bold text-rose-600">{L(po.gapQty, 0)}</td>

                        {/* Values */}
                        <td className="p-2.5 text-right font-extrabold text-slate-900">₹{L2(po.poVal)}L</td>
                        <td className="p-2.5 text-right font-extrabold text-emerald-700">₹{L2(po.grnVal)}L</td>
                        <td className="p-2.5 text-right font-extrabold text-rose-600">₹{L2(po.gapVal)}L</td>

                        {/* FR % */}
                        <td className="p-2.5 text-center">
                          <span className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${getFillRatePill(po.frVal)}`}>
                            {po.frVal.toFixed(0)}%
                          </span>
                        </td>

                        {/* SKU Details Action Column */}
                        <td className="p-2.5 text-slate-600">
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => togglePoExpand(po.poNumber)}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-extrabold transition-all cursor-pointer shadow-2xs ${
                                isExpanded
                                  ? "bg-purple-700 text-white shadow-xs"
                                  : "bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200"
                              }`}
                            >
                              <span>{isExpanded ? "▲ Hide SKU Table" : `📋 Table Format (${po.skus.length} SKUs)`}</span>
                            </button>

                            {po.gapSkus.length > 0 ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenUnfulfilledModal({
                                    title: `PO #${po.poNumber} — SKU Table & Breakdown`,
                                    subtitle: `${po.city} (${po.depo}) · Date: ${focusedDate}`,
                                    poNumber: po.poNumber,
                                    city: po.city,
                                    depo: po.depo,
                                    date: focusedDate,
                                    poVal: po.poVal,
                                    grnVal: po.grnVal,
                                    gapVal: po.gapVal,
                                    frVal: po.frVal,
                                    skus: po.skus.map((s) => ({
                                      name: s.skuName,
                                      category: s.category,
                                      unitsPerBox: s.unitsPerBox,
                                      poQty: s.poQty,
                                      grnQty: s.grnQty,
                                      gapQty: s.gapQty,
                                      poVal: s.poVal,
                                      grnVal: s.grnVal,
                                      gapVal: s.gapVal,
                                      frVal: s.frVal,
                                      icon: matchSkuIcon(s.skuName),
                                    })),
                                  })
                                }
                                className="text-[10px] font-extrabold text-rose-700 hover:text-rose-900 bg-rose-50 hover:bg-rose-100 px-2 py-1 rounded-lg border border-rose-200 cursor-pointer transition shadow-2xs"
                                title="Open full modal table with all SKUs"
                              >
                                ⚠️ {po.gapSkus.length} Gap SKUs ↗
                              </button>
                            ) : (
                              <span className="text-emerald-700 font-bold text-[10px] bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                                ✓ 100% Fulfilled
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>

                      {/* ── EXPANDABLE INLINE FULL SKU BREAKDOWN TABLE ── */}
                      {isExpanded && (
                        <tr className="bg-purple-50/30 border-y-2 border-purple-200 animate-in fade-in duration-150">
                          <td colSpan={11} className="p-3 sm:p-4 bg-slate-50/90">
                            <div className="bg-white rounded-2xl border border-purple-200 shadow-sm overflow-hidden p-3.5 space-y-3">
                              {/* Sub-table Header */}
                              <div className="flex items-center justify-between flex-wrap gap-2 pb-2.5 border-b border-slate-100">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-black text-purple-950 uppercase tracking-wider">
                                    📦 All SKUs in PO #{po.poNumber}
                                  </span>
                                  <span className="text-xs text-slate-400">·</span>
                                  <span className="text-xs font-bold text-slate-700">
                                    {po.city} ({po.depo})
                                  </span>
                                  <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-800 font-extrabold text-[10px]">
                                    {po.skus.length} Total SKUs
                                  </span>
                                  {po.gapSkus.length > 0 ? (
                                    <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 font-extrabold text-[10px]">
                                      {po.gapSkus.length} Gap SKUs
                                    </span>
                                  ) : (
                                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-extrabold text-[10px]">
                                      ✓ All Fulfilled
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => exportPoCsv(po)}
                                    className="text-[11px] font-bold text-slate-600 hover:text-purple-700 bg-slate-100 hover:bg-purple-50 px-2.5 py-1 rounded-lg border border-slate-200 transition cursor-pointer flex items-center gap-1"
                                  >
                                    📥 Export PO CSV
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenUnfulfilledModal({
                                        title: `PO #${po.poNumber} — SKU Table & Breakdown`,
                                        subtitle: `${po.city} (${po.depo}) · Date: ${focusedDate}`,
                                        poNumber: po.poNumber,
                                        city: po.city,
                                        depo: po.depo,
                                        date: focusedDate,
                                        poVal: po.poVal,
                                        grnVal: po.grnVal,
                                        gapVal: po.gapVal,
                                        frVal: po.frVal,
                                        skus: po.skus.map((s) => ({
                                          name: s.skuName,
                                          category: s.category,
                                          unitsPerBox: s.unitsPerBox,
                                          poQty: s.poQty,
                                          grnQty: s.grnQty,
                                          gapQty: s.gapQty,
                                          poVal: s.poVal,
                                          grnVal: s.grnVal,
                                          gapVal: s.gapVal,
                                          frVal: s.frVal,
                                          icon: matchSkuIcon(s.skuName),
                                        })),
                                      })
                                    }
                                    className="text-[11px] font-bold text-purple-700 hover:text-purple-900 bg-purple-50 hover:bg-purple-100 px-2.5 py-1 rounded-lg border border-purple-200 transition cursor-pointer flex items-center gap-1"
                                  >
                                    Open Full Modal ↗
                                  </button>
                                </div>
                              </div>

                              {/* Embedded Full SKU Table */}
                              <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white max-h-[320px] overflow-y-auto">
                                <table className="w-full text-left text-xs border-collapse">
                                  <thead className="bg-slate-50 text-slate-700 font-extrabold text-[10px] uppercase tracking-wider sticky top-0 z-10 border-b border-slate-200">
                                    <tr>
                                      <th className="py-2 px-2.5 text-center">#</th>
                                      <th className="py-2 px-2.5">SKU Product</th>
                                      <th className="py-2 px-2.5">Category</th>
                                      <th className="py-2 px-2.5 text-center">Units/Box</th>
                                      <th className="py-2 px-2.5 text-right">PO Qty</th>
                                      <th className="py-2 px-2.5 text-right bg-purple-50/50 text-purple-900">PO Boxes</th>
                                      <th className="py-2 px-2.5 text-right">GRN Qty</th>
                                      <th className="py-2 px-2.5 text-right">Gap Qty</th>
                                      <th className="py-2 px-2.5 text-right">PO Val (₹L)</th>
                                      <th className="py-2 px-2.5 text-right">GRN Val (₹L)</th>
                                      <th className="py-2 px-2.5 text-right">Gap Val (₹L)</th>
                                      <th className="py-2 px-2.5 text-center">FR %</th>
                                      <th className="py-2 px-2.5 text-center">Status</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100 font-medium">
                                    {po.skus.map((sku, itemIdx) => {
                                      const imgPath = matchSkuIcon(sku.skuName);
                                      const isGap = sku.gapQty > 0 || sku.gapVal > 0;
                                      return (
                                        <tr
                                          key={itemIdx}
                                          className={`hover:bg-purple-50/50 transition-colors ${
                                            isGap ? "bg-rose-50/20" : ""
                                          }`}
                                        >
                                          <td className="py-2 px-2.5 text-center text-slate-400 font-mono text-[10px]">
                                            {itemIdx + 1}
                                          </td>
                                          <td className="py-2 px-2.5 font-bold text-slate-900">
                                            <div
                                              onClick={() =>
                                                onOpenSkuLightbox({
                                                  icon: imgPath,
                                                  name: sku.skuName,
                                                  stats: [
                                                    { label: "Category", value: sku.category || "General" },
                                                    {
                                                      label: "Units / Box",
                                                      value: sku.unitsPerBox
                                                        ? `${sku.unitsPerBox} units/box`
                                                        : "Standard Box",
                                                    },
                                                    {
                                                      label: "PO Qty",
                                                      value: `${L(sku.poQty, 0)} (${formatBoxBadge(sku.poQty, sku.unitsPerBox || null)})`,
                                                    },
                                                    {
                                                      label: "Filled Qty",
                                                      value: `${L(sku.grnQty, 0)} (${formatBoxBadge(sku.grnQty, sku.unitsPerBox || null)})`,
                                                    },
                                                    {
                                                      label: "Remaining Gap",
                                                      value: `${L(sku.gapQty, 0)} (${formatBoxBadge(sku.gapQty, sku.unitsPerBox || null)}) — ₹${L2(sku.gapVal)}L`,
                                                      cls: isGap
                                                        ? "text-rose-600 font-bold"
                                                        : "text-emerald-600 font-bold",
                                                    },
                                                    { label: "Fill Rate", value: `${sku.frVal.toFixed(1)}%` },
                                                  ],
                                                })
                                              }
                                              className="flex items-center gap-2 cursor-pointer group"
                                            >
                                              {imgPath ? (
                                                <img
                                                  src={imgPath}
                                                  alt=""
                                                  className="w-6 h-6 object-contain rounded bg-white p-0.5 border border-slate-200 shrink-0 group-hover:scale-105 transition"
                                                />
                                              ) : (
                                                <div className="w-6 h-6 rounded bg-slate-100 flex items-center justify-center text-xs shrink-0">
                                                  📦
                                                </div>
                                              )}
                                              <span
                                                className="truncate max-w-[220px] group-hover:text-purple-700"
                                                title={sku.skuName}
                                              >
                                                {sku.skuName}
                                              </span>
                                            </div>
                                          </td>
                                          <td className="py-2 px-2.5 text-slate-500 text-[11px] font-medium">
                                            {sku.category}
                                          </td>
                                          <td className="py-2 px-2.5 text-center font-mono font-bold text-slate-600">
                                            {sku.unitsPerBox ? (
                                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px]">
                                                {sku.unitsPerBox}/bx
                                              </span>
                                            ) : (
                                              "—"
                                            )}
                                          </td>
                                          <td className="py-2 px-2.5 text-right font-semibold text-slate-700">
                                            {L(sku.poQty, 0)}
                                          </td>
                                          <td className="py-2 px-2.5 text-right font-bold text-indigo-700 font-mono bg-purple-50/20">
                                            {sku.unitsPerBox ? `📦 ${formatBoxQty(sku.poQty, sku.unitsPerBox)}` : "—"}
                                          </td>
                                          <td className="py-2 px-2.5 text-right font-semibold text-emerald-700">
                                            {L(sku.grnQty, 0)}
                                          </td>
                                          <td
                                            className={`py-2 px-2.5 text-right font-bold ${
                                              isGap ? "text-rose-600" : "text-slate-400"
                                            }`}
                                          >
                                            {L(sku.gapQty, 0)}
                                            {sku.unitsPerBox && sku.gapQty > 0 && (
                                              <div className="text-[9px] text-rose-500 font-normal">
                                                {formatBoxQty(sku.gapQty, sku.unitsPerBox)}
                                              </div>
                                            )}
                                          </td>
                                          <td className="py-2 px-2.5 text-right font-extrabold text-slate-900">
                                            ₹{L2(sku.poVal)}L
                                          </td>
                                          <td className="py-2 px-2.5 text-right font-extrabold text-emerald-700">
                                            ₹{L2(sku.grnVal)}L
                                          </td>
                                          <td
                                            className={`py-2 px-2.5 text-right font-extrabold ${
                                              isGap ? "text-rose-600" : "text-slate-400"
                                            }`}
                                          >
                                            ₹{L2(sku.gapVal)}L
                                          </td>
                                          <td className="py-2 px-2.5 text-center">
                                            <span
                                              className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${getFillRatePill(
                                                sku.frVal
                                              )}`}
                                            >
                                              {sku.frVal.toFixed(0)}%
                                            </span>
                                          </td>
                                          <td className="py-2 px-2.5 text-center">
                                            {isGap ? (
                                              <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-extrabold text-[9px]">
                                                Gap
                                              </span>
                                            ) : (
                                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-extrabold text-[9px]">
                                                ✓ 100%
                                              </span>
                                            )}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                  <tfoot className="bg-slate-100/90 font-extrabold text-slate-900 text-xs border-t-2 border-slate-200 sticky bottom-0">
                                    <tr>
                                      <td
                                        colSpan={4}
                                        className="py-2 px-2.5 text-right uppercase text-[10px] tracking-wider text-slate-600"
                                      >
                                        PO Total ({po.skus.length} SKUs):
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-bold text-slate-900">
                                        {L(po.poQty, 0)}
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-bold text-indigo-900 font-mono">
                                        📦 {L(Math.round(po.totalBoxes), 0)} bxs
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-bold text-emerald-700">
                                        {L(po.grnQty, 0)}
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-bold text-rose-600">
                                        {L(po.gapQty, 0)}
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-black text-slate-900">
                                        ₹{L2(po.poVal)}L
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-black text-emerald-700">
                                        ₹{L2(po.grnVal)}L
                                      </td>
                                      <td className="py-2 px-2.5 text-right font-black text-rose-600">
                                        ₹{L2(po.gapVal)}L
                                      </td>
                                      <td className="py-2 px-2.5 text-center">
                                        <span
                                          className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${getFillRatePill(
                                            po.frVal
                                          )}`}
                                        >
                                          {po.frVal.toFixed(0)}%
                                        </span>
                                      </td>
                                      <td></td>
                                    </tr>
                                  </tfoot>
                                </table>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ── TAB 2: ALL DAY SKUS TABLE (Full Flat Master Table) ── */}
      {panelTab === "all-skus" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 flex-wrap flex-1 min-w-[280px]">
              <div className="relative w-72 max-w-full">
                <input
                  type="text"
                  placeholder="Search SKU name, PO #, city..."
                  value={flatSearch}
                  onChange={(e) => setFlatSearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-purple-500 shadow-2xs"
                />
                <span className="absolute left-2.5 top-1.5 text-xs text-slate-400">🔍</span>
              </div>
              <select
                value={flatCategoryFilter}
                onChange={(e) => setFlatCategoryFilter(e.target.value)}
                className="py-1.5 px-3 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 shadow-2xs focus:outline-none focus:ring-2 focus:ring-purple-500 cursor-pointer"
              >
                <option value="all">All Categories ({availableCategories.length})</option>
                {availableCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-500">
                {filteredFlatRows.length} of {activeFocusedFlatRows.length} SKU items
              </span>
              <button
                type="button"
                onClick={exportFlatCsv}
                className="text-xs font-bold text-purple-700 hover:text-purple-900 bg-white hover:bg-purple-50 px-3 py-1.5 rounded-xl border border-purple-200 shadow-2xs transition flex items-center gap-1.5 cursor-pointer"
              >
                📥 Export All SKUs CSV
              </button>
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white max-h-[480px] overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100/90 text-slate-700 uppercase font-extrabold tracking-wider sticky top-0 z-10 border-b border-slate-200 text-[10px]">
                <tr>
                  <th className="p-2.5 text-center">#</th>
                  <th className="p-2.5">PO Number</th>
                  <th className="p-2.5">Location</th>
                  <th className="p-2.5">SKU Product</th>
                  <th className="p-2.5">Category</th>
                  <th className="p-2.5 text-center">Units/Box</th>
                  <th className="p-2.5 text-right">PO Qty</th>
                  <th className="p-2.5 text-right bg-purple-50/50 text-purple-900">PO Boxes</th>
                  <th className="p-2.5 text-right">GRN Qty</th>
                  <th className="p-2.5 text-right">Gap Qty</th>
                  <th className="p-2.5 text-right">PO Val (₹L)</th>
                  <th className="p-2.5 text-right">GRN Val (₹L)</th>
                  <th className="p-2.5 text-right">Gap Val (₹L)</th>
                  <th className="p-2.5 text-center">FR %</th>
                  <th className="p-2.5 text-center">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredFlatRows.map((r, idx) => {
                  const imgPath = matchSkuIcon(r.skuName);
                  const isGap = r.gapQty > 0 || r.gapVal > 0;
                  return (
                    <tr
                      key={r.id}
                      className={`hover:bg-purple-50/50 transition-colors ${
                        isGap ? "bg-rose-50/15" : ""
                      }`}
                    >
                      <td className="p-2.5 text-center text-slate-400 font-mono text-[10px]">
                        {idx + 1}
                      </td>
                      <td className="p-2.5 font-black text-purple-900">{r.poNumber}</td>
                      <td className="p-2.5 font-bold text-slate-800">
                        {r.city} <span className="text-[10px] font-semibold text-slate-400">({r.depo})</span>
                      </td>
                      <td className="p-2.5 font-bold text-slate-900">
                        <div
                          onClick={() =>
                            onOpenSkuLightbox({
                              icon: imgPath,
                              name: r.skuName,
                              stats: [
                                { label: "Category", value: r.category || "General" },
                                {
                                  label: "Units / Box",
                                  value: r.unitsPerBox ? `${r.unitsPerBox} units/box` : "Standard Box",
                                },
                                {
                                  label: "PO Qty",
                                  value: `${L(r.poQty, 0)} (${formatBoxBadge(r.poQty, r.unitsPerBox)})`,
                                },
                                {
                                  label: "Filled Qty",
                                  value: `${L(r.grnQty, 0)} (${formatBoxBadge(r.grnQty, r.unitsPerBox)})`,
                                },
                                {
                                  label: "Remaining Gap",
                                  value: `${L(r.gapQty, 0)} (${formatBoxBadge(r.gapQty, r.unitsPerBox)}) — ₹${L2(r.gapVal)}L`,
                                  cls: isGap ? "text-rose-600 font-bold" : "text-emerald-600 font-bold",
                                },
                                { label: "Fill Rate", value: `${r.frVal.toFixed(1)}%` },
                              ],
                            })
                          }
                          className="flex items-center gap-2 cursor-pointer group"
                        >
                          {imgPath ? (
                            <img
                              src={imgPath}
                              alt=""
                              className="w-6 h-6 object-contain rounded bg-white p-0.5 border border-slate-200 shrink-0 group-hover:scale-105 transition"
                            />
                          ) : (
                            <div className="w-6 h-6 rounded bg-slate-100 flex items-center justify-center text-xs shrink-0">
                              📦
                            </div>
                          )}
                          <span
                            className="truncate max-w-[220px] group-hover:text-purple-700"
                            title={r.skuName}
                          >
                            {r.skuName}
                          </span>
                        </div>
                      </td>
                      <td className="p-2.5 text-slate-500 text-[11px] font-medium">{r.category}</td>
                      <td className="p-2.5 text-center font-mono font-bold text-slate-600">
                        {r.unitsPerBox ? (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px]">
                            {r.unitsPerBox}/bx
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="p-2.5 text-right font-semibold text-slate-700">{L(r.poQty, 0)}</td>
                      <td className="p-2.5 text-right font-bold text-indigo-700 font-mono bg-purple-50/20">
                        {r.unitsPerBox ? `📦 ${formatBoxQty(r.poQty, r.unitsPerBox)}` : "—"}
                      </td>
                      <td className="p-2.5 text-right font-semibold text-emerald-700">{L(r.grnQty, 0)}</td>
                      <td
                        className={`p-2.5 text-right font-bold ${
                          isGap ? "text-rose-600" : "text-slate-400"
                        }`}
                      >
                        {L(r.gapQty, 0)}
                        {r.unitsPerBox && r.gapQty > 0 && (
                          <div className="text-[9px] text-rose-500 font-normal">
                            {formatBoxQty(r.gapQty, r.unitsPerBox)}
                          </div>
                        )}
                      </td>
                      <td className="p-2.5 text-right font-extrabold text-slate-900">₹{L2(r.poVal)}L</td>
                      <td className="p-2.5 text-right font-extrabold text-emerald-700">₹{L2(r.grnVal)}L</td>
                      <td
                        className={`p-2.5 text-right font-extrabold ${
                          isGap ? "text-rose-600" : "text-slate-400"
                        }`}
                      >
                        ₹{L2(r.gapVal)}L
                      </td>
                      <td className="p-2.5 text-center">
                        <span className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${getFillRatePill(r.frVal)}`}>
                          {r.frVal.toFixed(0)}%
                        </span>
                      </td>
                      <td className="p-2.5 text-center">
                        {isGap ? (
                          <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-extrabold text-[9px]">
                            Gap
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-extrabold text-[9px]">
                            ✓ 100%
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-100/90 font-extrabold text-slate-900 text-xs border-t-2 border-slate-200 sticky bottom-0">
                <tr>
                  <td colSpan={6} className="p-2.5 text-right uppercase text-[10px] tracking-wider text-slate-600">
                    Grand Total ({filteredFlatRows.length} Line Items):
                  </td>
                  <td className="p-2.5 text-right font-bold text-slate-900">
                    {L(filteredFlatRows.reduce((s, x) => s + x.poQty, 0), 0)}
                  </td>
                  <td className="p-2.5 text-right font-bold text-indigo-900 font-mono">
                    📦 {L(Math.round(filteredFlatRows.reduce((s, x) => s + x.poBoxes, 0)), 0)} bxs
                  </td>
                  <td className="p-2.5 text-right font-bold text-emerald-700">
                    {L(filteredFlatRows.reduce((s, x) => s + x.grnQty, 0), 0)}
                  </td>
                  <td className="p-2.5 text-right font-bold text-rose-600">
                    {L(filteredFlatRows.reduce((s, x) => s + x.gapQty, 0), 0)}
                  </td>
                  <td className="p-2.5 text-right font-black text-slate-900">
                    ₹{L2(filteredFlatRows.reduce((s, x) => s + x.poVal, 0))}L
                  </td>
                  <td className="p-2.5 text-right font-black text-emerald-700">
                    ₹{L2(filteredFlatRows.reduce((s, x) => s + x.grnVal, 0))}L
                  </td>
                  <td className="p-2.5 text-right font-black text-rose-600">
                    ₹{L2(filteredFlatRows.reduce((s, x) => s + x.gapVal, 0))}L
                  </td>
                  <td className="p-2.5 text-center">
                    {(() => {
                      const poQ = filteredFlatRows.reduce((s, x) => s + x.poQty, 0);
                      const grnQ = filteredFlatRows.reduce((s, x) => s + x.grnQty, 0);
                      const fr = fillRatePct(grnQ, poQ); // FR % = GRN qty / PO qty
                      return (
                        <span className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${getFillRatePill(fr)}`}>
                          {fr.toFixed(0)}%
                        </span>
                      );
                    })()}
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {/* ── TAB 3: SKU SUMMARY (Day-Aggregated Unique SKUs) ── */}
      {panelTab === "skus" && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="relative w-72 max-w-full">
              <input
                type="text"
                placeholder="Search unique SKU name or category..."
                value={skuSearch}
                onChange={(e) => setSkuSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-medium focus:outline-none focus:ring-2 focus:ring-purple-500 shadow-2xs"
              />
              <span className="absolute left-2.5 top-1.5 text-xs text-slate-400">🔍</span>
            </div>
            <div className="text-xs font-bold text-slate-500">
              Showing {filteredSkuList.length} of {activeFocusedSkuList.length} Unique SKUs
            </div>
          </div>

          <div className="overflow-x-auto border border-slate-200 rounded-xl bg-white max-h-[480px] overflow-y-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-100/90 text-slate-700 uppercase font-extrabold tracking-wider sticky top-0 z-10 border-b border-slate-200 text-[10px]">
                <tr>
                  <th className="p-2.5">SKU Name</th>
                  <th className="p-2.5">Category</th>
                  <th className="p-2.5 text-center">Units/Box</th>
                  <th className="p-2.5 text-center">POs Count</th>
                  <th className="p-2.5 text-right">PO Qty</th>
                  <th className="p-2.5 text-right bg-purple-50/50 text-purple-900">PO Boxes</th>
                  <th className="p-2.5 text-right">GRN Qty</th>
                  <th className="p-2.5 text-right">Gap Qty</th>
                  <th className="p-2.5 text-right">PO Value (₹L)</th>
                  <th className="p-2.5 text-right">GRN Value (₹L)</th>
                  <th className="p-2.5 text-right">Gap Value (₹L)</th>
                  <th className="p-2.5 text-center">FR %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-medium">
                {filteredSkuList.map((sku) => {
                  const imgPath = matchSkuIcon(sku.skuName);
                  return (
                    <tr
                      key={sku.skuName}
                      onClick={() =>
                        onOpenSkuLightbox({
                          icon: imgPath,
                          name: sku.skuName,
                          stats: [
                            { label: "Category", value: sku.category || "General" },
                            {
                              label: "Units / Box",
                              value: sku.unitsPerBox ? `${sku.unitsPerBox} units/box` : "Standard Box",
                            },
                            { label: "POs Count", value: `${sku.numPos} POs` },
                            {
                              label: "PO Qty",
                              value: `${L(sku.poQty, 0)} (${formatBoxBadge(sku.poQty, sku.unitsPerBox)})`,
                            },
                            {
                              label: "Filled Qty",
                              value: `${L(sku.grnQty, 0)} (${formatBoxBadge(sku.grnQty, sku.unitsPerBox)})`,
                            },
                            {
                              label: "Remaining Gap",
                              value: `${L(sku.gapQty, 0)} (${formatBoxBadge(sku.gapQty, sku.unitsPerBox)}) — ₹${L2(sku.gapVal)}L`,
                              cls: "text-rose-600 font-bold",
                            },
                            { label: "Fill Rate", value: `${sku.frVal.toFixed(1)}%` },
                          ],
                        })
                      }
                      className="hover:bg-purple-50/60 transition-colors cursor-pointer"
                    >
                      <td className="p-2.5 font-bold text-slate-900">
                        <div className="flex items-center gap-2">
                          {imgPath ? (
                            <img
                              src={imgPath}
                              alt=""
                              className="w-7 h-7 object-contain rounded-md bg-white p-0.5 border border-slate-200 shadow-2xs shrink-0"
                            />
                          ) : (
                            <div className="w-7 h-7 rounded-md bg-slate-100 border border-slate-200 flex items-center justify-center text-xs shrink-0">
                              📦
                            </div>
                          )}
                          <span className="truncate max-w-[220px]" title={sku.skuName}>
                            {sku.skuName}
                          </span>
                        </div>
                      </td>
                      <td className="p-2.5 text-slate-500 font-medium">{sku.category}</td>
                      <td className="p-2.5 text-center font-mono font-bold text-slate-700">
                        {sku.unitsPerBox ? (
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-[10px]">
                            {sku.unitsPerBox}/bx
                          </span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="p-2.5 text-center font-bold text-purple-900">
                        <span className="px-2 py-0.5 rounded bg-purple-50 text-purple-800 text-[10px]">
                          {sku.numPos} POs
                        </span>
                      </td>
                      <td className="p-2.5 text-right font-semibold text-slate-700">{L(sku.poQty, 0)}</td>
                      <td className="p-2.5 text-right font-bold text-indigo-700 font-mono bg-purple-50/20">
                        📦 {sku.unitsPerBox ? formatBoxQty(sku.poQty, sku.unitsPerBox) : "—"}
                      </td>
                      <td className="p-2.5 text-right font-semibold text-emerald-700">{L(sku.grnQty, 0)}</td>
                      <td className="p-2.5 text-right font-bold text-rose-600">
                        <div>{L(sku.gapQty, 0)}</div>
                        {sku.unitsPerBox && sku.gapQty > 0 && (
                          <div className="text-[10px] text-rose-600 font-normal">
                            📦 {formatBoxQty(sku.gapQty, sku.unitsPerBox)}
                          </div>
                        )}
                      </td>
                      <td className="p-2.5 text-right font-extrabold text-slate-900">₹{L2(sku.poVal)}L</td>
                      <td className="p-2.5 text-right font-extrabold text-emerald-700">₹{L2(sku.grnVal)}L</td>
                      <td className="p-2.5 text-right font-extrabold text-rose-600">₹{L2(sku.gapVal)}L</td>
                      <td className="p-2.5 text-center">
                        <span className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${getFillRatePill(sku.frVal)}`}>
                          {sku.frVal.toFixed(0)}%
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
