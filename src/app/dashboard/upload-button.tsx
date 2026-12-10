"use client";

import { useEffect, useRef, useState } from "react";
import { syncFromGsheet } from "@/lib/client-upload";
import { SHEET_SOURCES } from "@/lib/sheet-sources";

/* Compact "Sync Data" control usable across dashboards.
   Directly refreshes data from the live Swiggy, Zepto and Blinkit Google Sheets.
   All manual file upload options have been completely removed. */

type Msg = { ok: boolean; text: string } | null;

export default function UploadButton({ variant = "light" }: { variant?: "dark" | "light" }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const dark = variant === "dark";
  const btn = dark
    ? "px-3 py-1.5 rounded-lg bg-sky-500 text-white text-xs font-bold hover:bg-sky-400 active:scale-95 transition shadow-sm cursor-pointer"
    : "px-3 py-2 rounded-xl bg-indigo-600 text-white text-xs font-bold hover:bg-indigo-700 active:scale-95 transition shadow-md cursor-pointer";

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  async function doSync() {
    if (busy) return;
    setBusy(true);
    setMsg(null);
    try {
      const d = await syncFromGsheet();
      setMsg({ ok: true, text: d.message || "Live data synced successfully!" });
      setTimeout(() => location.reload(), 1200); // refresh page to show new data
    } catch (e: any) {
      setMsg({ ok: false, text: e.message || "Failed to sync from the Google Sheets" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className="relative inline-block" ref={boxRef}>
      <button
        className={btn}
        onClick={() => {
          setOpen((o) => !o);
          setMsg(null);
        }}
        title="Sync latest live data from the Swiggy, Zepto and Blinkit Google Sheets"
      >
        <span>🔄</span>
        <span className="ml-1.5">{busy ? "Syncing…" : "Sync Data"}</span>
        <span className="ml-1 text-[10px] opacity-70">▾</span>
      </button>

      {open && (
        <div className="absolute right-0 mt-1.5 z-50 w-72 rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c1024] shadow-2xl p-3.5 text-left text-slate-800 dark:text-slate-100">
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-100 dark:border-white/10">
            <span className="text-xs font-black flex items-center gap-1.5">
              <span>📊</span>
              <span>Live Google Sheets Sync</span>
            </span>
            <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 font-bold">
              CONNECTED
            </span>
          </div>

          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Data is read live from these Google Sheets:
          </p>
          <ul className="mt-1.5 mb-2 space-y-1">
            {SHEET_SOURCES.map((s) => (
              <li key={s.trade} className="flex items-center gap-2 text-[11px]">
                <span className="w-14 shrink-0 text-center text-[9px] font-black uppercase rounded-md px-1 py-0.5 bg-slate-100 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                  {s.trade}
                </span>
                <strong className="truncate text-slate-700 dark:text-slate-200">{s.sheet}</strong>
                <span className="shrink-0 text-[10px] text-slate-400">{s.tab}</span>
              </li>
            ))}
          </ul>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mb-3 leading-relaxed">
            Pull the newest orders and GRN updates immediately.
          </p>

          <button
            onClick={doSync}
            disabled={busy}
            className="w-full py-2 px-3 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-500 hover:to-indigo-600 text-white text-xs font-black shadow-md shadow-indigo-600/30 disabled:opacity-50 transition cursor-pointer flex items-center justify-center gap-2"
          >
            <span>🔄</span>
            <span>{busy ? "Syncing all sheets…" : "Sync Now"}</span>
          </button>

          {msg && (
            <div
              className={`mt-2.5 rounded-xl border p-2 text-xs font-medium leading-snug ${
                msg.ok
                  ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-300"
                  : "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/50 text-rose-700 dark:text-rose-300"
              }`}
            >
              <div>{msg.ok ? "✅ " : "⚠️ "}{msg.text}</div>
              {msg.ok && <div className="text-[10px] opacity-80 mt-0.5">Reloading page with new data…</div>}
            </div>
          )}
        </div>
      )}
    </span>
  );
}
