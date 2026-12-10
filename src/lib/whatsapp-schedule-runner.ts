import { getDataset } from "./dataset";
import { formatWhatsAppReport, ReportConfig } from "./whatsapp-formatter";
import { getPdfBase64 } from "./pdf-report-generator";
import { getFillRatePdfBase64 } from "./fill-rate-pdf";
import { activeProvider, notSetUpMessage, sendReport } from "./whatsapp-sender";
import { refreshBridgeState } from "./whatsapp-bridge-client";
import { isLinkedSupported } from "./whatsapp-linked";
import { readSettings, ScheduleSlot, SlotRun, SlotRunResult, updateSettings, WhatsAppSettings } from "./whatsapp-settings";

/* ============================================================
   Automatic PDF sending. A timer calls runDueSlots() every few
   minutes: the built-in one (instrumentation.ts) when the site runs on
   the laptop, or cron-job.org → /api/whatsapp-schedule/run on Vercel.
   Each call sends any slot whose time has passed today and hasn't
   been sent yet.
   ============================================================ */

/** A late timer still sends, up to this long after the set time. */
const CATCH_UP_MINUTES = 180;
/** A run still marked "running" after this long is treated as crashed. */
const STALE_RUN_MS = 5 * 60_000;
/** On Vercel, stop before the function time limit; the next call finishes the rest. */
const TIME_BUDGET_MS = 45_000;

export class SkipRun extends Error {}

export function istNow(at = new Date()): { date: string; minutes: number; label: string } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || "00";
  const hh = get("hour");
  const mm = get("minute");
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: +hh * 60 + +mm, label: `${hh}:${mm}` };
}

export const isValidTime = (t: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
const toMinutes = (t: string) => (isValidTime(t) ? +t.slice(0, 2) * 60 + +t.slice(3) : -1);

const isStale = (run: SlotRun) => run.status === "running" && Date.now() - Date.parse(run.startedAt) > STALE_RUN_MS;

/** Slots that should be sent now: time passed today (within the catch-up window) and not finished today. */
export function dueSlots(s: WhatsAppSettings, now = istNow()): ScheduleSlot[] {
  if (!s.schedule.enabled) return [];
  return s.schedule.slots.filter((slot) => {
    const at = toMinutes(slot.time);
    if (!slot.enabled || at < 0) return false;
    const late = now.minutes - at;
    if (late < 0 || late > CATCH_UP_MINUTES) return false;
    const run = s.runs[slot.id];
    if (!run || run.date !== now.date) return true;
    return run.status === "partial" || isStale(run);
  });
}

const REPORT_NAMES: Record<ScheduleSlot["reportType"], string> = {
  po_raising: "PO raising report",
  po_expiry: "PO expiry report",
  category_po_details: "Category PO details report",
  city_yogurt_po: "City Yogurt PO details report",
  fill_rate: "Fill-rate heatmap (City × Category)",
  fill_rate_trade: "Trade-wise fill-rate (MoM + Day-wise)",
};

/** The trade-wise set: for each trade, a month-on-month City heatmap and a day-wise comparison. */
function tradeFillRateJobs(data: any, reportDate: string, c: { name: string; phone: string }): { b64: string; filename: string; title: string }[] {
  const trades = ["Swiggy", "Zepto"];
  const safe = c.name.replace(/\s+/g, "_");
  const jobs: { b64: string; filename: string; title: string }[] = [];
  for (const tr of trades) {
    const common = { colDim: "category" as const, basis: "qty" as const, metric: "delta" as const, anchorDate: reportDate, onlyChannels: [tr], recipientName: c.name, recipientPhone: c.phone };
    jobs.push({
      b64: getFillRatePdfBase64(data, { ...common, breakdown: "city" }),
      filename: `MilkyMist_FillRate_${tr}_City_MoM_${safe}_${reportDate}.pdf`,
      title: `📊 ${tr.toUpperCase()} — FILL-RATE CITY × CATEGORY (MONTH-ON-MONTH)`,
    });
    jobs.push({
      b64: getFillRatePdfBase64(data, { ...common, breakdown: "day", maxRows: 45 }),
      filename: `MilkyMist_FillRate_${tr}_DayWise_${safe}_${reportDate}.pdf`,
      title: `📆 ${tr.toUpperCase()} — FILL-RATE DAY-WISE (THIS MONTH vs LAST)`,
    });
  }
  return jobs;
}

/**
 * Sends one slot's PDF to every ticked recipient.
 * trigger "schedule" resumes an unfinished run for today; "manual" (Send now) starts over.
 * dryRun builds every PDF but sends nothing and records nothing.
 */
export async function runSlot(
  slotId: string,
  opts: { trigger: "schedule" | "manual"; dryRun?: boolean }
): Promise<SlotRun> {
  const settings = await readSettings();
  const slot = settings.schedule.slots.find((s) => s.id === slotId);
  if (!slot) throw new SkipRun(`Unknown schedule slot "${slotId}".`);

  const recipients = (settings.contacts || []).filter((c) => settings.schedule.recipientIds.includes(c.id));
  if (!recipients.length) throw new SkipRun("No one is ticked to receive automatic PDFs.");
  if (!opts.dryRun) await refreshBridgeState(); // let the bridge count as ready
  if (!opts.dryRun && !activeProvider()) throw new SkipRun(notSetUpMessage());

  const today = istNow().date;
  let run: SlotRun = {
    date: today,
    status: "running",
    trigger: opts.trigger,
    startedAt: new Date().toISOString(),
    sent: 0,
    failed: 0,
    results: [],
  };

  if (!opts.dryRun) {
    // Claim the slot first so two overlapping timer calls can't both send it.
    await updateSettings((s) => {
      const prev = s.runs[slotId];
      if (prev?.status === "running" && !isStale(prev)) throw new SkipRun("This report is already being sent.");
      if (opts.trigger === "schedule" && prev?.date === today) {
        if (prev.status === "done") throw new SkipRun("Already sent today.");
        // Continue an unfinished run: keep who already received it.
        run.results = prev.results.filter((r) => r.ok);
      }
      s.runs[slotId] = run;
    });
  }

  const started = Date.now();
  const done = new Set(run.results.map((r) => r.id));
  const data = await getDataset();
  const reportDate = data.meta?.date_max || today;
  let outOfTime = false;

  for (const c of recipients) {
    if (done.has(c.id)) continue;
    if (!isLinkedSupported() && Date.now() - started > TIME_BUDGET_MS) {
      outOfTime = true;
      break;
    }
    const result: SlotRunResult = { id: c.id, name: c.name, phone: c.phone, ok: false };
    try {
      const trade = c.trade || "All";

      // Trade-wise set: Swiggy & Zepto, each with a month-on-month City heatmap and a
      // day-wise comparison — several PDFs to this one recipient.
      if (slot.reportType === "fill_rate_trade") {
        const jobs = tradeFillRateJobs(data, reportDate, c);
        if (opts.dryRun) {
          const kb = jobs.reduce((n, j) => n + Math.max(1, Math.round(Buffer.from(j.b64, "base64").length / 1024)), 0);
          result.ok = true;
          result.note = `${jobs.length} PDFs ready (${kb} KB), not sent`;
        } else {
          let ok = 0;
          for (const j of jobs) {
            const sent = await sendReport({
              to: c.phone,
              recipientName: c.name,
              reportLabel: `${j.title} for ${reportDate}`,
              caption: `📄 *MILKY MIST DAIRY FOODS LTD*\n${j.title} · ${reportDate}`,
              pdf: { bytes: Buffer.from(j.b64, "base64"), filename: j.filename },
            });
            ok++;
            void sent;
          }
          result.ok = true;
          result.note = `${ok} PDFs sent`;
        }
        run.results = [...run.results.filter((r) => r.id !== c.id), result];
        continue;
      }

      let bytes: Buffer;
      let filename: string;
      let reportTitle: string;

      if (slot.reportType === "fill_rate") {
        // Daily fill-rate heatmap: City × Category, Swiggy + Zepto, this month vs last.
        const b64 = getFillRatePdfBase64(data, {
          breakdown: "city",
          colDim: "category",
          basis: "qty",
          anchorDate: reportDate,
          onlyChannels: ["Swiggy", "Zepto"],
          recipientName: c.name,
          recipientPhone: c.phone,
        });
        bytes = Buffer.from(b64, "base64");
        filename = `MilkyMist_FillRate_City_${c.name.replace(/\s+/g, "_")}_${reportDate}.pdf`;
        reportTitle = "📊 FILL-RATE HEATMAP — CITY × CATEGORY (SWIGGY vs ZEPTO)";
      } else {
        const chosenCat = slot.category || (slot.reportType === "city_yogurt_po" ? "Yogurt" : "All");
        const config: ReportConfig = {
          type: slot.reportType,
          date: reportDate,
          selectedTrade: trade,
          selectedCity: c.city || "All",
          selectedCategory: chosenCat,
          weekCycle: "all",
          decadalCycle: "all",
          statusFilter: "all",
          skuViewMode: "full",
          includeCategoryTable: true,
          includeYoghurtGreekSkyrTable: true,
          includePoOverviewTable: true,
          includeSkuDetailTable: true,
          pdfPreset: "all_tables",
        };
        const report = formatWhatsAppReport(data, config, c);
        bytes = Buffer.from(getPdfBase64({ data, config, contact: c, report }), "base64");
        const catPrefix = chosenCat !== "All" ? `${chosenCat.replace(/[^a-zA-Z0-9]/g, "_")}_` : "";
        filename = `MilkyMist_${catPrefix}${slot.reportType}_${c.name.replace(/\s+/g, "_")}_${reportDate}.pdf`;
        reportTitle =
          slot.reportType === "city_yogurt_po" || chosenCat.toLowerCase().includes("yogurt")
            ? "🥣 CITY-WISE YOGURT PO DETAILS (SWIGGY vs ZEPTO)"
            : chosenCat !== "All"
            ? `📦 ${chosenCat.toUpperCase()} PO DISPATCH REPORT`
            : REPORT_NAMES[slot.reportType] || "PO Intelligence Report";
      }

      if (opts.dryRun) {
        result.ok = true;
        result.note = `PDF ready (${Math.max(1, Math.round(bytes.length / 1024))} KB), not sent`;
      } else {
        const sent = await sendReport({
          to: c.phone,
          recipientName: c.name,
          reportLabel: `${trade === "All" ? "" : trade + " "}${reportTitle} for ${reportDate}`,
          caption: `📄 *MILKY MIST DAIRY FOODS LTD*\n${reportTitle} · ${reportDate}`,
          pdf: { bytes, filename },
        });
        result.ok = true;
        result.note = sent.messageId;
      }
    } catch (e: any) {
      result.error = e?.message || String(e);
    }
    run.results = [...run.results.filter((r) => r.id !== c.id), result];
  }

  run = {
    ...run,
    status: outOfTime ? "partial" : "done",
    finishedAt: new Date().toISOString(),
    sent: run.results.filter((r) => r.ok).length,
    failed: run.results.filter((r) => !r.ok).length,
  };

  if (!opts.dryRun) {
    const final = run;
    await updateSettings((s) => {
      s.runs[slotId] = final;
    });
  }
  return run;
}

/** One timer check: records the check-in, then sends every slot that is due. */
export async function runDueSlots() {
  const now = istNow();
  const settings = await updateSettings((s) => {
    s.lastTickAt = new Date().toISOString();
  });
  const due = dueSlots(settings, now);
  const results: Record<string, unknown>[] = [];
  for (const slot of due) {
    try {
      const run = await runSlot(slot.id, { trigger: "schedule" });
      results.push({ slot: slot.id, status: run.status, sent: run.sent, failed: run.failed });
    } catch (e: any) {
      results.push({ slot: slot.id, skipped: e instanceof SkipRun ? e.message : `Error: ${e?.message || e}` });
    }
  }
  return { indiaTime: `${now.date} ${now.label}`, due: due.map((s) => s.id), results };
}
