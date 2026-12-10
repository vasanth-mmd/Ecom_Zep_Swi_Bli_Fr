"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { loadDataset } from "@/lib/use-dataset";
import { facetOptions, onlyAvailable, skuOption, dateRangeFilter } from "@/lib/filter-cascade";
import type { WhatsAppContact } from "@/lib/whatsapp-formatter";
import { buildFillRateMatrix, frCellText, FR_STATUSES, type FrBreakdown, type FrBasis, type FrColDim, type FrMetric } from "@/lib/fill-rate-matrix";
import { frCellStyle, downloadFillRatePdf, getFillRatePdfBase64 } from "@/lib/fill-rate-pdf";

/* Dedicated Fill-Rate Report dashboard: the month-on-month fill-rate heatmap
   (reused from the WhatsApp hub) on its own page, with WhatsApp send/broadcast
   to the registered members and a daily auto-send toggle that drives the
   shared scheduler's "fill_rate" slot. Members and the timer are the same ones
   managed in the WhatsApp Automation hub. */

type ScheduleView = {
  configured: boolean;
  builtInTimer: boolean;
  cronSecretSet: boolean;
  timerConnected: boolean;
  lastTickAt: string | null;
  enabled: boolean;
  recipientIds: string[];
  slots: { id: string; name: string; time: string; reportType: string; enabled: boolean }[];
  currentIST: string;
};

const FILL_RATE_SLOT_ID = "fillrate";
const TRADE_SLOT_ID = "fillrate_trade";
const TRADE_WISE_TRADES = ["Swiggy", "Zepto", "Blinkit"];
// Ticked by default (and what the daily auto-send uses)
const TRADE_WISE_DEFAULT = ["Swiggy", "Zepto"];

export default function FillRateReportPage() {
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState("");

  // Report controls
  const [breakdown, setBreakdown] = useState<FrBreakdown>("city");
  const [colDim, setColDim] = useState<FrColDim>("category");
  const [basis, setBasis] = useState<FrBasis>("qty");
  const [metric, setMetric] = useState<FrMetric>("delta");
  // Channels: empty set = all; otherwise the picked ones. Defaults to Swiggy + Zepto.
  const [pickedChannels, setPickedChannels] = useState<Set<string>>(new Set(["Swiggy", "Zepto"]));
  // Custom date range (both set = use it; empty = month-to-date default).
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  // Scope filters (like the FR% Summary bar).
  const [selRegion, setSelRegion] = useState("All");
  const [selCity, setSelCity] = useState("All");
  const [selCategory, setSelCategory] = useState("All");
  const [selSku, setSelSku] = useState("All");
  const [selMonth, setSelMonth] = useState(""); // "" = all / use range; "YYYY-MM" = that month
  // Status filter: fill rate is calculated on these (defaults to the 3 core statuses).
  const [pickedStatuses, setPickedStatuses] = useState<Set<string>>(new Set(FR_STATUSES));
  // When locked, every filter is frozen so the exact shared view can't change by accident.
  const [locked, setLocked] = useState(false);

  // Members + WhatsApp
  const [contacts, setContacts] = useState<WhatsAppContact[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bot, setBot] = useState<{ status: string; phoneNumber: string | null; userName: string | null; configured: boolean } | null>(null);
  const [schedule, setSchedule] = useState<ScheduleView | null>(null);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [sendErrors, setSendErrors] = useState<Record<string, string>>({});
  const [autoTime, setAutoTime] = useState("09:30");
  const [tradeAutoTime, setTradeAutoTime] = useState("09:45");
  // Trades included in the trade-wise broadcast (each gets its own PDFs).
  const [tradeWiseTrades, setTradeWiseTrades] = useState<Set<string>>(new Set(TRADE_WISE_DEFAULT));

  const flash = (m: string, ms = 4000) => {
    setNotice(m);
    setTimeout(() => setNotice(""), ms);
  };

  useEffect(() => {
    loadDataset()
      .then((d: any) => setData(d))
      .catch((e: any) => setErr(e?.message || "Could not load data"));
  }, []);

  const loadContacts = useCallback(async () => {
    try {
      const r = await fetch("/api/whatsapp-recipients");
      const j = await r.json();
      if (Array.isArray(j.contacts)) setContacts(j.contacts);
      else setContacts([]);
    } catch {
      setContacts([]);
    }
  }, []);

  const loadSchedule = useCallback(async () => {
    try {
      const r = await fetch("/api/whatsapp-schedule");
      const j = await r.json();
      if (!j.error) {
        setSchedule(j);
        const slot = (j.slots || []).find((s: any) => s.id === FILL_RATE_SLOT_ID);
        if (slot?.time) setAutoTime(slot.time);
        const tslot = (j.slots || []).find((s: any) => s.id === TRADE_SLOT_ID);
        if (tslot?.time) setTradeAutoTime(tslot.time);
        setSelected(new Set(j.recipientIds || []));
      }
    } catch {}
  }, []);

  const loadBot = useCallback(async () => {
    try {
      const r = await fetch("/api/whatsapp-bot/status");
      const j = await r.json();
      if (!j.error) setBot(j);
    } catch {}
  }, []);

  useEffect(() => {
    loadContacts();
    loadSchedule();
    loadBot();
    const t = setInterval(() => {
      if (!document.hidden) {
        loadBot();
        loadSchedule();
      }
    }, 30000);
    return () => clearInterval(t);
  }, [loadContacts, loadSchedule, loadBot]);

  const allChannels: string[] = useMemo(() => data?.dims?.trade || [], [data]);
  const allRegions: string[] = useMemo(() => data?.dims?.region || [], [data]);
  const allCities: string[] = useMemo(() => data?.dims?.city || [], [data]);
  const allCategories: string[] = useMemo(() => data?.dims?.category || [], [data]);
  const allSkus: string[] = useMemo(() => data?.dims?.sku || [], [data]);
  const allStatuses: string[] = useMemo(() => data?.dims?.status || [], [data]);
  const onlyChannels = pickedChannels.size === 0 || pickedChannels.size === allChannels.length ? undefined : Array.from(pickedChannels);
  const onlyStatuses = useMemo(() => Array.from(pickedStatuses), [pickedStatuses]);
  const onlyStatusesKey = onlyStatuses.join(",");
  const onlyChannelsKey = onlyChannels ? onlyChannels.join(",") : "";
  const rangeSet = Boolean(fromDate && toDate);

  // Months present in the data, newest first — for the Month quick-filter.
  const monthOptions = useMemo(() => {
    const dmin = String(data?.meta?.date_min || "").replace(/[^0-9]/g, "");
    const dmax = String(data?.meta?.date_max || "").replace(/[^0-9]/g, "");
    if (dmin.length !== 8 || dmax.length !== 8) return [] as { key: string; label: string }[];
    const MN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const out: { key: string; label: string }[] = [];
    let y = +dmin.slice(0, 4), m = +dmin.slice(4, 6);
    const ey = +dmax.slice(0, 4), em = +dmax.slice(4, 6);
    while (y < ey || (y === ey && m <= em)) {
      out.push({ key: `${y}-${String(m).padStart(2, "0")}`, label: `${MN[m - 1]} ${y}` });
      if (++m > 12) { m = 1; y++; }
    }
    return out.reverse();
  }, [data]);

  // Connected filters: each list holds only the values left by the other filters
  // (channels, PO statuses and date range included): Category = Paneer -> only Paneer SKUs
  const facets = useMemo(
    () =>
      facetOptions(
        data,
        {
          trade: onlyChannels,
          status: onlyStatuses.length ? onlyStatuses : FR_STATUSES,
          region: selRegion,
          city: selCity,
          category: selCategory,
          sku: selSku,
        },
        rangeSet ? dateRangeFilter(fromDate, toDate) : undefined
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, onlyChannelsKey, onlyStatusesKey, selRegion, selCity, selCategory, selSku, rangeSet, fromDate, toDate]
  );

  const scope = {
    selectedRegion: selRegion,
    selectedCity: selCity,
    selectedCategory: selCategory,
    selectedSku: selSku,
  };

  const frMatrix = useMemo(() => {
    if (!data) return null;
    return buildFillRateMatrix(data, {
      breakdown,
      colDim,
      basis,
      metric,
      anchorDate: data.meta?.date_max,
      fromDate: fromDate || undefined,
      toDate: toDate || undefined,
      onlyChannels,
      onlyStatuses,
      selectedRegion: selRegion,
      selectedCity: selCity,
      selectedCategory: selCategory,
      selectedSku: selSku,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, breakdown, colDim, basis, metric, fromDate, toDate, onlyChannelsKey, onlyStatusesKey, selRegion, selCity, selCategory, selSku]);

  const pdfOpts = () => ({
    breakdown,
    colDim,
    basis,
    metric,
    anchorDate: data?.meta?.date_max,
    fromDate: fromDate || undefined,
    toDate: toDate || undefined,
    onlyChannels,
    onlyStatuses,
    ...scope,
    maxRows: breakdown === "sku" ? 45 : undefined,
  });

  // Date quick-presets, computed off the latest data date.
  const applyPreset = (kind: "7D" | "30D" | "MTD" | "All") => {
    setSelMonth("");
    const dm = String(data?.meta?.date_max || "").replace(/[^0-9]/g, "");
    if (kind === "All") { setFromDate(""); setToDate(""); return; }
    if (dm.length !== 8) return;
    const to = `${dm.slice(0, 4)}-${dm.slice(4, 6)}-${dm.slice(6, 8)}`;
    if (kind === "MTD") { setFromDate(`${dm.slice(0, 4)}-${dm.slice(4, 6)}-01`); setToDate(to); return; }
    const span = kind === "7D" ? 6 : 29;
    const s = new Date(Date.UTC(+dm.slice(0, 4), +dm.slice(4, 6) - 1, +dm.slice(6, 8) - span));
    setFromDate(`${s.getUTCFullYear()}-${String(s.getUTCMonth() + 1).padStart(2, "0")}-${String(s.getUTCDate()).padStart(2, "0")}`);
    setToDate(to);
  };

  const applyMonth = (key: string) => {
    setSelMonth(key);
    if (!key) { setFromDate(""); setToDate(""); return; }
    const [y, m] = key.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    setFromDate(`${key}-01`);
    setToDate(`${key}-${String(last).padStart(2, "0")}`);
  };

  const resetFilters = () => {
    setFromDate(""); setToDate(""); setSelMonth("");
    setSelRegion("All"); setSelCity("All"); setSelCategory("All"); setSelSku("All");
    setPickedStatuses(new Set(FR_STATUSES));
    setPickedChannels(new Set(["Swiggy", "Zepto"]));
    setMetric("delta");
  };

  const toggleStatus = (s: string) =>
    setPickedStatuses((prev) => {
      const next = new Set(prev.size === 0 ? allStatuses : prev);
      next.has(s) ? next.delete(s) : next.add(s);
      return next;
    });

  const currentMonthFr = () => {
    const dm = String(data?.meta?.date_max || "").replace(/[^0-9]/g, "");
    if (dm.length !== 8) return;
    let yr = +dm.slice(0, 4);
    let mo = +dm.slice(4, 6);
    let day = +dm.slice(6, 8);
    // Early in a new month the current month has almost no data (and no GRN yet),
    // so show the last complete month's fill rate instead of a near-empty window.
    if (day <= 5) {
      if (mo === 1) { yr -= 1; mo = 12; } else { mo -= 1; }
      day = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    }
    const mm = String(mo).padStart(2, "0");
    setMetric("fillrate");
    setFromDate(`${yr}-${mm}-01`);
    setToDate(`${yr}-${mm}-${String(day).padStart(2, "0")}`);
  };

  const toggleContact = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const downloadPdf = () => {
    if (!data) return;
    try {
      const tag = (data.meta?.date_max || "").replace(/-/g, "");
      downloadFillRatePdf(data, pdfOpts(), `MilkyMist_FillRate_${breakdown}_${tag}.pdf`);
      flash("📄 PDF downloaded");
    } catch (e: any) {
      flash(`⚠️ Could not create the PDF: ${e.message}`, 8000);
    }
  };

  const sendOne = async (c: WhatsAppContact): Promise<"sent" | "failed" | "not_configured"> => {
    let pdfBase64: string;
    try {
      pdfBase64 = getFillRatePdfBase64(data, { ...pdfOpts(), recipientName: c.name, recipientPhone: c.phone });
    } catch (e: any) {
      setSendErrors((p) => ({ ...p, [c.id]: e.message }));
      return "failed";
    }
    const tag = (data.meta?.date_max || "").replace(/-/g, "");
    const dim = breakdown.charAt(0).toUpperCase() + breakdown.slice(1);
    const caption = `📊 *MILKY MIST DAIRY FOODS LTD*\n📌 *FILL-RATE HEATMAP — ${dim.toUpperCase()} × ${colDim === "category" ? "CATEGORY" : "CHANNEL"}*\n🗓️ ${frMatrix?.periods.curLabel} vs ${frMatrix?.periods.lastLabel} · ${basis === "qty" ? "by quantity" : "by value"}\n👤 ${c.name} (${c.role})`;
    try {
      const res = await fetch("/api/whatsapp-send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: c.phone, contactName: c.name, pdfBase64, fileName: `MilkyMist_FillRate_${breakdown}_${tag}.pdf`, caption, reportLabel: `fill-rate heatmap by ${breakdown}` }),
      });
      const j = await res.json().catch(() => ({}));
      if (res.ok && j.success) {
        setSendErrors(({ [c.id]: _, ...rest }) => rest);
        return "sent";
      }
      if (j.configured === false) return "not_configured";
      setSendErrors((p) => ({ ...p, [c.id]: j.error || "WhatsApp did not accept the message." }));
      return "failed";
    } catch (e: any) {
      setSendErrors((p) => ({ ...p, [c.id]: e.message }));
      return "failed";
    }
  };

  const sendToSelected = async () => {
    if (!data) return;
    const targets = (contacts || []).filter((c) => selected.has(c.id));
    if (!targets.length) return flash("⚠️ Tick at least one member first.", 5000);
    setBusy(true);
    let sent = 0,
      failed = 0;
    for (const c of targets) {
      const o = await sendOne(c);
      if (o === "not_configured") {
        setBusy(false);
        return flash("⚠️ WhatsApp isn't connected. Open the WhatsApp hub → Details to link it.", 9000);
      }
      o === "sent" ? sent++ : failed++;
    }
    setBusy(false);
    flash(failed ? `⚠️ Sent ${sent}, failed ${failed}. Reasons under each name.` : `✅ Sent to all ${sent} selected`, failed ? 10000 : 4000);
  };

  // Save the daily auto-send: enable/disable the shared "fill_rate" slot, its
  // time, and the ticked members as the schedule recipients.
  const saveAutoSend = async (enable: boolean) => {
    setBusy(true);
    try {
      const res = await fetch("/api/whatsapp-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save",
          ...(enable ? { enabled: true } : {}), // turning on also arms the shared timer
          slots: [{ id: FILL_RATE_SLOT_ID, time: autoTime, enabled: enable }],
          recipientIds: Array.from(selected),
        }),
      });
      const j = await res.json();
      if (res.ok && j.success !== false) {
        setSchedule(j);
        flash(enable ? `✅ Daily auto-send ON at ${autoTime} to ${selected.size} member(s)` : "Daily auto-send turned off");
      } else {
        flash(`⚠️ ${j.error || "Could not save"}`, 8000);
      }
    } catch (e: any) {
      flash(`⚠️ ${e.message}`, 8000);
    } finally {
      setBusy(false);
    }
  };

  const fillRateSlot = schedule?.slots?.find((s) => s.id === FILL_RATE_SLOT_ID);
  const autoOn = Boolean(schedule?.enabled && fillRateSlot?.enabled);
  const tradeSlot = schedule?.slots?.find((s) => s.id === TRADE_SLOT_ID);
  const tradeAutoOn = Boolean(schedule?.enabled && tradeSlot?.enabled);

  const toggleTradeWise = (tr: string) =>
    setTradeWiseTrades((prev) => {
      const next = new Set(prev);
      next.has(tr) ? next.delete(tr) : next.add(tr);
      return next;
    });

  // Trade-wise broadcast: for each picked trade, send a month-on-month City heatmap
  // and a day-wise comparison PDF to every ticked member (keeps the page's scope filters).
  const sendTradeWiseNow = async () => {
    if (!data) return;
    const targets = (contacts || []).filter((c) => selected.has(c.id));
    if (!targets.length) return flash("⚠️ Tick at least one member first.", 5000);
    const trades = TRADE_WISE_TRADES.filter((t) => tradeWiseTrades.has(t));
    if (!trades.length) return flash("⚠️ Pick at least one trade (Swiggy / Zepto / Blinkit).", 5000);
    const variants: { breakdown: FrBreakdown; label: string; fnm: string }[] = [
      { breakdown: "city", label: "CITY × CATEGORY (MONTH-ON-MONTH)", fnm: "City_MoM" },
      { breakdown: "day", label: "DAY-WISE (THIS MONTH vs LAST)", fnm: "DayWise" },
    ];
    const tag = (data.meta?.date_max || "").replace(/-/g, "");
    setBusy(true);
    let sent = 0,
      failed = 0;
    for (const c of targets) {
      for (const tr of trades) {
        for (const v of variants) {
          let pdfBase64: string;
          try {
            pdfBase64 = getFillRatePdfBase64(data, {
              breakdown: v.breakdown,
              colDim: "category",
              basis,
              metric: "delta",
              anchorDate: data.meta?.date_max,
              onlyChannels: [tr],
              onlyStatuses,
              ...scope,
              maxRows: v.breakdown === "day" ? 45 : 60,
              recipientName: c.name,
              recipientPhone: c.phone,
            });
          } catch (e: any) {
            failed++;
            setSendErrors((p) => ({ ...p, [c.id]: e.message }));
            continue;
          }
          const caption = `📊 *MILKY MIST DAIRY FOODS LTD*\n📌 *${tr.toUpperCase()} — FILL-RATE ${v.label}*\n🗓️ ${frMatrix?.periods.curLabel} vs ${frMatrix?.periods.lastLabel} · by ${basis === "qty" ? "quantity" : "value"}\n👤 ${c.name} (${c.role})`;
          try {
            const res = await fetch("/api/whatsapp-send", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ phone: c.phone, contactName: c.name, pdfBase64, fileName: `MilkyMist_FillRate_${tr}_${v.fnm}_${tag}.pdf`, caption, reportLabel: `${tr} fill-rate ${v.fnm}` }),
            });
            const j = await res.json().catch(() => ({}));
            if (res.ok && j.success) {
              sent++;
              setSendErrors(({ [c.id]: _, ...rest }) => rest);
            } else if (j.configured === false) {
              setBusy(false);
              return flash("⚠️ WhatsApp isn't connected. Open the WhatsApp hub → Details to link it.", 9000);
            } else {
              failed++;
              setSendErrors((p) => ({ ...p, [c.id]: j.error || "WhatsApp did not accept the message." }));
            }
          } catch (e: any) {
            failed++;
            setSendErrors((p) => ({ ...p, [c.id]: e.message }));
          }
        }
      }
    }
    setBusy(false);
    flash(failed ? `⚠️ Sent ${sent} PDFs, ${failed} failed. Reasons under each name.` : `✅ Sent ${sent} trade-wise PDFs to ${targets.length} member(s)`, failed ? 10000 : 5000);
  };

  // Daily trade-wise auto-send: drives the shared scheduler's "fillrate_trade" slot.
  const saveTradeAutoSend = async (enable: boolean) => {
    setBusy(true);
    try {
      const res = await fetch("/api/whatsapp-schedule", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "save",
          ...(enable ? { enabled: true } : {}),
          slots: [{ id: TRADE_SLOT_ID, time: tradeAutoTime, enabled: enable }],
          recipientIds: Array.from(selected),
        }),
      });
      const j = await res.json();
      if (res.ok && j.success !== false) {
        setSchedule(j);
        flash(enable ? `✅ Daily trade-wise auto-send ON at ${tradeAutoTime} to ${selected.size} member(s)` : "Daily trade-wise auto-send turned off");
      } else {
        flash(`⚠️ ${j.error || "Could not save"}`, 8000);
      }
    } catch (e: any) {
      flash(`⚠️ ${e.message}`, 8000);
    } finally {
      setBusy(false);
    }
  };

  if (err) return <div className="p-8 text-rose-600 font-bold">Could not load data: {err}</div>;
  if (!data) return <div className="p-8 text-slate-500">Loading fill-rate data…</div>;

  return (
    <div className="p-4 sm:p-6 space-y-4 max-w-[1400px] mx-auto">
      {/* Header */}
      <div className="rounded-2xl p-5 bg-gradient-to-r from-indigo-700 via-blue-700 to-indigo-800 text-white shadow-lg">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-white/20 border border-white/30 flex items-center justify-center text-2xl">📊</div>
            <div>
              <h1 className="text-lg sm:text-xl font-black">Fill-Rate Report &amp; Daily Auto-Send</h1>
              <p className="text-[12px] text-indigo-100 mt-0.5">
                Month-on-month fill rate ({frMatrix?.periods.curLabel} vs {frMatrix?.periods.lastLabel}) by {breakdown} × {colDim}. Share once or schedule it daily to your registered members.
              </p>
            </div>
          </div>
          <div className="text-right text-[11px]">
            {bot?.status === "connected" ? (
              <span className="px-3 py-1.5 rounded-xl bg-emerald-500/30 border border-emerald-300/40 font-bold">
                ✓ Sending from {bot.phoneNumber}
                {bot.userName ? ` (${bot.userName})` : ""}
              </span>
            ) : (
              <span className="px-3 py-1.5 rounded-xl bg-amber-500/30 border border-amber-300/40 font-bold">WhatsApp not connected — link it in the hub</span>
            )}
          </div>
        </div>
      </div>

      {notice && <div className="rounded-xl px-4 py-2.5 bg-slate-900 text-white text-sm font-bold shadow">{notice}</div>}

      {/* Controls */}
      <div className="rounded-2xl p-4 bg-white dark:bg-[#071727] border border-slate-200 dark:border-slate-800 shadow-sm space-y-3">
        {/* Lock bar — freeze the filters so the shared view can't change */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="text-[11px] font-bold">
            {locked ? (
              <span className="text-amber-600 dark:text-amber-400">🔒 Filters locked — this exact view is what gets shared to WhatsApp.</span>
            ) : (
              <span className="text-slate-400">Set the filters, then lock them before sharing so the view can’t change.</span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={resetFilters} disabled={locked} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed">Reset filters</button>
            <button onClick={() => setLocked((v) => !v)} className={`px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer ${locked ? "bg-emerald-600 text-white" : "bg-indigo-600 text-white"}`}>
              {locked ? "🔓 Unlock filters" : "🔒 Lock filters"}
            </button>
          </div>
        </div>

        <fieldset disabled={locked} className={`space-y-3 border-0 p-0 m-0 min-w-0 ${locked ? "opacity-60" : ""}`}>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <Control label="Metric">
            {([["delta", "Change (pts)"], ["fillrate", "Fill rate %"]] as [FrMetric, string][]).map(([v, l]) => (
              <Pill key={v} active={metric === v} color="indigo" onClick={() => setMetric(v)}>{l}</Pill>
            ))}
          </Control>
          <Control label="Rows">
            {([["city", "City"], ["region", "Region"], ["sku", "SKU"], ["day", "Day"]] as [FrBreakdown, string][]).map(([v, l]) => (
              <Pill key={v} active={breakdown === v} color="indigo" onClick={() => setBreakdown(v)}>{l}</Pill>
            ))}
          </Control>
          <Control label="Columns">
            {([["category", "Category"], ["channel", "Channel"]] as [FrColDim, string][]).map(([v, l]) => (
              <Pill key={v} active={colDim === v} color="blue" onClick={() => setColDim(v)}>{l}</Pill>
            ))}
          </Control>
          <Control label="Basis">
            {([["qty", "By Qty"], ["value", "By Value"]] as [FrBasis, string][]).map(([v, l]) => (
              <Pill key={v} active={basis === v} color="emerald" onClick={() => setBasis(v)}>{l}</Pill>
            ))}
          </Control>
        </div>

        {/* Trade / channels — pick individually, or quick presets */}
        <Control label="Trade">
          <Pill active={pickedChannels.size === 2 && pickedChannels.has("Swiggy") && pickedChannels.has("Zepto")} color="fuchsia" onClick={() => setPickedChannels(new Set(["Swiggy", "Zepto"]))}>Swiggy + Zepto</Pill>
          <Pill active={pickedChannels.size === 0 || pickedChannels.size === allChannels.length} color="fuchsia" onClick={() => setPickedChannels(new Set())}>All</Pill>
          <span className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />
          {allChannels.map((ch) => {
            const on = pickedChannels.size === 0 ? true : pickedChannels.has(ch);
            return (
              <button
                key={ch}
                onClick={() =>
                  setPickedChannels((prev) => {
                    // From "all" (empty set) start with the full list, then toggle.
                    const base = prev.size === 0 ? new Set(allChannels) : new Set(prev);
                    base.has(ch) ? base.delete(ch) : base.add(ch);
                    return base;
                  })
                }
                className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${on ? "bg-fuchsia-600 text-white shadow-xs" : "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-200"}`}
              >
                {ch}
              </button>
            );
          })}
        </Control>

        {/* Scope — Region / City / Category / SKU / Month */}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <FilterSelect label="Region" value={selRegion} onChange={setSelRegion} options={onlyAvailable(allRegions, facets.region)} />
          <FilterSelect label="City" value={selCity} onChange={setSelCity} options={onlyAvailable(allCities, facets.city)} />
          <FilterSelect label="Category" value={selCategory} onChange={setSelCategory} options={onlyAvailable(allCategories, facets.category)} />
          <FilterSelect label="SKU" value={selSku} onChange={setSelSku} options={onlyAvailable(allSkus, facets.sku)} labelOf={skuSelectLabel} />
          <label className="flex items-center gap-1.5">
            <span className="text-[10px] font-black text-slate-400 uppercase">Month</span>
            <select value={selMonth} onChange={(e) => applyMonth(e.target.value)} className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold">
              <option value="">All</option>
              {monthOptions.map((m) => (<option key={m.key} value={m.key}>{m.label}</option>))}
            </select>
          </label>
        </div>

        {/* Status — fill rate is calculated on the ticked statuses (defaults to the core ones) */}
        <Control label="Status">
          <Pill active={pickedStatuses.size === FR_STATUSES.length && FR_STATUSES.every((s) => pickedStatuses.has(s))} color="emerald" onClick={() => setPickedStatuses(new Set(FR_STATUSES))}>Core</Pill>
          <Pill active={allStatuses.length > 0 && pickedStatuses.size === allStatuses.length} color="emerald" onClick={() => setPickedStatuses(new Set(allStatuses))}>All</Pill>
          <span className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />
          {allStatuses.map((s) => {
            const on = pickedStatuses.has(s);
            return (
              <button key={s} onClick={() => toggleStatus(s)} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition cursor-pointer ${on ? "bg-emerald-600 text-white shadow-xs" : "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-200"}`}>{s}</button>
            );
          })}
        </Control>

        {/* Date range — quick presets + custom window */}
        <Control label="Date range">
          {(["7D", "30D", "MTD", "All"] as const).map((k) => (
            <Pill key={k} active={false} color="blue" onClick={() => applyPreset(k)}>{k}</Pill>
          ))}
          <span className="w-px h-5 bg-slate-200 dark:bg-slate-700 mx-1" />
          <input type="date" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setSelMonth(""); }} className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono" />
          <span className="text-slate-400 text-xs">→</span>
          <input type="date" value={toDate} onChange={(e) => { setToDate(e.target.value); setSelMonth(""); }} className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-mono" />
          <Pill active={false} color="emerald" onClick={currentMonthFr}>📅 Latest-month FR%</Pill>
          <span className="text-[11px] text-slate-400">
            {rangeSet ? `Window: ${fromDate} → ${toDate}` : frMatrix ? `Default: ${frMatrix.periods.curLabel} vs ${frMatrix.periods.lastLabel}` : "Default: latest month vs previous"}
          </span>
        </Control>
        </fieldset>
      </div>

      {/* Heatmap */}
      <div className="rounded-2xl bg-white dark:bg-[#071727] border border-slate-200 dark:border-slate-800 shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 flex-wrap text-[11px]">
          <span className="text-slate-500 dark:text-slate-400">
            {basis === "qty" ? "GRN qty ÷ PO qty" : "GRN ₹ ÷ PO ₹"} · {frMatrix?.scopeLabel} ·{" "}
            {metric === "fillrate" ? `fill rate % (${frMatrix?.periods.curLabel})` : "change in points"}
          </span>
          <span className="font-bold text-amber-600 dark:text-amber-400">
            {frMatrix ? `${frMatrix.summary.rowsBelow} of ${frMatrix.rows.length} below ${metric === "fillrate" ? "90%" : "last period"}` : ""}
          </span>
        </div>
        {!frMatrix ? (
          <div className="p-8 text-center text-slate-500 text-sm">No fill-rate data for this selection.</div>
        ) : (
          <div className="overflow-auto max-h-[520px]">
            <table className="w-full text-right border-collapse text-[11px]">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-800 text-white font-black uppercase tracking-wide">
                  <th className="p-2 text-left sticky left-0 bg-slate-800 z-20 min-w-[110px] capitalize">{breakdown}</th>
                  {frMatrix.columns.map((c) => (
                    <th key={c} className="p-2 min-w-[60px]">{c}</th>
                  ))}
                  <th className="p-2 min-w-[70px] bg-slate-900">Overall</th>
                  <th className="p-2 min-w-[52px] bg-slate-900 text-center">Below</th>
                </tr>
              </thead>
              <tbody className="font-mono">
                {[frMatrix.totalRow, ...frMatrix.rows.slice(0, 80)].map((row, ri) => {
                  const isTotal = ri === 0;
                  return (
                    <tr key={row.label + ri}>
                      <td className={`p-2 text-left font-sans font-bold sticky left-0 z-10 ${isTotal ? "bg-indigo-100 dark:bg-indigo-950 text-indigo-900 dark:text-indigo-200" : "bg-white dark:bg-[#071727] text-slate-800 dark:text-slate-200"}`}>
                        {isTotal ? "ALL" : row.label}
                      </td>
                      {[...row.cells, row.overall].map((cell, ci) => {
                        const st = frCellStyle(cell);
                        const isOverall = ci === row.cells.length;
                        const isEmpty = cell.state === "empty";
                        return (
                          <td
                            key={ci}
                            className={`p-2 ${isOverall ? "font-black border-l-2 border-slate-300 dark:border-slate-700" : ""} ${isEmpty ? "bg-slate-100 dark:bg-slate-800/50 text-center text-slate-400 dark:text-slate-500 font-bold" : ""}`}
                            style={{
                              backgroundColor: isEmpty ? undefined : st.fill ? `rgb(${st.fill[0]},${st.fill[1]},${st.fill[2]})` : undefined,
                              color: isEmpty ? undefined : `rgb(${st.text[0]},${st.text[1]},${st.text[2]})`,
                              fontWeight: isEmpty ? undefined : st.bold ? 800 : undefined,
                            }}
                          >
                            {frCellText(cell)}
                          </td>
                        );
                      })}
                      <td className={`p-2 text-center font-sans font-bold border-l-2 border-slate-300 dark:border-slate-700 ${isTotal ? "bg-indigo-100 dark:bg-indigo-950 text-indigo-900 dark:text-indigo-200" : "text-slate-500 dark:text-slate-400"}`}>
                        {row.belowCount}/{row.activeCount}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="px-4 py-2 text-[10px] text-slate-500 dark:text-slate-400 border-t border-slate-200 dark:border-slate-800">
          {metric === "fillrate" ? (
            <>Fill rate % for the period (GRN ÷ PO). <b className="text-green-600 dark:text-green-400">Green = high (≥90%)</b> · <b className="text-rose-600 dark:text-rose-400">Red = low</b> · grey = no orders. Lowest first.</>
          ) : (
            <>Change in fill rate vs last period (points). <b className="text-blue-600 dark:text-blue-400">Blue = improved</b> · <b className="text-rose-600 dark:text-rose-400">Red = dropped</b> · grey = no orders · dark-red “—” = none this period · NEW = new. Biggest drops first.</>
          )}
        </div>
      </div>

      {/* Members + actions */}
      <div className="grid lg:grid-cols-[1fr_320px] gap-4">
        <div className="rounded-2xl bg-white dark:bg-[#071727] border border-slate-200 dark:border-slate-800 shadow-sm p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-black text-slate-900 dark:text-white text-sm">Registered members</h2>
            <div className="flex items-center gap-2 text-[11px]">
              <button className="font-bold text-indigo-600 dark:text-indigo-400 cursor-pointer" onClick={() => setSelected(new Set((contacts || []).map((c) => c.id)))}>Tick all</button>
              <button className="font-bold text-slate-500 cursor-pointer" onClick={() => setSelected(new Set())}>Clear</button>
            </div>
          </div>
          {contacts === null ? (
            <div className="text-xs text-slate-500 py-4">Loading members…</div>
          ) : contacts.length === 0 ? (
            <div className="text-xs text-slate-500 py-4">
              No members yet. Add them in <a className="text-indigo-600 font-bold underline" href="/dashboard/whatsapp-reports">WhatsApp Automation</a> — they’re shared here.
            </div>
          ) : (
            <div className="max-h-[260px] overflow-auto divide-y divide-slate-100 dark:divide-slate-800">
              {contacts.map((c) => (
                <label key={c.id} className="flex items-center gap-3 py-2 cursor-pointer">
                  <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggleContact(c.id)} className="w-4 h-4 accent-indigo-600" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-200 truncate">{c.name} <span className="text-slate-400 font-normal">· {c.role}</span></div>
                    <div className="text-[11px] text-slate-500">{c.phone}</div>
                    {sendErrors[c.id] && <div className="text-[11px] text-rose-600 font-medium">Not sent: {sendErrors[c.id]}</div>}
                  </div>
                </label>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2 flex-wrap pt-2 border-t border-slate-200 dark:border-slate-800">
            <button onClick={downloadPdf} className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-black cursor-pointer">📄 Download PDF</button>
            <button onClick={sendToSelected} disabled={busy} className="px-4 py-2 rounded-xl bg-gradient-to-r from-indigo-600 to-blue-700 text-white text-xs font-black cursor-pointer disabled:opacity-50">
              ⚡ Send to selected ({selected.size})
            </button>
          </div>
        </div>

        {/* Daily auto-send */}
        <div className="rounded-2xl bg-white dark:bg-[#071727] border-2 border-indigo-500/40 shadow-sm p-4 space-y-3">
          <h2 className="font-black text-slate-900 dark:text-white text-sm flex items-center gap-2">⏰ Daily auto-send</h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Sends this heatmap (City × Category, Swiggy + Zepto) every day to the ticked members, using the shared daily timer.
          </p>
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Time (IST)</span>
            <input type="time" value={autoTime} onChange={(e) => setAutoTime(e.target.value)} className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono" />
          </div>
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
            <span className="text-xs font-bold">{autoOn ? "✅ Daily send is ON" : "Daily send is off"}</span>
            <button
              onClick={() => saveAutoSend(!autoOn)}
              disabled={busy || selected.size === 0}
              className={`px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer disabled:opacity-50 ${autoOn ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300" : "bg-emerald-600 text-white"}`}
            >
              {autoOn ? "Turn off" : "Turn on"}
            </button>
          </div>
          {autoOn && (
            <button onClick={() => saveAutoSend(true)} disabled={busy} className="w-full px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold cursor-pointer">
              Save time &amp; recipients
            </button>
          )}
          <button onClick={sendToSelected} disabled={busy || selected.size === 0} className="w-full px-3 py-2 rounded-xl bg-gradient-to-r from-fuchsia-600 to-purple-700 text-white text-xs font-black cursor-pointer disabled:opacity-50">
            📢 Send now to ticked members
          </button>
          <ul className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1 pt-1">
            <li>{schedule?.timerConnected ? `✓ Timer active (last check ${schedule?.currentIST})` : "! Timer not connected yet"}</li>
            <li>{selected.size > 0 ? `✓ ${selected.size} member(s) will receive it` : "! Tick at least one member"}</li>
            <li>{bot?.status === "connected" ? "✓ WhatsApp connected" : "! WhatsApp not connected (link it in the hub)"}</li>
          </ul>
        </div>
      </div>

      {/* Trade-wise comparison broadcast */}
      <div className="rounded-2xl bg-white dark:bg-[#071727] border-2 border-fuchsia-500/40 shadow-sm p-4 space-y-3">
        <div>
          <h2 className="font-black text-slate-900 dark:text-white text-sm flex items-center gap-2">📣 Trade-wise comparison broadcast</h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            For each trade, sends two PDFs to every ticked member: a month-on-month <b>City × Category</b> heatmap and a <b>Day-wise</b> comparison (this month vs last), keeping the filters above. {basis === "qty" ? "By quantity." : "By value."}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[10px] font-black text-slate-400 uppercase">Trades</span>
          {TRADE_WISE_TRADES.map((tr) => {
            const on = tradeWiseTrades.has(tr);
            return (
              <button key={tr} onClick={() => toggleTradeWise(tr)} className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${on ? "bg-fuchsia-600 text-white shadow-xs" : "bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-200"}`}>
                {on ? "✓ " : ""}{tr}
              </button>
            );
          })}
          <span className="text-[11px] text-slate-400">= {tradeWiseTrades.size * 2} PDF(s) per member</span>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <button onClick={sendTradeWiseNow} disabled={busy || selected.size === 0} className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-fuchsia-600 to-purple-700 text-white text-xs font-black cursor-pointer disabled:opacity-50">
            📣 Send trade-wise now ({selected.size})
          </button>
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">Daily at</span>
              <input type="time" value={tradeAutoTime} onChange={(e) => setTradeAutoTime(e.target.value)} className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-sm font-mono" />
            </div>
            <button
              onClick={() => saveTradeAutoSend(!tradeAutoOn)}
              disabled={busy || selected.size === 0}
              className={`px-3 py-1.5 rounded-lg text-xs font-black cursor-pointer disabled:opacity-50 ${tradeAutoOn ? "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-300" : "bg-emerald-600 text-white"}`}
            >
              {tradeAutoOn ? "Auto-send: ON" : "Turn on daily"}
            </button>
          </div>
        </div>
        <ul className="text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
          <li>{tradeAutoOn ? `✓ Daily trade-wise send ON at ${tradeAutoTime} (Swiggy & Zepto · MoM + Day-wise)` : "Daily trade-wise auto-send is off"}</li>
          <li>The daily job always sends Swiggy &amp; Zepto · by quantity · this month vs last. “Send trade-wise now” uses the trades &amp; filters picked above.</li>
        </ul>
      </div>
    </div>
  );
}

// SKU entries mapped like the Daily PO page: "MMD Item Code · MMD SKU name"
function skuSelectLabel(rawSku: string): string {
  const o = skuOption(rawSku);
  return o.code ? `${o.code} · ${o.label}` : o.label;
}

function FilterSelect({ label, value, onChange, options, labelOf }: { label: string; value: string; onChange: (v: string) => void; options: string[]; labelOf?: (v: string) => string }) {
  return (
    <label className="flex items-center gap-1.5">
      <span className="text-[10px] font-black text-slate-400 uppercase">{label}</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="px-2 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs font-bold max-w-[170px] truncate"
      >
        <option value="All">All</option>
        {options.map((o) => (
          <option key={o} value={o} title={o}>{labelOf ? labelOf(o) : o}</option>
        ))}
      </select>
    </label>
  );
}

function Control({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1.5">
      <span className="text-[10px] font-black text-slate-400 uppercase">{label}</span>
      <div className="flex items-center gap-1">{children}</div>
    </div>
  );
}

function Pill({ active, color, onClick, children }: { active: boolean; color: string; onClick: () => void; children: React.ReactNode }) {
  const on: Record<string, string> = {
    indigo: "bg-indigo-600 text-white",
    blue: "bg-blue-600 text-white",
    fuchsia: "bg-fuchsia-600 text-white",
    emerald: "bg-emerald-600 text-white",
  };
  return (
    <button
      onClick={onClick}
      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${active ? `${on[color]} shadow-xs` : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200"}`}
    >
      {children}
    </button>
  );
}
