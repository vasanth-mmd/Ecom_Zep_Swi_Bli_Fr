"use client";

import { useState } from "react";
import { syncFromGsheet } from "@/lib/client-upload";
import { SHEET_SOURCES } from "@/lib/sheet-sources";

type Msg = { ok: boolean; text: string } | null;

export default function SyncPage() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);

  async function sync() {
    setBusy(true);
    setMsg(null);
    try {
      const d = await syncFromGsheet();
      setMsg({ ok: true, text: d.message || "Live data synced successfully from the Google Sheets!" });
    } catch (e: any) {
      setMsg({ ok: false, text: e.message || "Failed to sync from the Google Sheets" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8 max-w-3xl space-y-6">
      <div>
        <div className="flex items-center gap-2">
          <span className="text-2xl">🔄</span>
          <h1 className="text-2xl font-black text-slate-900 dark:text-white">Live Sheet Data Sync</h1>
          <span className="px-2 py-0.5 rounded-full text-xs font-black bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
            AUTO-CONNECTED
          </span>
        </div>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
          The dashboard is permanently connected to these live Google Sheets:{" "}
          {SHEET_SOURCES.map((s, i) => (
            <span key={s.trade}>
              {i ? (i === SHEET_SOURCES.length - 1 ? " and " : ", ") : ""}
              <strong>{s.sheet}</strong> ({s.trade})
            </span>
          ))}
          . All reports, city drill-downs, and fill rate matrices update directly from these sheets.
        </p>
      </div>

      <div className="border border-indigo-200 dark:border-indigo-500/30 rounded-3xl p-6 sm:p-8 text-center bg-white dark:bg-[#0c1024] shadow-xl space-y-4">
        <div className="w-16 h-16 rounded-3xl bg-indigo-50 dark:bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 text-3xl flex items-center justify-center mx-auto shadow-sm">
          📊
        </div>
        <div>
          <h2 className="text-base font-black text-slate-900 dark:text-white">
            {busy ? "Pulling latest orders from all Google Sheets…" : "Live Google Sheets Connection Active"}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            Swiggy and Zepto are read live from the raw <strong>Dump_Data</strong> tab of their Google Sheets and cleaned by the site itself. Blinkit&apos;s <strong>Data</strong> tab already holds clean rows and is read as it is. Click below to force an immediate re-sync without waiting for the automatic refresh.
          </p>
        </div>

        <button
          onClick={sync}
          disabled={busy}
          className="px-6 py-3 rounded-2xl bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-white text-sm font-black shadow-lg shadow-indigo-600/30 disabled:opacity-50 transition cursor-pointer inline-flex items-center gap-2"
        >
          <span>🔄</span>
          <span>{busy ? "Syncing Live Rows…" : "Sync Live Sheets Now"}</span>
        </button>

        {msg && <ResultBox msg={msg} />}
      </div>

      <div className="rounded-2xl p-4 bg-slate-100/80 dark:bg-white/[0.03] border border-slate-200 dark:border-white/10 text-xs text-slate-600 dark:text-slate-400 space-y-1.5 leading-relaxed">
        <div className="font-bold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
          <span>ℹ️</span>
          <span>Automated Synchronization Rules:</span>
        </div>
        <p>
          • Source: the raw Dump_Data tab of the Swiggy Trade Automation and Zepto Direct-Trade-Automation sheets, and the Data tab of the Blinkit_Automation sheet (through its Apps Script web app).
        </p>
        <p>
          • Cleaning (Swiggy and Zepto only): Dump_Data is turned into Data_Source rows on the server (City, Category, Region and MMD Item Code from the mapping files in Data_Cleaning_Script/mappings, one row per PO + SKU), so the sheets' Data_Source tabs are not needed. Values that did not map are listed on the Data Cleaning & Mapping Check page.
        </p>
        <p>
          • Normalization: City names title-cased, PO statuses mapped to finalized groups, values formatted in ₹ Lakhs, and dates tracked in IST timezone.
        </p>
        <p>
          • Manual upload has been removed because live synchronization guarantees 100% data fidelity with the central tracking sheet.
        </p>
      </div>
    </div>
  );
}

function ResultBox({ msg }: { msg: NonNullable<Msg> }) {
  return (
    <div
      className={`mt-4 rounded-2xl px-4 py-3 text-xs font-semibold border text-left flex items-start gap-2.5 ${
        msg.ok
          ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-300"
          : "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/50 text-rose-700 dark:text-rose-300"
      }`}
    >
      <span className="text-base">{msg.ok ? "✅" : "⚠️"}</span>
      <div className="flex-1">
        <div>{msg.text}</div>
        {msg.ok && (
          <div className="mt-1 text-[11px] opacity-80">
            Open the <a href="/dashboard/fry-summary" className="underline font-bold">FR % Summary</a> or{" "}
            <a href="/dashboard/growth-intelligence" className="underline font-bold">City & SKU Growth Intel</a> to see the updated figures.
          </div>
        )}
      </div>
    </div>
  );
}
