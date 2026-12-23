"use client";
import { fillRatePct } from "@/lib/fr-formula";
import { fmtIN } from "@/lib/format";
import { BLINKIT_STATUSES } from "@/lib/po-status";
import { loadDataset } from "@/lib/use-dataset";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import UploadButton from "./upload-button";
import SyncStatus from "./sync-status";
import { mmdGroup } from "@/lib/mmd-mapping";
import { broadcastTickerSync } from "@/lib/ticker-sync";

// Poll roughly as often as the server refreshes its own Google Sheet fetch
// (see GSHEET_TTL_MS in src/lib/dataset.ts) so the page data stays current.
const POLL_MS = 30_000;

/* Row: [month,trade,region,city,category,status,sku,
         poQty,poVal,grnQty,grnVal,dateYYYYMMDD,poId] */

type Data = { meta: any; dims: Record<string, string[]>; rows: number[][] };

const L = (n: number, d = 1) =>
  fmtIN(n, 0, d);
const frClass = (fr: number) =>
  fr >= 90 ? "text-emerald-600" : fr >= 75 ? "text-amber-600" : "text-rose-600";
const frBg = (fr: number) =>
  fr >= 90 ? "bg-emerald-500" : fr >= 75 ? "bg-amber-400" : "bg-rose-500";
const TARGET = 90;

/* quick date jumps, relative to the newest PO date in the data */
const DATE_PRESETS = [
  { label: "7D", days: 7 },
  { label: "30D", days: 30 },
  { label: "MTD", days: 0 },
  { label: "All", days: -1 },
];

export default function OverviewPage() {
  const [d, setD] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [metric, setMetric] = useState<"val" | "qty">("val");
  const DIMS = ["month", "trade", "region", "city", "category", "status", "sku"] as const;
  const [sel, setSel] = useState<Record<string, number[]>>(
    Object.fromEntries(DIMS.map((k) => [k, []]))
  );
  const [openF, setOpenF] = useState<string | null>(null);
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const dateToYmd = (x: string) => (x ? +x.replaceAll("-", "") : 0);
  const toggleSel = (dim: string, i: number) =>
    setSel((p) => {
      const a = p[dim].includes(i) ? p[dim].filter((x) => x !== i) : [...p[dim], i];
      return { ...p, [dim]: a };
    });
  const setAll = (dim: string, idxs: number[]) => setSel((p) => ({ ...p, [dim]: idxs }));

  useEffect(() => {
    const load = () =>
      loadDataset()
        .then((data) => {
          setD(data);
          // Pre-select the 3 core statuses (EXPIRED, COMPLETED, GRN_DONE)
          if (data?.dims?.status) {
            const idxs = data.dims.status
              .map((s: string, i: number) => ({ s: s.trim().toUpperCase(), i }))
              .filter((x: any) => x.s === "EXPIRED" || x.s === "COMPLETED" || x.s === "GRN_DONE" || x.s === "GRN_COMP" || x.s.includes("FULLY") || BLINKIT_STATUSES.some((b) => b.toUpperCase() === x.s))
              .map((x: any) => x.i);
            if (idxs.length > 0) {
              setSel((prev) => (prev.status.length === 0 ? { ...prev, status: idxs } : prev));
            }
          }
        })
        .catch((e) => setErr(String(e.message || e)));
    load();
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, []);

  const PO = metric === "val" ? 8 : 7;
  const GRN = metric === "val" ? 10 : 9;
  const unit = metric === "val" ? "₹L" : "units";

  /* Presets work off the last PO date in the dataset, not today's date. */
  function applyPreset(days: number) {
    if (!d) return;
    const max = d.meta.date_max as string;
    if (days === -1) { setFFrom(""); setFTo(""); return; }
    if (days === 0) { setFFrom(max.slice(0, 7) + "-01"); setFTo(max); return; }
    const dt = new Date(max + "T00:00:00Z");
    dt.setUTCDate(dt.getUTCDate() - (days - 1));
    setFFrom(dt.toISOString().slice(0, 10));
    setFTo(max);
  }

  const rows = useMemo(() => {
    if (!d) return [];
    const from = dateToYmd(fFrom), to = dateToYmd(fTo);
    const S: Record<string, Set<number>> = Object.fromEntries(
      Object.entries(sel).map(([k, v]) => [k, new Set(v)])
    );
    const pass = (set: Set<number>, v: number) => set.size === 0 || set.has(v);
    return d.rows.filter(
      (r) =>
        pass(S.month, r[0]) && pass(S.trade, r[1]) && pass(S.region, r[2]) &&
        pass(S.city, r[3]) && pass(S.category, r[4]) && pass(S.status, r[5]) &&
        pass(S.sku, r[6]) &&
        (!from || r[11] === 0 || r[11] >= from) &&
        (!to || r[11] === 0 || r[11] <= to)
    );
  }, [d, sel, fFrom, fTo]);

  const calc = useMemo(() => {
    if (!d) return null;
    let po = 0, grn = 0, poV = 0, grnV = 0;
    // Fill Rate % is always GRN qty / PO qty, whichever unit the Value / Qty toggle shows
    let pQ = 0, gQ = 0;
    const pos = new Set<number>();
    const byMonth = d.dims.month.map(() => ({ po: 0, grn: 0, pq: 0, gq: 0 }));
    const byTrade = d.dims.trade.map((t) => ({ name: t, po: 0, grn: 0, pq: 0, gq: 0 }));
    const byRegion = d.dims.region.map((t) => ({ name: t, po: 0, grn: 0, pq: 0, gq: 0 }));
    const bySku = new Map<string, { name: string; po: number; grn: number; pq: number; gq: number }>();
    const byDate = new Map<number, { po: number; grn: number; pq: number; gq: number }>();
    const byStatus = new Map<string, { poQty: number; grnQty: number; poVal: number; grnVal: number; gapVal: number; poCount: Set<number> }>();
    const byCity = new Map<string, { poQty: number; grnQty: number; poVal: number; grnVal: number; gapVal: number }>();

    for (const r of rows) {
      po += r[PO]; grn += r[GRN]; poV += r[8]; grnV += r[10]; pQ += r[7]; gQ += r[9];
      pos.add(r[12]);
      byMonth[r[0]].po += r[PO]; byMonth[r[0]].grn += r[GRN]; byMonth[r[0]].pq += r[7]; byMonth[r[0]].gq += r[9];
      byTrade[r[1]].po += r[PO]; byTrade[r[1]].grn += r[GRN]; byTrade[r[1]].pq += r[7]; byTrade[r[1]].gq += r[9];
      byRegion[r[2]].po += r[PO]; byRegion[r[2]].grn += r[GRN]; byRegion[r[2]].pq += r[7]; byRegion[r[2]].gq += r[9];
      const g = mmdGroup(d.dims.sku[r[6]]);
      const sb = bySku.get(g.key) || { name: g.name, po: 0, grn: 0, pq: 0, gq: 0 };
      sb.po += r[PO]; sb.grn += r[GRN]; sb.pq += r[7]; sb.gq += r[9];
      bySku.set(g.key, sb);
      if (r[11] > 0) {
        const e = byDate.get(r[11]) || { po: 0, grn: 0, pq: 0, gq: 0 };
        e.po += r[PO]; e.grn += r[GRN]; e.pq += r[7]; e.gq += r[9];
        byDate.set(r[11], e);
      }

      const statusName = d.dims.status[r[5]] || "Unknown";
      const cityName = d.dims.city[r[3]] || "Unknown";

      const stb = byStatus.get(statusName) || { poQty: 0, grnQty: 0, poVal: 0, grnVal: 0, gapVal: 0, poCount: new Set<number>() };
      stb.poQty += r[7];
      stb.grnQty += r[9];
      stb.poVal += r[8];
      stb.grnVal += r[10];
      stb.gapVal += Math.max(0, r[8] - r[10]);
      stb.poCount.add(r[12]);
      byStatus.set(statusName, stb);

      const cb = byCity.get(cityName) || { poQty: 0, grnQty: 0, poVal: 0, grnVal: 0, gapVal: 0 };
      cb.poQty += r[7];
      cb.grnQty += r[9];
      cb.poVal += r[8];
      cb.grnVal += r[10];
      cb.gapVal += Math.max(0, r[8] - r[10]);
      byCity.set(cityName, cb);
    }

    const fr = fillRatePct(gQ, pQ);
    const mFr = byMonth.map((m) => fillRatePct(m.gq, m.pq));
    const withData = mFr.map((v, i) => ({ v, i })).filter((x) => byMonth[x.i].po > 0);
    const mom =
      withData.length > 1
        ? withData[withData.length - 1].v - withData[withData.length - 2].v
        : 0;
    const mkPerf = (arr: any[]) =>
      arr.filter((x) => x.po > 0)
        .map((x) => ({ name: x.name, fr: fillRatePct(x.gq, x.pq), po: x.po, grn: x.grn, pq: x.pq, gq: x.gq, gap: x.po - x.grn }))
        .sort((a, b) => b.gap - a.gap);
    const tradesPerf = mkPerf(byTrade);
    const regionsPerf = mkPerf(byRegion);
    const perfTotal = (rows2: any[]) => {
      const po = rows2.reduce((a, r) => a + r.po, 0);
      const grn = rows2.reduce((a, r) => a + r.grn, 0);
      const pq = rows2.reduce((a, r) => a + r.pq, 0);
      const gq = rows2.reduce((a, r) => a + r.gq, 0);
      return { po, grn, gap: po - grn, fr: fillRatePct(gq, pq) };
    };
    const skuRank = Array.from(bySku.values())
      .filter((s) => s.po > 0)
      .map((s) => ({ name: s.name, fr: fillRatePct(s.gq, s.pq), gap: s.po - s.grn, po: s.po }));
    const sig = skuRank.filter((s) => s.po >= (metric === "val" ? 10 : 1000));
    const pool = sig.length >= 10 ? sig : skuRank;
    const gainers = [...pool].sort((a, b) => b.fr - a.fr).slice(0, 20);
    const losers = [...pool].sort((a, b) => a.fr - b.fr).slice(0, 20);
    const daily = [...byDate.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([ymd, v]) => ({ ymd, fr: fillRatePct(v.gq, v.pq), po: v.po }));

    const statusBreakdown = Array.from(byStatus.entries()).map(([status, val]) => ({
      status,
      poVal: val.poVal,
      grnVal: val.grnVal,
      gapVal: val.gapVal,
      frVal: fillRatePct(val.grnQty, val.poQty), // FR % = GRN qty / PO qty
      poCount: val.poCount.size,
    }));

    const cities = Array.from(byCity.entries())
      .map(([name, val]) => ({
        name,
        poVal: val.poVal,
        grnVal: val.grnVal,
        gapVal: val.gapVal,
        frVal: fillRatePct(val.grnQty, val.poQty),
      }))
      .filter((c) => c.gapVal > 0)
      .sort((a, b) => b.gapVal - a.gapVal);

    return {
      po,
      grn,
      pQ,
      gQ,
      gap: po - grn,
      fr,
      mom,
      poV,
      grnV,
      gapV: poV - grnV,
      poCount: pos.size,
      tradesPerf,
      regionsPerf,
      tradeTot: perfTotal(tradesPerf),
      regionTot: perfTotal(regionsPerf),
      gainers,
      losers,
      daily,
      statusBreakdown,
      cities,
    };
  }, [d, rows, PO, GRN, metric]);

  // Sync scrolling ticker with active selection in real time
  useEffect(() => {
    if (!calc || !d) return;
    const selectedStatuses = (sel.status || []).map((idx) => d.dims.status[idx]).filter(Boolean);

    broadcastTickerSync({
      activeViewTitle: selectedStatuses.length > 0 ? `${selectedStatuses.length} STATUSES ACTIVE` : "OVERVIEW LIVE",
      selectedStatuses,
      poVal: calc.poV,
      poQty: calc.pQ,
      grnVal: calc.grnV,
      grnQty: calc.gQ,
      gapVal: calc.gapV,
      frVal: calc.fr, // Fill Rate % = GRN qty / PO qty
      frQty: calc.fr,
      poCount: calc.poCount,
      statusBreakdown: calc.statusBreakdown,
      trades: calc.tradesPerf.map((t: any) => ({
        name: t.name,
        poVal: t.po,
        grnVal: t.grn,
        gapVal: t.gap,
        frVal: t.fr,
      })),
      cities: calc.cities,
    });
  }, [calc, sel.status, d]);

  if (err) return <div className="p-8 text-sm text-red-600">Could not load data: {err}</div>;
  if (!d || !calc) return <div className="p-8 text-sm text-slate-500">Loading overview…</div>;

  return (
    <div className="min-h-full text-slate-800 p-4 sm:p-5 lg:p-8">
      {/* ---- report header ---- */}
      <div className="flex items-start justify-between flex-wrap gap-3 border-b border-slate-200 pb-4">
        <div className="flex items-center gap-3">
          <div className="h-10 px-2.5 py-1 rounded-xl bg-white border border-slate-200 shadow-sm flex items-center justify-center shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/milky-mist-logo.png"
              alt="Milky Mist Logo"
              className="h-7 w-auto object-contain"
            />
          </div>
          <div>
            <div className="font-extrabold tracking-wide text-lg">MILKY  MIST <span className="text-orange-500">· SWIGGY</span> <span className="text-purple-600">& ZEPTO FR</span></div>
            <div className="text-[11px] text-slate-500">QUICK COMMERCE FULFILMENT & SUPPLY INTELLIGENCE</div>
          </div>
        </div>
        <div className="text-right">
          <div className="font-extrabold tracking-widest text-lg bg-gradient-to-r from-orange-600 to-purple-600 bg-clip-text text-transparent">SWIGGY & ZEPTO REPORT 2026</div>
          <div className="text-[11px] text-slate-600">{d.meta.date_min} → {d.meta.date_max} · {L(calc.poCount, 0)} Total POs ({L(rows.length, 0)} filtered rows)</div>
          <div className="mt-1.5 flex justify-end">
            <SyncStatus size="lg" />
          </div>
        </div>
      </div>

      {/* ---- QUICK TRADE SELECTOR (ALL TRADES / SWIGGY / ZEPTO) ---- */}
      <div className="mt-4 bg-white rounded-2xl p-3 border border-slate-200/80 shadow-xs flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 ml-1">Trade Stream:</span>

          <button
            onClick={() => setSel((p) => ({ ...p, trade: [] }))}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${sel.trade.length === 0
              ? "bg-slate-800 text-white shadow-xs"
              : "bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200"
              }`}
          >
            <span>🌟 Combined (All Trades)</span>
            <span className={`text-[10px] px-1.5 py-0.2 rounded-md ${sel.trade.length === 0 ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"
              }`}>
              {L(d.meta.rows, 0)} lines
            </span>
          </button>

          {d.dims.trade.map((tName, tIdx) => {
            const isSelected = sel.trade.length === 1 && sel.trade[0] === tIdx;
            const isZepto = /zepto/i.test(tName);
            const isSwiggy = /swiggy/i.test(tName);
            const isBlinkit = /blinkit/i.test(tName);
            const tradeRow = calc.tradesPerf.find((tp: any) => tp.name === tName);

            return (
              <button
                key={tName}
                onClick={() => setSel((p) => ({ ...p, trade: [tIdx] }))}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all flex items-center gap-2 cursor-pointer ${isSelected
                  ? isZepto
                    ? "bg-purple-600 text-white shadow-xs"
                    : isSwiggy
                      ? "bg-orange-500 text-white shadow-xs"
                      : isBlinkit ? "bg-yellow-400 text-slate-900 shadow-xs" : "bg-sky-600 text-white shadow-xs"
                  : isZepto
                    ? "bg-purple-50 border border-purple-200/70 text-purple-700 hover:bg-purple-100"
                    : isSwiggy
                      ? "bg-orange-50 border border-orange-200/70 text-orange-700 hover:bg-orange-100"
                      : isBlinkit ? "bg-yellow-50 border border-yellow-300/70 text-yellow-800 hover:bg-yellow-100" : "bg-slate-100 border border-slate-200 text-slate-700 hover:bg-slate-200"
                  }`}
              >
                <span>{isZepto ? "🟣" : isSwiggy ? "🟠" : isBlinkit ? "🟡" : "🏷️"} {tName}</span>
                {tradeRow && (
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-md font-bold ${isSelected
                    ? "bg-black/20 text-white"
                    : isZepto
                      ? "bg-purple-100 text-purple-800"
                      : isSwiggy
                        ? "bg-orange-100 text-orange-800"
                        : isBlinkit ? "bg-yellow-100 text-yellow-800" : "bg-slate-200 text-slate-700"
                    }`}>
                    FR {L(tradeRow.fr)}%
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="text-[11px] font-semibold text-slate-500 ml-auto hidden md:inline">
          Viewing: <span className="text-slate-800 font-bold">{sel.trade.length === 0 ? "All trades" : sel.trade.map((i) => d.dims.trade[i]).join(", ")}</span>
        </div>
      </div>

      {/* ---- PRIORITY PO FILL NOW ALERT BANNER ---- */}
      <div className="mt-4 bg-rose-50/70 rounded-2xl p-4 sm:p-5 text-slate-800 shadow-xs border border-rose-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-rose-100 border border-rose-200 grid place-items-center text-xl shrink-0">
            🚨
          </div>
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-rose-100 border border-rose-200 text-rose-700 text-[10px] font-bold uppercase tracking-wider mb-1">
              Priority Command Center
            </div>
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
              Which POs Need to be Filled Now?
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Ranked fulfillment queue of critical expiring POs & urgent gap SKUs requiring immediate dispatch across Swiggy, Zepto & Blinkit.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
          <Link
            href="/dashboard/priority-po"
            className="group inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shadow-xs active:scale-95 transition-all"
          >
            <span>Open Priority PO Queue</span>
            <span className="group-hover:translate-x-1 transition-transform">→</span>
          </Link>
        </div>
      </div>

      {/* ---- TRADE AUTOMATION HUB 1-CLICK RUN BANNER ---- */}
      <div className="mt-4 bg-indigo-50/70 rounded-2xl p-4 sm:p-5 text-slate-800 shadow-xs border border-indigo-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-indigo-100 border border-indigo-200 grid place-items-center text-xl shrink-0 text-indigo-700">
            ⚡
          </div>
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-emerald-100 border border-emerald-200 text-emerald-800 text-[10px] font-bold uppercase tracking-wider mb-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live Script Execution Hub
            </div>
            <h2 className="text-base sm:text-lg font-bold tracking-tight text-slate-900">
              ⚡ Trade Automation Hub
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              1-Click simultaneous script execution for Zepto & Swiggy with live dual streaming consoles and log viewer.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0 self-end sm:self-center">
          <Link
            href="/dashboard/automation-hub"
            className="group inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow-xs active:scale-95 transition-all"
          >
            <span>Launch Trade Automation Hub</span>
            <span className="group-hover:translate-x-1 transition-transform">→</span>
          </Link>
        </div>
      </div>

      {/* ---- full filter bar ---- */}
      <div className="mt-4 bg-white border border-slate-200 rounded-xl p-3.5">
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs">
            <div className="text-[10px] font-semibold text-slate-500 tracking-wider mb-0.5">PO DATE RANGE</div>
            <span className="flex items-center gap-1.5 text-slate-500">
              <input type="date" value={fFrom} onChange={(e) => setFFrom(e.target.value)}
                min={d.meta.date_min} max={d.meta.date_max}
                className="bg-white border border-slate-300 text-slate-700 rounded-lg px-2 py-1.5 text-xs" />
              →
              <input type="date" value={fTo} onChange={(e) => setFTo(e.target.value)}
                min={d.meta.date_min} max={d.meta.date_max}
                className="bg-white border border-slate-300 text-slate-700 rounded-lg px-2 py-1.5 text-xs" />
            </span>
          </label>
          <span className="flex gap-1 pb-0.5">
            {DATE_PRESETS.map((p) => (
              <button key={p.label} onClick={() => applyPreset(p.days)}
                className="px-2 py-1 rounded-md border border-slate-300 text-[11px] font-semibold text-slate-600 hover:bg-sky-50 hover:border-sky-500">
                {p.label}
              </button>
            ))}
          </span>
          {DIMS.map((k) => (
            <MultiSel key={k} label={k.toUpperCase()} opts={d.dims[k]}
              selected={sel[k]} open={openF === k}
              onOpen={() => setOpenF(openF === k ? null : k)}
              onToggle={(i: number) => toggleSel(k, i)}
              onAll={() => setAll(k, d.dims[k].map((_, i) => i))}
              onClear={() => setAll(k, [])} />
          ))}
          <button
            onClick={() => { setSel(Object.fromEntries(DIMS.map((k) => [k, []]))); setFFrom(""); setFTo(""); setOpenF(null); }}
            className="px-3 py-1.5 rounded-lg border border-rose-300 text-rose-600 text-xs font-semibold hover:bg-rose-50">
            Reset filters
          </button>
          <div className="ml-auto flex items-center gap-3">
            <div className="flex rounded-lg overflow-hidden border border-slate-300 text-xs font-semibold">
              <button onClick={() => setMetric("val")}
                className={"px-3 py-1.5 " + (metric === "val" ? "bg-sky-500 text-white" : "bg-white text-slate-600")}>₹ Value</button>
              <button onClick={() => setMetric("qty")}
                className={"px-3 py-1.5 " + (metric === "qty" ? "bg-sky-500 text-white" : "bg-white text-slate-600")}>Qty</button>
            </div>
            <a href="/api/export" download
              className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50 whitespace-nowrap">
              ⭳ Download raw data
            </a>
            <UploadButton variant="light" />
            <Link href="/dashboard/full" className="text-xs text-sky-600 hover:underline whitespace-nowrap">Full dashboard →</Link>
          </div>
        </div>
      </div>

      {/* ---- KEY INDICES ---- */}
      <Section title="KEY METRICS" icon="📊">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <BigCard icon="🎯" iconBg="bg-indigo-50" iconColor="text-indigo-600"
            label="FILL RATE (QTY)"
            value={L(calc.fr) + "%"}
            delta={(calc.mom >= 0 ? "▲ " : "▼ ") + L(Math.abs(calc.mom)) + "% MoM"}
            up={calc.mom >= 0} accentClass={frClass(calc.fr)}
            barPct={calc.fr} barClass={frBg(calc.fr)} />
          <BigCard icon="⚠️" iconBg="bg-rose-50" iconColor="text-rose-600"
            label={metric === "val" ? "VALUE GAP" : "QTY GAP"}
            value={(metric === "val" ? "₹" : "") + L(calc.gap, 0) + (metric === "val" ? " L" : "")}
            delta={"▼ " + L(calc.po ? (calc.gap / calc.po) * 100 : 0) + "% of PO"} up={false}
            accentClass="text-rose-600"
            barPct={calc.po ? (calc.gap / calc.po) * 100 : 0} barClass="bg-rose-500" />
          <BigCard icon="🧾" iconBg="bg-sky-50" iconColor="text-sky-600"
            label={metric === "val" ? "PO VALUE" : "PO QTY"}
            value={(metric === "val" ? "₹" : "") + L(calc.po, 0) + (metric === "val" ? " L" : "")}
            delta={"GRN " + (metric === "val" ? "₹" : "") + L(calc.grn, 0) + (metric === "val" ? " L" : "")} up={null}
            accentClass="text-sky-700"
            barPct={calc.po ? (calc.grn / calc.po) * 100 : 0} barClass="bg-sky-500"
            barLabel={metric === "val" ? "supplied (₹)" : "supplied (qty)"} />
        </div>
      </Section>

      {/* ---- DASHBOARD SUITE & ANALYTICS HUBS ---- */}
      <Section title="DASHBOARD SUITE & ANALYTICS HUBS" icon="🚀">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
          {[
            {
              title: "Trade Automation Hub",
              href: "/dashboard/automation-hub",
              icon: "⚡",
              badge: "LIVE",
              badgeCls: "bg-purple-100 text-purple-900 border-purple-300 font-black",
              desc: "1-Click simultaneous script execution for Zepto & Swiggy with real-time dual live streaming consoles.",
            },
            {
              title: "Performance Heatmap",
              href: "/dashboard/heatmap",
              icon: "🔥",
              badge: "NEW",
              badgeCls: "bg-amber-100 text-amber-800 border-amber-300",
              desc: "Multi-dimensional visual matrix — Category vs Day, City vs Day & SKU density.",
            },
            {
              title: "Opportunity Loss & Recovery",
              href: "/dashboard/opportunity",
              icon: "💡",
              badge: "NEW",
              badgeCls: "bg-emerald-100 text-emerald-800 border-emerald-300",
              desc: "Quantify lost revenue, simulate recovery scenarios & calculate profit gain potential.",
            },
            {
              title: "Trending & Trajectory",
              href: "/dashboard/trending-analysis",
              icon: "📈",
              badge: "NEW",
              badgeCls: "bg-indigo-100 text-indigo-800 border-indigo-300",
              desc: "Multi-month trajectory tracking, demand acceleration & SKU velocity classification.",
            },
            {
              title: "Daily PO Raising",
              href: "/dashboard/po-raising",
              icon: "📦",
              badge: "NEW",
              badgeCls: "bg-sky-100 text-sky-800 border-sky-300",
              desc: "PO raising schedule timeline, grouped master tables & depot lead-time tracker.",
            },
            {
              title: "Duplicate & Amended PO",
              href: "/dashboard/duplicate-po",
              icon: "📑",
              badge: "AUDIT",
              badgeCls: "bg-rose-100 text-rose-800 border-rose-300",
              desc: "Audit duplicate PO raising, intra-PO repeat lines & amended quantity order revisions.",
            },
            {
              title: "Store & SKU Scanner",
              href: "/dashboard/scanner",
              icon: "📱",
              badge: "NEW",
              badgeCls: "bg-purple-100 text-purple-800 border-purple-300",
              desc: "Barcode scanner, product shelf life, HSN / GST & MoM verification audit.",
            },
            {
              title: "WhatsApp Automation & PDF",
              href: "/dashboard/whatsapp-reports",
              icon: "💬",
              badge: "NEW",
              badgeCls: "bg-emerald-100 text-emerald-800 border-emerald-300",
              desc: "Generate automated briefings, HD poster cards & executive PDF documents.",
            },
            {
              title: "Category PO Details Send",
              href: "/dashboard/category-po-details",
              icon: "📦",
              badge: "NEW",
              badgeCls: "bg-teal-100 text-teal-800 border-teal-300",
              desc: "Category-wise PO drill-down with itemized SKU breakdown & 1-click WhatsApp dispatch.",
            },
            {
              title: "Month-on-Month Compare",
              href: "/dashboard/month-compare",
              icon: "⚖️",
              desc: "Period-over-period comparative analysis & variance drill-down.",
            },
            {
              title: "Full Matrix Dashboard",
              href: "/dashboard/full",
              icon: "📊",
              desc: "Comprehensive multi-slicer matrix with real-time cross-filtering.",
            },
          ].map((dash) => (
            <Link
              key={dash.href}
              href={dash.href}
              className="group p-4 rounded-xl bg-white border border-slate-200 hover:border-sky-400 hover:shadow-lg hover:shadow-sky-500/10 transition-all flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="w-8 h-8 rounded-lg bg-slate-100 group-hover:bg-sky-50 group-hover:scale-110 transition-all grid place-items-center text-lg">
                    {dash.icon}
                  </div>
                  {dash.badge && (
                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-black tracking-wider uppercase border ${dash.badgeCls}`}>
                      {dash.badge}
                    </span>
                  )}
                </div>
                <div className="font-extrabold text-sm text-slate-800 group-hover:text-sky-600 transition-colors">
                  {dash.title}
                </div>
                <div className="text-xs text-slate-500 mt-1 line-clamp-2 leading-relaxed">
                  {dash.desc}
                </div>
              </div>
              <div className="mt-3 text-[11px] font-bold text-sky-600 flex items-center gap-1 group-hover:translate-x-1 transition-transform">
                <span>Explore View</span>
                <span>→</span>
              </div>
            </Link>
          ))}
        </div>
      </Section>

      {/* ---- TRADE PERFORMANCE (SWIGGY & ZEPTO COMPARISON) ---- */}
      <Section title="TRADE PERFORMANCE (SWIGGY & ZEPTO COMPARISON)" icon="🏷️">
        <TradePerformanceSection
          items={calc.tradesPerf}
          total={calc.tradeTot}
          overallFr={calc.fr}
          metric={metric}
          onSelectTrade={(tName: string) => {
            const idx = d.dims.trade.findIndex((x) => x.toLowerCase() === tName.toLowerCase());
            if (idx >= 0) setSel((p) => ({ ...p, trade: [idx] }));
          }}
          currentTradeSel={sel.trade.map((i) => d.dims.trade[i])}
        />
      </Section>

      {/* ---- REGION PERFORMANCE (separate, with total) ---- */}
      <Section title="REGION PERFORMANCE" icon="🗺️">
        <PerfList items={calc.regionsPerf} total={calc.regionTot} overallFr={calc.fr} metric={metric} />
      </Section>


      {/* ---- DAILY CHART with target line ---- */}
      <Section title={"DAILY FILL RATE (" + (metric === "val" ? "VALUE" : "QTY") + ") · TARGET " + TARGET + "%"} icon="🎯">
        <DailyChart daily={calc.daily} />
        <div className="flex gap-4 mt-2 text-[11px] text-slate-500">
          <span><span className="inline-block w-2.5 h-2.5 bg-emerald-500 rounded-sm mr-1.5" />≥ {TARGET}% (good)</span>
          <span><span className="inline-block w-2.5 h-2.5 bg-amber-400 rounded-sm mr-1.5" />75–{TARGET}% (average)</span>
          <span><span className="inline-block w-2.5 h-2.5 bg-rose-500 rounded-sm mr-1.5" />&lt; 75% (low)</span>
          <span className="ml-auto">— — Target line at {TARGET}%</span>
        </div>
      </Section>

      {openF && <div className="fixed inset-0 z-30" onClick={() => setOpenF(null)} />}

      {/* ---- OVERALL TOTAL row ---- */}
      <div className="mt-5 rounded-xl border border-indigo-200 bg-slate-50 px-4 py-3 flex flex-wrap items-center gap-x-8 gap-y-2">
        <span className="text-xs font-bold tracking-widest text-sky-600">OVERALL TOTAL</span>
        <Tot label={"PO " + unit} v={L(calc.po, 0)} />
        <Tot label={"GRN " + unit} v={L(calc.grn, 0)} />
        <Tot label={"GAP " + unit} v={L(calc.gap, 0)} cls="text-rose-600" />
        {metric === "qty" && <Tot label="PO ₹L" v={L(calc.poV, 0)} />}
        <Tot label="POs" v={L(calc.poCount, 0)} />
        <span className={"ml-auto px-3 py-1 rounded-full text-sm font-bold bg-slate-100 " + frClass(calc.fr)}>
          FR {L(calc.fr)}%
        </span>
      </div>
    </div>
  );
}

function Section({ title, icon, children }: any) {
  return (
    <div className="mt-6">
      <div className="flex items-center gap-2 text-[11px] font-bold tracking-[0.2em] text-sky-600 mb-2.5">
        <span>{icon}</span>{title}
        <span className="flex-1 h-px bg-gradient-to-r from-sky-300 to-transparent" />
      </div>
      {children}
    </div>
  );
}

function BigCard({ icon, iconBg, iconColor, label, value, delta, up, accentClass, barPct, barClass, barLabel }: any) {
  return (
    <div className="bg-gradient-to-b from-white to-slate-50 border border-slate-200 rounded-xl px-5 py-5">
      <div className="flex items-start justify-between gap-2">
        <div className="text-[10px] tracking-wider text-slate-500 font-semibold pt-1.5">{label}</div>
        {icon && (
          <div className={"shrink-0 w-9 h-9 rounded-lg grid place-items-center text-base " + iconBg + " " + iconColor}>
            {icon}
          </div>
        )}
      </div>
      <div className={"mt-1.5 text-4xl font-extrabold " + accentClass}>{value}</div>
      {delta && (
        <div className={"mt-1.5 text-xs font-semibold " +
          (up === null ? "text-slate-500" : up ? "text-emerald-600" : "text-rose-600")}>
          {delta}
        </div>
      )}
      {typeof barPct === "number" && (
        <div className="mt-3.5">
          <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
            <div className={"h-full rounded-full " + barClass}
              style={{ width: Math.min(100, Math.max(0, barPct)) + "%" }} />
          </div>
          {barLabel && (
            <div className="mt-1 text-[10px] text-slate-400 font-semibold">
              {L(Math.min(100, Math.max(0, barPct)))}% {barLabel}
            </div>
          )}
        </div>
      )}
    </div>
  );
}



function Tot({ label, v, cls = "text-slate-800" }: any) {
  return (
    <span className="text-sm">
      <span className="text-[10px] text-slate-500 font-semibold mr-1.5">{label}</span>
      <span className={"font-bold " + cls}>{v}</span>
    </span>
  );
}

function DailyChart({ daily }: { daily: { ymd: number; fr: number }[] }) {
  const W = 900, H = 240, P = { l: 42, r: 12, t: 14, b: 30 };
  if (!daily.length) return <div className="text-xs text-slate-500">No dated rows in this selection.</div>;
  const iw = W - P.l - P.r, ih = H - P.t - P.b;
  const max = 100, min = Math.max(0, Math.floor(Math.min(...daily.map((x) => x.fr), 70) / 10) * 10 - 10);
  const y = (v: number) => P.t + ih - ((Math.min(v, max) - min) / (max - min)) * ih;
  const bw = Math.max(2, Math.min(10, (iw / daily.length) * 0.7));
  const x = (i: number) => P.l + (i + 0.5) * (iw / daily.length);
  const fmt = (ymd: number) => {
    const s = String(ymd);
    return s.slice(6, 8) + "/" + s.slice(4, 6);
  };
  const labelEvery = Math.ceil(daily.length / 10);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full bg-white rounded-xl border border-slate-200">
      {[min, (min + 100) / 2, 100].map((v) => (
        <g key={v}>
          <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke="#e2e8f0" strokeWidth="1" />
          <text x={P.l - 6} y={y(v) + 3} fontSize="9" fill="#64748b" textAnchor="end">{v}%</text>
        </g>
      ))}
      {daily.map((p, i) => {
        const col = p.fr >= TARGET ? "#10b981" : p.fr >= 75 ? "#fbbf24" : "#f43f5e";
        return (
          <rect key={p.ymd} x={x(i) - bw / 2} y={y(p.fr)} width={bw}
            height={Math.max(1, y(min) - y(p.fr))} rx="1.5" fill={col} opacity="0.9" />
        );
      })}
      {/* target line */}
      <line x1={P.l} x2={W - P.r} y1={y(TARGET)} y2={y(TARGET)}
        stroke="#7c3aed" strokeWidth="2" strokeDasharray="7 5" />
      <rect x={W - P.r - 128} y={y(TARGET) - 22} width="126" height="17" rx="3" fill="#7c3aed" />
      <text x={W - P.r - 65} y={y(TARGET) - 10} fontSize="10" fill="#ffffff" textAnchor="middle" fontWeight="700">
        Target — above {TARGET}%
      </text>
      {daily.map((p, i) =>
        i % labelEvery === 0 ? (
          <text key={"l" + p.ymd} x={x(i)} y={H - 10} fontSize="9" fill="#64748b" textAnchor="middle">{fmt(p.ymd)}</text>
        ) : null
      )}
    </svg>
  );
}

function MultiSel({ label, opts, selected, open, onOpen, onToggle, onAll, onClear }: any) {
  const [q, setQ] = useState("");
  const selSet = new Set<number>(selected);
  const shown = opts
    .map((o: string, i: number) => ({ o, i }))
    .filter((x: any) => !q || x.o.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="relative text-xs z-40">
      <div className="text-[10px] font-semibold text-slate-500 tracking-wider mb-0.5">{label}</div>
      <button
        onClick={onOpen}
        className={"bg-white border rounded-lg px-2.5 py-1.5 text-xs min-w-[104px] max-w-[170px] text-left truncate " +
          (selSet.size ? "border-sky-400 text-sky-700 font-semibold" : "border-slate-300 text-slate-700")}
      >
        {selSet.size === 0 ? "All" : selSet.size === 1 ? opts[selected[0]] : selSet.size + " selected"} ▾
      </button>
      {open && (
        <div className="absolute z-50 mt-1 w-64 bg-slate-50 border border-indigo-200 rounded-xl shadow-xl p-2"
          onClick={(e) => e.stopPropagation()}>
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={"Search " + label.toLowerCase() + "…"}
            className="w-full bg-white border border-slate-300 text-slate-700 rounded-lg px-2.5 py-1.5 text-xs outline-none focus:border-sky-400"
          />
          <div className="flex gap-2 mt-1.5 px-0.5">
            <button onClick={onAll} className="text-[11px] text-sky-600 hover:underline">Select all</button>
            <button onClick={onClear} className="text-[11px] text-rose-600 hover:underline">Clear</button>
            <span className="ml-auto text-[11px] text-slate-500">{selSet.size}/{opts.length}</span>
          </div>
          <div className="mt-1 max-h-56 overflow-y-auto pr-1">
            {shown.map(({ o, i }: any) => (
              <label key={i}
                className="flex items-center gap-2 px-1.5 py-1 rounded-md hover:bg-slate-100 cursor-pointer text-slate-700">
                <input type="checkbox" checked={selSet.has(i)} onChange={() => onToggle(i)}
                  className="accent-sky-500" />
                <span className="truncate" title={o}>{o}</span>
              </label>
            ))}
            {!shown.length && <div className="text-slate-500 text-[11px] px-1.5 py-2">No matches</div>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---- Trade Performance Section with dedicated Swiggy & Zepto Comparison Cards ---- */
function TradePerformanceSection({ items, total, overallFr, metric, onSelectTrade, currentTradeSel }: any) {
  const money = (n: number) => (metric === "val" ? "₹" : "") + L(n, 0) + (metric === "val" ? " L" : "");
  const unit = metric === "val" ? "₹ Lakhs" : "Units";

  return (
    <div className="space-y-3">
      {/* Comparative Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {items.map((s: any) => {
          const isZepto = /zepto/i.test(s.name);
          const isSwiggy = /swiggy/i.test(s.name);
          const isBlinkit = /blinkit/i.test(s.name);
          const isFocused = currentTradeSel?.length === 1 && currentTradeSel[0]?.toLowerCase() === s.name.toLowerCase();

          return (
            <div
              key={s.name}
              className={`rounded-2xl p-4 border transition-all duration-300 relative overflow-hidden flex flex-col justify-between ${isFocused
                ? isZepto
                  ? "bg-gradient-to-b from-purple-950/20 to-purple-900/10 border-purple-500 shadow-lg shadow-purple-500/10 ring-2 ring-purple-400"
                  : isSwiggy
                    ? "bg-gradient-to-b from-orange-950/20 to-orange-900/10 border-orange-500 shadow-lg shadow-orange-500/10 ring-2 ring-orange-400"
                    : isBlinkit ? "bg-gradient-to-b from-yellow-100/60 to-yellow-50/30 border-yellow-400 shadow-lg shadow-yellow-500/10 ring-2 ring-yellow-300" : "bg-white border-sky-500 shadow-md ring-2 ring-sky-400"
                : isZepto
                  ? "bg-white hover:border-purple-300 border-slate-200 hover:shadow-md hover:shadow-purple-500/5"
                  : isSwiggy
                    ? "bg-white hover:border-orange-300 border-slate-200 hover:shadow-md hover:shadow-orange-500/5"
                    : isBlinkit ? "bg-white hover:border-yellow-300 border-slate-200 hover:shadow-md hover:shadow-yellow-500/5" : "bg-white border-slate-200 hover:shadow-md"
                }`}
            >
              {/* Top Row: Brand Badge & Focus Action */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <div
                      className={`w-8 h-8 rounded-xl grid place-items-center text-sm font-black shadow-sm ${isZepto
                        ? "bg-gradient-to-br from-purple-600 to-indigo-700 text-white"
                        : isSwiggy
                          ? "bg-gradient-to-br from-[#FC8019] to-[#FF5200] text-white"
                          : isBlinkit ? "bg-gradient-to-br from-yellow-300 to-yellow-400 text-[#0C831F]" : "bg-slate-800 text-white"
                        }`}
                    >
                      {isZepto ? "Z" : isSwiggy ? "S" : isBlinkit ? "B" : "T"}
                    </div>
                    <div>
                      <div className="font-black text-sm text-slate-900 flex items-center gap-1.5">
                        <span>{s.name}</span>
                        {isFocused && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-black uppercase tracking-wider bg-slate-900 text-white">
                            Active Filter
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                        {isZepto ? "Zepto Quick Commerce" : isSwiggy ? "Swiggy Instamart" : isBlinkit ? "Blinkit Quick Commerce" : "Direct Trade"}
                      </div>
                    </div>
                  </div>

                  <button
                    onClick={() => onSelectTrade(s.name)}
                    className={`px-2.5 py-1 rounded-lg text-[10px] font-extrabold transition cursor-pointer ${isFocused
                      ? "bg-slate-900 text-white shadow-sm"
                      : isZepto
                        ? "bg-purple-100 text-purple-800 hover:bg-purple-200"
                        : isSwiggy
                          ? "bg-orange-100 text-orange-800 hover:bg-orange-200"
                          : isBlinkit ? "bg-yellow-100 text-yellow-800 hover:bg-yellow-200" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                  >
                    {isFocused ? "✓ Focused" : "Filter →"}
                  </button>
                </div>

                {/* Fill Rate Headline */}
                <div className="flex items-baseline justify-between gap-2 mt-2">
                  <div className="text-3xl font-black tracking-tight flex items-center gap-1.5">
                    <span className={frClass(s.fr)}>{L(s.fr)}%</span>
                    <span className="text-xs font-bold text-slate-400">Fill Rate</span>
                  </div>
                  <div className={"text-xs font-black " + (s.fr >= TARGET ? "text-emerald-600" : s.fr >= 75 ? "text-amber-600" : "text-rose-600")}>
                    {s.fr >= TARGET ? "✓ Target Met" : "▼ Gap Alert"}
                  </div>
                </div>

                {/* Progress Bar */}
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden mt-2">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${isZepto ? "bg-gradient-to-r from-purple-500 to-indigo-600" : isSwiggy ? "bg-gradient-to-r from-orange-400 to-[#FF5200]" : isBlinkit ? "bg-gradient-to-r from-yellow-300 to-yellow-500" : frBg(s.fr)
                      }`}
                    style={{ width: `${Math.min(100, Math.max(0, s.fr))}%` }}
                  />
                </div>
              </div>

              {/* Metrics Grid */}
              <div className="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-slate-100 text-center">
                <div className="bg-slate-50/80 rounded-xl p-2">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">PO {unit}</div>
                  <div className="text-xs font-black text-slate-800 mt-0.5">{money(s.po)}</div>
                </div>
                <div className="bg-slate-50/80 rounded-xl p-2">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">GRN {unit}</div>
                  <div className="text-xs font-black text-emerald-700 mt-0.5">{money(s.grn)}</div>
                </div>
                <div className="bg-slate-50/80 rounded-xl p-2">
                  <div className="text-[10px] font-bold text-slate-400 uppercase">Gap {unit}</div>
                  <div className="text-xs font-black text-rose-600 mt-0.5">{money(s.gap)}</div>
                </div>
              </div>
            </div>
          );
        })}

        {/* Combined Overall Card */}
        <div className="rounded-2xl p-4 border border-indigo-200/80 bg-indigo-50/50 text-slate-800 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-indigo-100 grid place-items-center text-sm font-bold text-indigo-700">
                  ✦
                </div>
                <div>
                  <div className="font-bold text-sm text-slate-900">Combined Total</div>
                  <div className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider">
                    All Active Trades
                  </div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-indigo-100 text-indigo-700 border border-indigo-200/60">
                Unified
              </span>
            </div>

            <div className="flex items-baseline justify-between gap-2 mt-2">
              <div className="text-3xl font-bold tracking-tight text-slate-900 flex items-center gap-1.5">
                <span className={total.fr >= TARGET ? "text-emerald-700" : total.fr >= 75 ? "text-amber-700" : "text-rose-700"}>
                  {L(total.fr)}%
                </span>
                <span className="text-xs font-semibold text-slate-500">Overall FR</span>
              </div>
              <div className="text-xs font-bold text-indigo-700">
                {total.fr >= TARGET ? "Target Met" : "Target: 90%"}
              </div>
            </div>

            <div className="h-2 rounded-full bg-slate-200 overflow-hidden mt-2">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-rose-500"
                style={{ width: `${Math.min(100, Math.max(0, total.fr))}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 mt-4 pt-3 border-t border-slate-200 text-center">
            <div className="bg-white rounded-xl p-2 border border-slate-200/70 shadow-2xs">
              <div className="text-[10px] font-semibold text-slate-500 uppercase">PO Total</div>
              <div className="text-xs font-bold text-slate-800 mt-0.5">{money(total.po)}</div>
            </div>
            <div className="bg-white rounded-xl p-2 border border-slate-200/70 shadow-2xs">
              <div className="text-[10px] font-semibold text-slate-500 uppercase">GRN Total</div>
              <div className="text-xs font-bold text-emerald-700 mt-0.5">{money(total.grn)}</div>
            </div>
            <div className="bg-white rounded-xl p-2 border border-slate-200/70 shadow-2xs">
              <div className="text-[10px] font-semibold text-slate-500 uppercase">Total Gap</div>
              <div className="text-xs font-bold text-rose-700 mt-0.5">{money(total.gap)}</div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---- Trade/Region performance list with sticky OVERALL TOTAL row ---- */
function PerfList({ items, total, overallFr, metric }: any) {
  const money = (n: number) => (metric === "val" ? "₹" : "") + L(n, 0) + (metric === "val" ? " L" : "");
  return (
    <div className="rounded-xl border border-slate-200 overflow-hidden">
      <div className="flex items-center justify-between bg-indigo-50 border-b border-indigo-200 px-3.5 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="text-[11px] font-black tracking-widest text-sky-600">OVERALL TOTAL</span>
          <span className="text-slate-800 text-sm font-semibold">PO {money(total.po)} · GRN {money(total.grn)} · gap {money(total.gap)}</span>
        </div>
        <span className={"font-extrabold text-sm " + frClass(total.fr)}>{L(total.fr)}%</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-px bg-slate-200">
        {items.map((s: any) => (
          <div key={s.name} className="flex items-center justify-between bg-slate-50 px-3.5 py-2.5">
            <div className="flex items-center gap-2.5">
              <span className={"w-2 h-2 rounded-full " + frBg(s.fr)} />
              <span className="font-semibold text-sm">{s.name}</span>
              <span className="text-slate-500 text-xs">gap {money(s.gap)}</span>
            </div>
            <span className={"font-bold text-sm " + frClass(s.fr)}>
              {s.fr >= overallFr ? "▲" : "▼"} {L(s.fr)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}