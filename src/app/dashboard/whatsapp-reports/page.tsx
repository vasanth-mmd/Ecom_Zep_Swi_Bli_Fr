"use client";
import { loadDataset } from "@/lib/use-dataset";
import { facetOptions, onlyAvailable } from "@/lib/filter-cascade";

import { useEffect, useMemo, useState, useCallback, useDeferredValue } from "react";
import Link from "next/link";
import {
  WhatsAppContact,
  ReportType,
  ReportConfig,
  formatWhatsAppReport,
  getPoNumberStr,
  classifyPoStatus,
  matchesDecadalCycle,
  matchesWeekCycle,
  getDayOfWeekName,
  parseDateToYmd,
  getRowsForDate,
  shiftYmd,
} from "@/lib/whatsapp-formatter";
import { mmdGroup } from "@/lib/mmd-mapping";
import { buildFillRateMatrix, frCellText, type FrBreakdown, type FrBasis, type FrColDim } from "@/lib/fill-rate-matrix";
import { downloadFillRatePdf, getFillRatePdfBase64, frCellStyle } from "@/lib/fill-rate-pdf";
import {
  generatePosterFromReport,
  downloadPosterImage,
  copyPosterImageToClipboard,
} from "@/lib/poster-generator";
import {
  downloadMilkyMistPdfReport,
  getPdfBlobUrl,
  getPdfBase64,
  extractPdfTablesData,
  ExtractedPdfTablesData,
} from "@/lib/pdf-report-generator";
import SyncStatus from "../sync-status";

type Data = {
  meta: any;
  dims: Record<string, string[]>;
  rows: number[][];
};

// WhatsApp sending status (/api/whatsapp-bot/status): the WhatsApp linked by
// QR code on the laptop (whatsapp-linked.ts) or the Cloud API (whatsapp-cloud.ts)
interface BotState {
  configured: boolean;
  status: "checking" | "connected" | "linking" | "not_configured" | "error";
  provider?: "bridge" | "linked" | "cloud" | null;
  phoneNumber: string | null;
  userName: string | null;
  templateName: string | null;
  lastError: string | null;
  linkedSupported?: boolean;
  linked?: {
    status: "unsupported" | "disconnected" | "starting" | "qr" | "connected";
    qrDataUrl: string | null;
    phoneNumber: string | null;
    userName: string | null;
    lastError: string | null;
    // Set when this laptop can't upload PDFs/posters to WhatsApp (e.g. antivirus web filter)
    mediaBlocked?: string | null;
  };
}

type SendOutcome = "sent" | "failed" | "not_configured" | "media_blocked";

// Automatic-send schedule as returned by /api/whatsapp-schedule
type ScheduleRun = {
  date: string;
  status: "running" | "partial" | "done";
  trigger: "schedule" | "manual";
  startedAt: string;
  finishedAt?: string;
  sent: number;
  failed: number;
  results: { id: string; name: string; phone: string; ok: boolean; error?: string; note?: string }[];
};
type ScheduleView = {
  available: boolean;
  configured: boolean;
  cronSecretSet: boolean;
  timerConnected: boolean;
  lastTickAt: string | null;
  contactsSaved: boolean;
  /** true when the site runs on the laptop and checks the schedule itself */
  builtInTimer?: boolean;
  enabled: boolean;
  slots: { id: string; name: string; time: string; reportType: string; category?: string; enabled: boolean }[];
  recipientIds: string[];
  runs: Record<string, ScheduleRun>;
  currentIST: string;
};

/** "17:00" → "5:00 PM" */
const formatSlotTime = (t: string) => {
  const [h, m] = t.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return t;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

const formatIndiaTime = (iso?: string | null) =>
  iso
    ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })
    : "";

// Shown in the WhatsApp setup panel
const WHATSAPP_ENV_EXAMPLE = `WHATSAPP_CLOUD_API_TOKEN=your-permanent-access-token
WHATSAPP_PHONE_NUMBER_ID=your-phone-number-id
WHATSAPP_TEMPLATE_NAME=milkymist_report
WHATSAPP_TEMPLATE_LANG=en`;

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
  {
    id: "c6",
    name: "Vikram Sethi",
    phone: "+91 98112 34567",
    role: "National Head - Zepto Trade Sales",
    group: "Trade Heads",
    trade: "Zepto",
    active: true,
  },
  {
    id: "c7",
    name: "Sneha Nair",
    phone: "+91 98201 98765",
    role: "Key Account Manager (Zepto Channel)",
    group: "Trade Heads",
    city: "Mumbai",
    trade: "Zepto",
    active: true,
  },
];

function WhatsAppInlineText({ text }: { text: string }) {
  if (!text) return <span>&nbsp;</span>;

  // Split by bold (*...*), italic (_..._), strikethrough (~...~)
  const regex = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)/g;
  const parts: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.substring(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("*") && token.endsWith("*")) {
      parts.push(
        <strong key={key++} className="font-bold text-slate-900 dark:text-white">
          {token.slice(1, -1)}
        </strong>
      );
    } else if (token.startsWith("_") && token.endsWith("_")) {
      parts.push(
        <em key={key++} className="italic text-slate-600 dark:text-slate-400">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith("~") && token.endsWith("~")) {
      parts.push(
        <del key={key++} className="line-through text-slate-400">
          {token.slice(1, -1)}
        </del>
      );
    }
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < text.length) {
    parts.push(text.substring(lastIndex));
  }

  return <>{parts.length > 0 ? parts : text}</>;
}

function WhatsAppMessageRenderer({ text }: { text: string }) {
  if (!text) return null;

  // Split text by markdown code blocks (```...```)
  const segments = text.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2 text-[12px] leading-relaxed text-slate-800 dark:text-slate-200">
      {segments.map((seg, sIdx) => {
        if (seg.startsWith("```") && seg.endsWith("```")) {
          // Table or code block matching Image 2 Dark Cyan Theme
          const tableContent = seg.slice(3, -3).trim();
          return (
            <div
              key={sIdx}
              className="my-3 overflow-hidden rounded-xl border-2 border-cyan-500/60 bg-[#060f1d] shadow-[0_4px_24px_rgba(6,182,212,0.2)]"
            >
              <div className="flex items-center justify-between px-3.5 py-1.5 bg-[#0a182c] border-b border-cyan-500/40 text-[10.5px] font-mono text-cyan-400 font-bold tracking-wider">
                <span className="flex items-center gap-2">
                  <span className="inline-block w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee] animate-pulse" />
                  <span>ALIGNED TABLE REPORT</span>
                </span>
                <span className="text-cyan-300/70 text-[9.5px] font-semibold tracking-normal uppercase">
                  SWIGGY MONOSPACE GRID
                </span>
              </div>
              <div className="overflow-x-auto p-3 sm:p-4 text-[12px] sm:text-[13px] font-mono leading-[1.3] text-[#22d3ee] whitespace-pre selection:bg-cyan-900 selection:text-white">
                {tableContent}
              </div>
            </div>
          );
        }

        // Regular text block
        const lines = seg.split("\n");
        return (
          <div key={sIdx} className="space-y-0.5">
            {lines.map((line, lIdx) => {
              if (line.includes("════════════════════════════")) {
                return (
                  <div
                    key={lIdx}
                    className="my-2 border-t-2 border-emerald-600/50 dark:border-emerald-500/40"
                  />
                );
              }
              if (line.includes("────────────────────────────")) {
                return (
                  <div
                    key={lIdx}
                    className="my-1.5 border-t border-slate-300/80 dark:border-slate-700/80"
                  />
                );
              }
              if (line.startsWith("┏") || line.startsWith("┃") || line.startsWith("┗")) {
                return (
                  <div
                    key={lIdx}
                    className="font-mono text-[11.5px] text-slate-800 dark:text-slate-200 leading-tight"
                  >
                    <WhatsAppInlineText text={line} />
                  </div>
                );
              }
              return (
                <div key={lIdx} className="min-h-[1.25em]">
                  <WhatsAppInlineText text={line} />
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

export default function WhatsAppReportsPage() {
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  // Contacts state
  const [contacts, setContacts] = useState<WhatsAppContact[]>(DEFAULT_CONTACTS);
  const [selectedContactId, setSelectedContactId] = useState<string>("c0");
  const [selectedGroup, setSelectedGroup] = useState<string>("All");
  const [contactSearch, setContactSearch] = useState("");

  // WhatsApp Business Cloud API sending status
  const [botState, setBotState] = useState<BotState>({
    configured: false,
    status: "checking",
    phoneNumber: null,
    userName: null,
    templateName: null,
    lastError: null,
  });
  const [setupModalOpen, setSetupModalOpen] = useState(false);
  // Last failure reason per contact, shown in the broadcast list
  const [sendErrors, setSendErrors] = useState<Record<string, string>>({});

  const formatBotPhone = (phone?: string | null) => {
    if (!phone) return "";
    const p = phone.trim();
    return p.startsWith("+") ? p : `+${p}`;
  };

  // Modal states
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<WhatsAppContact | null>(null);
  const [isBroadcastModalOpen, setIsBroadcastModalOpen] = useState(false);
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [broadcastProgress, setBroadcastProgress] = useState<Record<string, "pending" | "sent">>({});
  const [copyFeedback, setCopyFeedback] = useState("");
  const [apiSending, setApiSending] = useState(false);
  // Which slot's "Send now" / "Test" is running, e.g. "morning:test"
  const [scheduleBusy, setScheduleBusy] = useState<string | null>(null);

  // Automatic PDF sending schedule (server: /api/whatsapp-schedule)
  const [scheduleData, setScheduleData] = useState<ScheduleView>({
    available: true,
    configured: false,
    cronSecretSet: false,
    timerConnected: false,
    lastTickAt: null,
    contactsSaved: false,
    enabled: false,
    slots: [
      { id: "morning", name: "Morning PO Raising report", time: "10:00", reportType: "po_raising", category: "All", enabled: true },
      { id: "category", name: "Daily Category-Wise PO Report", time: "11:30", reportType: "category_po_details", category: "All", enabled: true },
      { id: "yogurt", name: "Daily City Yogurt PO Details (Auto-PDF Share)", time: "14:00", reportType: "city_yogurt_po", category: "Yogurt", enabled: true },
      { id: "evening", name: "Evening PO Expiry report", time: "17:00", reportType: "po_expiry", category: "All", enabled: true },
    ],
    recipientIds: [],
    runs: {},
    currentIST: "",
  });
  const [scheduleNotice, setScheduleNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  // Result of the last "Test without sending" per slot (not stored on the server)
  const [scheduleTests, setScheduleTests] = useState<Record<string, ScheduleRun>>({});

  // Form state for adding/editing contact
  const [formName, setFormName] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formRole, setFormRole] = useState("");
  const [formGroup, setFormGroup] = useState<WhatsAppContact["group"]>("Employees");
  const [formCity, setFormCity] = useState("All");
  const [formTrade, setFormTrade] = useState("Swiggy");

  // Report Config State
  const [reportType, setReportType] = useState<ReportType>("po_raising");
  const [selectedDate, setSelectedDate] = useState<string>("");
  const [selectedMonth, setSelectedMonth] = useState<string>("");
  const [monthA, setMonthA] = useState<string>("");
  const [monthB, setMonthB] = useState<string>("");
  const [selectedTrade, setSelectedTrade] = useState<string>("Swiggy");
  const [selectedCity, setSelectedCity] = useState<string>("All");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  // Share one SKU: when set, the Cross-Channel PO Details section narrows to this SKU only.
  const [selectedSku, setSelectedSku] = useState<string>("");
  // Fill-rate heatmap panel (month-to-date vs same range last month).
  const [frOpen, setFrOpen] = useState<boolean>(false);
  const [frBreakdown, setFrBreakdown] = useState<FrBreakdown>("city");
  const [frColDim, setFrColDim] = useState<FrColDim>("category");
  const [frBasis, setFrBasis] = useState<FrBasis>("qty");
  // Channel scope for the heatmap: "sz" = Swiggy + Zepto only, "all" = every channel.
  const [frChannelScope, setFrChannelScope] = useState<"sz" | "all">("sz");
  const [customNote, setCustomNote] = useState<string>("");
  // Heavy recomputes read the deferred copy so typing stays responsive.
  const deferredCustomNote = useDeferredValue(customNote);
  const [viewMode, setViewMode] = useState<"chat" | "poster" | "card" | "pdf_tables">("pdf_tables");
  const [broadcastMode, setBroadcastMode] = useState<"poster" | "pdf" | "text">("pdf");
  const [previewDevice, setPreviewDevice] = useState<"mobile" | "desktop">("mobile");
  const [skuViewMode, setSkuViewMode] = useState<"full" | "table">("full");
  const [weekCycle, setWeekCycle] = useState<"all" | "w1" | "w2" | "w3" | "w4">("all");
  const [decadalCycle, setDecadalCycle] = useState<"all" | "1-10" | "11-20" | "21-31">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "confirmed" | "completed" | "expired" | "open" | "grn_done" | "cancelled">("all");

  // PDF Report Format & Table Options State
  const [includeCategoryTable, setIncludeCategoryTable] = useState<boolean>(true);
  const [includeYoghurtGreekSkyrTable, setIncludeYoghurtGreekSkyrTable] = useState<boolean>(true);
  const [includePoOverviewTable, setIncludePoOverviewTable] = useState<boolean>(true);
  const [includeSkuDetailTable, setIncludeSkuDetailTable] = useState<boolean>(true);
  const [pdfPreset, setPdfPreset] = useState<"all_tables" | "category_and_yoghurt" | "yoghurt_focus" | "po_dispatch">("all_tables");
  const [yoghurtSegmentFilter, setYoghurtSegmentFilter] = useState<string>("All");

  // Multi-select for Broadcast
  const [selectedForBroadcast, setSelectedForBroadcast] = useState<string[]>([]);

  // Fetch Bot Status
  const fetchBotStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/whatsapp-bot/status");
      if (res.ok) {
        const json = await res.json();
        setBotState(json);
      }
    } catch (e) {
      console.error(e);
    }
  }, []);

  // Poll sending status: every 2s while a QR code is waiting to be scanned, else every minute
  const linkingInProgress = botState.linked?.status === "qr" || botState.linked?.status === "starting";
  useEffect(() => {
    fetchBotStatus();
    // Skip ticks while the tab is hidden — each one re-renders this whole page.
    const interval = setInterval(
      () => { if (!document.hidden) fetchBotStatus(); },
      setupModalOpen && linkingInProgress ? 2000 : 60_000
    );
    return () => clearInterval(interval);
  }, [fetchBotStatus, setupModalOpen, linkingInProgress]);

  const openSetupModal = () => {
    setSetupModalOpen(true);
    fetchBotStatus();
  };

  // "Link WhatsApp" / "Unlink" on the linked-device section
  const [linkBusy, setLinkBusy] = useState(false);
  const linkAction = async (action: "link" | "unlink" | "check-media" | "relink") => {
    setLinkBusy(true);
    try {
      const res = await fetch("/api/whatsapp-bot/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const json = await res.json();
      if (res.ok) setBotState(json);
      else setBotState((prev) => ({ ...prev, lastError: json.error || `HTTP ${res.status}` }));
    } catch (e: any) {
      setBotState((prev) => ({ ...prev, lastError: e.message }));
    } finally {
      setLinkBusy(false);
    }
  };

  // Load dataset
  useEffect(() => {
    loadDataset()
      .then((d: Data) => {
        setData(d);
        if (d?.meta?.date_max) {
          setSelectedDate(d.meta.date_max);
        }
        if (d?.dims?.trade && d.dims.trade.length > 0) {
          const defaultTrade = d.dims.trade[0] || "Swiggy";
          setSelectedTrade(defaultTrade);
          setFormTrade(defaultTrade);
        }
        if (d?.dims?.month && d.dims.month.length > 0) {
          const mList = d.dims.month;
          setSelectedMonth(mList[mList.length - 1]);
          if (mList.length >= 2) {
            setMonthA(mList[mList.length - 2]);
            setMonthB(mList[mList.length - 1]);
          } else {
            setMonthA(mList[0]);
            setMonthB(mList[0]);
          }
        }
        setLoading(false);
      })
      .catch((e) => {
        setErr(e.message || "Failed to load data");
        setLoading(false);
      });
  }, []);

  // Load contacts: the server copy is shared with other browsers and the
  // automatic-send timer; localStorage is only a fast first paint.
  useEffect(() => {
    const apply = (list: WhatsAppContact[]) => {
      setContacts(list);
      setSelectedContactId(list[0].id);
      setSelectedForBroadcast(list.map((c) => c.id));
    };
    let local: WhatsAppContact[] | null = null;
    try {
      const parsed = JSON.parse(localStorage.getItem("trade_whatsapp_contacts") || "null");
      if (Array.isArray(parsed) && parsed.length > 0) local = parsed;
    } catch {}
    if (local) apply(local);

    fetch("/api/whatsapp-recipients")
      .then((r) => (r.ok ? r.json() : null))
      .then((res) => {
        if (Array.isArray(res?.contacts) && res.contacts.length > 0) {
          apply(res.contacts);
          try {
            localStorage.setItem("trade_whatsapp_contacts", JSON.stringify(res.contacts));
          } catch {}
        } else if (res && res.contacts === null && local) {
          // First visit since the list moved to the server: upload this browser's list.
          saveContacts(local);
        }
      })
      .catch(() => {});
  }, []);

  /** Saves the member list on the server (shared with the timer). Resolves true when saved. */
  const saveContacts = (updated: WhatsAppContact[]): Promise<boolean> => {
    setContacts(updated);
    try {
      localStorage.setItem("trade_whatsapp_contacts", JSON.stringify(updated));
    } catch {}
    return fetch("/api/whatsapp-recipients", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contacts: updated }),
    })
      .then((r) => (r.ok ? r.json() : r.json().then((j) => Promise.reject(new Error(j.error || `HTTP ${r.status}`)))))
      .then(async () => {
        await fetchScheduleInfo();
        return true;
      })
      .catch((e) => {
        setCopyFeedback(`⚠️ Member list not saved to the server: ${e.message}`);
        setTimeout(() => setCopyFeedback(""), 10000);
        return false;
      });
  };

  const activeContact = useMemo(() => {
    return contacts.find((c) => c.id === selectedContactId) || contacts[0];
  }, [contacts, selectedContactId]);

  const filteredContacts = useMemo(() => {
    return contacts.filter((c) => {
      if (selectedGroup !== "All" && c.group !== selectedGroup) return false;
      if (contactSearch.trim()) {
        const needle = contactSearch.toLowerCase();
        return (
          c.name.toLowerCase().includes(needle) ||
          c.phone.includes(needle) ||
          c.role.toLowerCase().includes(needle) ||
          (c.city || "").toLowerCase().includes(needle) ||
          (c.trade || "").toLowerCase().includes(needle)
        );
      }
      return true;
    });
  }, [contacts, selectedGroup, contactSearch]);

  const reportConfig: ReportConfig = useMemo(() => {
    return {
      type: reportType,
      date: selectedDate,
      month: selectedMonth,
      monthA,
      monthB,
      selectedTrade,
      selectedCity,
      selectedCategory,
      selectedSku,
      customNote: deferredCustomNote,
      weekCycle,
      decadalCycle,
      statusFilter,
      skuViewMode,
      includeCategoryTable,
      includeYoghurtGreekSkyrTable,
      includePoOverviewTable,
      includeSkuDetailTable,
      pdfPreset,
    };
  }, [
    reportType,
    selectedDate,
    selectedMonth,
    monthA,
    monthB,
    selectedTrade,
    selectedCity,
    selectedCategory,
    selectedSku,
    deferredCustomNote,
    weekCycle,
    decadalCycle,
    statusFilter,
    skuViewMode,
    includeCategoryTable,
    includeYoghurtGreekSkyrTable,
    includePoOverviewTable,
    includeSkuDetailTable,
    pdfPreset,
  ]);

  const pdfTablesData = useMemo(() => {
    if (!data) return null;
    return extractPdfTablesData(data, reportConfig, activeContact);
  }, [data, reportConfig, activeContact]);

  // Unique SKU list for the "Share One SKU" picker, limited to the chosen
  // category when one is selected so the list stays relevant. (Hook must stay
  // above the component's early returns — rules of hooks.)
  // Connected filters: the City list holds the chosen trade's cities, the SKU list
  // the SKUs sold in that trade and city
  const waFacets = useMemo(
    () => facetOptions(data, { trade: selectedTrade, city: selectedCity }),
    [data, selectedTrade, selectedCity]
  );

  const skuOptions = useMemo(() => {
    if (!data?.dims?.sku) return [] as { name: string; code: string }[];
    const skuLeft = new Set(waFacets.sku);
    const seen = new Set<string>();
    const out: { name: string; code: string }[] = [];
    const catSel = selectedCategory && selectedCategory !== "All" ? selectedCategory : null;
    const catOfSku = new Map<number, string>();
    if (catSel && data.rows) {
      for (const r of data.rows) catOfSku.set(r[6], data.dims.category?.[r[4]] || "");
    }
    data.dims.sku.forEach((raw: string, i: number) => {
      if (!skuLeft.has(raw)) return;
      if (catSel) {
        const c = (catOfSku.get(i) || "").toLowerCase();
        const sel = catSel.toLowerCase();
        const ok =
          sel.includes("yogurt") || sel.includes("yoghurt")
            ? (c.includes("yogurt") || c.includes("yoghurt")) && !c.includes("curd")
            : sel === "curd"
            ? c.includes("curd")
            : c === sel;
        if (!ok) return;
      }
      const g = mmdGroup(raw);
      const name = (g.name || raw).toUpperCase();
      if (!name || seen.has(name)) return;
      seen.add(name);
      out.push({ name, code: g.code });
    });
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }, [data, selectedCategory, waFacets]);

  // Fill-rate heatmap data (only computed while the panel is open).
  const frMatrix = useMemo(() => {
    if (!data || !frOpen) return null;
    return buildFillRateMatrix(data, {
      breakdown: frBreakdown,
      colDim: frColDim,
      basis: frBasis,
      anchorDate: selectedDate || data.meta?.date_max,
      onlyChannels: frChannelScope === "sz" ? ["Swiggy", "Zepto"] : undefined,
      selectedCity,
      selectedCategory,
    });
  }, [data, frOpen, frBreakdown, frColDim, frBasis, frChannelScope, selectedDate, selectedCity, selectedCategory]);

  const formattedReport = useMemo(() => {
    if (!data) return { rawText: "Loading report...", title: "Loading", summaryStats: {} };
    return formatWhatsAppReport(data, reportConfig, activeContact);
  }, [data, reportConfig, activeContact]);

  const posterDataUrl = useMemo(() => {
    if (!data || typeof window === "undefined") return null;
    try {
      const canvas = generatePosterFromReport(data, reportConfig, activeContact);
      return canvas.toDataURL("image/png");
    } catch (e) {
      console.error("Poster generation failed:", e);
      return null;
    }
  }, [data, reportConfig, activeContact]);

  const handleExportCsv = () => {
    if (!data || !data.rows) return;
    let csvRows: string[][] = [];
    let filename = `trade-report-${reportType}-${new Date().toISOString().slice(0, 10)}.csv`;

    if (reportType === "po_raising") {
      filename = `PO_Raising_Report_${selectedDate || "latest"}.csv`;
      csvRows.push([
        "PO Number",
        "PO Date",
        "Trade",
        "City",
        "SKU Code",
        "SKU Name",
        "Category",
        "PO Qty",
        "PO Value (Lakhs)",
        "Expiry Date",
      ]);

      const targetYmd = parseDateToYmd(selectedDate) || (data.meta?.date_max ? parseDateToYmd(data.meta.date_max) : 0);
      const matchedRows = getRowsForDate(data.rows, targetYmd, data.meta?.date_max);

      matchedRows.forEach((r: number[]) => {
        if (selectedTrade !== "All" && data.dims.trade && data.dims.trade[r[1]] !== selectedTrade) return;
        if (selectedCity !== "All" && data.dims.city[r[3]] !== selectedCity) return;

        const poNumber = getPoNumberStr(r[12], data.dims);
        const poDate = r[11] ? String(r[11]).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3") : "";
        const trade = data.dims.trade[r[1]] || selectedTrade;
        const city = data.dims.city[r[3]] || "";
        const cat = data.dims.category[r[4]] || "";
        const skuRaw = data.dims.sku[r[6]] || "";
        const g = mmdGroup(skuRaw);
        const expDate = r[13] ? String(r[13]).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3") : (r[11] ? String(shiftYmd(r[11], 5)).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3") : "");

        csvRows.push([
          `"${poNumber.replace(/"/g, '""')}"`,
          poDate,
          `"${trade.replace(/"/g, '""')}"`,
          `"${city.replace(/"/g, '""')}"`,
          `"${g.code.replace(/"/g, '""')}"`,
          `"${g.name.replace(/"/g, '""')}"`,
          `"${cat.replace(/"/g, '""')}"`,
          String(r[7] || 0),
          (r[8] || 0).toFixed(4),
          expDate,
        ]);
      });
    } else if (reportType === "po_expiry") {
      filename = `PO_Expiry_Partial_Supply_Report_${selectedDate || "today_tomorrow"}.csv`;
      csvRows.push([
        "PO Number",
        "Trade",
        "City",
        "Expiry Window",
        "Expiry Date",
        "SKU Code",
        "SKU Name",
        "PO Qty",
        "PO Value (Lakhs)",
        "GRN Qty (Filled)",
        "GRN Value (Filled Lakhs)",
        "Gap Qty (Pending)",
        "Gap Value (Pending Lakhs)",
        "Fill Rate %",
        "Status",
      ]);

      const baseDateStr = selectedDate || data.meta?.date_max || new Date().toISOString().slice(0, 10);
      const baseDt = new Date(baseDateStr + "T00:00:00Z");
      const todayYmd = +baseDt.toISOString().slice(0, 10).replaceAll("-", "");
      const tomorrowDt = new Date(baseDt);
      tomorrowDt.setUTCDate(tomorrowDt.getUTCDate() + 1);
      const tomorrowYmd = +tomorrowDt.toISOString().slice(0, 10).replaceAll("-", "");
      const d2CutoffYmd = todayYmd - 2;

      data.rows.forEach((r) => {
        const expiryYmd = r[13];
        if (!expiryYmd) return;
        if (selectedTrade !== "All" && data.dims.trade && data.dims.trade[r[1]] !== selectedTrade) return;
        if (selectedCity !== "All" && data.dims.city[r[3]] !== selectedCity) return;

        const isToday = expiryYmd === todayYmd;
        const isTomorrow = expiryYmd === tomorrowYmd;
        const isExpired = expiryYmd <= d2CutoffYmd;
        if (!isToday && !isTomorrow && !isExpired) return;

        const poNumber = getPoNumberStr(r[12], data.dims);
        const trade = data.dims.trade[r[1]] || selectedTrade;
        const city = data.dims.city[r[3]] || "";
        const window = isToday ? "Today" : isTomorrow ? "Tomorrow" : "Past D-2 Cutoff";
        const expDate = String(expiryYmd).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");
        const skuRaw = data.dims.sku[r[6]] || "";
        const g = mmdGroup(skuRaw);

        const poQty = r[7] || 0;
        const poVal = r[8] || 0;
        const grnQty = r[9] || 0;
        const grnVal = r[10] || 0;
        const gapQty = Math.max(0, poQty - grnQty);
        const gapVal = Math.max(0, poVal - grnVal);
        const fr = poVal > 0 ? (grnVal / poVal) * 100 : 0;
        const st = isExpired ? "Expired PO" : "Open PO";

        csvRows.push([
          `"${poNumber.replace(/"/g, '""')}"`,
          `"${trade.replace(/"/g, '""')}"`,
          `"${city.replace(/"/g, '""')}"`,
          window,
          expDate,
          `"${g.code.replace(/"/g, '""')}"`,
          `"${g.name.replace(/"/g, '""')}"`,
          String(poQty),
          poVal.toFixed(2),
          String(grnQty),
          grnVal.toFixed(2),
          String(gapQty),
          gapVal.toFixed(2),
          fr.toFixed(1),
          st,
        ]);
      });
    } else if (reportType === "weekly") {
      filename = `7_Day_Weekly_Report_${data.meta?.date_max || "latest"}.csv`;
      csvRows.push([
        "Date",
        "Day of Week",
        "PO Number",
        "Trade",
        "City",
        "Category",
        "SKU Name",
        "PO Value (Lakhs)",
        "GRN Value (Lakhs)",
        "Gap Value (Lakhs)",
        "Fill Rate %",
        "Status",
      ]);

      const maxDateYmd = selectedDate ? +selectedDate.replaceAll("-", "") : (data.meta?.date_max ? +data.meta.date_max.replaceAll("-", "") : 0);
      const maxDtStr = selectedDate || data.meta?.date_max || "2026-03-31";
      const maxDt = new Date(maxDtStr + "T00:00:00Z");
      const minDt = new Date(maxDt);
      minDt.setUTCDate(minDt.getUTCDate() - 6);
      const minDateYmd = +minDt.toISOString().slice(0, 10).replaceAll("-", "");

      data.rows.forEach((r) => {
        if (minDateYmd && r[11] < minDateYmd) return;
        if (maxDateYmd && r[11] > maxDateYmd) return;
        if (selectedTrade !== "All" && data.dims.trade && data.dims.trade[r[1]] !== selectedTrade) return;
        if (selectedCity !== "All" && data.dims.city[r[3]] !== selectedCity) return;

        const st = classifyPoStatus(r, data.dims, maxDateYmd);
        if (statusFilter !== "all") {
          if (statusFilter === "completed" && st !== "Completed") return;
          if (statusFilter === "confirmed" && st !== "Confirmed" && st !== "Open") return;
          if (statusFilter === "expired" && st !== "Expired") return;
          if (statusFilter === "open" && st !== "Open" && st !== "Confirmed") return;
          if (statusFilter === "cancelled" && st !== "Cancelled") return;
          if (statusFilter === "grn_done" && st !== "GRN-done") return;
        }

        const dateStr = String(r[11]).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");
        const dayOfWeek = getDayOfWeekName(r[11]);
        const poNumber = getPoNumberStr(r[12], data.dims);
        const trade = data.dims.trade[r[1]] || selectedTrade;
        const city = data.dims.city[r[3]] || "";
        const cat = data.dims.category[r[4]] || "";
        const skuRaw = data.dims.sku[r[6]] || "";
        const g = mmdGroup(skuRaw);
        const poVal = r[8] || 0;
        const grnVal = r[10] || 0;
        const gapVal = Math.max(0, poVal - grnVal);
        const fr = poVal > 0 ? (grnVal / poVal) * 100 : 0;

        csvRows.push([
          dateStr,
          dayOfWeek,
          `"${poNumber.replace(/"/g, '""')}"`,
          `"${trade.replace(/"/g, '""')}"`,
          `"${city.replace(/"/g, '""')}"`,
          `"${cat.replace(/"/g, '""')}"`,
          `"${g.name.replace(/"/g, '""')}"`,
          poVal.toFixed(2),
          grnVal.toFixed(2),
          gapVal.toFixed(2),
          fr.toFixed(1),
          st,
        ]);
      });
    } else if (reportType === "week_compare") {
      filename = `Week_Wise_Comparison_${monthA}_vs_${monthB}.csv`;
      csvRows.push([
        "Week Group",
        "Month",
        "Trade",
        "City",
        "Category",
        "SKU Name",
        "PO Value (Lakhs)",
        "GRN Value (Lakhs)",
        "Gap Value (Lakhs)",
        "Fill Rate %",
        "Status",
      ]);

      const maxDateYmd = data.meta?.date_max ? +data.meta.date_max.replaceAll("-", "") : 0;

      data.rows.forEach((r) => {
        const m = data.dims.month[r[0]];
        if (m !== monthA && m !== monthB) return;
        if (selectedTrade !== "All" && data.dims.trade && data.dims.trade[r[1]] !== selectedTrade) return;
        if (selectedCity !== "All" && data.dims.city[r[3]] !== selectedCity) return;
        if (!matchesWeekCycle(r[11], weekCycle)) return;

        const st = classifyPoStatus(r, data.dims, maxDateYmd);
        if (statusFilter !== "all") {
          if (statusFilter === "completed" && st !== "Completed") return;
          if (statusFilter === "confirmed" && st !== "Confirmed" && st !== "Open") return;
          if (statusFilter === "expired" && st !== "Expired") return;
          if (statusFilter === "open" && st !== "Open" && st !== "Confirmed") return;
          if (statusFilter === "cancelled" && st !== "Cancelled") return;
          if (statusFilter === "grn_done" && st !== "GRN-done") return;
        }

        const day = r[11] % 100;
        let weekLabel = "Week 4 (22-28/31)";
        if (day >= 1 && day <= 7) weekLabel = "Week 1 (1-7)";
        else if (day >= 8 && day <= 14) weekLabel = "Week 2 (8-14)";
        else if (day >= 15 && day <= 21) weekLabel = "Week 3 (15-21)";

        const trade = data.dims.trade[r[1]] || selectedTrade;
        const city = data.dims.city[r[3]] || "";
        const cat = data.dims.category[r[4]] || "";
        const skuRaw = data.dims.sku[r[6]] || "";
        const g = mmdGroup(skuRaw);
        const poVal = r[8] || 0;
        const grnVal = r[10] || 0;
        const gapVal = Math.max(0, poVal - grnVal);
        const fr = poVal > 0 ? (grnVal / poVal) * 100 : 0;

        csvRows.push([
          weekLabel,
          m,
          `"${trade.replace(/"/g, '""')}"`,
          `"${city.replace(/"/g, '""')}"`,
          `"${cat.replace(/"/g, '""')}"`,
          `"${g.name.replace(/"/g, '""')}"`,
          poVal.toFixed(2),
          grnVal.toFixed(2),
          gapVal.toFixed(2),
          fr.toFixed(1),
          st,
        ]);
      });
    } else if (reportType === "month_compare") {
      filename = `MoM_Decadal_Comparison_${monthA}_vs_${monthB}.csv`;
      csvRows.push([
        "Decadal Cycle",
        "Month",
        "Trade",
        "City",
        "Category",
        "SKU Name",
        "PO Value (Lakhs)",
        "GRN Value (Lakhs)",
        "Gap Value (Lakhs)",
        "Fill Rate %",
        "Status",
      ]);

      const maxDateYmd = data.meta?.date_max ? +data.meta.date_max.replaceAll("-", "") : 0;

      data.rows.forEach((r) => {
        const m = data.dims.month[r[0]];
        if (m !== monthA && m !== monthB) return;
        if (selectedTrade !== "All" && data.dims.trade && data.dims.trade[r[1]] !== selectedTrade) return;
        if (selectedCity !== "All" && data.dims.city[r[3]] !== selectedCity) return;
        if (!matchesDecadalCycle(r[11], decadalCycle)) return;

        const st = classifyPoStatus(r, data.dims, maxDateYmd);
        if (statusFilter !== "all") {
          if (statusFilter === "completed" && st !== "Completed") return;
          if (statusFilter === "confirmed" && st !== "Confirmed" && st !== "Open") return;
          if (statusFilter === "expired" && st !== "Expired") return;
          if (statusFilter === "open" && st !== "Open" && st !== "Confirmed") return;
          if (statusFilter === "cancelled" && st !== "Cancelled") return;
          if (statusFilter === "grn_done" && st !== "GRN-done") return;
        }

        const day = r[11] % 100;
        let cycleName = "Cycle 3 (21-30/31)";
        if (day >= 1 && day <= 10) cycleName = "Cycle 1 (1-10)";
        else if (day >= 11 && day <= 20) cycleName = "Cycle 2 (11-20)";

        const trade = data.dims.trade[r[1]] || selectedTrade;
        const city = data.dims.city[r[3]] || "";
        const cat = data.dims.category[r[4]] || "";
        const skuRaw = data.dims.sku[r[6]] || "";
        const g = mmdGroup(skuRaw);
        const poVal = r[8] || 0;
        const grnVal = r[10] || 0;
        const gapVal = Math.max(0, poVal - grnVal);
        const fr = poVal > 0 ? (grnVal / poVal) * 100 : 0;

        csvRows.push([
          cycleName,
          m,
          `"${trade.replace(/"/g, '""')}"`,
          `"${city.replace(/"/g, '""')}"`,
          `"${cat.replace(/"/g, '""')}"`,
          `"${g.name.replace(/"/g, '""')}"`,
          poVal.toFixed(2),
          grnVal.toFixed(2),
          gapVal.toFixed(2),
          fr.toFixed(1),
          st,
        ]);
      });
    } else if (reportType === "category_po_details") {
      filename = `Category_Wise_PO_Details_${selectedDate || "latest"}.csv`;
      csvRows.push([
        "Category",
        "Total PO Count",
        "PO Numbers",
        "Depots / Locations",
        "Total Qty (Units)",
        "Total Value (Lakhs)",
        "Share %",
      ]);
      (pdfTablesData?.categorySummaryItems || []).forEach((cat) => {
        csvRows.push([
          `"${cat.category.replace(/"/g, '""')}"`,
          String(cat.poCount),
          `"${cat.poNumbers.join("; ").replace(/"/g, '""')}"`,
          `"${(cat.cities || []).join("; ").replace(/"/g, '""')}"`,
          String(cat.qty),
          cat.val.toFixed(2),
          cat.sharePct.toFixed(1) + "%",
        ]);
      });
    } else if (reportType === "city_yogurt_po") {
      filename = `City_Yogurt_PO_Details_${selectedDate || "28-10-2026"}.csv`;
      csvRows.push([
        "Product",
        "Swiggy Qty",
        "Zepto Qty",
        "Total Qty",
        "Boxes",
        "Value (Lakhs)",
      ]);
      (pdfTablesData?.yogurtMatrix?.rows || []).forEach((row) => {
        csvRows.push([
          `"${row.product.replace(/"/g, '""')}"`,
          String(row.swiggyQty || 0),
          String(row.zeptoQty || 0),
          String(row.totalQty || 0),
          String(row.totalBoxes || 0),
          row.totalVal.toFixed(2),
        ]);
      });
    } else {
      filename = `Trade_FR_Report_${selectedDate || selectedMonth || "data"}.csv`;
      csvRows.push(["PO Number", "Month", "Trade", "City", "Category", "PO Value (Lakhs)", "GRN Value (Lakhs)", "Fill Rate %"]);
      data.rows.forEach((r) => {
        const poNumber = getPoNumberStr(r[12], data.dims);
        const m = data.dims.month[r[0]];
        const trade = data.dims.trade[r[1]];
        const city = data.dims.city[r[3]];
        const cat = data.dims.category[r[4]];
        const poVal = r[8] || 0;
        const grnVal = r[10] || 0;
        const fr = poVal > 0 ? (grnVal / poVal) * 100 : 0;
        csvRows.push([
          `"${poNumber.replace(/"/g, '""')}"`,
          m,
          `"${trade.replace(/"/g, '""')}"`,
          `"${city.replace(/"/g, '""')}"`,
          `"${cat.replace(/"/g, '""')}"`,
          poVal.toFixed(2),
          grnVal.toFixed(2),
          fr.toFixed(1),
        ]);
      });
    }

    const csvContent = "data:text/csv;charset=utf-8," + csvRows.map((e) => e.join(",")).join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setCopyFeedback(`📥 Exported ${filename} successfully!`);
    setTimeout(() => setCopyFeedback(""), 3500);
  };

  const sanitizePhone = (ph: string) => {
    let clean = ph.replace(/[^0-9]/g, "");
    if (clean.length === 10) {
      clean = "91" + clean;
    }
    return clean;
  };

  const openWhatsAppDirect = (contact: WhatsAppContact, text: string) => {
    const phone = sanitizePhone(contact.phone);
    let safeText = text;
    if (safeText.length > 1200) {
      safeText = safeText.slice(0, 1150) + "\n\n...[Full breakdown in Official PDF Report]";
    }
    const encoded = encodeURIComponent(safeText);
    const url = `https://web.whatsapp.com/send?phone=${phone}&text=${encoded}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopyFeedback("Copied to clipboard! 📋");
    setTimeout(() => setCopyFeedback(""), 2500);
  };

  // Posts one message to /api/whatsapp-send and reports the real outcome:
  // "sent" only when WhatsApp accepted it. Failures stay on screen longer.
  const postWhatsApp = async (contact: WhatsAppContact, payload: Record<string, unknown>, okText: string): Promise<SendOutcome> => {
    setApiSending(true);
    let outcome: SendOutcome = "failed";
    try {
      const res = await fetch("/api/whatsapp-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: contact.phone, contactName: contact.name, ...payload }),
      });
      const result = await res.json().catch(() => ({ error: `Server error (HTTP ${res.status})` }));
      if (res.ok && result.success) {
        outcome = "sent";
        setCopyFeedback(okText);
        markAsSent(contact.id);
        setSendErrors(({ [contact.id]: _, ...rest }) => rest);
      } else {
        outcome = result.configured === false ? "not_configured" : result.code === "media_blocked" ? "media_blocked" : "failed";
        if (outcome === "media_blocked") {
          setBotState((prev) => (prev.linked ? { ...prev, linked: { ...prev.linked, mediaBlocked: result.error } } : prev));
        }
        const reason = result.error || "WhatsApp did not accept the message.";
        setCopyFeedback(`⚠️ Not sent to ${contact.name}: ${reason}`);
        setSendErrors((prev) => ({ ...prev, [contact.id]: reason }));
      }
    } catch (e: any) {
      setCopyFeedback(`⚠️ Not sent to ${contact.name}: network error (${e.message})`);
      setSendErrors((prev) => ({ ...prev, [contact.id]: e.message }));
    } finally {
      setApiSending(false);
      setTimeout(() => setCopyFeedback(""), outcome === "sent" ? 3500 : 10000);
    }
    return outcome;
  };

  // Send the formatted report as a text message
  const sendViaCloudApi = (contact: WhatsAppContact, text: string) =>
    postWhatsApp(contact, { message: text }, `✅ Report text sent to ${contact.name} on WhatsApp`);

  // Copy Graphic Poster PNG directly to Clipboard
  const handleCopyPoster = async () => {
    if (!posterDataUrl) {
      alert("Poster is still rendering. Please wait a second and retry.");
      return;
    }
    const ok = await copyPosterImageToClipboard(posterDataUrl);
    if (ok) {
      setCopyFeedback("🖼️ Poster PNG copied to clipboard! Paste (Ctrl+V) directly into WhatsApp");
    } else {
      setCopyFeedback("⚠️ Clipboard access limited. Downloading Poster PNG instead…");
      downloadPosterImage(posterDataUrl, `MilkyMist_${reportType}_${selectedDate || "report"}.png`);
    }
    setTimeout(() => setCopyFeedback(""), 3500);
  };

  // Download PDF Report Document
  const handleDownloadPdf = () => {
    if (!data) return;
    try {
      const targetDateStr = reportConfig.date || data.meta?.date_max || "2026-09-25";
      downloadMilkyMistPdfReport(
        { data, config: reportConfig, contact: activeContact, report: formattedReport },
        `MilkyMist_Executive_Report_${targetDateStr}.pdf`
      );
      setCopyFeedback("📄 Executive PDF report downloaded successfully!");
      setTimeout(() => setCopyFeedback(""), 3500);
    } catch (e: any) {
      alert("PDF Export error: " + e.message);
    }
  };

  // Open PDF Preview in New Tab
  const handleOpenPdfView = () => {
    if (!data) return;
    try {
      const blobUrl = getPdfBlobUrl({
        data,
        config: reportConfig,
        contact: activeContact,
        report: formattedReport,
      });
      window.open(blobUrl, "_blank");
    } catch (e: any) {
      alert("PDF Preview error: " + e.message);
    }
  };

  // Send the graphic poster card as an image with a caption
  const sendPosterViaBot = async (contact: WhatsAppContact, customPosterUrl?: string): Promise<SendOutcome> => {
    if (!data) return "failed";
    const personalized = formatWhatsAppReport(data, reportConfig, contact);
    const channelName = (reportConfig.selectedTrade || "SWIGGY").toUpperCase();
    const targetDateStr = reportConfig.date || data.meta?.date_max || "2026-09-25";
    const titleTag = reportConfig.type === "city_yogurt_po"
      ? "🥣 GREEK YOGURT & SKYR PO DETAILS (SWIGGY VS ZEPTO)"
      : reportConfig.type === "category_po_details"
      ? "📦 CATEGORY-WISE PO DETAILS & FULFILLMENT"
      : personalized.title;
    const caption = `📊 *${titleTag}*\n🥛 *MILKY MIST DAIRY FOODS LTD*\n🏢 Channel: *${channelName}* · 📍 Scope: *${reportConfig.selectedCity || "Pan-India"}* · 🗓️ Date: *${targetDateStr}*\n👤 Recipient: *${contact.name}* (${contact.role})\n\n_Official Graphic Poster generated automatically via Milky Mist Intelligence Hub._`;
    return postWhatsApp(
      contact,
      { message: personalized.rawText, imageBase64: customPosterUrl || posterDataUrl || undefined, caption },
      `✅ Poster sent to ${contact.name} on WhatsApp`
    );
  };

  // Send the executive PDF as a WhatsApp document (approved template when configured)
  const sendPdfViaBot = async (contact: WhatsAppContact): Promise<SendOutcome> => {
    if (!data) return "failed";
    let pdfBase64: string;
    const personalized = formatWhatsAppReport(data, reportConfig, contact);
    try {
      pdfBase64 = getPdfBase64({ data, config: reportConfig, contact, report: personalized });
    } catch (e: any) {
      setCopyFeedback(`⚠️ Could not create the PDF: ${e.message}`);
      setTimeout(() => setCopyFeedback(""), 10000);
      return "failed";
    }
    const targetDateStr = reportConfig.date || data.meta?.date_max || "2026-09-25";
    const reportTypeTag = reportConfig.type === "city_yogurt_po"
      ? "City_Yogurt_PO"
      : reportConfig.type === "category_po_details"
      ? "Category_PO_Details"
      : "Executive_Report";
    const fileName = `MilkyMist_${reportTypeTag}_${contact.name.replace(/\s+/g, "_")}_${targetDateStr}.pdf`;
    const channelName = (reportConfig.selectedTrade || "SWIGGY").toUpperCase();
    const titleTag = reportConfig.type === "city_yogurt_po"
      ? "GREEK YOGURT & SKYR CROSS-CHANNEL PO DETAILS"
      : reportConfig.type === "category_po_details"
      ? "CATEGORY-WISE PO DETAILS & FULFILLMENT REPORT"
      : "EXECUTIVE SUPPLY & PO INTELLIGENCE REPORT";
    const caption = `📄 *MILKY MIST DAIRY FOODS LTD*\n📌 *${titleTag}*\n🏢 Channel: *${channelName}* · 📍 Scope: *${reportConfig.selectedCity || "Pan-India"}*\n👤 Recipient: *${contact.name}* (${contact.role})\n\n_Official Executive PDF Document generated automatically via Milky Mist Intelligence Hub._`;
    return postWhatsApp(
      contact,
      {
        message: personalized.rawText,
        pdfBase64,
        fileName,
        caption,
        // Fills {{2}} in the approved template, e.g. "SWIGGY executive report for 2026-10-28"
        reportLabel: `${channelName} ${titleTag.toLowerCase()} for ${targetDateStr}`,
      },
      `✅ PDF sent to ${contact.name} on WhatsApp`
    );
  };

  // ── Fill-rate heatmap: PDF options, download and share ──
  const frPdfOpts = () => ({
    breakdown: frBreakdown,
    colDim: frColDim,
    basis: frBasis,
    anchorDate: selectedDate || data?.meta?.date_max,
    onlyChannels: frChannelScope === "sz" ? ["Swiggy", "Zepto"] : undefined,
    selectedCity,
    selectedCategory,
    maxRows: frBreakdown === "sku" ? 45 : undefined,
  });

  const downloadFrPdf = () => {
    if (!data) return;
    try {
      const dateTag = (selectedDate || data.meta?.date_max || "").replace(/-/g, "");
      downloadFillRatePdf(data, frPdfOpts(), `MilkyMist_FillRate_${frBreakdown}_${dateTag}.pdf`);
      setCopyFeedback("📄 Fill-rate heatmap PDF downloaded");
      setTimeout(() => setCopyFeedback(""), 3000);
    } catch (e: any) {
      setCopyFeedback(`⚠️ Could not create the PDF: ${e.message}`);
      setTimeout(() => setCopyFeedback(""), 8000);
    }
  };

  const sendFrPdf = async (contact: WhatsAppContact): Promise<SendOutcome> => {
    if (!data) return "failed";
    let pdfBase64: string;
    try {
      pdfBase64 = getFillRatePdfBase64(data, { ...frPdfOpts(), recipientName: contact.name, recipientPhone: contact.phone });
    } catch (e: any) {
      setCopyFeedback(`⚠️ Could not create the PDF: ${e.message}`);
      setTimeout(() => setCopyFeedback(""), 8000);
      return "failed";
    }
    const dateTag = (selectedDate || data.meta?.date_max || "").replace(/-/g, "");
    const dimName = frBreakdown.charAt(0).toUpperCase() + frBreakdown.slice(1);
    const caption = `📊 *MILKY MIST DAIRY FOODS LTD*\n📌 *FILL-RATE HEATMAP — ${dimName.toUpperCase()} × CHANNEL*\n🗓️ ${frMatrix?.periods.curLabel} vs ${frMatrix?.periods.lastLabel} · ${frBasis === "qty" ? "by quantity" : "by value"}\n👤 Recipient: *${contact.name}* (${contact.role})`;
    return postWhatsApp(
      contact,
      {
        pdfBase64,
        fileName: `MilkyMist_FillRate_${frBreakdown}_${dateTag}.pdf`,
        caption,
        reportLabel: `fill-rate heatmap by ${frBreakdown}`,
      },
      `✅ Fill-rate heatmap sent to ${contact.name}`
    );
  };

  const broadcastFrPdf = async () => {
    const ids = selectedForBroadcast.length ? selectedForBroadcast : contacts.map((c) => c.id);
    const targets = contacts.filter((c) => ids.includes(c.id));
    if (!targets.length) {
      setCopyFeedback("⚠️ Tick at least one member to broadcast to.");
      setTimeout(() => setCopyFeedback(""), 5000);
      return;
    }
    let sent = 0;
    let failed = 0;
    for (const c of targets) {
      const outcome = await sendFrPdf(c);
      if (outcome === "not_configured") {
        openSetupModal();
        return;
      }
      if (outcome === "sent") sent++;
      else failed++;
    }
    setCopyFeedback(failed ? `⚠️ Heatmap: sent ${sent}, failed ${failed}. Reasons under each name.` : `✅ Heatmap sent to all ${sent} selected`);
    setTimeout(() => setCopyFeedback(""), failed ? 10000 : 4000);
  };

  // Schedule Automation Handlers
  const fetchScheduleInfo = useCallback(async () => {
    try {
      const res = await fetch("/api/whatsapp-schedule");
      if (res.ok) {
        const json = await res.json();
        setScheduleData((prev) => ({ ...prev, ...json }));
      }
    } catch {}
  }, []);

  useEffect(() => {
    fetchScheduleInfo();
    const interval = setInterval(() => { if (!document.hidden) fetchScheduleInfo(); }, 30000);
    return () => clearInterval(interval);
  }, [fetchScheduleInfo]);

  // Saves schedule changes (on/off, a slot's time or on/off, who receives it)
  const saveSchedule = async (patch: {
    enabled?: boolean;
    slots?: { id: string; time?: string; enabled?: boolean; name?: string; reportType?: string; category?: string }[];
    recipientIds?: string[];
  }) => {
    try {
      const res = await fetch("/api/whatsapp-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "save", ...patch }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setScheduleData((prev) => ({ ...prev, ...json }));
        setScheduleNotice({ tone: "ok", text: "Saved." });
      } else {
        setScheduleNotice({ tone: "error", text: `Not saved: ${json.error || `HTTP ${res.status}`}` });
        fetchScheduleInfo();
      }
    } catch (e: any) {
      setScheduleNotice({ tone: "error", text: `Not saved: ${e.message}` });
    }
  };

  // "Send now" sends this slot's PDF to the ticked people immediately;
  // "Test" builds every PDF without sending anything.
  const runScheduleSlot = async (slotId: string, dryRun: boolean) => {
    setScheduleBusy(`${slotId}:${dryRun ? "test" : "send"}`);
    setScheduleNotice(null);
    try {
      const res = await fetch("/api/whatsapp-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run", slotId, dryRun }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        const { run, success: _s, dryRun: _d, ...view } = json;
        setScheduleData((prev) => ({ ...prev, ...view }));
        if (dryRun) setScheduleTests((prev) => ({ ...prev, [slotId]: run }));
        setScheduleNotice({
          tone: run.failed ? "error" : "ok",
          text: dryRun
            ? `Test finished: ${run.sent} PDF${run.sent === 1 ? "" : "s"} built${run.failed ? `, ${run.failed} failed` : ""}. Nothing was sent.`
            : `Sent to ${run.sent} of ${run.sent + run.failed}${run.status === "partial" ? ". The rest will go out on the timer's next check" : ""}.`,
        });
      } else {
        setScheduleNotice({ tone: "error", text: json.error || `HTTP ${res.status}` });
      }
    } catch (e: any) {
      setScheduleNotice({ tone: "error", text: `Network error: ${e.message}` });
    } finally {
      setScheduleBusy(null);
    }
  };

  // Add / Edit contact handlers
  const openNewContactModal = (prefillName?: string) => {
    setEditingContact(null);
    setFormName(prefillName || "");
    setFormPhone("+91 ");
    setFormRole("");
    setFormGroup("Employees");
    setFormCity("All");
    setFormTrade("All");
    setIsAddModalOpen(true);
  };

  const openEditContactModal = (c: WhatsAppContact) => {
    setEditingContact(c);
    setFormName(c.name);
    setFormPhone(c.phone);
    setFormRole(c.role);
    setFormGroup(c.group);
    setFormCity(c.city || "All");
    setFormTrade(c.trade || "All");
    setIsAddModalOpen(true);
  };

  const handleSaveContact = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formPhone.trim()) return;

    let cleanPhone = formPhone.trim();
    if (!cleanPhone.startsWith("+")) {
      const digitsOnly = cleanPhone.replace(/[^0-9]/g, "");
      if (digitsOnly.length === 10) {
        cleanPhone = `+91 ${digitsOnly.slice(0, 5)} ${digitsOnly.slice(5)}`;
      } else {
        cleanPhone = `+${digitsOnly}`;
      }
    }

    if (editingContact) {
      const updated = contacts.map((c) =>
        c.id === editingContact.id
          ? {
            ...c,
            name: formName.trim(),
            phone: cleanPhone,
            role: formRole.trim() || "Team Member",
            group: formGroup,
            city: formCity,
            trade: formTrade,
          }
          : c
      );
      saveContacts(updated);
      setCopyFeedback(`✅ Member "${formName.trim()}" updated successfully!`);
    } else {
      const newContact: WhatsAppContact = {
        id: "c_" + Date.now(),
        name: formName.trim(),
        phone: cleanPhone,
        role: formRole.trim() || "Team Member",
        group: formGroup,
        city: formCity,
        trade: formTrade,
        active: true,
      };
      const updated = [newContact, ...contacts];
      saveContacts(updated);
      setSelectedContactId(newContact.id);
      setSelectedForBroadcast((prev) => (prev.includes(newContact.id) ? prev : [...prev, newContact.id]));
      setCopyFeedback(`✅ Member "${formName.trim()}" added to broadcast list!`);
    }
    setTimeout(() => setCopyFeedback(""), 3500);
    setIsAddModalOpen(false);
  };

  const handleDeleteContact = (id: string) => {
    if (confirm("Are you sure you want to remove this contact?")) {
      const updated = contacts.filter((c) => c.id !== id);
      saveContacts(updated);
      if (selectedContactId === id && updated.length > 0) {
        setSelectedContactId(updated[0].id);
      }
    }
  };

  const toggleBroadcastSelect = (id: string) => {
    setSelectedForBroadcast((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const selectAllBroadcast = () => {
    if (selectedForBroadcast.length === contacts.length) {
      setSelectedForBroadcast([]);
    } else {
      setSelectedForBroadcast(contacts.map((c) => c.id));
    }
  };

  const startBroadcastQueue = () => {
    const initialProgress: Record<string, "pending" | "sent"> = {};
    selectedForBroadcast.forEach((id) => {
      initialProgress[id] = "pending";
    });
    setBroadcastProgress(initialProgress);
    setIsBroadcastModalOpen(true);
  };

  const markAsSent = (id: string) => {
    setBroadcastProgress((prev) => ({ ...prev, [id]: "sent" }));
  };

  const markAllAsSent = () => {
    const allSent: Record<string, "pending" | "sent"> = {};
    selectedForBroadcast.forEach((id) => {
      allSent[id] = "sent";
    });
    setBroadcastProgress(allSent);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[600px] text-slate-400 font-medium">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-3 border-emerald-500 border-t-transparent rounded-full animate-spin" />
          <span>Loading WhatsApp Communication Hub…</span>
        </div>
      </div>
    );
  }

  if (err || !data) {
    return (
      <div className="p-8 text-rose-500 bg-rose-500/10 rounded-2xl border border-rose-500/20 m-6">
        Error loading data: {err}
      </div>
    );
  }

  const allTrades = ["All", ...(data?.dims?.trade || [])];
  const allCities = ["All", ...(data?.dims?.city || [])];
  const allCategories = ["All", ...(data?.dims?.category || [])];
  const allMonths = data?.dims?.month || [];

  const isBotConnected = botState.status === "connected";

  return (
    <div className="p-2 sm:p-4 max-w-[1700px] mx-auto space-y-4">
      {/* ── TOP HUB HEADER ── */}
      <div className="bg-gradient-to-r from-emerald-900/90 via-[#075E54]/95 to-emerald-950 text-white rounded-2xl p-4 sm:p-5 shadow-xl border border-emerald-500/30 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-xl shadow-inner">
              💬
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-black tracking-tight flex items-center gap-2 text-white">
                WhatsApp Communication & Broadcast Hub
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/30 text-emerald-200 border border-emerald-400/30">
                  LIVE v17
                </span>
              </h1>
              <p className="text-xs text-emerald-100/80 font-medium">
                Automated multi-frequency report dispatcher supporting PO Raising, Today Expiry, Day-by-Day Progression, and Week-Wise Comparisons (1 to 1, 2 to 2, 3 to 3, 4 to 4)
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          {/* WhatsApp Business API sending status */}
          <button
            onClick={openSetupModal}
            className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition flex items-center gap-2 shadow-sm cursor-pointer ${isBotConnected
                ? "bg-emerald-500/20 border-emerald-400/50 text-emerald-200 hover:bg-emerald-500/30"
                : botState.status === "error"
                ? "bg-rose-500/20 border-rose-400/50 text-rose-100 hover:bg-rose-500/30"
                : "bg-amber-500/20 border-amber-400/50 text-amber-200 hover:bg-amber-500/30"
              }`}
            title="WhatsApp sending status and setup"
          >
            <span
              className={`w-2 h-2 rounded-full ${isBotConnected ? "bg-emerald-400" : botState.status === "error" ? "bg-rose-400" : "bg-amber-400"
                }`}
            />
            <span>
              {isBotConnected
                ? `Sending from ${formatBotPhone(botState.phoneNumber)}`
                : botState.status === "checking"
                ? "Checking WhatsApp…"
                : botState.status === "linking"
                ? "Linking WhatsApp…"
                : botState.status === "error"
                ? "WhatsApp: connection problem"
                : botState.linkedSupported
                ? "Link WhatsApp (scan QR)"
                : "WhatsApp sending: not set up"}
            </span>
            <span className="text-[10px] underline opacity-80">Details</span>
          </button>

          {/* Automatic PDF sending schedule */}
          <button
            onClick={() => {
              setScheduleNotice(null);
              setIsScheduleModalOpen(true);
              fetchScheduleInfo();
            }}
            className="px-3.5 py-1.5 rounded-xl border border-emerald-400/40 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 text-xs font-bold transition flex items-center gap-2 shadow-sm cursor-pointer"
            title="Automatic daily PDF sending (India time)"
          >
            <span
              className={`w-2 h-2 rounded-full ${
                scheduleData.enabled && scheduleData.timerConnected
                  ? "bg-emerald-400"
                  : scheduleData.enabled
                  ? "bg-amber-400"
                  : "bg-slate-400"
              }`}
            />
            <span>
              ⏰ Auto-send:{" "}
              {scheduleData.slots
                .filter((s) => s.enabled)
                .map((s) => formatSlotTime(s.time))
                .join(" & ") || "no times"}
            </span>
            <span className="px-1.5 py-0.2 rounded text-[10px] font-black bg-emerald-400/30 text-white">
              {!scheduleData.enabled ? "OFF" : scheduleData.timerConnected ? "ON" : "TIMER NOT CONNECTED"}
            </span>
          </button>

          <SyncStatus />
          <button
            onClick={() => openNewContactModal()}
            className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-md transition active:scale-95 flex items-center gap-2 cursor-pointer border border-emerald-400/30"
          >
            <span>👤➕</span> Add Member / Employee
          </button>
          <button
            onClick={startBroadcastQueue}
            className="px-4 py-2 rounded-xl bg-white hover:bg-slate-100 text-emerald-900 font-extrabold text-xs shadow-lg transition active:scale-95 flex items-center gap-2 cursor-pointer"
          >
            <span>📢</span> Broadcast All ({selectedForBroadcast.length})
          </button>
          <button
            onClick={() => {
              setViewMode("pdf_tables");
              setFrOpen(true);
              setTimeout(() => document.getElementById("fill-rate-heatmap")?.scrollIntoView({ behavior: "smooth", block: "start" }), 120);
            }}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-700 hover:opacity-90 text-white font-extrabold text-xs shadow-lg transition active:scale-95 flex items-center gap-2 cursor-pointer border border-indigo-400/40"
          >
            <span>📊</span> Fill-Rate Heatmap
          </button>
        </div>
      </div>

      {/* ── REPORT CONFIGURATION & SELECTOR TABS ── */}
      <div className="bg-white dark:bg-[#000d2b] rounded-2xl p-4 border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-slate-200 dark:border-slate-800/80 pb-3">
          {/* Report Frequency Selector Tabs */}
          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-900/90 p-1 rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
            <button
              onClick={() => setReportType("po_raising")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${reportType === "po_raising"
                  ? "bg-[#075E54] text-white shadow ring-2 ring-emerald-400 font-black"
                  : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
            >
              <span>📋</span> 1. PO Raising Info
            </button>
            <button
              onClick={() => setReportType("po_expiry")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${reportType === "po_expiry"
                  ? "bg-rose-700 text-white shadow ring-2 ring-rose-400 font-black"
                  : "text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                }`}
            >
              <span>🚨</span> 2. Today Expired & Open POs
            </button>
            <button
              onClick={() => setReportType("weekly")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${reportType === "weekly"
                  ? "bg-[#075E54] text-white shadow font-black"
                  : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
            >
              <span>📈</span> 3. 7-Days Day-by-Day
            </button>
            <button
              onClick={() => setReportType("week_compare")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${reportType === "week_compare"
                  ? "bg-[#075E54] text-white shadow ring-2 ring-emerald-400 font-black"
                  : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
            >
              <span>⚖️</span> 4. Week-Wise Compare (1 to 1, 2 to 2, 3 to 3, 4 to 4)
            </button>
            <button
              onClick={() => setReportType("month_compare")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${reportType === "month_compare"
                  ? "bg-[#075E54] text-white shadow ring-2 ring-emerald-400 font-black"
                  : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
            >
              <span>📊</span> 5. MoM Decadal (1-10, 11-20, 21-30)
            </button>
            <button
              onClick={() => setReportType("daily")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${reportType === "daily"
                  ? "bg-[#075E54] text-white shadow font-black"
                  : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
            >
              <span>⚡</span> 6. Daily Flash
            </button>
            <button
              onClick={() => setReportType("monthly")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${reportType === "monthly"
                  ? "bg-[#075E54] text-white shadow font-black"
                  : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
            >
              <span>🗓️</span> 7. Monthly MTD
            </button>
            <button
              onClick={() => setReportType("category_po_details")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${reportType === "category_po_details"
                  ? "bg-teal-700 text-white shadow ring-2 ring-teal-400 font-black"
                  : "text-teal-700 dark:text-teal-300 hover:bg-teal-50 dark:hover:bg-teal-950/40 font-bold"
                }`}
            >
              <span>📦</span> 8. Category-Wise PO Details
            </button>
            <button
              onClick={() => setReportType("city_yogurt_po")}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${reportType === "city_yogurt_po"
                  ? "bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow ring-2 ring-amber-400 font-black"
                  : "text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 font-bold"
                }`}
            >
              <span>🥣</span> 9. City Yogurt PO Details (Swiggy vs Zepto)
            </button>
          </div>

          {/* Quick Preview Mode & Device Viewport Toggle & CSV Export */}
          <div className="flex items-center gap-2 flex-wrap">
            <Link
              href="/dashboard/category-po-details"
              className="px-3 py-1 text-xs font-black rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 hover:from-teal-500 hover:to-emerald-500 text-white shadow-xs flex items-center gap-1.5 transition active:scale-95"
              title="Open Dedicated Category-Wise PO Details WhatsApp Dispatch Page"
            >
              <span>📦</span> Category PO Page ↗
            </Link>
            <button
              onClick={handleExportCsv}
              className="px-3 py-1 text-xs font-bold rounded-lg border border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 transition shadow-xs flex items-center gap-1.5 cursor-pointer"
              title="Download structured table in CSV / Excel format"
            >
              <span>📥</span> Export CSV / Excel
            </button>

            {/* Device Viewport Toggle */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800">
              <button
                onClick={() => setPreviewDevice("mobile")}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition cursor-pointer flex items-center gap-1 ${previewDevice === "mobile"
                    ? "bg-emerald-600 text-white shadow-sm font-bold"
                    : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                title="Preview in Mobile Phone View (WhatsApp 360px portrait)"
              >
                📱 Mobile View
              </button>
              <button
                onClick={() => setPreviewDevice("desktop")}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition cursor-pointer flex items-center gap-1 ${previewDevice === "desktop"
                    ? "bg-emerald-600 text-white shadow-sm font-bold"
                    : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                  }`}
                title="Preview in Full Desktop View"
              >
                💻 Desktop View
              </button>
            </div>

            {/* SKU Name Display View Switcher */}
            <div className="flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800">
              <button
                onClick={() => setSkuViewMode("full")}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition cursor-pointer flex items-center gap-1 ${
                  skuViewMode === "full"
                    ? "bg-purple-600 text-white shadow-sm font-bold"
                    : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                }`}
                title="Full SKU View: Complete un-truncated product names, flavours & pack sizes"
              >
                ✨ Full SKU View
              </button>
              <button
                onClick={() => setSkuViewMode("table")}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition cursor-pointer flex items-center gap-1 ${
                  skuViewMode === "table"
                    ? "bg-purple-600 text-white shadow-sm font-bold"
                    : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                }`}
                title="Compact Table View"
              >
                📑 Compact Table
              </button>
            </div>

            <div className="flex items-center bg-slate-100 dark:bg-slate-900 p-0.5 rounded-lg border border-slate-200 dark:border-slate-800 flex-wrap">
              <button
                onClick={() => setViewMode("pdf_tables")}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition cursor-pointer flex items-center gap-1 ${
                  viewMode === "pdf_tables"
                    ? "bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-sm font-black ring-2 ring-emerald-400/50"
                    : "text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                }`}
                title="Executive PDF Structured Tables Preview (Category Table & Yoghurt/Greek/Skyr Focus Table)"
              >
                📄 PDF Tables & Setup
              </button>
              <button
                onClick={() => setViewMode("chat")}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition cursor-pointer flex items-center gap-1 ${
                  viewMode === "chat"
                    ? "bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm font-bold"
                    : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                }`}
                title="WhatsApp Message Bubble Preview"
              >
                💬 Chat Bubble
              </button>
              <button
                onClick={() => setViewMode("poster")}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition cursor-pointer flex items-center gap-1 ${
                  viewMode === "poster"
                    ? "bg-cyan-600 text-white shadow-sm font-black ring-2 ring-cyan-400"
                    : "text-cyan-600 dark:text-cyan-400 hover:text-cyan-800 hover:bg-cyan-50 dark:hover:bg-cyan-950/40"
                }`}
                title="High-Resolution Dark Navy & Glowing Cyan Infographic Poster Card"
              >
                🖼️ Poster Card View
              </button>
              <button
                onClick={() => setViewMode("card")}
                className={`px-2.5 py-1 text-xs font-semibold rounded-md transition cursor-pointer flex items-center gap-1 ${
                  viewMode === "card"
                    ? "bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm font-bold"
                    : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
                }`}
                title="Plain Formatted Text Format"
              >
                📋 Formatted Text
              </button>
            </div>
          </div>
        </div>

        {/* Dynamic Filters depending on Report Type */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 items-end pt-1">
          {(reportType === "po_raising" || reportType === "daily" || reportType === "weekly" || reportType === "category_po_details" || reportType === "city_yogurt_po") && (
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {reportType === "weekly" ? "End Date (7-Day Scope)" : "Order Date"}
                </label>
              </div>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <div className="flex items-center gap-1 mt-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => setSelectedDate("2026-10-28")}
                  className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded cursor-pointer transition ${selectedDate === "2026-10-28"
                      ? "bg-amber-600 text-white font-black"
                      : "bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 hover:bg-amber-200"
                    }`}
                  title="Reference Date (28-Oct-2026)"
                >
                  28-Oct
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedDate("2026-09-25")}
                  className={`text-[9px] font-extrabold px-1.5 py-0.5 rounded cursor-pointer transition ${selectedDate === "2026-09-25"
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-300"
                    }`}
                  title="Pick Today (25-Sep-2026)"
                >
                  25-Sep (Today)
                </button>
                {data?.meta?.date_max && data.meta.date_max !== "2026-09-25" && data.meta.date_max !== "2026-10-28" && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate(data.meta.date_max)}
                    className={`text-[9px] font-bold px-1.5 py-0.5 rounded cursor-pointer transition ${selectedDate === data.meta.date_max
                        ? "bg-emerald-600 text-white"
                        : "bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:bg-slate-300"
                      }`}
                    title={`Latest data in system (${data.meta.date_max})`}
                  >
                    Latest ({data.meta.date_max.slice(5)})
                  </button>
                )}
              </div>
            </div>
          )}

          {reportType === "monthly" && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Select Month
              </label>
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
              >
                {allMonths.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(reportType === "week_compare" || reportType === "month_compare") && (
            <>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-sky-600 dark:text-sky-400 mb-1">
                  Last Month (Base A)
                </label>
                <select
                  value={monthA}
                  onChange={(e) => setMonthA(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl border border-sky-300 dark:border-sky-700 bg-sky-50/50 dark:bg-sky-950/40 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-sky-500"
                >
                  {allMonths.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 mb-1">
                  Current Month (Compare B)
                </label>
                <select
                  value={monthB}
                  onChange={(e) => setMonthB(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50/50 dark:bg-emerald-950/40 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  {allMonths.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {reportType === "week_compare" && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 mb-1">
                Week-Wise Rule
              </label>
              <select
                value={weekCycle}
                onChange={(e) => setWeekCycle(e.target.value as any)}
                className="w-full px-3 py-1.5 rounded-xl border border-purple-300 dark:border-purple-700 bg-purple-50/50 dark:bg-purple-950/40 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-purple-500"
              >
                <option value="all">All Weeks (1 to 1, 2 to 2, 3 to 3, 4 to 4)</option>
                <option value="w1">Week 1 to 1 (Days 1–7)</option>
                <option value="w2">Week 2 to 2 (Days 8–14)</option>
                <option value="w3">Week 3 to 3 (Days 15–21)</option>
                <option value="w4">Week 4 to 4 (Days 22–28/31)</option>
              </select>
            </div>
          )}

          {reportType === "month_compare" && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400 mb-1">
                Decadal Split Rule
              </label>
              <select
                value={decadalCycle}
                onChange={(e) => setDecadalCycle(e.target.value as any)}
                className="w-full px-3 py-1.5 rounded-xl border border-indigo-300 dark:border-indigo-700 bg-indigo-50/50 dark:bg-indigo-950/40 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="all">Full Month (All Days)</option>
                <option value="1-10">Cycle 1 (Days 1–10)</option>
                <option value="11-20">Cycle 2 (Days 11–20)</option>
                <option value="21-31">Cycle 3 (Days 21–30/31)</option>
              </select>
            </div>
          )}

          {(reportType === "weekly" || reportType === "week_compare" || reportType === "month_compare") && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 mb-1">
                PO Status Rule
              </label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="w-full px-3 py-1.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50/50 dark:bg-amber-950/40 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-amber-500"
              >
                <option value="all">All PO Statuses</option>
                <option value="completed">Completed (100% Supplied)</option>
                <option value="expired">Expired (Past D-2 Cutoff)</option>
                <option value="open">Open (Active Window / Partial Supply)</option>
                <option value="cancelled">Cancelled</option>
                <option value="grn_done">GRN-done (Partial Supply)</option>
              </select>
            </div>
          )}

          {reportType === "po_expiry" && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-rose-500 mb-1">
                Reference Date (Today)
              </label>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl border border-rose-300 dark:border-rose-700 bg-rose-50/50 dark:bg-rose-950/40 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-rose-500"
              />
            </div>
          )}

          {/* Trade Filter */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              Trade Channel
            </label>
            <select
              value={selectedTrade}
              onChange={(e) => setSelectedTrade(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {data?.dims?.trade?.map((t) => (
                <option key={t} value={t}>
                  {t} (Trade Channel)
                </option>
              )) || <option value="Swiggy">Swiggy (Exclusive Channel)</option>}
              <option value="All">All Channels</option>
            </select>
          </div>

          {/* City Filter */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              City / Location Scope
            </label>
            <select
              value={selectedCity}
              onChange={(e) => setSelectedCity(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
            >
              {onlyAvailable(allCities, [...waFacets.city, "All"]).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {/* Category Scope Filter (Auto-PDF Share) */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[11px] font-black uppercase tracking-wider text-amber-700 dark:text-amber-400">
                Category Scope
              </label>
              <span className="text-[10px] font-bold text-amber-600 dark:text-amber-300">
                {selectedCategory === "Yogurt" || reportType === "city_yogurt_po"
                  ? "🥣 Yogurt PDF"
                  : selectedCategory === "Curd"
                  ? "🥛 Curd PDF"
                  : selectedCategory !== "All"
                  ? `${selectedCategory} PDF`
                  : "All Categories"}
              </span>
            </div>
            <select
              value={selectedCategory}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedCategory(val);
              }}
              className="w-full px-3 py-1.5 rounded-xl border-2 border-amber-500/60 dark:border-amber-500/40 bg-amber-50/70 dark:bg-amber-950/40 text-amber-950 dark:text-amber-100 text-xs font-black focus:outline-none focus:ring-2 focus:ring-amber-500 shadow-xs"
            >
              <option value="All">All Categories</option>
              <option value="Yogurt">🥣 Yogurt (Greek, Skyr & Fruit)</option>
              <option value="Curd">🥛 Curd (Pouch, Set & Probiotic)</option>
              {allCategories
                .filter((c) => c !== "Yogurt" && c !== "Curd" && c !== "Yoghurt / Curd" && c !== "All")
                .map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
            </select>
          </div>

          {/* Single-SKU share (optional) — narrows the Cross-Channel section to one SKU */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-[11px] font-black uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
                Share One SKU <span className="font-semibold normal-case text-slate-400">(optional)</span>
              </label>
              {selectedSku ? (
                <button
                  type="button"
                  onClick={() => setSelectedSku("")}
                  className="text-[10px] font-black text-rose-600 dark:text-rose-400 cursor-pointer hover:underline"
                >
                  ✕ Clear SKU
                </button>
              ) : (
                <span className="text-[10px] font-bold text-indigo-600 dark:text-indigo-300">{skuOptions.length} SKUs</span>
              )}
            </div>
            <input
              list="wa-sku-options"
              value={selectedSku}
              onChange={(e) => setSelectedSku(e.target.value)}
              placeholder="Type a SKU to show only that product…"
              className="w-full px-3 py-1.5 rounded-xl border-2 border-indigo-500/50 dark:border-indigo-500/40 bg-indigo-50/60 dark:bg-indigo-950/30 text-indigo-950 dark:text-indigo-100 text-xs font-bold focus:outline-none focus:ring-2 focus:ring-indigo-500 shadow-xs placeholder:font-medium placeholder:text-indigo-400/70"
            />
            <datalist id="wa-sku-options">
              {skuOptions.map((s) => (
                <option key={s.code + s.name} value={s.name}>
                  {s.code}
                </option>
              ))}
            </datalist>
          </div>

          {/* Custom Note Injection */}
          <div className="sm:col-span-2 md:col-span-2 lg:col-span-2">
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              Add Management Remarks
            </label>
            <input
              type="text"
              placeholder="e.g. Please expedite Bangalore Paneer supply before 4 PM cutoff..."
              value={customNote}
              onChange={(e) => setCustomNote(e.target.value)}
              className="w-full px-3 py-1.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>
        </div>

        {/* ── PDF FORMAT SETUP & STRUCTURED TABLE OPTIONS ── */}
        <div className="pt-3 border-t border-slate-200 dark:border-slate-800/80 space-y-2.5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-black text-slate-900 dark:text-white flex items-center gap-1.5">
                <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-mono font-black">
                  PDF SETUP
                </span>
                Official PDF Format & Table Configurations
              </span>
              <span className="text-[11px] text-slate-500 hidden sm:inline">
                · Toggle tables for executive PDF export & automated dispatches
              </span>
            </div>

            {/* Presets */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              <span className="text-[10px] font-bold text-slate-400 uppercase mr-1 shrink-0">Presets:</span>
              <button
                type="button"
                onClick={() => {
                  setPdfPreset("all_tables");
                  setIncludeCategoryTable(true);
                  setIncludeYoghurtGreekSkyrTable(true);
                  setIncludePoOverviewTable(true);
                  setIncludeSkuDetailTable(true);
                }}
                className={`px-2 py-0.8 rounded-lg text-[10.5px] font-bold transition cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                  pdfPreset === "all_tables"
                    ? "bg-emerald-600 text-white shadow-xs font-black ring-1 ring-emerald-300"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                }`}
                title="Include all 4 tables in the PDF document"
              >
                🌟 All 4 Tables (Full Executive)
              </button>
              <button
                type="button"
                onClick={() => {
                  setPdfPreset("category_and_yoghurt");
                  setIncludeCategoryTable(true);
                  setIncludeYoghurtGreekSkyrTable(true);
                  setIncludePoOverviewTable(true);
                  setIncludeSkuDetailTable(false);
                }}
                className={`px-2 py-0.8 rounded-lg text-[10.5px] font-bold transition cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                  pdfPreset === "category_and_yoghurt"
                    ? "bg-indigo-600 text-white shadow-xs font-black ring-1 ring-indigo-300"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                }`}
                title="Category summary + Yoghurt, Greek & Skyr table + PO overview"
              >
                📊 Category & Yoghurt Intelligence
              </button>
              <button
                type="button"
                onClick={() => {
                  setPdfPreset("yoghurt_focus");
                  setIncludeCategoryTable(true);
                  setIncludeYoghurtGreekSkyrTable(true);
                  setIncludePoOverviewTable(false);
                  setIncludeSkuDetailTable(false);
                }}
                className={`px-2 py-0.8 rounded-lg text-[10.5px] font-bold transition cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                  pdfPreset === "yoghurt_focus"
                    ? "bg-purple-600 text-white shadow-xs font-black ring-1 ring-purple-300"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                }`}
                title="Only Category summary & City-Wise Greek & Skyr tables"
              >
                🥛 City-Wise Greek & Skyr Focus
              </button>
              <button
                type="button"
                onClick={() => {
                  setPdfPreset("po_dispatch");
                  setIncludeCategoryTable(false);
                  setIncludeYoghurtGreekSkyrTable(false);
                  setIncludePoOverviewTable(true);
                  setIncludeSkuDetailTable(true);
                }}
                className={`px-2 py-0.8 rounded-lg text-[10.5px] font-bold transition cursor-pointer whitespace-nowrap flex items-center gap-1 ${
                  pdfPreset === "po_dispatch"
                    ? "bg-slate-800 text-white shadow-xs font-black ring-1 ring-slate-400"
                    : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                }`}
                title="PO Overview + SKU detail specifications"
              >
                📋 PO Dispatch Operations
              </button>
            </div>
          </div>

          {/* 4 Interactive Checkbox Toggles */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2 pt-1">
            <label
              className={`p-2.5 rounded-xl border flex items-center gap-2.5 cursor-pointer transition select-none ${
                includeCategoryTable
                  ? "bg-emerald-500/10 border-emerald-500/50 text-emerald-900 dark:text-emerald-200 shadow-xs"
                  : "bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-500"
              }`}
            >
              <input
                type="checkbox"
                checked={includeCategoryTable}
                onChange={(e) => {
                  setIncludeCategoryTable(e.target.checked);
                  setPdfPreset("all_tables");
                }}
                className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300"
              />
              <div className="min-w-0">
                <div className="text-xs font-extrabold flex items-center gap-1 truncate">
                  <span>📊 1. Category-Wise Summary</span>
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  Category count with PO numbers, qty, location & amount
                </div>
              </div>
            </label>

            <label
              className={`p-2.5 rounded-xl border flex items-center gap-2.5 cursor-pointer transition select-none ${
                includeYoghurtGreekSkyrTable
                  ? "bg-indigo-500/10 border-indigo-500/50 text-indigo-900 dark:text-indigo-200 shadow-xs"
                  : "bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-500"
              }`}
            >
              <input
                type="checkbox"
                checked={includeYoghurtGreekSkyrTable}
                onChange={(e) => {
                  setIncludeYoghurtGreekSkyrTable(e.target.checked);
                  setPdfPreset("all_tables");
                }}
                className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300"
              />
              <div className="min-w-0">
                <div className="text-xs font-extrabold flex items-center gap-1 truncate">
                  <span>🥛 2. City-Wise Greek & Skyr Table</span>
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  Consolidated Greek, Skyr & Flavours by city
                </div>
              </div>
            </label>

            <label
              className={`p-2.5 rounded-xl border flex items-center gap-2.5 cursor-pointer transition select-none ${
                includePoOverviewTable
                  ? "bg-emerald-500/10 border-emerald-500/50 text-emerald-900 dark:text-emerald-200 shadow-xs"
                  : "bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-500"
              }`}
            >
              <input
                type="checkbox"
                checked={includePoOverviewTable}
                onChange={(e) => {
                  setIncludePoOverviewTable(e.target.checked);
                  setPdfPreset("all_tables");
                }}
                className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300"
              />
              <div className="min-w-0">
                <div className="text-xs font-extrabold flex items-center gap-1 truncate">
                  <span>📋 3. PO Dispatch Overview</span>
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  All PO numbers, validity, total qty & lakhs
                </div>
              </div>
            </label>

            <label
              className={`p-2.5 rounded-xl border flex items-center gap-2.5 cursor-pointer transition select-none ${
                includeSkuDetailTable
                  ? "bg-teal-500/10 border-teal-500/50 text-teal-900 dark:text-teal-200 shadow-xs"
                  : "bg-slate-50 dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-500"
              }`}
            >
              <input
                type="checkbox"
                checked={includeSkuDetailTable}
                onChange={(e) => {
                  setIncludeSkuDetailTable(e.target.checked);
                  setPdfPreset("all_tables");
                }}
                className="w-4 h-4 rounded text-teal-600 focus:ring-teal-500 border-slate-300"
              />
              <div className="min-w-0">
                <div className="text-xs font-extrabold flex items-center gap-1 truncate">
                  <span>🔍 4. Individual PO SKU Specs</span>
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  Itemized product specifications per PO number
                </div>
              </div>
            </label>
          </div>
        </div>
      </div>

      {/* ── MAIN WHATSAPP COMMUNICATION WORKSPACE ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* ── LEFT PANE: CONTACTS & REGISTERED STAKEHOLDERS (4 Cols) ── */}
        <div className="lg:col-span-4 bg-white dark:bg-[#000d2b] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col overflow-hidden h-[750px]">
          {/* Contacts Header */}
          <div className="p-3.5 bg-slate-50 dark:bg-slate-900/80 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-sm text-slate-900 dark:text-white flex items-center gap-1.5">
                  <span>👥</span> Members & Stakeholders
                </span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                  {contacts.length}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => openNewContactModal()}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-[11px] shadow-xs flex items-center gap-1 transition active:scale-95 cursor-pointer"
                  title="Add new stakeholder or team member"
                >
                  <span>➕</span> Add Member
                </button>
                <button
                  onClick={selectAllBroadcast}
                  className="text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 hover:underline cursor-pointer px-1"
                >
                  {selectedForBroadcast.length === contacts.length ? "Deselect" : "Select All"}
                </button>
              </div>
            </div>

            {/* Search Input */}
            <div className="relative">
              <input
                type="text"
                placeholder="Search member name, phone, role, city..."
                value={contactSearch}
                onChange={(e) => setContactSearch(e.target.value)}
                className="w-full pl-8 pr-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-800 dark:text-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500 font-medium"
              />
              <span className="absolute left-2.5 top-1.5 text-xs text-slate-400">🔍</span>
            </div>

            {/* Group Filter Pills */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
              {(["All", "Employees", "Trade Heads", "City Managers", "Supply Chain", "Executive"] as const).map((grp) => (
                <button
                  key={grp}
                  onClick={() => setSelectedGroup(grp)}
                  className={`px-2 py-0.5 rounded-lg text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${selectedGroup === grp
                      ? "bg-slate-900 text-white dark:bg-emerald-600 dark:text-white shadow-xs"
                      : "bg-slate-200/70 text-slate-600 dark:bg-slate-800 dark:text-slate-400 hover:bg-slate-300"
                    }`}
                >
                  {grp}
                </button>
              ))}
            </div>
          </div>

          {/* Contacts List */}
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/60 p-1">
            {filteredContacts.length === 0 ? (
              <div className="text-center py-12 px-4 space-y-3">
                <div className="text-xs text-slate-400 font-medium">
                  No matching members found {contactSearch ? `for "${contactSearch}"` : ""}.
                </div>
                <button
                  onClick={() => openNewContactModal(contactSearch)}
                  className="px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-xs inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <span>➕</span> Add {contactSearch ? `"${contactSearch}"` : "New Member"}
                </button>
              </div>
            ) : (
              filteredContacts.map((c) => {
                const isSelected = selectedContactId === c.id;
                const isChecked = selectedForBroadcast.includes(c.id);

                return (
                  <div
                    key={c.id}
                    onClick={() => setSelectedContactId(c.id)}
                    className={`p-3 rounded-xl transition cursor-pointer flex items-center justify-between gap-2.5 mb-1 ${isSelected
                        ? "bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700/60"
                        : "hover:bg-slate-50 dark:hover:bg-slate-900/50"
                      }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={(e) => {
                          e.stopPropagation();
                          toggleBroadcastSelect(c.id);
                        }}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4 accent-emerald-600 cursor-pointer"
                        title="Include in Broadcast"
                      />

                      <div className="w-9 h-9 rounded-full bg-gradient-to-tr from-[#075E54] to-emerald-400 flex items-center justify-center text-white font-black text-xs shrink-0 shadow-sm">
                        {c.name.slice(0, 2).toUpperCase()}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                            {c.name}
                          </span>
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-extrabold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                            {c.group}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {c.role}
                        </div>
                        <div className="text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                          {c.phone} {c.city && c.city !== "All" ? `· ${c.city}` : ""} {c.trade && c.trade !== "All" ? `· ${c.trade}` : ""}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditContactModal(c);
                        }}
                        className="p-1 hover:bg-slate-200 dark:hover:bg-slate-800 rounded text-xs text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                        title="Edit Member Details"
                      >
                        ✏️
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteContact(c.id);
                        }}
                        className="p-1 hover:bg-rose-100 dark:hover:bg-rose-950 rounded text-xs text-slate-400 hover:text-rose-600 cursor-pointer"
                        title="Remove Member"
                      >
                        🗑️
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Contacts Footer Action */}
          <div className="p-3 bg-slate-50 dark:bg-slate-900/90 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-500 font-medium truncate">
              Target: <b className="text-emerald-600 dark:text-emerald-400">{selectedForBroadcast.length}</b> / {contacts.length} members
            </span>
            <button
              onClick={() => openNewContactModal()}
              className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-xs flex items-center gap-1.5 transition active:scale-95 cursor-pointer shrink-0"
            >
              <span>➕</span> Add Member
            </button>
          </div>
        </div>

        {/* ── RIGHT PANE: WHATSAPP CHAT PREVIEW & COMPOSER (8 Cols) ── */}
        <div className="lg:col-span-8 bg-white dark:bg-[#000d2b] rounded-2xl border border-slate-200 dark:border-slate-800 shadow-sm flex flex-col overflow-hidden h-[750px]">
          {/* Chat Header */}
          <div className="p-3 bg-[#075E54] text-white flex items-center justify-between shadow-md">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-white/20 border border-white/40 flex items-center justify-center text-white font-black text-sm">
                {activeContact.name.slice(0, 2).toUpperCase()}
              </div>
              <div>
                <div className="text-sm font-bold flex items-center gap-2">
                  {activeContact.name}
                  <span className="px-1.5 py-0.2 rounded-full text-[9px] font-bold bg-emerald-400 text-slate-950">
                    {activeContact.role}
                  </span>
                </div>
                <div className="text-[11px] text-emerald-100/80 flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  {activeContact.phone} · <span className="italic">{formattedReport.title}</span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={handleDownloadPdf}
                className="px-2.5 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 text-xs font-bold transition flex items-center gap-1 cursor-pointer border border-emerald-400/40"
                title="Download Official Executive PDF Report Document"
              >
                <span>📄</span> PDF
              </button>
              <button
                onClick={handleOpenPdfView}
                className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition flex items-center gap-1 cursor-pointer border border-white/20"
                title="Open PDF Preview in New Tab"
              >
                <span>👁️</span> View PDF
              </button>
              <button
                onClick={() => sendPdfViaBot(activeContact)}
                disabled={apiSending}
                className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-black transition flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer disabled:opacity-50 ring-2 ring-emerald-400/40"
                title="Send Executive PDF Document directly to recipient WhatsApp"
              >
                <span>📄⚡</span> {apiSending ? "Sending…" : "Send PDF (Bot)"}
              </button>
              <button
                onClick={() => {
                  setScheduleNotice(null);
                  setIsScheduleModalOpen(true);
                  fetchScheduleInfo();
                }}
                className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-amber-500 via-orange-500 to-amber-600 hover:from-amber-400 hover:to-orange-500 text-white text-xs font-black transition flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer ring-2 ring-amber-300/60"
                title="Configure and manage Category-Wise Auto-PDF Sharing (e.g. Daily Yogurt PO Details)"
              >
                <span>⏰⚡</span> Auto - PDF Share {selectedCategory === "Yogurt" || reportType === "city_yogurt_po" ? "(Yogurt)" : selectedCategory !== "All" ? `(${selectedCategory})` : ""}
              </button>
              <button
                onClick={handleCopyPoster}
                className="px-2.5 py-1.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 text-xs font-bold transition flex items-center gap-1 cursor-pointer border border-cyan-400/40"
                title="Copy high-resolution Poster Image directly to Clipboard (Ctrl+V into WhatsApp)"
              >
                <span>🖼️</span> Copy Poster
              </button>
              <button
                onClick={() => posterDataUrl && downloadPosterImage(posterDataUrl, `MilkyMist_${reportType}_${selectedDate || "latest"}.png`)}
                className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition flex items-center gap-1 cursor-pointer border border-white/20"
                title="Download high-resolution graphic PNG"
              >
                <span>📥</span> PNG
              </button>
              <button
                onClick={() => handleCopy(formattedReport.rawText)}
                className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition flex items-center gap-1 cursor-pointer border border-white/20"
                title="Copy formatted text"
              >
                📋 Copy Text
              </button>
              <button
                onClick={() => sendPosterViaBot(activeContact)}
                disabled={apiSending}
                className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white text-xs font-black transition flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer disabled:opacity-50 ring-2 ring-cyan-400/40"
                title="Send Infographic Poster PNG directly to recipient WhatsApp"
              >
                <span>🖼️⚡</span> {apiSending ? "Sending…" : "Send Poster (Bot)"}
              </button>
              <button
                onClick={() => sendViaCloudApi(activeContact, formattedReport.rawText)}
                disabled={apiSending}
                className="px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold transition flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer disabled:opacity-50"
                title="Send text report in background via Linked WhatsApp device"
              >
                <span>⚡</span> Send Text (Bot)
              </button>
              <button
                onClick={() => openWhatsAppDirect(activeContact, formattedReport.rawText)}
                className="px-3.5 py-1.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-extrabold transition flex items-center gap-1.5 shadow-md active:scale-95 cursor-pointer"
                title="Open directly in WhatsApp Web"
              >
                <span>📱</span> Open Web
              </button>
            </div>
          </div>

          {/* Copy Toast Feedback */}
          {copyFeedback && (
            <div
              role="status"
              className={
                copyFeedback.startsWith("⚠️")
                  ? "bg-rose-600 text-white font-bold text-xs text-center py-2 px-3 shadow-md"
                  : "bg-emerald-500 text-slate-950 font-black text-xs text-center py-1.5 animate-bounce shadow-md"
              }
            >
              {copyFeedback}
            </div>
          )}

          {/* Chat Body Wallpaper & Message Bubble / Poster / PDF Tables Preview */}
          <div
            className="flex-1 p-4 overflow-y-auto relative bg-[#e5ddd5] dark:bg-[#0b141a]"
            style={{
              backgroundImage:
                "radial-gradient(#128c7e22 1px, transparent 1px), radial-gradient(#128c7e11 1px, transparent 1px)",
              backgroundSize: "20px 20px",
            }}
          >
            {/* WhatsApp Date/System Banner */}
            <div className="flex justify-center mb-3">
              <span className="px-3 py-1 rounded-lg bg-white/80 dark:bg-slate-900/90 text-slate-600 dark:text-slate-400 text-[11px] font-bold shadow-sm border border-slate-200 dark:border-slate-800">
                {new Date().toLocaleDateString("en-IN", {
                  weekday: "short",
                  year: "numeric",
                  month: "short",
                  day: "numeric",
                })}{" "}
                · Automated Trade Intelligence
              </span>
            </div>

            {/* View Mode Switching */}
            {viewMode === "pdf_tables" ? (
              /* PDF Structured Tables Visual Interactive Preview */
              <div className="space-y-4 max-w-[98%] mx-auto pb-4">
                {/* ── EXECUTIVE PDF CONTROL & TABLE PRESET SELECTION PANEL ── */}
                <div className="p-4 rounded-2xl bg-[#001026] border-2 border-emerald-500/40 shadow-[0_10px_35px_rgba(7,94,84,0.25)] text-white space-y-3">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-emerald-500/20 pb-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-mono font-black tracking-wider uppercase">
                          OFFICIAL PDF PREVIEW
                        </span>
                        <span className="text-xs font-mono text-emerald-400 font-bold">
                          STRUCTURED INTELLIGENCE TABLES
                        </span>
                      </div>
                      <h2 className="text-base sm:text-lg font-black tracking-tight text-white flex items-center gap-2">
                        <span>🥛</span> {pdfTablesData?.docTitle || "Trade Performance & Supply Intelligence"}
                      </h2>
                      <div className="text-xs text-slate-300 flex items-center gap-2 flex-wrap">
                        <span>🏢 Channel: <b className="text-white">{(reportConfig.selectedTrade || "Swiggy").toUpperCase()}</b></span>
                        <span>·</span>
                        <span>📍 Scope: <b className="text-white">{pdfTablesData?.targetCity === "All" ? "Pan-India All Depots" : pdfTablesData?.targetCity}</b></span>
                        <span>·</span>
                        <span>🗓️ Date: <b className="text-white">{pdfTablesData?.displayDateStr}</b></span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      <button
                        onClick={handleDownloadPdf}
                        className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-black transition flex items-center gap-1.5 shadow-lg active:scale-95 cursor-pointer ring-2 ring-emerald-400/40"
                        title="Download Official Executive PDF Report Document"
                      >
                        <span>📥</span> Download PDF
                      </button>
                      <button
                        onClick={handleOpenPdfView}
                        className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition flex items-center gap-1.5 cursor-pointer border border-white/20"
                        title="Open PDF Preview in New Tab"
                      >
                        <span>👁️</span> Open PDF
                      </button>
                      <button
                        onClick={() => sendPdfViaBot(activeContact)}
                        disabled={apiSending}
                        className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-500 hover:to-indigo-500 text-white text-xs font-black transition flex items-center gap-1.5 shadow-lg active:scale-95 cursor-pointer disabled:opacity-50"
                        title="Send PDF Document directly to recipient via Linked WhatsApp device"
                      >
                        <span>📄⚡</span> {apiSending ? "Sending…" : "Send PDF (Bot)"}
                      </button>
                    </div>
                  </div>

                  {/* Preset Selector & Table Toggle Filters */}
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-slate-900/80 p-2.5 rounded-xl border border-emerald-500/20 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-slate-300">Format Presets:</span>
                      <button
                        type="button"
                        onClick={() => {
                          setPdfPreset("all_tables");
                          setIncludeCategoryTable(true);
                          setIncludeYoghurtGreekSkyrTable(true);
                          setIncludePoOverviewTable(true);
                          setIncludeSkuDetailTable(true);
                        }}
                        className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${
                          pdfPreset === "all_tables"
                            ? "bg-emerald-500 text-slate-950 font-black shadow-xs"
                            : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                        }`}
                      >
                        All 4 Tables
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPdfPreset("category_and_yoghurt");
                          setIncludeCategoryTable(true);
                          setIncludeYoghurtGreekSkyrTable(true);
                          setIncludePoOverviewTable(false);
                          setIncludeSkuDetailTable(false);
                        }}
                        className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${
                          pdfPreset === "category_and_yoghurt"
                            ? "bg-emerald-500 text-slate-950 font-black shadow-xs"
                            : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                        }`}
                      >
                        Category & Greek/Skyr
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPdfPreset("yoghurt_focus");
                          setIncludeCategoryTable(false);
                          setIncludeYoghurtGreekSkyrTable(true);
                          setIncludePoOverviewTable(false);
                          setIncludeSkuDetailTable(false);
                        }}
                        className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${
                          pdfPreset === "yoghurt_focus"
                            ? "bg-emerald-500 text-slate-950 font-black shadow-xs"
                            : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                        }`}
                      >
                        Greek & Skyr Focus
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReportType("city_yogurt_po");
                          setSelectedCategory("Yogurt");
                          setPdfPreset("yoghurt_focus");
                          setIncludeCategoryTable(false);
                          setIncludeYoghurtGreekSkyrTable(true);
                          setIncludePoOverviewTable(false);
                          setIncludeSkuDetailTable(false);
                        }}
                        className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${
                          reportType === "city_yogurt_po" && (selectedCategory === "Yogurt" || selectedCategory === "All")
                            ? "bg-gradient-to-r from-amber-500 to-orange-500 text-slate-950 font-black shadow-xs ring-1 ring-amber-300"
                            : "bg-amber-950/40 text-amber-300 border border-amber-600/40 hover:bg-amber-900/50"
                        }`}
                      >
                        🥣 Yogurt Cross-Channel PO (Auto-PDF)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPdfPreset("po_dispatch");
                          setIncludeCategoryTable(false);
                          setIncludeYoghurtGreekSkyrTable(false);
                          setIncludePoOverviewTable(true);
                          setIncludeSkuDetailTable(true);
                        }}
                        className={`px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer ${
                          pdfPreset === "po_dispatch"
                            ? "bg-emerald-500 text-slate-950 font-black shadow-xs"
                            : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                        }`}
                      >
                        PO Dispatch Overview
                      </button>
                    </div>

                    <div className="flex items-center gap-3 flex-wrap text-slate-300 text-[11px] font-medium border-t md:border-t-0 pt-2 md:pt-0 border-slate-800">
                      <label className="flex items-center gap-1.5 cursor-pointer hover:text-emerald-300">
                        <input
                          type="checkbox"
                          checked={includeCategoryTable}
                          onChange={(e) => setIncludeCategoryTable(e.target.checked)}
                          className="rounded text-emerald-600 focus:ring-emerald-500"
                        />
                        <span>1. Category PO Summary</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer hover:text-emerald-300">
                        <input
                          type="checkbox"
                          checked={includeYoghurtGreekSkyrTable}
                          onChange={(e) => setIncludeYoghurtGreekSkyrTable(e.target.checked)}
                          className="rounded text-emerald-600 focus:ring-emerald-500"
                        />
                        <span>2. Greek, Skyr & Yoghurt</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer hover:text-emerald-300">
                        <input
                          type="checkbox"
                          checked={includePoOverviewTable}
                          onChange={(e) => setIncludePoOverviewTable(e.target.checked)}
                          className="rounded text-emerald-600 focus:ring-emerald-500"
                        />
                        <span>3. PO Overview</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer hover:text-emerald-300">
                        <input
                          type="checkbox"
                          checked={includeSkuDetailTable}
                          onChange={(e) => setIncludeSkuDetailTable(e.target.checked)}
                          className="rounded text-emerald-600 focus:ring-emerald-500"
                        />
                        <span>4. PO SKU Details</span>
                      </label>
                    </div>
                  </div>

                  {/* 4 Summary Metric Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                    <div className="p-2.5 rounded-xl bg-[#031d36]/90 border border-emerald-500/30">
                      <div className="text-[10px] uppercase font-bold tracking-wider text-emerald-300">
                        Total Orders Count
                      </div>
                      <div className="text-lg font-black text-white mt-0.5">
                        {pdfTablesData?.totalOrdersCount || 0} <span className="text-xs font-semibold text-emerald-400">POs</span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-[#031d36]/90 border border-emerald-500/30">
                      <div className="text-[10px] uppercase font-bold tracking-wider text-emerald-300">
                        Total Order Value
                      </div>
                      <div className="text-lg font-black text-emerald-400 mt-0.5">
                        ₹{(pdfTablesData?.totalOrderValueLakhs || 0).toFixed(2)} <span className="text-xs font-semibold text-emerald-300">Lakhs</span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-[#031d36]/90 border border-emerald-500/30">
                      <div className="text-[10px] uppercase font-bold tracking-wider text-emerald-300">
                        Total Volume Units
                      </div>
                      <div className="text-lg font-black text-white mt-0.5">
                        {Math.round(pdfTablesData?.totalVolumeUnits || 0).toLocaleString("en-IN")} <span className="text-xs font-semibold text-emerald-300">Units</span>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-xl bg-[#031d36]/90 border border-indigo-500/30">
                      <div className="text-[10px] uppercase font-bold tracking-wider text-indigo-300">
                        {pdfTablesData?.auxMetricLabel || "Channel / Scope"}
                      </div>
                      <div className="text-sm font-black text-white mt-1 truncate">
                        {pdfTablesData?.auxMetricValue || `${reportConfig.selectedTrade || "Swiggy"} · Pan-India`}
                      </div>
                    </div>
                  </div>
                </div>

                {/* ── SPECIAL SECTION: GREEK YOGURT & SKYR CROSS-CHANNEL PO DETAILS (SWIGGY VS ZEPTO) ── */}
                {/* ── FILL-RATE HEATMAP (SKU / City / Region / Day × channel, this month vs last) ── */}
                <div id="fill-rate-heatmap" className="scroll-mt-24 rounded-2xl border-2 border-indigo-500/40 bg-white dark:bg-[#071727] shadow-xl overflow-hidden">
                  <button
                    onClick={() => setFrOpen((o) => !o)}
                    className="w-full p-4 bg-gradient-to-r from-indigo-700 via-blue-700 to-indigo-800 text-white flex items-center justify-between gap-3 cursor-pointer"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl bg-white/20 border border-white/30 flex items-center justify-center text-xl">📊</div>
                      <div className="text-left">
                        <div className="font-black text-sm sm:text-base flex items-center gap-2 flex-wrap">
                          <span>Fill-Rate Heatmap</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/20 border border-white/30">this month vs last</span>
                        </div>
                        <div className="text-[11px] text-indigo-100 font-medium mt-0.5">
                          SKU · City · Region · Day × channel — change in fill rate (GRN ÷ PO), in points
                        </div>
                      </div>
                    </div>
                    <span className="text-xs font-black shrink-0">{frOpen ? "▲ Hide" : "▼ Open"}</span>
                  </button>

                  {frOpen && (
                    <div className="p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1 flex-wrap">
                          {([["region", "Region"], ["city", "City"], ["sku", "SKU"], ["day", "Day"]] as [FrBreakdown, string][]).map(([v, lbl]) => (
                            <button
                              key={v}
                              onClick={() => setFrBreakdown(v)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-black transition cursor-pointer ${
                                frBreakdown === v
                                  ? "bg-indigo-600 text-white shadow-xs ring-1 ring-indigo-300"
                                  : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] font-black text-slate-400 uppercase mr-0.5">Cols:</span>
                          {([["category", "Category"], ["channel", "Channel"]] as [FrColDim, string][]).map(([v, lbl]) => (
                            <button
                              key={v}
                              onClick={() => setFrColDim(v)}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                                frColDim === v
                                  ? "bg-blue-600 text-white shadow-xs"
                                  : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-1">
                          {([["qty", "By Qty"], ["value", "By Value"]] as [FrBasis, string][]).map(([v, lbl]) => (
                            <button
                              key={v}
                              onClick={() => setFrBasis(v)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                                frBasis === v
                                  ? "bg-emerald-600 text-white shadow-xs"
                                  : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] font-black text-slate-400 uppercase mr-0.5">Channels:</span>
                          {([["sz", "Swiggy + Zepto"], ["all", "All"]] as ["sz" | "all", string][]).map(([v, lbl]) => (
                            <button
                              key={v}
                              onClick={() => setFrChannelScope(v)}
                              className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                                frChannelScope === v
                                  ? "bg-fuchsia-600 text-white shadow-xs"
                                  : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"
                              }`}
                            >
                              {lbl}
                            </button>
                          ))}
                        </div>
                      </div>

                      {!frMatrix ? (
                        <div className="p-6 text-center text-slate-500 dark:text-slate-400 text-xs font-medium">
                          No fill-rate data for this selection. Try another date, channel, or category.
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                            <span className="text-slate-500 dark:text-slate-400">
                              <b className="text-slate-700 dark:text-slate-200">{frMatrix.periods.curLabel}</b> vs{" "}
                              <b className="text-slate-700 dark:text-slate-200">{frMatrix.periods.lastLabel}</b> ·{" "}
                              {frBasis === "qty" ? "GRN qty ÷ PO qty" : "GRN ₹ ÷ PO ₹"} · {frMatrix.scopeLabel}
                            </span>
                            <span className="font-bold text-amber-600 dark:text-amber-400">
                              {frMatrix.summary.rowsBelow} of {frMatrix.rows.length} below last month
                            </span>
                          </div>

                          <div className="overflow-auto max-h-[460px] rounded-xl border border-slate-200 dark:border-slate-800">
                            <table className="w-full text-right border-collapse text-[11px]">
                              <thead className="sticky top-0 z-10">
                                <tr className="bg-slate-800 text-white font-black uppercase tracking-wide">
                                  <th className="p-2 text-left sticky left-0 bg-slate-800 z-20 min-w-[110px]">{frBreakdown}</th>
                                  {frMatrix.columns.map((c) => (
                                    <th key={c} className="p-2 min-w-[62px]">{c}</th>
                                  ))}
                                  <th className="p-2 min-w-[70px] bg-slate-900">Overall</th>
                                  <th className="p-2 min-w-[52px] bg-slate-900 text-center" title="Columns below last month / columns with data">Below</th>
                                </tr>
                              </thead>
                              <tbody className="font-mono">
                                {[frMatrix.totalRow, ...frMatrix.rows.slice(0, 60)].map((row, ri) => {
                                  const isTotal = ri === 0;
                                  return (
                                    <tr key={row.label + ri} className={isTotal ? "font-black" : ""}>
                                      <td
                                        className={`p-2 text-left font-sans font-bold sticky left-0 z-10 ${
                                          isTotal ? "bg-indigo-100 dark:bg-indigo-950 text-indigo-900 dark:text-indigo-200" : "bg-white dark:bg-[#071727] text-slate-800 dark:text-slate-200"
                                        }`}
                                      >
                                        {isTotal ? "ALL" : row.label}
                                      </td>
                                      {[...row.cells, row.overall].map((cell, ci) => {
                                        const st = frCellStyle(cell);
                                        const isOverall = ci === row.cells.length;
                                        const isEmpty = cell.state === "empty";
                                        return (
                                          <td
                                            key={ci}
                                            className={`p-2 ${isOverall ? "font-black border-l-2 border-slate-300 dark:border-slate-700" : ""} ${
                                              isEmpty ? "bg-slate-100 dark:bg-slate-800/50" : ""
                                            }`}
                                            style={{
                                              backgroundColor: isEmpty ? undefined : st.fill ? `rgb(${st.fill[0]},${st.fill[1]},${st.fill[2]})` : undefined,
                                              color: `rgb(${st.text[0]},${st.text[1]},${st.text[2]})`,
                                              fontWeight: st.bold ? 800 : undefined,
                                            }}
                                          >
                                            {frCellText(cell)}
                                          </td>
                                        );
                                      })}
                                      <td
                                        className={`p-2 text-center font-sans font-bold border-l-2 border-slate-300 dark:border-slate-700 ${
                                          isTotal ? "bg-indigo-100 dark:bg-indigo-950 text-indigo-900 dark:text-indigo-200" : "text-slate-500 dark:text-slate-400"
                                        }`}
                                      >
                                        {row.belowCount}/{row.activeCount}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>

                          <div className="text-[10px] text-slate-500 dark:text-slate-400 leading-relaxed">
                            Change in fill rate vs last month (points). <span className="font-bold text-blue-600 dark:text-blue-400">Blue = improved</span> ·{" "}
                            <span className="font-bold text-rose-600 dark:text-rose-400">Red = dropped</span> · dark red <b>—</b> = no orders this month · <b>NEW</b> = new this month. Biggest drops first.
                            {frMatrix.rows.length > 60 && <span className="ml-1">Showing worst 60 on screen; the PDF includes the full set.</span>}
                          </div>

                          <div className="flex items-center gap-2 flex-wrap pt-1 border-t border-slate-200 dark:border-slate-800">
                            <button
                              onClick={downloadFrPdf}
                              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-black cursor-pointer flex items-center gap-1.5"
                            >
                              <span>📄</span> Download PDF
                            </button>
                            {activeContact && (
                              <button
                                onClick={() => sendFrPdf(activeContact)}
                                disabled={apiSending}
                                className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-700 hover:opacity-90 text-white text-xs font-black cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                              >
                                <span>⚡</span> Send to {activeContact.name}
                              </button>
                            )}
                            <button
                              onClick={broadcastFrPdf}
                              disabled={apiSending}
                              className="px-4 py-2 rounded-xl bg-gradient-to-r from-fuchsia-600 to-purple-700 hover:opacity-90 text-white text-xs font-black cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                            >
                              <span>📢</span> Broadcast ({selectedForBroadcast.length || contacts.length})
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>

                {pdfTablesData?.yogurtMatrix && pdfTablesData?.matrixMode && (
                  <div className="rounded-2xl overflow-hidden border-2 border-amber-500/60 bg-white dark:bg-[#071727] shadow-2xl">
                    <div className="p-4 bg-gradient-to-r from-amber-600 via-orange-600 to-amber-700 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-white/20 border border-white/30 flex items-center justify-center text-white text-xl shadow-inner">
                          🥣
                        </div>
                        <div>
                          <div className="text-sm sm:text-base font-black flex items-center gap-2 flex-wrap">
                            <span>{pdfTablesData.yogurtMatrix.categoryLabel} Cross-Channel PO Details</span>
                            {pdfTablesData.yogurtMatrix.isSingleSku && (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-400/30 text-white border border-white/30">
                                Single SKU
                              </span>
                            )}
                            <span className="px-2.5 py-0.5 rounded-full text-[10.5px] font-black bg-amber-300 text-amber-950 uppercase tracking-wide">
                              {pdfTablesData.yogurtMatrix.displayDateStr || selectedDate || "28-10-2026"}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/20 text-white border border-white/30">
                              Swiggy vs Zepto
                            </span>
                          </div>
                          <div className="text-xs text-amber-100 font-medium mt-0.5">
                            Cross-channel PO quantities, box counts & value distribution ({pdfTablesData.yogurtMatrix.cityName || "Pan-India"})
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap shrink-0">
                        <div className="px-3 py-1.5 rounded-xl bg-black/30 border border-white/20 text-right">
                          <div className="text-[9px] uppercase tracking-wider text-amber-200 font-bold">Total Qty</div>
                          <div className="text-xs sm:text-sm font-mono font-black text-white">
                            {pdfTablesData.yogurtMatrix.grandTotalQty.toLocaleString()} Units
                          </div>
                        </div>
                        <div className="px-3 py-1.5 rounded-xl bg-black/30 border border-white/20 text-right">
                          <div className="text-[9px] uppercase tracking-wider text-amber-200 font-bold">Total Boxes</div>
                          <div className="text-xs sm:text-sm font-mono font-black text-amber-300">
                            {pdfTablesData.yogurtMatrix.grandTotalBoxes} Boxes
                          </div>
                        </div>
                        <div className="px-3 py-1.5 rounded-xl bg-black/30 border border-white/20 text-right">
                          <div className="text-[9px] uppercase tracking-wider text-amber-200 font-bold">Total Value</div>
                          <div className="text-xs sm:text-sm font-mono font-black text-emerald-300">
                            ₹{pdfTablesData.yogurtMatrix.grandTotalVal.toFixed(2)} L
                          </div>
                        </div>
                        <button
                          onClick={() => {
                            setScheduleNotice(null);
                            setIsScheduleModalOpen(true);
                            fetchScheduleInfo();
                          }}
                          className="px-3 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-amber-950 text-xs font-black transition flex items-center gap-1.5 shadow-md cursor-pointer active:scale-95"
                          title="Schedule daily automatic sharing of this Yogurt PO Details PDF"
                        >
                          <span>⏰⚡</span> Auto - PDF Share
                        </button>
                      </div>
                    </div>

                    {/* Table replicating the user's reference spreadsheet */}
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-amber-50 dark:bg-[#0c2438] text-amber-950 dark:text-amber-200 border-b-2 border-amber-300 dark:border-amber-600/40 font-mono text-[11px] font-black tracking-wider uppercase">
                            <th className="p-3 w-12 text-center">#</th>
                            <th className="p-3 min-w-[240px]">Product</th>
                            <th className="p-3 text-right min-w-[110px] bg-orange-100/60 dark:bg-orange-950/30 text-orange-800 dark:text-orange-300">
                              Swiggy
                            </th>
                            <th className="p-3 text-right min-w-[110px] bg-purple-100/60 dark:bg-purple-950/30 text-purple-800 dark:text-purple-300">
                              Zepto
                            </th>
                            <th className="p-3 text-right min-w-[110px]">Total Qty</th>
                            <th className="p-3 text-right min-w-[90px]">Boxes</th>
                            <th className="p-3 text-right min-w-[110px]">Value (₹ L)</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200 font-sans">
                          {pdfTablesData.yogurtMatrix.rows.length === 0 && (
                            <tr>
                              <td colSpan={7} className="p-6 text-center text-slate-500 dark:text-slate-400 text-xs font-medium">
                                No POs found for {pdfTablesData.yogurtMatrix.categoryLabel} on{" "}
                                {pdfTablesData.yogurtMatrix.displayDateStr || selectedDate}. Try another date, category, or SKU.
                              </td>
                            </tr>
                          )}
                          {pdfTablesData.yogurtMatrix.rows.map((row, idx) => (
                            <tr
                              key={row.product}
                              className={`transition hover:bg-amber-50/70 dark:hover:bg-amber-950/25 ${
                                idx % 2 === 0 ? "bg-white dark:bg-[#071727]" : "bg-slate-50/60 dark:bg-[#0a1e33]"
                              }`}
                            >
                              <td className="p-3 text-center font-mono font-bold text-slate-400">
                                {idx + 1}
                              </td>
                              <td className="p-3 font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                                <span className="w-2 h-2 rounded-full bg-amber-500 inline-block"></span>
                                <span>{row.product}</span>
                              </td>
                              <td className="p-3 text-right font-mono font-bold bg-orange-50/40 dark:bg-orange-950/15 text-orange-600 dark:text-orange-400 text-xs sm:text-sm">
                                {row.swiggyQty > 0 ? row.swiggyQty.toLocaleString() : "—"}
                              </td>
                              <td className="p-3 text-right font-mono font-bold bg-purple-50/40 dark:bg-purple-950/15 text-purple-600 dark:text-purple-400 text-xs sm:text-sm">
                                {row.zeptoQty > 0 ? row.zeptoQty.toLocaleString() : "—"}
                              </td>
                              <td className="p-3 text-right font-mono font-black text-slate-900 dark:text-white text-xs sm:text-sm">
                                {row.totalQty > 0 ? row.totalQty.toLocaleString() : "—"}
                              </td>
                              <td className="p-3 text-right font-mono font-extrabold text-amber-600 dark:text-amber-400">
                                {row.totalBoxes > 0 ? row.totalBoxes : "—"}
                              </td>
                              <td className="p-3 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                {row.totalVal > 0 ? `₹${row.totalVal.toFixed(2)} L` : "—"}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="bg-gradient-to-r from-amber-100 via-orange-100 to-amber-200 dark:from-[#112940] dark:via-[#163654] dark:to-[#112940] border-t-2 border-amber-500 font-black text-xs text-slate-950 dark:text-white">
                            <td colSpan={2} className="p-3 uppercase tracking-wider font-black">
                              TOTAL {pdfTablesData.yogurtMatrix.categoryLabel.toUpperCase()} PO DISPATCH
                            </td>
                            <td className="p-3 text-right font-mono font-black text-orange-700 dark:text-orange-300 text-xs sm:text-sm">
                              {pdfTablesData.yogurtMatrix.totalSwiggyQty.toLocaleString()}
                            </td>
                            <td className="p-3 text-right font-mono font-black text-purple-700 dark:text-purple-300 text-xs sm:text-sm">
                              {pdfTablesData.yogurtMatrix.totalZeptoQty.toLocaleString()}
                            </td>
                            <td className="p-3 text-right font-mono font-black text-sm sm:text-base text-slate-900 dark:text-white">
                              {pdfTablesData.yogurtMatrix.grandTotalQty.toLocaleString()}
                            </td>
                            <td className="p-3 text-right font-mono font-black text-amber-700 dark:text-amber-300 text-xs sm:text-sm">
                              {pdfTablesData.yogurtMatrix.grandTotalBoxes}
                            </td>
                            <td className="p-3 text-right font-mono font-black text-emerald-700 dark:text-emerald-300 text-sm sm:text-base">
                              ₹{pdfTablesData.yogurtMatrix.grandTotalVal.toFixed(2)} L
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>

                    {/* ── SECTION 2: CITY / DEPOT-WISE YOGURT PROCUREMENT DISTRIBUTION TABLE ── */}
                    {pdfTablesData.yogurtMatrix.cityBreakdown && pdfTablesData.yogurtMatrix.cityBreakdown.length > 0 && (
                      <div className="border-t-2 border-indigo-600/40 bg-slate-50/50 dark:bg-[#061422]">
                        <div className="p-3.5 bg-[#1e1b4b] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-xl bg-white/20 border border-white/30 flex items-center justify-center text-white text-base">
                              📍
                            </div>
                            <div>
                              <div className="text-xs sm:text-sm font-black flex items-center gap-2 flex-wrap">
                                <span>2. CITY / DEPOT-WISE {pdfTablesData.yogurtMatrix.categoryLabel.toUpperCase()} PROCUREMENT DISTRIBUTION</span>
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white/20 text-indigo-200 border border-white/20">
                                  {pdfTablesData.yogurtMatrix.cityBreakdown.length} Depots
                                </span>
                              </div>
                              <div className="text-[11px] text-indigo-200/90 font-medium mt-0.5">
                                Cross-channel demand, fulfillment volume & revenue share by city depot
                              </div>
                            </div>
                          </div>
                        </div>

                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-[#1e1b4b] text-white font-mono text-[11px] font-black tracking-wider uppercase border-b border-indigo-900">
                                <th className="p-2.5 w-12 text-center">#</th>
                                <th className="p-2.5 min-w-[160px]">City Depot Location</th>
                                <th className="p-2.5 text-right min-w-[130px] text-orange-200">Swiggy Demand (Units)</th>
                                <th className="p-2.5 text-right min-w-[130px] text-purple-200">Zepto Demand (Units)</th>
                                <th className="p-2.5 text-right min-w-[140px] text-emerald-200 font-black">Total (Units)</th>
                                <th className="p-2.5 text-right min-w-[120px]">Order Value (Rs. L)</th>
                                <th className="p-2.5 text-right min-w-[90px]">Share %</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200 font-sans">
                              {pdfTablesData.yogurtMatrix.cityBreakdown.map((c: any, idx: number) => {
                                const sharePct =
                                  pdfTablesData.yogurtMatrix!.grandTotalQty > 0
                                    ? ((c.totalQty / pdfTablesData.yogurtMatrix!.grandTotalQty) * 100).toFixed(1)
                                    : "0.0";
                                return (
                                  <tr
                                    key={c.city}
                                    className={`transition hover:bg-indigo-50/70 dark:hover:bg-indigo-950/25 ${
                                      idx % 2 === 0 ? "bg-white dark:bg-[#071727]" : "bg-slate-50/60 dark:bg-[#0a1e33]"
                                    }`}
                                  >
                                    <td className="p-2.5 text-center font-mono font-bold text-slate-400">
                                      {idx + 1}
                                    </td>
                                    <td className="p-2.5 font-extrabold text-slate-900 dark:text-white">
                                      {c.city}
                                    </td>
                                    <td className="p-2.5 text-right font-mono font-bold text-orange-600 dark:text-orange-400 text-xs sm:text-sm">
                                      {c.swiggyQty > 0 ? c.swiggyQty.toLocaleString() : "0"}
                                    </td>
                                    <td className="p-2.5 text-right font-mono font-bold text-purple-600 dark:text-purple-400 text-xs sm:text-sm">
                                      {c.zeptoQty > 0 ? c.zeptoQty.toLocaleString() : "0"}
                                    </td>
                                    <td className="p-2.5 text-right font-mono font-black text-slate-900 dark:text-white text-xs sm:text-sm">
                                      {c.totalQty.toLocaleString()}
                                    </td>
                                    <td className="p-2.5 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                      {c.totalVal > 0 ? `Rs. ${c.totalVal.toFixed(2)}L` : "—"}
                                    </td>
                                    <td className="p-2.5 text-right font-mono font-bold text-slate-600 dark:text-slate-400">
                                      {sharePct}%
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                            <tfoot>
                              <tr className="bg-[#1e1b4b] text-white font-black text-xs border-t-2 border-indigo-400">
                                <td className="p-2.5 text-center"></td>
                                <td className="p-2.5 uppercase tracking-wider font-black">
                                  TOTAL DEPOT FULFILLMENT:
                                </td>
                                <td className="p-2.5 text-right font-mono font-black text-orange-300 text-xs sm:text-sm">
                                  {pdfTablesData.yogurtMatrix.totalSwiggyQty.toLocaleString()}
                                </td>
                                <td className="p-2.5 text-right font-mono font-black text-purple-300 text-xs sm:text-sm">
                                  {pdfTablesData.yogurtMatrix.totalZeptoQty.toLocaleString()}
                                </td>
                                <td className="p-2.5 text-right font-mono font-black text-amber-300 text-xs sm:text-sm">
                                  {pdfTablesData.yogurtMatrix.grandTotalQty.toLocaleString()}
                                </td>
                                <td className="p-2.5 text-right font-mono font-black text-emerald-300 text-xs sm:text-sm">
                                  Rs. {pdfTablesData.yogurtMatrix.grandTotalVal.toFixed(2)}L
                                </td>
                                <td className="p-2.5 text-right font-mono font-black text-white">
                                  100.0%
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* ── TABLE 1: CATEGORY-WISE PO BREAKDOWN & LOCATION SUMMARY TABLE ── */}
                {includeCategoryTable && (
                  <div className="rounded-2xl overflow-hidden border-2 border-emerald-600/40 bg-white dark:bg-[#001428] shadow-xl">
                    <div className="p-3.5 bg-gradient-to-r from-[#075E54] to-emerald-800 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-xl bg-white/20 border border-white/30 flex items-center justify-center text-white text-base">
                          📊
                        </div>
                        <div>
                          <div className="text-xs sm:text-sm font-black flex items-center gap-2">
                            <span>TABLE 1: Category-Wise PO Breakdown & Location Summary</span>
                            <span className="px-2 py-0.2 rounded-full text-[9.5px] font-black bg-emerald-400 text-slate-950">
                              {pdfTablesData?.categorySummaryItems.length || 0} CATEGORIES
                            </span>
                          </div>
                          <div className="text-[11px] text-emerald-100/90 font-medium">
                            Category wise count with PO number, qty, location and amount (₹ Lakhs)
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="text-xs font-mono font-extrabold text-emerald-200">
                          Total Cat Value: ₹{(pdfTablesData?.totalOrderValueLakhs || 0).toFixed(2)} Lakhs
                        </span>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-100 dark:bg-[#062038] text-slate-700 dark:text-emerald-300 border-b border-slate-200 dark:border-emerald-500/30 text-[11px] font-extrabold tracking-wider uppercase font-mono">
                            <th className="p-3 w-10 text-center">#</th>
                            <th className="p-3 min-w-[140px]">Product Category</th>
                            <th className="p-3 min-w-[200px]">PO Count & Numbers</th>
                            <th className="p-3 min-w-[180px]">Locations / Depots</th>
                            <th className="p-3 text-right min-w-[110px]">Total Qty (Units)</th>
                            <th className="p-3 text-right min-w-[120px]">Total Value (₹ Lakhs)</th>
                            <th className="p-3 text-right min-w-[90px]">Share %</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200 font-sans">
                          {pdfTablesData?.categorySummaryItems && pdfTablesData.categorySummaryItems.length > 0 ? (
                            pdfTablesData.categorySummaryItems.map((cat: any, idx: number) => (
                              <tr
                                key={cat.category}
                                className={`transition hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30 ${
                                  idx % 2 === 0 ? "bg-white dark:bg-[#001428]" : "bg-slate-50/50 dark:bg-[#001a33]"
                                }`}
                              >
                                <td className="p-3 text-center font-mono font-bold text-slate-400 dark:text-slate-500">
                                  {idx + 1}
                                </td>
                                <td className="p-3 font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                                  <span className="text-emerald-600 dark:text-emerald-400">📦</span>
                                  <span>{cat.category}</span>
                                </td>
                                <td className="p-3">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="px-1.5 py-0.5 rounded text-[10px] font-black bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 font-mono">
                                      {cat.poCount} PO{cat.poCount > 1 ? "s" : ""}
                                    </span>
                                    <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                                      {cat.poNumbers.slice(0, 3).join(", ")}
                                      {cat.poNumbers.length > 3 ? ` +${cat.poNumbers.length - 3} more` : ""}
                                    </div>
                                  </div>
                                </td>
                                <td className="p-3">
                                  <div className="flex items-center gap-1 flex-wrap">
                                    {cat.cities.map((d: string) => (
                                      <span
                                        key={d}
                                        className="px-1.5 py-0.2 rounded text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
                                      >
                                        {d}
                                      </span>
                                    ))}
                                  </div>
                                </td>
                                <td className="p-3 text-right font-mono font-bold text-slate-900 dark:text-slate-100">
                                  {cat.qty.toLocaleString()}
                                </td>
                                <td className="p-3 text-right font-mono font-black text-emerald-600 dark:text-emerald-400">
                                  ₹{cat.val.toFixed(2)}
                                </td>
                                <td className="p-3 text-right font-mono text-[11px] font-bold text-slate-600 dark:text-slate-400">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <span>{cat.sharePct.toFixed(1)}%</span>
                                    <div className="w-10 bg-slate-200 dark:bg-slate-700 rounded-full h-1.5 overflow-hidden">
                                      <div
                                        className="bg-emerald-500 h-1.5 rounded-full"
                                        style={{ width: `${Math.min(100, cat.sharePct)}%` }}
                                      />
                                    </div>
                                  </div>
                                </td>
                              </tr>
                            ))
                          ) : (
                            <tr>
                              <td colSpan={7} className="p-8 text-center text-slate-400">
                                No Category Data available for current filter criteria.
                              </td>
                            </tr>
                          )}
                        </tbody>
                        {pdfTablesData?.categorySummaryItems && pdfTablesData.categorySummaryItems.length > 0 && (
                          <tfoot>
                            <tr className="bg-emerald-100/70 dark:bg-[#07304d] border-t-2 border-emerald-500 text-slate-900 dark:text-white font-extrabold text-xs">
                              <td colSpan={2} className="p-3 text-left font-black uppercase tracking-wide">
                                TOTAL CATEGORY SUMMARY
                              </td>
                              <td className="p-3 font-mono">
                                <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-black">
                                  {pdfTablesData.totalOrdersCount} Total POs
                                </span>
                              </td>
                              <td className="p-3 text-slate-600 dark:text-slate-300 text-[11px]">
                                All Active Depots Included
                              </td>
                              <td className="p-3 text-right font-mono font-black">
                                {Math.round(pdfTablesData.totalVolumeUnits).toLocaleString()}
                              </td>
                              <td className="p-3 text-right font-mono font-black text-emerald-700 dark:text-emerald-300 text-sm">
                                ₹{pdfTablesData.totalOrderValueLakhs.toFixed(2)} L
                              </td>
                              <td className="p-3 text-right font-mono font-black">
                                100.0%
                              </td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  </div>
                )}

                {/* ── TABLE 2: CITY-WISE GREEK YOGHURT, SKYR & YOGHURT SUMMARY TABLE ── */}
                {includeYoghurtGreekSkyrTable && (
                  <div className="rounded-2xl overflow-hidden border-2 border-indigo-500/40 bg-white dark:bg-[#001026] shadow-xl">
                    <div className="p-3.5 bg-gradient-to-r from-indigo-950 via-slate-900 to-indigo-950 text-white flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-xl bg-indigo-500/20 border border-indigo-400/40 flex items-center justify-center text-indigo-300 text-base">
                          🥣
                        </div>
                        <div>
                          <div className="text-xs sm:text-sm font-black flex items-center gap-2">
                            <span>TABLE 2: City-Wise Greek Yoghurt, Skyr & Yoghurt Summary</span>
                            <span className="px-2 py-0.2 rounded-full text-[9.5px] font-black bg-indigo-400 text-slate-950">
                              {pdfTablesData?.yoghurtCitySummaryItems.length || 0} CITY HUBS
                            </span>
                          </div>
                          <div className="text-[11px] text-indigo-200/90 font-medium">
                            Consolidated city-wise fulfillment breakdown for Greek Yogurt, Skyr High Protein & Fruit Yoghurts
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <span className="text-xs font-mono font-extrabold text-indigo-300">
                          Total Yoghurt Value: ₹{(pdfTablesData?.yoghurtTotalVal || 0).toFixed(2)} Lakhs
                        </span>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-100 dark:bg-[#061830] text-slate-700 dark:text-indigo-300 border-b border-slate-200 dark:border-indigo-500/30 text-[10.5px] font-extrabold tracking-wider uppercase font-mono">
                            <th className="p-2.5 w-10 text-center">#</th>
                            <th className="p-2.5 min-w-[130px]">City / Depot Hub</th>
                            <th className="p-2.5 text-right min-w-[100px]">Greek Qty</th>
                            <th className="p-2.5 text-right min-w-[100px]">Greek (₹ L)</th>
                            <th className="p-2.5 text-right min-w-[100px]">Skyr Qty</th>
                            <th className="p-2.5 text-right min-w-[100px]">Skyr (₹ L)</th>
                            <th className="p-2.5 text-right min-w-[100px]">Fruit & Flav (₹ L)</th>
                            <th className="p-2.5 text-right min-w-[100px]">Total Units</th>
                            <th className="p-2.5 text-right min-w-[110px]">Total Val (₹ L)</th>
                            <th className="p-2.5 text-center min-w-[80px]">Share %</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200 font-sans">
                          {pdfTablesData?.yoghurtCitySummaryItems && pdfTablesData.yoghurtCitySummaryItems.length > 0 ? (
                            pdfTablesData.yoghurtCitySummaryItems.map((cItem: any, idx: number) => (
                              <tr
                                key={cItem.city}
                                className={`transition hover:bg-indigo-50/50 dark:hover:bg-indigo-950/30 ${
                                  idx % 2 === 0 ? "bg-white dark:bg-[#001026]" : "bg-slate-50/50 dark:bg-[#001733]"
                                }`}
                              >
                                <td className="p-2.5 text-center font-mono font-bold text-slate-400 dark:text-slate-500">
                                  {idx + 1}
                                </td>
                                <td className="p-2.5 font-extrabold text-slate-900 dark:text-white flex items-center gap-1.5">
                                  <span className="w-2 h-2 rounded-full bg-indigo-500 inline-block"></span>
                                  <span>{cItem.city}</span>
                                </td>
                                <td className="p-2.5 text-right font-mono text-slate-800 dark:text-slate-200">
                                  {cItem.greekQty > 0 ? Math.round(cItem.greekQty).toLocaleString("en-IN") : "—"}
                                </td>
                                <td className="p-2.5 text-right font-mono font-bold text-indigo-600 dark:text-indigo-400">
                                  {cItem.greekVal > 0 ? `₹${cItem.greekVal.toFixed(2)}` : "—"}
                                </td>
                                <td className="p-2.5 text-right font-mono text-slate-800 dark:text-slate-200">
                                  {cItem.skyrQty > 0 ? Math.round(cItem.skyrQty).toLocaleString("en-IN") : "—"}
                                </td>
                                <td className="p-2.5 text-right font-mono font-bold text-cyan-600 dark:text-cyan-400">
                                  {cItem.skyrVal > 0 ? `₹${cItem.skyrVal.toFixed(2)}` : "—"}
                                </td>
                                <td className="p-2.5 text-right font-mono text-slate-600 dark:text-slate-400">
                                  {cItem.fruitVal + cItem.specialtyVal > 0 ? `₹${(cItem.fruitVal + cItem.specialtyVal).toFixed(2)}` : "—"}
                                </td>
                                <td className="p-2.5 text-right font-mono font-bold text-slate-900 dark:text-white">
                                  {Math.round(cItem.totalQty).toLocaleString("en-IN")}
                                </td>
                                <td className="p-2.5 text-right font-mono font-black text-emerald-600 dark:text-emerald-400">
                                  ₹{cItem.totalVal.toFixed(2)} L
                                </td>
                                <td className="p-2.5 text-center font-mono font-bold text-slate-600 dark:text-slate-300">
                                  {cItem.sharePct.toFixed(1)}%
                                </td>
                              </tr>
                            ))
                          ) : (
                            <tr>
                              <td colSpan={10} className="p-8 text-center text-slate-400">
                                No Greek/Skyr/Yoghurt data found for current filters.
                              </td>
                            </tr>
                          )}
                        </tbody>
                        {pdfTablesData?.yoghurtCitySummaryItems && pdfTablesData.yoghurtCitySummaryItems.length > 0 && (
                          <tfoot>
                            <tr className="bg-indigo-100/70 dark:bg-[#072448] border-t-2 border-indigo-500 text-slate-900 dark:text-white font-extrabold text-xs">
                              <td colSpan={2} className="p-2.5 text-left font-black uppercase tracking-wide">
                                GRAND YOGHURT TOTAL
                              </td>
                              <td className="p-2.5 text-right font-mono font-black">
                                {Math.round(pdfTablesData.yoghurtGrandGreekQty).toLocaleString("en-IN")}
                              </td>
                              <td className="p-2.5 text-right font-mono font-black text-indigo-700 dark:text-indigo-300">
                                ₹{pdfTablesData.yoghurtGrandGreekVal.toFixed(2)} L
                              </td>
                              <td className="p-2.5 text-right font-mono font-black">
                                {Math.round(pdfTablesData.yoghurtGrandSkyrQty).toLocaleString("en-IN")}
                              </td>
                              <td className="p-2.5 text-right font-mono font-black text-cyan-700 dark:text-cyan-300">
                                ₹{pdfTablesData.yoghurtGrandSkyrVal.toFixed(2)} L
                              </td>
                              <td className="p-2.5 text-right font-mono font-black">
                                ₹{pdfTablesData.yoghurtGrandFruitVal.toFixed(2)} L
                              </td>
                              <td className="p-2.5 text-right font-mono font-black">
                                {Math.round(pdfTablesData.yoghurtTotalQty).toLocaleString("en-IN")}
                              </td>
                              <td className="p-2.5 text-right font-mono font-black text-emerald-700 dark:text-emerald-300 text-sm">
                                ₹{pdfTablesData.yoghurtTotalVal.toFixed(2)} L
                              </td>
                              <td className="p-2.5 text-center font-mono font-black">
                                100.0%
                              </td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  </div>
                )}

                {/* ── TABLE 3: PO DISPATCH OVERVIEW TABLE ── */}
                {includePoOverviewTable && pdfTablesData?.poSummaryRows && pdfTablesData.poSummaryRows.length > 0 && (
                  <div className="rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#001026] shadow-md">
                    <div className="p-3 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-xs text-slate-900 dark:text-white">
                          📋 TABLE 3: {pdfTablesData.summarySectionTitle}
                        </span>
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                          {pdfTablesData.poSummaryRows.length} PO Rows
                        </span>
                      </div>
                    </div>
                    <div className="overflow-x-auto max-h-[320px]">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800 text-[10.5px] font-bold uppercase font-mono">
                            {pdfTablesData.summaryHeaders.map((h: string, i: number) => (
                              <th key={i} className="p-2.5">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-slate-800 dark:text-slate-200 font-sans">
                          {pdfTablesData.poSummaryRows.map((row: any[], rIdx: number) => (
                            <tr key={rIdx} className="hover:bg-slate-50 dark:hover:bg-slate-900/50">
                              {row.map((cell: any, cIdx: number) => {
                                const isObj = cell && typeof cell === "object" && "content" in cell;
                                const colSpan = isObj && cell.colSpan ? cell.colSpan : 1;
                                const content = isObj ? cell.content : cell;
                                const isBold = isObj && cell.styles?.fontStyle === "bold";

                                return (
                                   <td
                                     key={cIdx}
                                     colSpan={colSpan}
                                     className={`p-2.5 font-mono text-[11px] ${
                                       isBold ? "font-black bg-slate-100/70 dark:bg-slate-900/80 text-emerald-700 dark:text-emerald-300" : ""
                                     }`}
                                   >
                                     {content != null ? String(content) : ""}
                                   </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* ── TABLE 4: INDIVIDUAL PO SKU SPECIFICATIONS ── */}
                {includeSkuDetailTable && pdfTablesData?.poDetailTables && pdfTablesData.poDetailTables.length > 0 && (
                  <div className="rounded-2xl overflow-hidden border border-teal-500/30 bg-white dark:bg-[#001428] shadow-md space-y-3 p-3">
                    <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
                      <div className="font-extrabold text-xs text-teal-800 dark:text-teal-300 flex items-center gap-2">
                        <span>🔍 TABLE 4: {pdfTablesData.detailSectionTitle}</span>
                        <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-teal-100 dark:bg-teal-950 text-teal-800 dark:text-teal-300">
                          {pdfTablesData.poDetailTables.length} Individual PO Specifications
                        </span>
                      </div>
                    </div>

                    <div className="space-y-3 max-h-[400px] overflow-y-auto pr-1">
                      {pdfTablesData.poDetailTables.map((block: any, bIdx: number) => (
                        <div key={bIdx} className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                          <div className="px-3 py-1.5 bg-slate-100 dark:bg-slate-900 text-slate-900 dark:text-white font-bold text-xs flex items-center justify-between">
                            <span>{block.bannerTitle}</span>
                            <span className="font-mono text-[11px] text-teal-600 dark:text-teal-400">
                              {block.rows.length} SKUs
                            </span>
                          </div>
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="bg-slate-50 dark:bg-slate-950 text-slate-500 dark:text-slate-400 text-[10px] uppercase font-mono">
                                {block.headers.map((h: string, hi: number) => (
                                  <th key={hi} className="p-2">
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-[11px]">
                              {block.rows.map((r: any[], ri: number) => (
                                <tr key={ri} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                                  {r.map((c: any, ci: number) => {
                                    const isObj = c && typeof c === "object" && "content" in c;
                                    const colSpan = isObj && c.colSpan ? c.colSpan : 1;
                                    const content = isObj ? c.content : c;
                                    const isBold = isObj && c.styles?.fontStyle === "bold";

                                    return (
                                      <td
                                        key={ci}
                                        colSpan={colSpan}
                                        className={`p-2 font-mono ${
                                          isBold ? "font-black bg-slate-100/70 dark:bg-slate-900/80 text-teal-700 dark:text-teal-300" : ""
                                        }`}
                                      >
                                        {content != null ? String(content) : ""}
                                      </td>
                                    );
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ) : viewMode === "poster" ? (
              <div className="flex flex-col items-center justify-center space-y-3 py-1">
                <div className="flex items-center justify-between w-full max-w-[540px] px-2 text-xs">
                  <span className="flex items-center gap-1.5 text-cyan-500 dark:text-cyan-400 font-mono font-bold text-[11px]">
                    <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
                    INFOGRAPHIC POSTER FORMAT (PNG)
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={handleCopyPoster}
                      className="text-xs text-cyan-600 dark:text-cyan-400 hover:underline font-bold cursor-pointer flex items-center gap-1"
                    >
                      <span>📋</span> Copy Image
                    </button>
                    <button
                      onClick={() => posterDataUrl && downloadPosterImage(posterDataUrl, `MilkyMist_${reportType}.png`)}
                      className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline font-bold cursor-pointer flex items-center gap-1"
                    >
                      <span>📥</span> Download PNG
                    </button>
                  </div>
                </div>

                {posterDataUrl ? (
                  <div className="relative group max-w-[540px] w-full rounded-2xl overflow-hidden shadow-[0_12px_44px_rgba(6,182,212,0.35)] border-2 border-cyan-500/70 bg-[#030a16] transition-transform duration-200 hover:scale-[1.005]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={posterDataUrl}
                      alt="Report Poster Preview"
                      className="w-full h-auto object-contain block select-none"
                    />
                    <div className="absolute top-3 right-3 flex items-center gap-2 opacity-90 group-hover:opacity-100 transition">
                      <button
                        onClick={() => sendPosterViaBot(activeContact)}
                        disabled={apiSending}
                        className="px-3.5 py-1.5 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-xs rounded-xl shadow-xl flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <span>🖼️⚡ Send Poster to {activeContact.name}</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="p-16 text-center text-slate-400">
                    <div className="w-8 h-8 border-2 border-cyan-500 border-t-transparent rounded-full animate-spin mx-auto mb-2" />
                    <span>Rendering Graphic Poster…</span>
                  </div>
                )}
              </div>
            ) : (
              /* WhatsApp Message Bubble Container */
              <div className={`flex ${previewDevice === "mobile" ? "justify-center" : "justify-end"}`}>
                <div
                  className={`${previewDevice === "mobile"
                      ? "w-full max-w-[370px] shadow-2xl rounded-2xl border-2 border-emerald-500/50 ring-4 ring-slate-900/10 dark:ring-black/40"
                      : "w-full max-w-[95%] sm:max-w-[88%] shadow-md rounded-2xl rounded-tr-none border border-emerald-200/50 dark:border-emerald-800/40"
                    } bg-[#dcf8c6] dark:bg-[#005c4b] text-slate-900 dark:text-slate-100 p-3.5 sm:p-4 relative space-y-3 font-sans transition-all duration-300`}
                >
                  {/* Bubble Sender Tag */}
                  <div className="flex items-center justify-between border-b border-emerald-700/20 pb-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-extrabold text-xs text-emerald-800 dark:text-emerald-300">
                        🥛 Milky Mist Trade Intelligence
                      </span>
                      <span className="px-1.5 py-0.2 rounded text-[9px] font-bold bg-emerald-600 text-white">
                        OFFICIAL
                      </span>
                    </div>
                    <span className="text-[10px] font-semibold text-slate-500 dark:text-emerald-200/70">
                      Recipient: {activeContact.name} ({activeContact.phone})
                    </span>
                  </div>

                  {/* Message Content Mode */}
                  {viewMode === "card" ? (
                    <div className="space-y-3">
                      <div className="bg-[#0c131f] text-emerald-300 p-4 rounded-xl border border-emerald-500/30 overflow-x-auto font-mono text-[11.5px] leading-relaxed shadow-lg">
                        <pre className="whitespace-pre">{formattedReport.rawText}</pre>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3 text-xs">
                      {/* Formatted Text Box with aligned monospace tables */}
                      <div className="bg-white/95 dark:bg-slate-950/85 p-3.5 rounded-xl border border-emerald-300/40 shadow-xs">
                        <WhatsAppMessageRenderer text={formattedReport.rawText} />
                      </div>
                    </div>
                  )}

                  {/* Bottom WhatsApp Message Meta: Time + Double Blue Ticks */}
                  <div className="flex items-center justify-end gap-1.5 pt-1 text-[10px] text-slate-500 dark:text-emerald-200/80">
                    <span>
                      {new Date().toLocaleTimeString("en-IN", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    <span className="text-sky-500 dark:text-sky-400 font-bold" title="Delivered & Read">
                      ✓✓
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Bottom Action / Composer Bar */}
          <div className="p-3 bg-slate-100 dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full ${isBotConnected ? "bg-emerald-500" : "bg-amber-400"
                  }`}
              />
              <span>
                Ready for dispatch to <b>{activeContact.name}</b> ({activeContact.phone}) ·{" "}
                {isBotConnected ? (
                  <span className="inline-flex items-center gap-2 flex-wrap">
                    <span className="text-emerald-600 dark:text-emerald-400 font-bold">
                      Sending from {formatBotPhone(botState.phoneNumber)}
                      {botState.userName ? ` (${botState.userName})` : ""}
                    </span>
                    <button
                      type="button"
                      onClick={openSetupModal}
                      className="px-2 py-0.5 rounded-md bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px] font-extrabold hover:bg-emerald-200 dark:hover:bg-emerald-900 border border-emerald-400/50 cursor-pointer shadow-xs"
                      title="WhatsApp sending details"
                    >
                      Details
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={openSetupModal}
                    className="text-amber-600 dark:text-amber-400 font-bold underline cursor-pointer"
                  >
                    {botState.linkedSupported ? "Link WhatsApp — scan the QR code" : "WhatsApp sending isn't set up — see how"}
                  </button>
                )}
              </span>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
              <button
                onClick={() => sendPdfViaBot(activeContact)}
                disabled={apiSending}
                className="flex-1 sm:flex-none px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 via-teal-600 to-emerald-700 hover:from-emerald-500 hover:to-teal-500 text-white text-xs font-black shadow-lg transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 ring-2 ring-emerald-400/40"
                title="Dispatch Official PDF Document directly to this contact via WhatsApp Bot"
              >
                <span>📄⚡</span> {apiSending ? "Dispatching PDF…" : "Send PDF Report (Bot)"}
              </button>
              <button
                onClick={handleDownloadPdf}
                className="flex-1 sm:flex-none px-3.5 py-2 rounded-xl bg-emerald-700/20 hover:bg-emerald-700/30 text-emerald-800 dark:text-emerald-300 border border-emerald-500/40 text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1.5"
                title="Download Executive Branded PDF Document"
              >
                <span>📥</span> Export PDF
              </button>
              <button
                onClick={handleOpenPdfView}
                className="flex-1 sm:flex-none px-3 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1"
                title="Open PDF Preview in New Tab"
              >
                <span>👁️</span> View PDF
              </button>
              <button
                onClick={startBroadcastQueue}
                className="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-gradient-to-r from-purple-700 to-indigo-700 hover:opacity-90 text-white text-xs font-extrabold shadow-md transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
                title="Broadcast PDF / Report to all selected registered numbers"
              >
                <span>🚀 Broadcast Queue</span>
              </button>
              <button
                onClick={handleCopyPoster}
                className="flex-1 sm:flex-none px-3 py-2 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 text-cyan-700 dark:text-cyan-300 border border-cyan-500/40 text-xs font-bold transition cursor-pointer"
                title="Copy Poster PNG to Clipboard"
              >
                🖼️ Copy Poster
              </button>
              <button
                onClick={() => handleCopy(formattedReport.rawText)}
                className="flex-1 sm:flex-none px-3 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold transition cursor-pointer"
              >
                Copy Text
              </button>
              <button
                onClick={() => sendPosterViaBot(activeContact)}
                disabled={apiSending}
                className="flex-1 sm:flex-none px-3 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold transition cursor-pointer flex items-center justify-center gap-1 disabled:opacity-50"
                title="Dispatch Graphic Poster Card"
              >
                <span>🖼️⚡</span> Send Poster
              </button>
              <button
                onClick={() => openWhatsAppDirect(activeContact, formattedReport.rawText)}
                className="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-[#075E54] hover:bg-[#064e46] text-white text-xs font-extrabold shadow-md transition active:scale-95 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>🚀</span> Open Web
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ── WHATSAPP SENDING STATUS & SETUP MODAL ── */}
      {setupModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setSetupModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="wa-setup-title"
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 shadow-2xl max-w-xl w-full p-6 space-y-4 max-h-[92vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 id="wa-setup-title" className="text-base font-extrabold text-slate-900 dark:text-white">
                  WhatsApp sending
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Link your WhatsApp by scanning a QR code, or use Meta&apos;s official Business API.
                </p>
              </div>
              <button
                onClick={() => setSetupModalOpen(false)}
                aria-label="Close"
                className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-xs font-bold text-slate-500 cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            {/* Current status */}
            <div
              className={`p-3.5 rounded-xl border text-xs space-y-1 ${
                isBotConnected
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
                  : botState.status === "error"
                  ? "border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
                  : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              }`}
            >
              <div className="font-black text-sm">
                {isBotConnected
                  ? "✓ Ready to send"
                  : botState.status === "checking"
                  ? "Checking…"
                  : botState.status === "linking"
                  ? "Waiting for the QR code to be scanned"
                  : botState.status === "error"
                  ? "Connection problem"
                  : "Not set up — nothing can be sent yet"}
              </div>
              {isBotConnected && (
                <div>
                  Sending from <b>{formatBotPhone(botState.phoneNumber)}</b>
                  {botState.userName ? <> · <b>{botState.userName}</b></> : null} ·{" "}
                  {botState.provider === "bridge"
                    ? "linked WhatsApp (bridge)"
                    : botState.provider === "linked"
                    ? "linked WhatsApp"
                    : "official Business API"}
                </div>
              )}
              {botState.lastError && <div className="font-medium">{botState.lastError}</div>}
            </div>

            {/* Linked device (scan QR) */}
            <div className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Link your WhatsApp (scan QR)</h3>

              {!botState.linkedSupported ? (
                <p className="text-slate-500 dark:text-slate-400">
                  Only available when the site runs on the automation laptop (<span className="font-mono">npm run start</span>).
                  This copy of the site runs on Vercel, which can&apos;t keep a WhatsApp connection open.
                </p>
              ) : botState.linked?.status === "connected" ? (
                <div className="flex items-center justify-between gap-3 flex-wrap p-3 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30">
                  <span>
                    ✓ Linked to <b>{formatBotPhone(botState.linked.phoneNumber)}</b>
                    {botState.linked.userName ? ` (${botState.linked.userName})` : ""}. Reports are sent from this number.
                  </span>
                  <button
                    type="button"
                    disabled={linkBusy}
                    onClick={() => {
                      if (confirm("Unlink this WhatsApp? Reports will stop sending until you scan the QR code again.")) linkAction("unlink");
                    }}
                    className="px-3 py-1.5 rounded-xl bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300 dark:border-rose-800 font-bold cursor-pointer disabled:opacity-50"
                  >
                    {linkBusy ? "Unlinking…" : "Unlink"}
                  </button>
                  {botState.linked.mediaBlocked && (
                    <div className="basis-full p-2.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 space-y-1.5">
                      <div>{botState.linked.mediaBlocked}</div>
                      <button
                        type="button"
                        disabled={linkBusy}
                        onClick={() => linkAction("check-media")}
                        className="px-3 py-1 rounded-lg bg-amber-100 dark:bg-amber-900/60 border border-amber-300 dark:border-amber-700 font-bold cursor-pointer disabled:opacity-50"
                      >
                        {linkBusy ? "Checking…" : "Check again"}
                      </button>
                    </div>
                  )}
                </div>
              ) : botState.linked?.status === "qr" && botState.linked.qrDataUrl ? (
                <div className="flex flex-col sm:flex-row gap-4 items-center sm:items-start">
                  <img
                    src={botState.linked.qrDataUrl}
                    alt="WhatsApp login QR code"
                    width={220}
                    height={220}
                    className="rounded-xl border border-slate-200 bg-white p-1 shrink-0"
                  />
                  <ol className="list-decimal pl-5 space-y-1.5">
                    <li>Open WhatsApp on the phone with the number you want to send from.</li>
                    <li>
                      Go to <b>Settings › Linked devices › Link a device</b>.
                    </li>
                    <li>Point the phone at this QR code.</li>
                    <li className="text-slate-500 dark:text-slate-400 list-none -ml-5 pt-1">
                      The code changes every few seconds by itself. This window updates once the phone is linked.
                    </li>
                  </ol>
                </div>
              ) : botState.linked?.status === "starting" ? (
                <div className="space-y-2">
                  <p className="font-medium">Connecting to WhatsApp…</p>
                  {botState.linked?.lastError && (
                    <p className="text-amber-700 dark:text-amber-300 font-medium">{botState.linked.lastError}</p>
                  )}
                  <p className="text-slate-500 dark:text-slate-400">
                    Stuck here or no QR appears? The saved login is likely broken — reset it to get a fresh QR code.
                  </p>
                  <button
                    type="button"
                    disabled={linkBusy}
                    onClick={() => linkAction("relink")}
                    className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black cursor-pointer disabled:opacity-50"
                  >
                    {linkBusy ? "Getting a new QR code…" : "🔄 Get a new QR code"}
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {botState.linked?.lastError && (
                    <p className="text-rose-700 dark:text-rose-300 font-medium">{botState.linked.lastError}</p>
                  )}
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={linkBusy}
                      onClick={() => linkAction("link")}
                      className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black cursor-pointer disabled:opacity-50"
                    >
                      {linkBusy ? "Getting QR code…" : "Link WhatsApp"}
                    </button>
                    <button
                      type="button"
                      disabled={linkBusy}
                      onClick={() => linkAction("relink")}
                      className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 font-bold cursor-pointer disabled:opacity-50"
                    >
                      🔄 Reset &amp; get new QR
                    </button>
                  </div>
                </div>
              )}

              {botState.linkedSupported && (
                <p className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 text-[11px]">
                  This works the way WhatsApp Web does. WhatsApp doesn&apos;t allow automated sending from normal
                  accounts and can ban the number, especially for frequent or bulk messages. The site waits a few
                  seconds between messages to reduce this. Keep the laptop on with the site running, or nothing is sent.
                </p>
              )}
            </div>

            {/* Official API (optional) */}
            <details className="text-xs text-slate-700 dark:text-slate-300 border-t border-slate-200 dark:border-slate-800 pt-3" open={!botState.linkedSupported}>
              <summary className="text-sm font-extrabold text-slate-900 dark:text-white cursor-pointer">
                Or use Meta&apos;s official WhatsApp Business API
              </summary>
              <ol className="list-decimal pl-5 space-y-2.5 mt-2">
                <li>
                  In <b>Meta Business Suite</b>, create a WhatsApp Business account and add a phone number that is{" "}
                  <b>not</b> used in the WhatsApp app. To try it first, use the free test number Meta provides and
                  add your own number as an allowed recipient.
                </li>
                <li>
                  Create a <b>System User</b> and generate a permanent access token with the{" "}
                  <span className="font-mono">whatsapp_business_messaging</span> permission.
                </li>
                <li>
                  In <b>WhatsApp Manager › Message templates</b>, create a <b>Utility</b> template with a{" "}
                  <b>Document</b> header and this body, then wait for Meta to approve it:
                  <div className="mt-1.5 p-2 rounded-lg bg-slate-100 dark:bg-slate-800 font-mono text-[11px] text-slate-800 dark:text-slate-200">
                    {"Hi {{1}}, please find the Milky Mist {{2}} attached."}
                  </div>
                </li>
                <li>
                  Add these to <span className="font-mono">.env</span> and to Vercel › Settings › Environment
                  Variables, then restart or redeploy:
                  <pre className="mt-1.5 p-2 rounded-lg bg-slate-900 text-emerald-300 font-mono text-[11px] overflow-x-auto">
                    {WHATSAPP_ENV_EXAMPLE}
                  </pre>
                </li>
              </ol>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-2">
                The official API works from Vercel and carries no ban risk, but needs Meta&apos;s approval. When both are
                set up, the linked WhatsApp is used first.
              </p>
            </details>

            <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
              <button
                onClick={() => setSetupModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── ADD / EDIT MEMBER MODAL ── */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl max-w-lg w-full p-5 space-y-4 animate-in fade-in zoom-in-95 duration-150 max-h-[95vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <span>{editingContact ? "✏️ Edit Member Details" : "➕ Add Member / Stakeholder to Share Reports"}</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {editingContact
                    ? "Update contact and assignment settings for this member."
                    : "Add an employer, trade lead, or field manager to receive automated WhatsApp reports."}
                </p>
              </div>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-xs font-bold text-slate-500 cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveContact} className="space-y-3.5">
              {/* Full Name */}
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1">
                  Member Full Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Ramesh Kumar, Priya Sundaram"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              {/* WhatsApp Phone Number */}
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1">
                  WhatsApp Mobile Number *
                </label>
                <div className="relative">
                  <input
                    type="text"
                    required
                    placeholder="+91 98401 23456 or 9840123456"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500 font-mono"
                  />
                </div>
                <p className="text-[10px] text-slate-500 mt-1">
                  Include country code (e.g. <b>+91</b> for India) or enter 10-digit mobile number.
                </p>
              </div>

              {/* Designation / Role */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                    Designation / Role *
                  </label>
                  <span className="text-[10px] text-slate-400">Quick suggestions below</span>
                </div>
                <input
                  type="text"
                  required
                  placeholder="e.g. Area Sales Manager (Chennai & BLR)"
                  value={formRole}
                  onChange={(e) => setFormRole(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />

                {/* Quick Role Preset Chips */}
                <div className="flex flex-wrap gap-1.5 mt-2">
                  {[
                    "Area Sales Manager",
                    "Key Account Manager (KAM)",
                    "Supply Chain & Dispatch Head",
                    "Depo Operations Lead",
                    "Regional Trade Director",
                    "Sales Executive",
                  ].map((rolePreset) => (
                    <button
                      key={rolePreset}
                      type="button"
                      onClick={() => setFormRole(rolePreset)}
                      className="px-2 py-0.5 rounded-lg text-[10px] font-bold bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-300 border border-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300 transition cursor-pointer"
                    >
                      + {rolePreset}
                    </button>
                  ))}
                </div>
              </div>

              {/* Department Group */}
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1">
                  Department / Member Group
                </label>
                <select
                  value={formGroup}
                  onChange={(e) => setFormGroup(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  <option value="Employees">Employees / Team Members</option>
                  <option value="Trade Heads">Trade Heads (Swiggy Channel)</option>
                  <option value="City Managers">City & Area Managers</option>
                  <option value="Supply Chain">Supply Chain & Logistics</option>
                  <option value="Executive">Executive & Leadership</option>
                </select>
              </div>

              {/* Trade & City Scope */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1">
                    Assigned Trade Scope
                  </label>
                  <select
                    value={formTrade}
                    onChange={(e) => setFormTrade(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {data?.dims?.trade?.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    )) || <option value="Swiggy">Swiggy</option>}
                    <option value="All">All Channels</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300 mb-1">
                    Assigned City Scope
                  </label>
                  <select
                    value={formCity}
                    onChange={(e) => setFormCity(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    {allCities.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-extrabold text-xs shadow-md transition active:scale-95 cursor-pointer flex items-center gap-1.5"
                >
                  <span>{editingContact ? "💾 Save Changes" : "➕ Add Member"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── BROADCAST TO ALL REGISTERED USERS MODAL ── */}
      {isBroadcastModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xl max-w-2xl w-full p-5 space-y-4 animate-in fade-in zoom-in-95 duration-150 max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-white flex items-center gap-2">
                  <span>📢 Broadcast Queue Dispatcher</span>
                  <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                    {selectedForBroadcast.length} Selected
                  </span>
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Report: <b>{formattedReport.title}</b> · Ready to dispatch to {selectedForBroadcast.length} registered contacts
                </p>
              </div>
              <button
                onClick={() => setIsBroadcastModalOpen(false)}
                className="w-7 h-7 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center justify-center text-xs font-bold text-slate-500 cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Broadcast Mode Selector Pill (3 Formats) */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 bg-slate-100 dark:bg-slate-800/80 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs">
              <span className="font-bold text-slate-700 dark:text-slate-300">
                📦 Multi-Broadcast Format:
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  onClick={() => setBroadcastMode("pdf")}
                  className={`px-3 py-1 rounded-lg font-bold text-xs transition cursor-pointer flex items-center gap-1 ${
                    broadcastMode === "pdf"
                      ? "bg-emerald-600 text-white shadow-xs font-black ring-1 ring-emerald-300"
                      : "text-emerald-700 dark:text-emerald-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  <span>📄</span> 1. PDF Document (Default)
                </button>
                <button
                  onClick={() => setBroadcastMode("poster")}
                  className={`px-3 py-1 rounded-lg font-bold text-xs transition cursor-pointer flex items-center gap-1 ${
                    broadcastMode === "poster"
                      ? "bg-cyan-600 text-white shadow-xs font-black ring-1 ring-cyan-300"
                      : "text-cyan-700 dark:text-cyan-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  <span>🖼️</span> 2. Graphic Poster
                </button>
                <button
                  onClick={() => setBroadcastMode("text")}
                  className={`px-3 py-1 rounded-lg font-bold text-xs transition cursor-pointer flex items-center gap-1 ${
                    broadcastMode === "text"
                      ? "bg-purple-600 text-white shadow-xs font-black ring-1 ring-purple-300"
                      : "text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  <span>📝</span> 3. Formatted Text
                </button>
                <button
                  onClick={handleDownloadPdf}
                  className="px-2.5 py-1 rounded-lg font-bold text-xs transition cursor-pointer flex items-center gap-1 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-800 dark:text-slate-200 border border-slate-300 dark:border-slate-600"
                  title="Download Executive Branded PDF Document"
                >
                  <span>📥</span> Save PDF
                </button>
              </div>
            </div>

            {broadcastMode !== "text" && botState.provider === "linked" && botState.linked?.mediaBlocked && (
              <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 text-xs space-y-1">
                <div className="font-black">PDFs and posters can&apos;t be sent from this laptop right now</div>
                <div>{botState.linked.mediaBlocked}</div>
                <button
                  type="button"
                  onClick={() => setBroadcastMode("text")}
                  className="underline font-bold cursor-pointer"
                >
                  Switch to Formatted Text
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {selectedForBroadcast.map((id, index) => {
                const c = contacts.find((x) => x.id === id);
                if (!c) return null;
                const personalized = formatWhatsAppReport(data, reportConfig, c);
                const status = broadcastProgress[id] || "pending";

                return (
                  <div
                    key={id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-emerald-600 text-white font-black text-xs flex items-center justify-center shrink-0">
                        {index + 1}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {c.name}{" "}
                          <span className="text-[10px] text-slate-500 font-normal">({c.role})</span>
                        </div>
                        <div className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                          {c.phone} {c.city && c.city !== "All" ? `· ${c.city}` : ""}
                        </div>
                        {status !== "sent" && sendErrors[id] && (
                          <div className="text-[11px] text-rose-600 dark:text-rose-400 font-medium mt-0.5">
                            Not sent: {sendErrors[id]}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 flex-wrap">
                      {status === "sent" ? (
                        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 flex items-center gap-1">
                          ✓✓ Sent
                        </span>
                      ) : (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <button
                            onClick={() => sendPdfViaBot(c)}
                            className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:from-emerald-500 hover:to-teal-600 text-white text-xs font-black shadow-xs transition cursor-pointer flex items-center gap-1"
                            title="Send Official PDF Document directly via Robot"
                          >
                            📄 Send PDF
                          </button>
                          <button
                            onClick={() => sendPosterViaBot(c)}
                            className="px-2.5 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 text-xs font-bold shadow-xs transition cursor-pointer"
                            title="Send Full Report & HD Poster directly via Robot"
                          >
                            🖼️ Poster
                          </button>
                          <button
                            onClick={() => sendViaCloudApi(c, personalized.rawText)}
                            className="px-2.5 py-1.5 rounded-xl bg-purple-700 hover:bg-purple-800 text-white text-xs font-bold shadow-xs transition cursor-pointer"
                            title="Send text message via Linked Robot"
                          >
                            ⚡ Text
                          </button>
                          <button
                            onClick={() => {
                              if (data) {
                                downloadMilkyMistPdfReport(
                                  { data, config: reportConfig, contact: c, report: personalized },
                                  `MilkyMist_PO_Report_${c.name.replace(/\s+/g, "_")}.pdf`
                                );
                              }
                            }}
                            className="px-2 py-1.5 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 text-xs font-bold transition cursor-pointer"
                            title="Download PDF for this contact"
                          >
                            📥
                          </button>
                          <button
                            onClick={() => {
                              openWhatsAppDirect(c, personalized.rawText);
                              markAsSent(id);
                            }}
                            className="px-2.5 py-1.5 rounded-xl bg-[#075E54] hover:bg-[#064e46] text-white text-xs font-extrabold shadow-sm transition active:scale-95 flex items-center gap-1 cursor-pointer"
                          >
                            <span>🚀</span> Web
                          </button>
                        </div>
                      )}
                      <button
                        onClick={() => handleCopy(personalized.rawText)}
                        className="p-1.5 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-lg text-slate-500 text-xs cursor-pointer"
                        title="Copy text"
                      >
                        📋
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={async () => {
                    let sent = 0;
                    let failed = 0;
                    let filesBlocked = false;
                    for (const id of selectedForBroadcast) {
                      const c = contacts.find((x) => x.id === id);
                      if (!c || broadcastProgress[id] === "sent") continue;
                      let outcome: SendOutcome;
                      if (broadcastMode === "poster") {
                        outcome = await sendPosterViaBot(c);
                      } else if (broadcastMode === "pdf") {
                        outcome = await sendPdfViaBot(c);
                      } else {
                        const rep = formatWhatsAppReport(data, reportConfig, c);
                        outcome = await sendViaCloudApi(c, rep.rawText);
                      }
                      // Nothing can go out until sending is set up: stop instead of failing everyone.
                      if (outcome === "not_configured") {
                        setIsBroadcastModalOpen(false);
                        openSetupModal();
                        return;
                      }
                      // Files can't leave this laptop at all: the rest would fail the same way.
                      if (outcome === "media_blocked") {
                        filesBlocked = true;
                        break;
                      }
                      if (outcome === "sent") sent++;
                      else failed++;
                    }
                    setCopyFeedback(
                      filesBlocked
                        ? `⚠️ Stopped after ${sent} sent: this laptop can't upload PDFs or posters to WhatsApp. Choose "3. Formatted Text", or ask IT to allow mmg.whatsapp.net.`
                        : failed
                        ? `⚠️ Sent ${sent}, failed ${failed}. The reason is shown under each name.`
                        : `✅ Sent to all ${sent} selected people`
                    );
                    setTimeout(() => setCopyFeedback(""), failed || filesBlocked ? 10000 : 4000);
                  }}
                  disabled={apiSending}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-cyan-600 via-blue-600 to-purple-700 hover:opacity-90 text-white text-xs font-black shadow-md transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                >
                  <span>⚡</span>{" "}
                  {apiSending
                    ? "Dispatching Broadcast Queue…"
                    : `Auto-Dispatch All as ${
                        broadcastMode === "poster"
                          ? "🖼️ Graphic Posters"
                          : broadcastMode === "pdf"
                          ? "📄 PDF Documents"
                          : "📝 Formatted Text"
                      } (${selectedForBroadcast.length})`}
                </button>
                <button
                  onClick={handleDownloadPdf}
                  className="px-3 py-2 rounded-xl bg-emerald-700/20 hover:bg-emerald-700/30 text-emerald-800 dark:text-emerald-300 border border-emerald-500/40 text-xs font-bold transition cursor-pointer flex items-center gap-1"
                >
                  <span>📄</span> Export Full PDF
                </button>
                <button
                  onClick={markAllAsSent}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 dark:hover:text-slate-300 cursor-pointer"
                >
                  Mark All Sent
                </button>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setIsBroadcastModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 font-bold text-xs hover:bg-slate-100 dark:hover:bg-slate-800 transition cursor-pointer"
                >
                  Close Dispatcher
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── AUTOMATIC PDF SENDING SCHEDULE MODAL ── */}
      {isScheduleModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/60 backdrop-blur-sm"
          onClick={() => setIsScheduleModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="schedule-title"
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-[#000e2e] w-full max-w-2xl rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[90vh]"
          >
            {/* Header */}
            <div className="bg-gradient-to-r from-emerald-900 via-[#075E54] to-teal-900 p-4 sm:p-5 text-white flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center text-xl">
                  ⏰
                </div>
                <div>
                  <h2 id="schedule-title" className="text-base sm:text-lg font-black tracking-tight">
                    Automatic PDF sending
                  </h2>
                  <p className="text-xs text-emerald-100/85">
                    Sends each ticked person their PDF every day at the times below (India time)
                    {scheduleData.currentIST ? ` · now ${formatSlotTime(scheduleData.currentIST)}` : ""}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setIsScheduleModalOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-xs font-bold text-white transition cursor-pointer shrink-0"
              >
                ✕
              </button>
            </div>

            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto flex-1">
              {/* On / off and what's still missing */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/60 space-y-2.5">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        scheduleData.enabled && scheduleData.timerConnected
                          ? "bg-emerald-500"
                          : scheduleData.enabled
                          ? "bg-amber-500"
                          : "bg-slate-400"
                      }`}
                    />
                    Automatic sending is {scheduleData.enabled ? "ON" : "OFF"}
                  </div>
                  <button
                    onClick={() => saveSchedule({ enabled: !scheduleData.enabled })}
                    disabled={!scheduleData.enabled && scheduleData.recipientIds.length === 0}
                    title={
                      !scheduleData.enabled && scheduleData.recipientIds.length === 0
                        ? "Tick at least one person below first"
                        : undefined
                    }
                    className={`px-3 py-1.5 rounded-xl text-xs font-black transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                      scheduleData.enabled
                        ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300 border border-rose-300"
                        : "bg-emerald-600 text-white hover:bg-emerald-500 shadow-sm"
                    }`}
                  >
                    {scheduleData.enabled ? "Turn off" : "Turn on"}
                  </button>
                </div>
                <ul className="text-[11.5px] space-y-1 text-slate-700 dark:text-slate-300">
                  {[
                    {
                      ok: scheduleData.configured,
                      text: scheduleData.configured ? "WhatsApp sending is set up" : "WhatsApp sending isn't set up yet",
                      action: scheduleData.configured ? null : (
                        <button
                          type="button"
                          onClick={() => {
                            setIsScheduleModalOpen(false);
                            openSetupModal();
                          }}
                          className="underline font-bold cursor-pointer"
                        >
                          See how
                        </button>
                      ),
                    },
                    {
                      ok: scheduleData.timerConnected,
                      text: scheduleData.timerConnected
                        ? `Timer checked in at ${formatIndiaTime(scheduleData.lastTickAt)}`
                        : scheduleData.lastTickAt
                        ? `Timer hasn't checked in since ${formatIndiaTime(scheduleData.lastTickAt)}`
                        : scheduleData.builtInTimer
                        ? "Built-in timer starts within a minute of the site starting"
                        : "Timer not connected yet (steps below)",
                      action: null,
                    },
                    {
                      ok: scheduleData.recipientIds.length > 0,
                      text:
                        scheduleData.recipientIds.length > 0
                          ? `${scheduleData.recipientIds.length} ${scheduleData.recipientIds.length === 1 ? "person" : "people"} will receive PDFs`
                          : "No one is ticked to receive PDFs yet",
                      action: null,
                    },
                    ...(botState.provider === "linked" && botState.linked?.mediaBlocked
                      ? [
                          {
                            ok: false,
                            text: "This laptop can't upload PDFs to WhatsApp, so scheduled PDFs will fail",
                            action: (
                              <button
                                type="button"
                                onClick={() => {
                                  setIsScheduleModalOpen(false);
                                  openSetupModal();
                                }}
                                className="underline font-bold cursor-pointer"
                              >
                                See why
                              </button>
                            ),
                          },
                        ]
                      : []),
                  ].map((item, i) => (
                    <li key={i} className="flex items-center gap-2">
                      <span className={`font-black ${item.ok ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}`}>
                        {item.ok ? "✓" : "!"}
                      </span>
                      <span>{item.text}</span>
                      {item.action}
                    </li>
                  ))}
                </ul>
              </div>

              {scheduleNotice && (
                <div
                  role="status"
                  className={`px-3 py-2 rounded-xl text-xs font-bold ${
                    scheduleNotice.tone === "ok"
                      ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-800"
                      : "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-800"
                  }`}
                >
                  {scheduleNotice.text}
                </div>
              )}

              {/* Category-Wise Auto-PDF Share Highlight Card */}
              <div className="p-3.5 bg-gradient-to-r from-amber-500/10 via-orange-500/10 to-emerald-500/10 rounded-2xl border-2 border-amber-500/30 dark:border-amber-500/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-md bg-amber-600 text-white text-[10px] font-black tracking-wide uppercase">
                      Category Auto-PDF Share
                    </span>
                    <span className="text-xs font-black text-slate-900 dark:text-white">
                      🥣 Yogurt Category Daily Auto-PDF Dispatch
                    </span>
                    <span className="px-1.5 py-0.2 rounded bg-emerald-600 text-white text-[9.5px] font-bold">
                      2-PAGE PDF
                    </span>
                  </div>
                  <p className="text-[11.5px] text-slate-600 dark:text-slate-300">
                    Auto-sends the exact 25-SKU Greek Yogurt & Skyr Cross-Channel PO Details + City Distribution PDF daily (Swiggy vs Zepto).
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      const ySlot = scheduleData.slots.find((s) => s.id === "yogurt");
                      if (ySlot) {
                        const targetEnabled = !ySlot.enabled;
                        setScheduleData((prev) => ({
                          ...prev,
                          enabled: true,
                          slots: prev.slots.map((s) =>
                            s.id === "yogurt"
                              ? { ...s, enabled: targetEnabled, reportType: "city_yogurt_po", category: "Yogurt" }
                              : s
                          ),
                        }));
                        saveSchedule({
                          enabled: true,
                          slots: [
                            {
                              id: "yogurt",
                              enabled: targetEnabled,
                              reportType: "city_yogurt_po",
                              category: "Yogurt",
                            },
                          ],
                        });
                      }
                    }}
                    className={`px-3 py-1.5 rounded-xl font-black text-xs transition cursor-pointer flex items-center gap-1.5 shadow-sm active:scale-95 ${
                      scheduleData.slots.find((s) => s.id === "yogurt")?.enabled
                        ? "bg-amber-600 hover:bg-amber-500 text-white"
                        : "bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 text-slate-800 dark:text-slate-200"
                    }`}
                  >
                    <span>
                      {scheduleData.slots.find((s) => s.id === "yogurt")?.enabled
                        ? "✓ Daily Yogurt PDF Active"
                        : "⚡ Enable Yogurt Auto-PDF"}
                    </span>
                  </button>
                </div>
              </div>

              {/* Send times */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {scheduleData.slots.map((slot) => {
                  const run = scheduleData.runs[slot.id];
                  const test = scheduleTests[slot.id];
                  const failures = run ? run.results.filter((r) => !r.ok) : [];
                  return (
                    <div
                      key={slot.id}
                      className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 space-y-2.5 min-w-0"
                    >
                      <label htmlFor={`slot-${slot.id}-on`} className="flex items-center gap-2 text-sm font-black text-slate-900 dark:text-white cursor-pointer">
                        <input
                          id={`slot-${slot.id}-on`}
                          type="checkbox"
                          checked={slot.enabled}
                          onChange={(e) => saveSchedule({ slots: [{ id: slot.id, enabled: e.target.checked }] })}
                          className="w-4 h-4 accent-emerald-600"
                        />
                        {slot.name}
                      </label>
                      <label htmlFor={`slot-${slot.id}-time`} className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                        Send at
                        <input
                          id={`slot-${slot.id}-time`}
                          type="time"
                          step={60}
                          value={slot.time}
                          onChange={(e) => {
                            const time = e.target.value;
                            setScheduleData((prev) => ({
                              ...prev,
                              slots: prev.slots.map((s) => (s.id === slot.id ? { ...s, time } : s)),
                            }));
                          }}
                          onBlur={(e) => {
                            if (/^\d{2}:\d{2}$/.test(e.target.value)) saveSchedule({ slots: [{ id: slot.id, time: e.target.value }] });
                          }}
                          className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-bold"
                        />
                        <span className="text-slate-500">India time</span>
                      </label>

                      <div className="flex items-center justify-between gap-2 text-xs">
                        <label htmlFor={`slot-${slot.id}-type`} className="text-slate-500 font-bold shrink-0">
                          Report Type:
                        </label>
                        <select
                          id={`slot-${slot.id}-type`}
                          value={slot.reportType}
                          onChange={(e) => {
                            const newType = e.target.value;
                            const newCat = newType === "city_yogurt_po" ? "Yogurt" : slot.category || "All";
                            setScheduleData((prev) => ({
                              ...prev,
                              slots: prev.slots.map((s) => (s.id === slot.id ? { ...s, reportType: newType, category: newCat } : s)),
                            }));
                            saveSchedule({ slots: [{ id: slot.id, reportType: newType as any, category: newCat }] });
                          }}
                          className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-xs font-bold truncate max-w-[220px]"
                        >
                          <option value="po_raising">📄 Morning PO Raising</option>
                          <option value="category_po_details">📊 Category PO Details</option>
                          <option value="city_yogurt_po">🥣 City Yogurt PO (Swiggy vs Zepto)</option>
                          <option value="po_expiry">⏰ Evening PO Expiry</option>
                        </select>
                      </div>

                      {/* Category Selector Option for Auto-PDF Share */}
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <label htmlFor={`slot-${slot.id}-cat`} className="text-slate-500 font-bold shrink-0">
                          Category to Share:
                        </label>
                        <select
                          id={`slot-${slot.id}-cat`}
                          value={slot.category || (slot.reportType === "city_yogurt_po" ? "Yogurt" : "All")}
                          onChange={(e) => {
                            const newCat = e.target.value;
                            const isYogurt = newCat === "Yogurt";
                            const newType = isYogurt
                              ? "city_yogurt_po"
                              : slot.reportType === "city_yogurt_po"
                              ? "category_po_details"
                              : slot.reportType;

                            setScheduleData((prev) => ({
                              ...prev,
                              slots: prev.slots.map((s) => (s.id === slot.id ? { ...s, category: newCat, reportType: newType } : s)),
                            }));
                            saveSchedule({ slots: [{ id: slot.id, category: newCat, reportType: newType }] });
                          }}
                          className="px-2 py-1 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/40 text-amber-950 dark:text-amber-100 text-xs font-bold truncate max-w-[220px]"
                        >
                          <option value="All">All Categories</option>
                          <option value="Yogurt">🥣 Yogurt (Greek, Skyr & Fruit)</option>
                          <option value="Curd">🥛 Curd (Pouch, Set & Probiotic)</option>
                          {allCategories
                            .filter((c) => c !== "Yogurt" && c !== "Curd" && c !== "Yoghurt / Curd" && c !== "All")
                            .map((cat) => (
                              <option key={cat} value={cat}>
                                {cat}
                              </option>
                            ))}
                        </select>
                      </div>

                      <div className="text-[11px] text-slate-600 dark:text-slate-400">
                        {run ? (
                          <>
                            Last sent {formatIndiaTime(run.finishedAt || run.startedAt)} (
                            {run.trigger === "manual" ? "Send now" : "automatic"}):{" "}
                            <b className="text-emerald-700 dark:text-emerald-400">{run.sent} sent</b>
                            {run.failed ? (
                              <>
                                , <b className="text-rose-600 dark:text-rose-400">{run.failed} failed</b>
                              </>
                            ) : null}
                            {run.status === "running" ? " · sending now…" : run.status === "partial" ? " · the rest go out on the next check" : ""}
                          </>
                        ) : (
                          "Not sent yet."
                        )}
                      </div>
                      {failures.length > 0 && (
                        <ul className="text-[11px] text-rose-700 dark:text-rose-300 space-y-0.5">
                          {failures.map((r) => (
                            <li key={r.id}>
                              <b>{r.name}</b>: {r.error}
                            </li>
                          ))}
                        </ul>
                      )}
                      {test && (
                        <ul className="text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5 border-t border-slate-200 dark:border-slate-800 pt-1.5">
                          {test.results.map((r) => (
                            <li key={r.id}>
                              Test · <b>{r.name}</b>: {r.ok ? r.note : <span className="text-rose-600 dark:text-rose-400">{r.error}</span>}
                            </li>
                          ))}
                        </ul>
                      )}

                      <div className="flex gap-2">
                        <button
                          onClick={() => runScheduleSlot(slot.id, true)}
                          disabled={!!scheduleBusy || scheduleData.recipientIds.length === 0}
                          className="flex-1 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          title="Builds every PDF without sending anything"
                        >
                          {scheduleBusy === `${slot.id}:test` ? "Testing…" : "Test (no send)"}
                        </button>
                        <button
                          onClick={() => runScheduleSlot(slot.id, false)}
                          disabled={!!scheduleBusy || !scheduleData.configured || scheduleData.recipientIds.length === 0}
                          className="flex-1 py-2 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-700 hover:opacity-90 text-white font-black text-xs shadow-sm transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          title={
                            !scheduleData.configured
                              ? "Set up WhatsApp sending first"
                              : "Sends this PDF to everyone ticked below, right now"
                          }
                        >
                          {scheduleBusy === `${slot.id}:send` ? "Sending…" : "Send now"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Who receives */}
              <div className="p-3 bg-slate-100 dark:bg-slate-800/60 rounded-xl border border-slate-200 dark:border-slate-700 text-xs space-y-2">
                <div className="font-bold text-slate-700 dark:text-slate-300 flex items-center justify-between gap-2 flex-wrap">
                  <span>
                    Who receives automatic PDFs ({scheduleData.recipientIds.length} of {contacts.length})
                  </span>
                  <span className="flex items-center gap-3 text-[11px]">
                    <button
                      type="button"
                      onClick={async () => {
                        if (!scheduleData.contactsSaved && !(await saveContacts(contacts))) return;
                        saveSchedule({ recipientIds: contacts.map((c) => c.id) });
                      }}
                      className="underline cursor-pointer"
                    >
                      Tick all
                    </button>
                    <button type="button" onClick={() => saveSchedule({ recipientIds: [] })} className="underline cursor-pointer">
                      Clear
                    </button>
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Each person gets the report for their own channel and city. Check every number before ticking it: a wrong
                  number means company data goes to a stranger.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {contacts.map((c) => {
                    const ticked = scheduleData.recipientIds.includes(c.id);
                    return (
                      <label
                        key={c.id}
                        htmlFor={`rcpt-${c.id}`}
                        className={`flex items-start gap-2 p-2 rounded-lg border cursor-pointer min-w-0 ${
                          ticked
                            ? "border-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 dark:border-emerald-700"
                            : "border-slate-200 bg-white dark:bg-slate-900 dark:border-slate-700"
                        }`}
                      >
                        <input
                          id={`rcpt-${c.id}`}
                          type="checkbox"
                          checked={ticked}
                          onChange={async (e) => {
                            const on = e.target.checked;
                            if (!scheduleData.contactsSaved && !(await saveContacts(contacts))) return;
                            const ids = scheduleData.recipientIds;
                            saveSchedule({ recipientIds: on ? Array.from(new Set([...ids, c.id])) : ids.filter((x) => x !== c.id) });
                          }}
                          className="mt-0.5 w-4 h-4 accent-emerald-600 shrink-0"
                        />
                        <span className="min-w-0 text-slate-800 dark:text-slate-200">
                          <b>{c.name}</b> <span className="font-mono text-[11px]">{c.phone}</span>
                          <span className="block text-[10.5px] text-slate-500 dark:text-slate-400">
                            {c.trade || "All channels"} · {c.city && c.city !== "All" ? c.city : "All cities"}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Timer setup */}
              {scheduleData.builtInTimer ? (
                <p className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 text-[11.5px] text-slate-600 dark:text-slate-300">
                  <b className="text-slate-900 dark:text-white">Timer:</b> built into the site. It checks every minute
                  while the site runs on this laptop, so keep the laptop on and the site running at the send times. If
                  the laptop was off, the PDF still goes out once it&apos;s back on, up to 3 hours after the set time.
                </p>
              ) : (
              <details
                className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs text-slate-700 dark:text-slate-300"
                open={!scheduleData.timerConnected}
              >
                <summary className="font-bold cursor-pointer text-slate-900 dark:text-white">
                  Connect the timer (cron-job.org, free)
                </summary>
                <ol className="list-decimal pl-5 space-y-1.5 mt-2">
                  <li>
                    In Vercel › Settings › Environment Variables, add <span className="font-mono">CRON_SECRET</span> with a
                    long random value, then redeploy.{" "}
                    <b className={scheduleData.cronSecretSet ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"}>
                      {scheduleData.cronSecretSet ? "Already set." : "Not set yet."}
                    </b>
                  </li>
                  <li>
                    Create a free account at <b>cron-job.org</b> and add a cron job with this address:
                    <div className="mt-1 p-2 rounded-lg bg-slate-900 text-emerald-300 font-mono text-[11px] break-all">
                      {window.location.origin}/api/whatsapp-schedule/run
                    </div>
                  </li>
                  <li>Set it to run every 5 minutes.</li>
                  <li>
                    Under Advanced › Headers, add a header named <span className="font-mono">Authorization</span> with the
                    value <span className="font-mono">Bearer</span>, a space, then your CRON_SECRET.
                  </li>
                  <li>Save it. Within 5 minutes this panel shows “Timer checked in”.</li>
                </ol>
                <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                  Vercel&apos;s Hobby plan only allows once-a-day timers that can run up to an hour late, so an outside timer
                  checks every 5 minutes instead. If a check is missed, the PDF still goes out on a later check, up to 3 hours
                  after the set time.
                </p>
              </details>
              )}
            </div>

            {/* Footer */}
            <div className="p-3.5 bg-slate-50 dark:bg-slate-900/90 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end">
              <button
                onClick={() => setIsScheduleModalOpen(false)}
                className="px-4 py-2 rounded-xl bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 font-bold text-xs transition cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

