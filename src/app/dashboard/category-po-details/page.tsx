"use client";
import { fillRatePct } from "@/lib/fr-formula";
import { loadDataset } from "@/lib/use-dataset";
import { facetOptions, onlyAvailable, dateRangeFilter } from "@/lib/filter-cascade";

import React, { useEffect, useMemo, useState, useCallback, useDeferredValue } from "react";
import Link from "next/link";
import { mmdGroup } from "@/lib/mmd-mapping";
import { lookupBoxQty, formatBoxBadge, formatBoxQty } from "@/lib/box-mapping";
import {
  WhatsAppContact,
  formatWhatsAppReport,
  getPoNumberStr,
  classifyPoStatus,
  parseDateToYmd,
  shiftYmd,
} from "@/lib/whatsapp-formatter";
import {
  downloadMilkyMistPdfReport,
  getPdfBlobUrl,
  getPdfBase64,
  extractPdfTablesData,
} from "@/lib/pdf-report-generator";
import SyncStatus from "../sync-status";

type Data = {
  meta: any;
  dims: Record<string, string[]>;
  rows: number[][];
};

// Real WhatsApp Business Cloud API status (see src/lib/whatsapp-cloud.ts)
interface BotState {
  status: "checking" | "connected" | "not_configured" | "error";
  phoneNumber: string | null;
  userName: string | null;
}

const DEFAULT_CONTACTS: WhatsAppContact[] = [
  {
    id: "c0",
    name: "Toni Vasanth",
    phone: "+91 89259 37156",
    role: "Automation & Operations Lead",
    group: "Executive",
    trade: "Swiggy",
    city: "All",
    active: true,
  },
  {
    id: "c1",
    name: "Ramesh Kumar",
    phone: "+91 98401 23456",
    role: "National Head - Swiggy Trade Sales",
    group: "Trade Heads",
    trade: "Swiggy",
    city: "All",
    active: true,
  },
  {
    id: "c2",
    name: "Priya Sundaram",
    phone: "+91 98845 67890",
    role: "Area Sales Manager (Chennai & BLR)",
    group: "City Managers",
    city: "Chennai",
    trade: "Swiggy",
    active: true,
  },
  {
    id: "c3",
    name: "Anand Venkatesh",
    phone: "+91 97109 87654",
    role: "Supply Chain & Dispatch Head",
    group: "Supply Chain",
    city: "All",
    trade: "Swiggy",
    active: true,
  },
  {
    id: "c4",
    name: "Suresh Menon",
    phone: "+91 94441 12233",
    role: "Regional Trade Director - South",
    group: "Executive",
    city: "Bangalore",
    trade: "Swiggy",
    active: true,
  },
  {
    id: "c5",
    name: "Karthik Raja",
    phone: "+91 99623 34455",
    role: "Key Account Manager (Swiggy Channel)",
    group: "Trade Heads",
    city: "Hyderabad",
    trade: "Swiggy",
    active: true,
  },
];

function getCategoryIcon(cat: string): string {
  const c = cat.toLowerCase();
  if (c.includes("paneer")) return "🧀";
  if (c.includes("curd") || c.includes("yoghurt") || c.includes("yogurt")) return "🥣";
  if (c.includes("cheese")) return "🧀";
  if (c.includes("butter")) return "🧈";
  if (c.includes("ghee")) return "🫙";
  if (c.includes("milk")) return "🥛";
  if (c.includes("ice cream") || c.includes("icecream")) return "🍨";
  if (c.includes("sweet") || c.includes("dessert") || c.includes("gulab") || c.includes("rasgulla") || c.includes("shrikhand")) return "🍬";
  if (c.includes("cream")) return "🥛";
  return "📦";
}

function getFillRateColor(fr: number) {
  if (fr >= 95) return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30";
  if (fr >= 85) return "bg-teal-500/10 text-teal-600 dark:text-teal-400 border-teal-500/30";
  if (fr >= 75) return "bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/30";
  if (fr > 0) return "bg-orange-500/10 text-orange-600 dark:text-orange-400 border-orange-500/30";
  return "bg-rose-500/10 text-rose-600 dark:text-rose-400 border-rose-500/30";
}

function getStatusBadge(st: string) {
  const s = st.toLowerCase();
  if (s.includes("complete") || s.includes("done") || s.includes("grn")) {
    return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30";
  }
  if (s.includes("confirm")) {
    return "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/30";
  }
  if (s.includes("expire")) {
    return "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30 font-bold";
  }
  return "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30";
}

export default function CategoryPoDetailsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  // Contacts State
  const [contacts] = useState<WhatsAppContact[]>(DEFAULT_CONTACTS);
  const [activeContactId, setActiveContactId] = useState<string>("c0");

  // Bot Status State
  const [botState, setBotState] = useState<BotState>({
    status: "checking",
    phoneNumber: null,
    userName: null,
  });

  // Filters State
  const [selectedTrade, setSelectedTrade] = useState<string>("Swiggy");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [selectedCity, setSelectedCity] = useState<string>("All");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchPoQuery, setSearchPoQuery] = useState<string>("");
  // Heavy recomputes read the deferred copy so typing stays responsive.
  const deferredSearchPoQuery = useDeferredValue(searchPoQuery);
  const [customNote, setCustomNote] = useState<string>("");
  // Heavy recomputes read the deferred copy so typing stays responsive.
  const deferredCustomNote = useDeferredValue(customNote);

  // View & Format Controls
  const [viewMode, setViewMode] = useState<"tables" | "chat" | "pdf_view">("tables");
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});
  const [expandedPoDetails, setExpandedPoDetails] = useState<Record<string, boolean>>({});
  const [copyFeedback, setCopyFeedback] = useState<string>("");
  const [apiSending, setApiSending] = useState<boolean>(false);

  // Fetch Dataset
  useEffect(() => {
    async function loadData() {
      try {
        setLoading(true);
        const json = await loadDataset();
        setData(json);

        if (json.meta?.date_max) {
          setSelectedDate(json.meta.date_max);
        }
      } catch (e: any) {
        setErr(e.message);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, []);

  // Poll Bot Status
  useEffect(() => {
    async function checkBot() {
      try {
        const res = await fetch("/api/whatsapp-bot/status");
        if (res.ok) {
          const json = await res.json();
          setBotState({
            status: json.status,
            phoneNumber: json.phoneNumber,
            userName: json.userName,
          });
        }
      } catch (e) {
        // silent fallback
      }
    }
    checkBot();
  }, []);

  const activeContact = useMemo(() => {
    return contacts.find((c) => c.id === activeContactId) || contacts[0];
  }, [contacts, activeContactId]);

  // Available Dates, Cities, Trades, Categories
  const { allDates, allCities, allTrades, allCategories } = useMemo(() => {
    if (!data) return { allDates: [], allCities: [], allTrades: [], allCategories: [] };
    const dateSet = new Set<string>();
    const maxDateYmd = parseDateToYmd(data.meta?.date_max);

    if (data.rows) {
      data.rows.forEach((r) => {
        const ymd = r[11];
        if (ymd) {
          const s = String(ymd);
          if (s.length === 8) {
            dateSet.add(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`);
          }
        }
      });
    }

    const sortedDates = Array.from(dateSet).sort().reverse();
    const cities = data.dims?.city ? ["All", ...data.dims.city] : ["All"];
    const trades = data.dims?.trade ? [...data.dims.trade] : ["Swiggy", "Zepto"];
    const categories = data.dims?.category ? ["All", ...data.dims.category] : ["All"];

    return {
      allDates: sortedDates,
      allCities: cities,
      allTrades: trades,
      allCategories: categories,
    };
  }, [data]);

  // Connected filters: each list holds only the values left by the other filters and the PO date
  const facets = useMemo(
    () =>
      facetOptions(
        data,
        { trade: selectedTrade, city: selectedCity, category: selectedCategory },
        dateRangeFilter(selectedDate, selectedDate)
      ),
    [data, selectedTrade, selectedCity, selectedCategory, selectedDate]
  );

  // Extract structured Category-Wise PO Details
  const categoryPoData = useMemo(() => {
    if (!data || !data.rows) return { categories: [], kpis: { totalVal: 0, grnVal: 0, gapVal: 0, totalQty: 0, totalBoxes: 0, fr: 0, poCount: 0 } };

    const targetYmd = parseDateToYmd(selectedDate);

    // Filter matching rows
    const matchedRows = data.rows.filter((r: number[]) => {
      if (selectedTrade !== "All" && data.dims?.trade) {
        if (data.dims.trade[r[1]] !== selectedTrade) return false;
      }
      if (selectedCity !== "All" && data.dims?.city) {
        if (data.dims.city[r[3]] !== selectedCity) return false;
      }
      if (targetYmd > 0 && r[11] !== targetYmd) {
        return false;
      }
      return true;
    });

    interface SkuLine {
      sku: string;
      code: string;
      poQty: number;
      poVal: number;
      grnQty: number;
      grnVal: number;
      boxes: number;
      unitsPerBox: number | null;
    }

    interface PoItem {
      poId: number;
      poNumber: string;
      city: string;
      date: number;
      expiryYmd: number;
      status: string;
      poQty: number;
      poVal: number;
      grnQty: number;
      grnVal: number;
      boxes: number;
      fr: number;
      skus: SkuLine[];
    }

    interface CategoryBlock {
      category: string;
      poCount: number;
      poVal: number;
      grnVal: number;
      poQty: number;
      grnQty: number;
      boxes: number;
      fr: number;
      gapVal: number;
      cities: string[];
      pos: PoItem[];
    }

    const catMap = new Map<string, {
      poMap: Map<number, PoItem>;
      cities: Set<string>;
      poVal: number;
      grnVal: number;
      poQty: number;
      grnQty: number;
      boxes: number;
    }>();

    let grandVal = 0;
    let grandGrn = 0;
    let grandQty = 0;
    let grandGrnQty = 0;
    let grandBoxes = 0;
    const grandPoSet = new Set<number>();

    for (const r of matchedRows) {
      const cat = data.dims?.category?.[r[4]] || "General";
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
      const uPerBox = boxInfo?.unitsPerBox || null;
      const skuBoxes = uPerBox && uPerBox > 0 ? +(poQty / uPerBox).toFixed(1) : 0;

      grandVal += poVal;
      grandGrn += grnVal;
      grandQty += poQty;
      grandGrnQty += grnQty;
      grandBoxes += skuBoxes;
      grandPoSet.add(poId);

      let cEntry = catMap.get(cat);
      if (!cEntry) {
        cEntry = {
          poMap: new Map(),
          cities: new Set(),
          poVal: 0,
          grnVal: 0,
          poQty: 0,
          grnQty: 0,
          boxes: 0,
        };
        catMap.set(cat, cEntry);
      }

      cEntry.poVal += poVal;
      cEntry.grnVal += grnVal;
      cEntry.poQty += poQty;
      cEntry.grnQty += grnQty;
      cEntry.boxes += skuBoxes;
      cEntry.cities.add(city);

      let poItem = cEntry.poMap.get(poId);
      if (!poItem) {
        const st = classifyPoStatus(r, data.dims, targetYmd);
        poItem = {
          poId,
          poNumber,
          city,
          date: r[11],
          expiryYmd: r[13],
          status: st,
          poQty: 0,
          poVal: 0,
          grnQty: 0,
          grnVal: 0,
          boxes: 0,
          fr: 0,
          skus: [],
        };
        cEntry.poMap.set(poId, poItem);
      }

      poItem.poQty += poQty;
      poItem.poVal += poVal;
      poItem.grnQty += grnQty;
      poItem.grnVal += grnVal;
      poItem.boxes += skuBoxes;
      poItem.fr = fillRatePct(poItem.grnQty, poItem.poQty); // FR % = GRN qty / PO qty
      poItem.skus.push({
        sku: g.name,
        code: g.code,
        poQty,
        poVal,
        grnQty,
        grnVal,
        boxes: skuBoxes,
        unitsPerBox: uPerBox,
      });
    }

    const categories: CategoryBlock[] = [];

    catMap.forEach((val, catName) => {
      // Category filter check
      if (selectedCategory !== "All" && catName !== selectedCategory) {
        return;
      }

      let pos = Array.from(val.poMap.values());

      // Status filter check
      if (statusFilter !== "all") {
        pos = pos.filter((p) => p.status.toLowerCase() === statusFilter.toLowerCase());
      }

      // Search query check
      if (deferredSearchPoQuery.trim()) {
        const q = deferredSearchPoQuery.toLowerCase().trim();
        pos = pos.filter(
          (p) =>
            p.poNumber.toLowerCase().includes(q) ||
            p.city.toLowerCase().includes(q) ||
            p.skus.some((s) => s.sku.toLowerCase().includes(q) || s.code.toLowerCase().includes(q))
        );
      }

      // Sort POs by Value descending
      pos.sort((a, b) => b.poVal - a.poVal);

      if (pos.length > 0 || (selectedCategory === catName && !deferredSearchPoQuery)) {
        const catFr = fillRatePct(val.grnQty, val.poQty);
        categories.push({
          category: catName,
          poCount: pos.length,
          poVal: val.poVal,
          grnVal: val.grnVal,
          poQty: val.poQty,
          grnQty: val.grnQty,
          boxes: val.boxes,
          fr: catFr,
          gapVal: Math.max(0, val.poVal - val.grnVal),
          cities: Array.from(val.cities),
          pos,
        });
      }
    });

    categories.sort((a, b) => b.poVal - a.poVal);

    const overallFr = fillRatePct(grandGrnQty, grandQty); // FR % = GRN qty / PO qty

    return {
      categories,
      kpis: {
        totalVal: grandVal,
        grnVal: grandGrn,
        gapVal: Math.max(0, grandVal - grandGrn),
        totalQty: grandQty,
        totalBoxes: grandBoxes,
        fr: overallFr,
        poCount: grandPoSet.size,
      },
    };
  }, [data, selectedTrade, selectedCity, selectedDate, selectedCategory, statusFilter, deferredSearchPoQuery]);

  // Format WhatsApp Text Report
  const formattedReport = useMemo(() => {
    if (!data) return { rawText: "Loading category PO details...", title: "Category PO Report", summaryStats: {} };
    return formatWhatsAppReport(
      data,
      {
        type: "category_po_details",
        date: selectedDate,
        selectedTrade,
        selectedCity,
        selectedCategory,
        customNote: deferredCustomNote,
      },
      activeContact
    );
  }, [data, selectedDate, selectedTrade, selectedCity, selectedCategory, deferredCustomNote, activeContact]);

  // Copy WhatsApp Text to Clipboard
  const handleCopyText = (text: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopyFeedback("✓ WhatsApp text copied to clipboard!");
      setTimeout(() => setCopyFeedback(""), 2500);
    }
  };

  // Direct WhatsApp Web Open
  const handleOpenWhatsAppWeb = (contact: WhatsAppContact, text: string) => {
    const cleanPhone = contact.phone.replace(/[^0-9]/g, "");
    let safeText = text;
    if (safeText.length > 1200) {
      safeText = safeText.slice(0, 1150) + "\n\n...[Full Category PO Breakdown in PDF]";
    }
    const encodedText = encodeURIComponent(safeText);
    const url = `https://web.whatsapp.com/send?phone=${cleanPhone}&text=${encodedText}`;
    window.open(url, "_blank");
  };

  // Dispatch via Bot API
  const handleSendViaBot = async (contact: WhatsAppContact, text: string) => {
    let sendFailed = false;
    setApiSending(true);
    setCopyFeedback("");
    try {
      let pdfBase64: string | undefined = undefined;
      const targetDateStr = selectedDate || data?.meta?.date_max || "2026-09-25";
      const fileName = `MilkyMist_Category_PO_Dispatch_${contact.name.replace(/\s+/g, "_")}_${targetDateStr}.pdf`;

      if (data) {
        try {
          pdfBase64 = getPdfBase64({
            data,
            config: {
              type: "category_po_details",
              date: selectedDate,
              selectedTrade,
              selectedCity,
              selectedCategory,
              customNote,
            },
            contact,
            report: formattedReport,
          });
        } catch (e) { }
      }

      const res = await fetch("/api/whatsapp-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          phone: contact.phone,
          contactName: contact.name,
          message: text,
          pdfBase64: pdfBase64,
          fileName: fileName,
          // Fills {{2}} in the approved WhatsApp template
          reportLabel: `${selectedTrade} category PO details for ${targetDateStr}`,
          caption: `📄 *MILKY MIST DAIRY FOODS LTD*\n📦 *CATEGORY-WISE PO DETAILS & DISPATCH*\n🏢 Channel: *${selectedTrade.toUpperCase()}* · 📍 Scope: *${selectedCity}*\n👤 Recipient: *${contact.name}* (${contact.role})`,
        }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setCopyFeedback(`✓ PDF sent to ${contact.name} on WhatsApp`);
      } else {
        sendFailed = true;
        setCopyFeedback(`✗ Not sent to ${contact.name}: ${json.error || "WhatsApp did not accept the message."}`);
      }
    } catch (e: any) {
      sendFailed = true;
      setCopyFeedback(`✗ Not sent to ${contact.name}: network error (${e.message})`);
    } finally {
      setApiSending(false);
      // Failures stay on screen long enough to read the reason
      setTimeout(() => setCopyFeedback(""), sendFailed ? 10000 : 3500);
    }
  };

  // Download PDF
  const handleDownloadPdf = () => {
    if (!data) return;
    downloadMilkyMistPdfReport(
      {
        data,
        config: {
          type: "category_po_details",
          date: selectedDate,
          selectedTrade,
          selectedCity,
          selectedCategory,
          customNote,
          includeCategoryTable: true,
          includePoOverviewTable: true,
          includeSkuDetailTable: true,
        },
        contact: activeContact,
        report: formattedReport,
      },
      `MilkyMist_Category_PO_Details_${selectedCategory.replace(/\s+/g, "_")}_${selectedDate || "latest"}.pdf`
    );
    setCopyFeedback("✓ PDF Report Downloaded successfully!");
    setTimeout(() => setCopyFeedback(""), 2500);
  };

  // Open PDF Preview in New Tab
  const handleOpenPdfView = () => {
    if (!data) return;
    const url = getPdfBlobUrl({
      data,
      config: {
        type: "category_po_details",
        date: selectedDate,
        selectedTrade,
        selectedCity,
        selectedCategory,
        customNote,
        includeCategoryTable: true,
        includePoOverviewTable: true,
        includeSkuDetailTable: true,
      },
      contact: activeContact,
      report: formattedReport,
    });
    window.open(url, "_blank");
  };

  // Export Category PO Details to Excel
  const handleExportExcel = async () => {
    // Loaded on demand: xlsx is large and only needed when exporting.
    const XLSX = await import("xlsx");
    if (!categoryPoData.categories.length) return;
    const rows: any[] = [];

    categoryPoData.categories.forEach((cg) => {
      cg.pos.forEach((p) => {
        if (p.skus.length > 0) {
          p.skus.forEach((s) => {
            rows.push({
              Category: cg.category,
              "PO Number": p.poNumber,
              "PO Date": p.date ? String(p.date).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3") : "—",
              "Expiry Date": p.expiryYmd ? String(p.expiryYmd).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3") : "—",
              City: p.city,
              Status: p.status,
              "SKU Code": s.code,
              "SKU Description": s.sku,
              "Ordered Units": s.poQty,
              "Units/Box": s.unitsPerBox || "—",
              "Boxes Ordered": s.boxes,
              "PO Value (₹ Lakhs)": s.poVal.toFixed(2),
              "Supplied Units (GRN)": s.grnQty,
              "GRN Value (₹ Lakhs)": s.grnVal.toFixed(2),
              "Fill Rate %": fillRatePct(s.grnQty, s.poQty).toFixed(1) + "%",
            });
          });
        } else {
          rows.push({
            Category: cg.category,
            "PO Number": p.poNumber,
            "PO Date": p.date ? String(p.date).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3") : "—",
            "Expiry Date": p.expiryYmd ? String(p.expiryYmd).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3") : "—",
            City: p.city,
            Status: p.status,
            "SKU Code": "—",
            "SKU Description": "Consolidated Line Items",
            "Ordered Units": p.poQty,
            "Units/Box": "—",
            "Boxes Ordered": p.boxes,
            "PO Value (₹ Lakhs)": p.poVal.toFixed(2),
            "Supplied Units (GRN)": p.grnQty,
            "GRN Value (₹ Lakhs)": p.grnVal.toFixed(2),
            "Fill Rate %": p.fr.toFixed(1) + "%",
          });
        }
      });
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Category_PO_Details");
    XLSX.writeFile(
      wb,
      `MilkyMist_Category_PO_Details_${selectedCategory.replace(/\s+/g, "_")}_${selectedDate || "latest"}.xlsx`
    );
  };

  const toggleCategoryExpand = (cat: string) => {
    setExpandedCategories((prev) => ({
      ...prev,
      [cat]: prev[cat] === undefined ? false : !prev[cat],
    }));
  };

  const togglePoExpand = (poKey: string) => {
    setExpandedPoDetails((prev) => ({
      ...prev,
      [poKey]: !prev[poKey],
    }));
  };

  if (loading) {
    return (
      <div className="min-h-screen p-6 flex flex-col items-center justify-center bg-slate-50 dark:bg-[#000d2b] text-slate-800 dark:text-slate-100">
        <div className="w-12 h-12 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin mb-4" />
        <h2 className="text-base font-bold text-slate-700 dark:text-slate-200">
          Loading Category-Wise PO Intelligence...
        </h2>
        <p className="text-xs text-slate-500 mt-1">Extracting live trade data and SKU specifications</p>
      </div>
    );
  }

  if (err) {
    return (
      <div className="min-h-screen p-6 bg-slate-50 dark:bg-[#000d2b] text-slate-800 dark:text-slate-100 flex flex-col items-center justify-center">
        <div className="p-6 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 text-rose-700 dark:text-rose-300 max-w-md text-center">
          <span className="text-3xl mb-2 block">⚠️</span>
          <h2 className="text-base font-bold">Failed to load data</h2>
          <p className="text-xs mt-1">{err}</p>
          <button
            onClick={() => window.location.reload()}
            className="mt-4 px-4 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-500 transition"
          >
            Retry Loading
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen p-3 sm:p-5 md:p-6 bg-slate-50 dark:bg-[#00091d] text-slate-800 dark:text-slate-100 space-y-4 font-sans">
      {/* ── BREADCRUMB & HEADER ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-white dark:bg-[#001026] p-4 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap text-xs">
            <Link
              href="/dashboard/whatsapp-reports"
              className="text-emerald-600 dark:text-emerald-400 font-bold hover:underline flex items-center gap-1"
            >
              <span>💬</span> WhatsApp Automation
            </Link>
            <span className="text-slate-400">/</span>
            <span className="px-2 py-0.5 rounded-md bg-teal-500/10 text-teal-700 dark:text-teal-300 font-mono font-bold text-[10.5px]">
              CATEGORY PO SEND FORMAT
            </span>
            <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 text-[10px] font-black uppercase tracking-wider">
              OFFICIAL SYSTEM · 2026
            </span>
          </div>

          <h1 className="text-lg sm:text-xl md:text-2xl font-black text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <span>📦</span> Category-Wise PO Details & WhatsApp Dispatch
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
            Review detailed PO numbers, depot hubs, carton box quantities & SKU specs grouped category by category. Send formatted text or official PDF via WhatsApp.
          </p>
        </div>

        {/* Bot Status & Sync */}
        <div className="flex items-center gap-2.5 flex-wrap shrink-0">
          <SyncStatus />
          <div
            className={`px-3 py-1.5 rounded-xl border flex items-center gap-2 text-xs ${botState.status === "connected"
                ? "border-emerald-500/30 bg-emerald-500/10"
                : "border-amber-500/40 bg-amber-500/10"
              }`}
          >
            <span
              className={`w-2.5 h-2.5 rounded-full ${botState.status === "connected" ? "bg-emerald-500" : botState.status === "error" ? "bg-rose-500" : "bg-amber-500"
                }`}
            />
            <div className="text-left font-mono">
              <div
                className={`text-[10px] font-bold uppercase ${botState.status === "connected" ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"
                  }`}
              >
                {botState.status === "connected"
                  ? "WhatsApp sending ready"
                  : botState.status === "checking"
                    ? "Checking WhatsApp…"
                    : botState.status === "error"
                      ? "WhatsApp connection problem"
                      : "WhatsApp sending not set up"}
              </div>
              <div className="text-[11px] font-bold text-slate-800 dark:text-slate-200">
                {botState.status === "connected" ? botState.phoneNumber : <Link href="/dashboard/whatsapp-reports" className="underline">See setup</Link>}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ── KPI EXECUTIVE SUMMARY BAR ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#001428] border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="text-[10px] uppercase font-bold text-slate-400">Total PO Value</div>
          <div className="text-base sm:text-lg font-black text-slate-900 dark:text-white mt-0.5">
            ₹{categoryPoData.kpis.totalVal.toFixed(2)} <span className="text-xs font-semibold text-emerald-500">L</span>
          </div>
          <div className="text-[10.5px] text-slate-500 dark:text-slate-400 font-mono">
            {categoryPoData.kpis.poCount} Total Orders
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#001428] border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="text-[10px] uppercase font-bold text-slate-400">Total Volume</div>
          <div className="text-base sm:text-lg font-black text-slate-900 dark:text-white mt-0.5">
            {Math.round(categoryPoData.kpis.totalQty).toLocaleString("en-IN")}{" "}
            <span className="text-xs font-semibold text-teal-500">Units</span>
          </div>
          <div className="text-[10.5px] text-slate-500 dark:text-slate-400 font-mono">
            ≈ {Math.round(categoryPoData.kpis.totalBoxes).toLocaleString("en-IN")} Boxes
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#001428] border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="text-[10px] uppercase font-bold text-slate-400">Supplied (GRN)</div>
          <div className="text-base sm:text-lg font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
            ₹{categoryPoData.kpis.grnVal.toFixed(2)} <span className="text-xs font-semibold">L</span>
          </div>
          <div className="text-[10.5px] text-emerald-600/80 font-bold font-mono">
            {categoryPoData.kpis.fr.toFixed(1)}% Fill Rate
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#001428] border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="text-[10px] uppercase font-bold text-slate-400">Pending Value Gap</div>
          <div className="text-base sm:text-lg font-black text-rose-600 dark:text-rose-400 mt-0.5">
            ₹{categoryPoData.kpis.gapVal.toFixed(2)} <span className="text-xs font-semibold">L</span>
          </div>
          <div className="text-[10.5px] text-rose-500/80 font-semibold font-mono">
            {categoryPoData.kpis.gapVal > 0 ? "Supply Pending" : "Full Supply"}
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#001428] border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="text-[10px] uppercase font-bold text-slate-400">Active Categories</div>
          <div className="text-base sm:text-lg font-black text-indigo-600 dark:text-indigo-400 mt-0.5">
            {categoryPoData.categories.length} <span className="text-xs font-normal text-slate-400">Active</span>
          </div>
          <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate font-mono">
            Focus: {selectedCategory === "All" ? "All" : selectedCategory}
          </div>
        </div>

        <div className="p-3.5 rounded-2xl bg-white dark:bg-[#001428] border border-slate-200 dark:border-slate-800 shadow-sm">
          <div className="text-[10px] uppercase font-bold text-slate-400">Channel / Scope</div>
          <div className="text-base sm:text-lg font-black text-slate-900 dark:text-white mt-0.5 truncate">
            {selectedTrade}
          </div>
          <div className="text-[10.5px] text-slate-500 dark:text-slate-400 truncate font-mono">
            {selectedCity === "All" ? "Pan-India All Depots" : selectedCity}
          </div>
        </div>
      </div>

      {/* ── FILTER & CONTROL BAR ── */}
      <div className="p-4 rounded-2xl bg-white dark:bg-[#001026] border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-5 gap-3">
          {/* Trade Channel */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              Trade Channel
            </label>
            <select
              value={selectedTrade}
              onChange={(e) => setSelectedTrade(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {onlyAvailable(allTrades, facets.trade).map((t) => (
                <option key={t} value={t}>
                  {t} (Trade Channel)
                </option>
              ))}
              <option value="All">All Channels</option>
            </select>
          </div>

          {/* Date Selector */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              PO Raising Date
            </label>
            <select
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
            >
              {allDates.map((d) => (
                <option key={d} value={d}>
                  {d} {d === data?.meta?.date_max ? "· (Latest)" : ""}
                </option>
              ))}
            </select>
          </div>

          {/* City / Location Scope */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              City / Depo Scope
            </label>
            <select
              value={selectedCity}
              onChange={(e) => setSelectedCity(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {onlyAvailable(allCities, [...facets.city, "All"]).map((c) => (
                <option key={c} value={c}>
                  {c === "All" ? "Pan-India (All Depots)" : c}
                </option>
              ))}
            </select>
          </div>

          {/* Category Filter */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              Category Scope
            </label>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="All">All Categories (Full Breakdown)</option>
              {onlyAvailable(allCategories, facets.category).map((c) => (
                <option key={c} value={c}>
                  {getCategoryIcon(c)} {c}
                </option>
              ))}
            </select>
          </div>

          {/* PO Status Filter */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              PO Status Filter
            </label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              <option value="all">All Statuses (Active & Done)</option>
              <option value="confirmed">Confirmed Only</option>
              <option value="open">Open / Pending Supply</option>
              <option value="grn-done">Completed / GRN-Done</option>
              <option value="expired">Expired POs</option>
            </select>
          </div>
        </div>

        {/* Secondary Row: Search & Management Remarks */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <div className="md:col-span-1">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              Search PO Number or SKU
            </label>
            <input
              type="text"
              placeholder="Filter by PO# or SKU name..."
              value={searchPoQuery}
              onChange={(e) => setSearchPoQuery(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              Management Remarks (Injected into WhatsApp Message & PDF)
            </label>
            <input
              type="text"
              placeholder="e.g. Please expedite Bangalore & Chennai Paneer / Curd supply before 4 PM cutoff..."
              value={customNote}
              onChange={(e) => setCustomNote(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>

        {/* Quick Category Chips for 1-Click Focus */}
        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto pb-1">
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mr-1 shrink-0">
            Quick Focus:
          </span>
          <button
            onClick={() => setSelectedCategory("All")}
            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${selectedCategory === "All"
                ? "bg-emerald-600 text-white shadow-xs font-black ring-2 ring-emerald-400/40"
                : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
              }`}
          >
            All Categories ({categoryPoData.categories.length})
          </button>
          {allCategories
            .filter((c) => c !== "All")
            .map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1 cursor-pointer ${selectedCategory === cat
                    ? "bg-teal-600 text-white shadow-xs font-black ring-2 ring-teal-400/40"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
              >
                <span>{getCategoryIcon(cat)}</span> {cat}
              </button>
            ))}
        </div>
      </div>

      {/* ── RECIPIENT SELECTOR & ACTION DISPATCH TOOLBAR ── */}
      <div className="p-4 rounded-2xl bg-gradient-to-r from-[#001026] via-[#041a38] to-[#001026] border border-emerald-500/30 shadow-lg text-white space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Recipient selection */}
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
              Send To:
            </span>
            <div className="flex items-center gap-1.5 flex-wrap">
              {contacts.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setActiveContactId(c.id)}
                  className={`px-3 py-1 rounded-xl text-xs font-bold transition cursor-pointer flex items-center gap-1.5 ${activeContactId === c.id
                      ? "bg-emerald-500 text-slate-950 font-black shadow-md ring-2 ring-white/50"
                      : "bg-white/10 hover:bg-white/20 text-slate-200"
                    }`}
                >
                  <span>👤</span> {c.name}
                  <span className="text-[10px] opacity-75 font-mono">({c.city || "All"})</span>
                </button>
              ))}
            </div>
          </div>

          {/* Action Dispatch Buttons */}
          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handleDownloadPdf}
              className="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border border-emerald-400/40 shadow-xs"
              title="Download Category-Wise PO Details PDF"
            >
              <span>📄</span> Download PDF
            </button>
            <button
              onClick={handleOpenPdfView}
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border border-white/20"
              title="Open PDF Preview in new tab"
            >
              <span>👁️</span> View PDF
            </button>
            <button
              onClick={() => handleCopyText(formattedReport.rawText)}
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border border-white/20"
              title="Copy WhatsApp formatted message text"
            >
              <span>📋</span> Copy Text
            </button>
            <button
              onClick={() => handleSendViaBot(activeContact, formattedReport.rawText)}
              disabled={apiSending}
              className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-black transition flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer disabled:opacity-50 ring-2 ring-emerald-400/30"
              title="Send directly to WhatsApp contact via linked bot"
            >
              <span>⚡</span> {apiSending ? "Sending…" : "Send Text (Bot)"}
            </button>
            <button
              onClick={() => handleOpenWhatsAppWeb(activeContact, formattedReport.rawText)}
              className="px-3.5 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-black transition flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer"
              title="Open prefilled in WhatsApp Web"
            >
              <span>📱</span> Open Web
            </button>
            <button
              onClick={handleExportExcel}
              className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-emerald-300 text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border border-white/20"
              title="Download Excel spreadsheet of Category POs"
            >
              <span>📥</span> Excel
            </button>
          </div>
        </div>

        {/* Feedback Alert */}
        {copyFeedback && (
          <div className="bg-emerald-400 text-slate-950 font-black text-xs text-center py-1.5 rounded-xl animate-bounce shadow">
            {copyFeedback}
          </div>
        )}
      </div>

      {/* ── VIEW TABS: STRUCTURED TABLES vs WHATSAPP CHAT PREVIEW ── */}
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-2">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setViewMode("tables")}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${viewMode === "tables"
                ? "bg-slate-900 dark:bg-white text-white dark:text-slate-950 shadow-md font-black"
                : "bg-white dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100"
              }`}
          >
            <span>📊</span> Structured Category Tables ({categoryPoData.categories.length})
          </button>
          <button
            onClick={() => setViewMode("chat")}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 cursor-pointer ${viewMode === "chat"
                ? "bg-[#075E54] text-white shadow-md font-black ring-2 ring-emerald-400/40"
                : "bg-white dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 hover:bg-slate-100"
              }`}
          >
            <span>💬</span> Live WhatsApp Message Preview
          </button>
        </div>

        <div className="text-xs text-slate-500 font-medium hidden sm:block">
          Showing <b>{categoryPoData.kpis.poCount}</b> orders across <b>{categoryPoData.categories.length}</b> product categories
        </div>
      </div>

      {/* ── VIEW 1: STRUCTURED CATEGORY TABLES ── */}
      {viewMode === "tables" && (
        <div className="space-y-4">
          {categoryPoData.categories.length === 0 ? (
            <div className="p-12 text-center bg-white dark:bg-[#001026] rounded-2xl border border-slate-200 dark:border-slate-800 text-slate-400">
              <span className="text-4xl block mb-2">🔍</span>
              <p className="font-bold text-sm">No POs found for the selected category & filter criteria.</p>
              <p className="text-xs mt-1">Try resetting the category filter or choosing another date.</p>
              <button
                onClick={() => {
                  setSelectedCategory("All");
                  setStatusFilter("all");
                  setSearchPoQuery("");
                }}
                className="mt-3 px-3 py-1 rounded-xl bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-500"
              >
                Reset All Filters
              </button>
            </div>
          ) : (
            categoryPoData.categories.map((catGroup, idx) => {
              const isCollapsed = expandedCategories[catGroup.category] === false;
              return (
                <div
                  key={catGroup.category}
                  className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#001026] shadow-sm transition hover:shadow-md"
                >
                  {/* Category Header Banner */}
                  <div className="p-3.5 bg-gradient-to-r from-slate-100 via-slate-50 to-slate-100 dark:from-[#001833] dark:via-[#001f42] dark:to-[#001833] border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-emerald-500/10 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 grid place-items-center text-lg shrink-0">
                        {getCategoryIcon(catGroup.category)}
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm sm:text-base font-black text-slate-900 dark:text-white">
                            {idx + 1}. {catGroup.category}
                          </h3>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 font-mono">
                            {catGroup.poCount} PO{catGroup.poCount > 1 ? "s" : ""}
                          </span>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${getFillRateColor(catGroup.fr)}`}>
                            {catGroup.fr.toFixed(1)}% FR
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-2 flex-wrap mt-0.5">
                          <span>Depot Hubs: <b className="text-slate-700 dark:text-slate-300">{catGroup.cities.join(", ")}</b></span>
                          <span>·</span>
                          <span>Total Volume: <b className="text-slate-700 dark:text-slate-300">{Math.round(catGroup.poQty).toLocaleString()} units</b> ({Math.round(catGroup.boxes)} bxs)</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 justify-between sm:justify-end shrink-0">
                      <div className="text-right">
                        <div className="text-xs sm:text-sm font-black text-emerald-600 dark:text-emerald-400 font-mono">
                          ₹{catGroup.poVal.toFixed(2)} Lakhs
                        </div>
                        {catGroup.gapVal > 0 ? (
                          <div className="text-[10.5px] text-rose-500 font-mono font-bold">
                            Gap: ₹{catGroup.gapVal.toFixed(2)} L
                          </div>
                        ) : (
                          <div className="text-[10.5px] text-emerald-500 font-mono font-bold">
                            100% Fulfilled
                          </div>
                        )}
                      </div>

                      <button
                        onClick={() => toggleCategoryExpand(catGroup.category)}
                        className="px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700 transition cursor-pointer"
                        title={isCollapsed ? "Expand Category PO Details" : "Collapse Category PO Details"}
                      >
                        {isCollapsed ? "▼ Show POs" : "▲ Hide POs"}
                      </button>
                    </div>
                  </div>

                  {/* PO Table */}
                  {!isCollapsed && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-[#001326] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 text-[10.5px] font-bold uppercase font-mono">
                            <th className="p-3 w-10 text-center">#</th>
                            <th className="p-3 min-w-[150px]">PO Number & Depot</th>
                            <th className="p-3 min-w-[100px]">Date / Validity</th>
                            <th className="p-3 text-right min-w-[110px]">Ordered Qty</th>
                            <th className="p-3 text-right min-w-[90px]">Cartons</th>
                            <th className="p-3 text-right min-w-[120px]">Demand (₹ Lakhs)</th>
                            <th className="p-3 text-right min-w-[120px]">Supply (GRN ₹L)</th>
                            <th className="p-3 text-center min-w-[90px]">Fill Rate</th>
                            <th className="p-3 text-center min-w-[100px]">Status</th>
                            <th className="p-3 text-center min-w-[90px]">SKU Details</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200 font-sans">
                          {catGroup.pos.map((po, pIdx) => {
                            const poKey = `${catGroup.category}_${po.poNumber}`;
                            const isPoExpanded = expandedPoDetails[poKey];
                            return (
                              <React.Fragment key={po.poNumber}>
                                <tr className="hover:bg-slate-50/70 dark:hover:bg-slate-900/60 transition">
                                  <td className="p-3 text-center font-mono text-slate-400">
                                    {pIdx + 1}
                                  </td>
                                  <td className="p-3 font-mono">
                                    <div className="font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                                      <span>{po.poNumber}</span>
                                      <button
                                        onClick={() => handleCopyText(po.poNumber)}
                                        className="text-[10px] text-slate-400 hover:text-emerald-500 cursor-pointer"
                                        title="Copy PO Number"
                                      >
                                        📋
                                      </button>
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 font-sans">
                                      📍 {po.city} Depot Hub
                                    </div>
                                  </td>
                                  <td className="p-3 font-mono text-[11px]">
                                    <div>{po.date ? String(po.date).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3") : "—"}</div>
                                    {po.expiryYmd ? (
                                      <div className="text-[10px] text-slate-400 font-sans">
                                        Exp: {String(po.expiryYmd).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3")}
                                      </div>
                                    ) : null}
                                  </td>
                                  <td className="p-3 text-right font-mono font-bold">
                                    {po.poQty.toLocaleString()} <span className="text-[10px] font-normal text-slate-400">units</span>
                                  </td>
                                  <td className="p-3 text-right font-mono font-bold text-teal-600 dark:text-teal-400">
                                    {Math.round(po.boxes)} <span className="text-[10px] font-normal text-slate-400">bxs</span>
                                  </td>
                                  <td className="p-3 text-right font-mono font-black text-slate-900 dark:text-white">
                                    ₹{po.poVal.toFixed(2)}
                                  </td>
                                  <td className="p-3 text-right font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                                    ₹{po.grnVal.toFixed(2)}
                                  </td>
                                  <td className="p-3 text-center">
                                    <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border font-mono ${getFillRateColor(po.fr)}`}>
                                      {po.fr.toFixed(1)}%
                                    </span>
                                  </td>
                                  <td className="p-3 text-center">
                                    <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${getStatusBadge(po.status)}`}>
                                      {po.status}
                                    </span>
                                  </td>
                                  <td className="p-3 text-center">
                                    <button
                                      onClick={() => togglePoExpand(poKey)}
                                      className="px-2 py-1 rounded-lg text-[10px] font-bold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition cursor-pointer"
                                    >
                                      {isPoExpanded ? "▲ Hide" : `▼ ${po.skus.length} SKUs`}
                                    </button>
                                  </td>
                                </tr>

                                {/* Expanded SKU Specifications for this PO */}
                                {isPoExpanded && (
                                  <tr className="bg-slate-50/90 dark:bg-[#000e20]">
                                    <td colSpan={10} className="p-3 pl-8">
                                      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#001328] overflow-hidden shadow-xs">
                                        <div className="px-3 py-1.5 bg-slate-100 dark:bg-slate-900/80 text-slate-700 dark:text-slate-300 text-[11px] font-bold flex items-center justify-between">
                                          <span>📦 Itemized SKU Specifications for {po.poNumber} ({po.city})</span>
                                          <span className="font-mono text-emerald-600 dark:text-emerald-400">
                                            {po.skus.length} Line Items
                                          </span>
                                        </div>
                                        <table className="w-full text-left text-[11px]">
                                          <thead>
                                            <tr className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 font-mono text-[10px] uppercase border-b border-slate-200 dark:border-slate-800">
                                              <th className="p-2 pl-3">SKU Code</th>
                                              <th className="p-2">Description</th>
                                              <th className="p-2 text-right">Units Ordered</th>
                                              <th className="p-2 text-right">Box Spec</th>
                                              <th className="p-2 text-right">Cartons</th>
                                              <th className="p-2 text-right">PO Val (₹ Lakhs)</th>
                                              <th className="p-2 text-right">GRN Val (₹ Lakhs)</th>
                                              <th className="p-2 text-center">FR %</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60 font-sans">
                                            {po.skus.map((s, sIdx) => {
                                              const sFr = fillRatePct(s.grnQty, s.poQty);
                                              return (
                                                <tr key={sIdx} className="hover:bg-slate-50/50 dark:hover:bg-slate-900/40">
                                                  <td className="p-2 pl-3 font-mono font-bold text-slate-600 dark:text-slate-400">
                                                    {s.code}
                                                  </td>
                                                  <td className="p-2 font-medium text-slate-900 dark:text-white">
                                                    {s.sku}
                                                  </td>
                                                  <td className="p-2 text-right font-mono">
                                                    {s.poQty.toLocaleString()}
                                                  </td>
                                                  <td className="p-2 text-right font-mono text-slate-500">
                                                    {s.unitsPerBox ? `${s.unitsPerBox}/box` : "—"}
                                                  </td>
                                                  <td className="p-2 text-right font-mono font-bold text-teal-600 dark:text-teal-400">
                                                    {s.boxes > 0 ? `${s.boxes} bx` : "—"}
                                                  </td>
                                                  <td className="p-2 text-right font-mono font-bold">
                                                    ₹{s.poVal.toFixed(2)}
                                                  </td>
                                                  <td className="p-2 text-right font-mono text-emerald-600 dark:text-emerald-400">
                                                    ₹{s.grnVal.toFixed(2)}
                                                  </td>
                                                  <td className="p-2 text-center font-mono">
                                                    <span className={`px-1.5 py-0.2 rounded text-[10px] font-bold ${getFillRateColor(sFr)}`}>
                                                      {sFr.toFixed(1)}%
                                                    </span>
                                                  </td>
                                                </tr>
                                              );
                                            })}
                                          </tbody>
                                        </table>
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
                  )}
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ── VIEW 2: LIVE WHATSAPP CHAT PREVIEW ── */}
      {viewMode === "chat" && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-lg bg-[#efeae2] dark:bg-[#0b141a]">
          {/* WhatsApp Header bar */}
          <div className="p-3 bg-[#075E54] text-white flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-full bg-white/20 flex items-center justify-center font-black text-white text-sm">
                🥛
              </div>
              <div>
                <div className="text-xs sm:text-sm font-bold flex items-center gap-1.5">
                  <span>{activeContact.name}</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-emerald-400 text-slate-950 font-black">
                    RECIPIENT
                  </span>
                </div>
                <div className="text-[10.5px] text-emerald-200 font-mono">
                  {activeContact.phone} · {activeContact.role}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => handleCopyText(formattedReport.rawText)}
                className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition cursor-pointer"
              >
                📋 Copy Text
              </button>
              <button
                onClick={() => handleSendViaBot(activeContact, formattedReport.rawText)}
                disabled={apiSending}
                className="px-3 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-black transition cursor-pointer disabled:opacity-50"
              >
                ⚡ {apiSending ? "Sending…" : "Send (Bot)"}
              </button>
            </div>
          </div>

          {/* WhatsApp Chat Body Wallpaper */}
          <div
            className="p-4 sm:p-6 overflow-y-auto max-h-[700px] relative"
            style={{
              backgroundImage:
                "radial-gradient(#128c7e22 1px, transparent 1px), radial-gradient(#128c7e11 1px, transparent 1px)",
              backgroundSize: "20px 20px",
            }}
          >
            {/* Timestamp date chip */}
            <div className="flex justify-center mb-4">
              <span className="px-3 py-1 rounded-lg bg-white/80 dark:bg-slate-900/80 text-slate-600 dark:text-slate-400 text-[10.5px] font-bold shadow-sm">
                TODAY · {new Date().toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
              </span>
            </div>

            {/* WhatsApp Speech Bubble */}
            <div className="max-w-2xl mx-auto bg-white dark:bg-[#1f2c34] text-slate-900 dark:text-slate-100 p-4 rounded-2xl rounded-tl-none shadow-md border border-slate-200/80 dark:border-white/5 space-y-2">
              <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed font-normal">
                {formattedReport.rawText}
              </pre>

              {/* Message Footer */}
              <div className="pt-2 border-t border-slate-100 dark:border-white/10 flex items-center justify-between text-[10px] text-slate-400 font-mono">
                <span>Milky Mist Automated Dispatch Bot</span>
                <span className="flex items-center gap-1">
                  {new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
                  <span className="text-emerald-500 font-bold">✓✓</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
