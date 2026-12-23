"use client";
import { fillRatePct } from "@/lib/fr-formula";
import { fmtIN } from "@/lib/format";

import { useEffect, useState } from "react";
import { TickerSyncPayload } from "@/lib/ticker-sync";
import { useDataset } from "@/lib/use-dataset";

type Item = {
  label: string;
  value: string;
  delta?: string;
  up?: boolean | null;
  detail?: string;
  badgeCls?: string;
};

const L = (n: number, d = 1) =>
  fmtIN(n, 0, d);
const L2 = (n: number) =>
  fmtIN(n, 2, 2);

const ymdToUTC = (n: number) => {
  const s = String(n);
  return s.length === 8 ? Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8)) : null;
};
const diffDays = (fromYmd: number, toYmd: number) => {
  const a = ymdToUTC(fromYmd),
    b = ymdToUTC(toYmd);
  if (a == null || b == null) return null;
  return Math.round((b - a) / 86400000);
};
const todayYmd = () => {
  const t = new Date();
  const istStr = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(t);
  return +istStr.replace(/-/g, "");
};


// Default 3 Core Finalized Statuses (Fully Supplied / GRN_COMP, Partially Supplied / COMPLETED, EXPIRED via D-2)
const DEFAULT_3_STATUSES = new Set(["COMPLETED", "GRN_DONE", "GRN_COMP", "FULLY SUPPLIED", "EXPIRED"]);

export default function Ticker() {
  const { data: dataset } = useDataset();
  const [items, setItems] = useState<Item[]>([]);
  const [tickerBadge, setTickerBadge] = useState("3 STATUSES ACTIVE");
  const [popup, setPopup] = useState<{ it: Item; x: number } | null>(null);

  // 1. Listen for active dashboard filter synchronization events
  useEffect(() => {
    const handleSync = (e: Event) => {
      const customEvent = e as CustomEvent<TickerSyncPayload>;
      const p = customEvent.detail;
      if (!p) return;

      const selStatuses = p.selectedStatuses || [];
      const hasStatusFilter = selStatuses.length > 0;

      const badgeText = hasStatusFilter
        ? selStatuses.length === 3
          ? "3 STATUSES ACTIVE"
          : `${selStatuses.length} STATUSES ACTIVE`
        : p.activeViewTitle || "LIVE";
      setTickerBadge(badgeText);

      const list: Item[] = [
        {
          label: "FILL RATE (3 STATUSES)",
          value: L(p.frVal, 1) + "%",
          delta: p.frVal >= 90 ? "▲ TARGET MET" : "▼ BELOW TARGET",
          up: p.frVal >= 90,
          detail: `Based strictly on selected statuses [${selStatuses.join(
            ", "
          )}]: PO ₹${L2(p.poVal)}L · GRN ₹${L2(p.grnVal)}L · Gap ₹${L2(p.gapVal)}L (${L(
            p.poCount
          )} POs)`,
        },
        {
          label: "PO VALUE",
          value: "₹" + L2(p.poVal) + " L",
          delta: `${L(p.poCount)} Orders`,
          up: null,
          detail: `Total PO Value for selected statuses: ₹${L2(p.poVal)} Lakhs (${L(
            p.poQty
          )} units across ${L(p.poCount)} POs)`,
        },
        {
          label: "GRN VALUE",
          value: "₹" + L2(p.grnVal) + " L",
          delta: `${p.frVal.toFixed(1)}% Supplied`,
          up: true,
          detail: `Goods Received Value: ₹${L2(p.grnVal)} Lakhs (${L(p.grnQty)} units fulfilled)`,
        },
        {
          label: "VALUE GAP",
          value: "₹" + L2(p.gapVal) + " L",
          delta: p.gapVal > 0 ? "Open Gap" : "Zero Gap",
          up: p.gapVal === 0,
          detail: `Unfulfilled Gap Value (PO − GRN): ₹${L2(p.gapVal)} Lakhs`,
        },
      ];

      // Show ONLY the selected/ticked status breakdown cards in the ticker
      if (p.statusBreakdown && p.statusBreakdown.length > 0) {
        // Filter to only include statuses that the user actually ticked
        const activeStatusItems = hasStatusFilter
          ? p.statusBreakdown.filter((sb) =>
              selStatuses.some((s) => s.trim().toUpperCase() === sb.status.trim().toUpperCase())
            )
          : p.statusBreakdown.filter((sb) => DEFAULT_3_STATUSES.has(sb.status.trim().toUpperCase()));

        for (const sb of activeStatusItems) {
          const isDone =
            sb.status.toUpperCase() === "COMPLETED" ||
            sb.status.toUpperCase() === "GRN_DONE" ||
            sb.status.toUpperCase() === "FULLY SUPPLIED";
          const isExp = sb.status.toUpperCase() === "EXPIRED";

          list.push({
            label: `${isDone ? "✓ " : isExp ? "🚨 " : "• "}${sb.status.toUpperCase()}`,
            value: `₹${L2(sb.grnVal > 0 ? sb.grnVal : sb.poVal)} L`,
            delta: `${sb.poCount} POs · ${sb.frVal.toFixed(0)}% FR`,
            up: isDone ? true : isExp ? false : null,
            detail: `Status [${sb.status}]: PO ₹${L2(sb.poVal)}L, GRN ₹${L2(sb.grnVal)}L, Gap ₹${L2(
              sb.gapVal
            )}L across ${sb.poCount} POs`,
          });
        }
      }

      // Add Trade channels for selected statuses
      if (p.trades && p.trades.length > 0) {
        for (const t of p.trades) {
          list.push({
            label: t.name.toUpperCase(),
            value: L(t.frVal, 1) + "%",
            delta: `Gap ₹${L2(t.gapVal)}L`,
            up: t.frVal >= p.frVal,
            detail: `${t.name} (selected statuses): PO ₹${L2(t.poVal)}L · GRN ₹${L2(
              t.grnVal
            )}L · Gap ₹${L2(t.gapVal)}L (${t.frVal.toFixed(1)}% FR)`,
          });
        }
      }

      // Add Cities for selected statuses
      if (p.cities && p.cities.length > 0) {
        for (const c of p.cities.slice(0, 5)) {
          list.push({
            label: `${c.name.toUpperCase()} GAP`,
            value: `₹${L2(c.gapVal)} L`,
            delta: `${c.frVal.toFixed(0)}% FR`,
            up: false,
            detail: `${c.name} (selected statuses): PO ₹${L2(c.poVal)}L · GRN ₹${L2(
              c.grnVal
            )}L · Gap ₹${L2(c.gapVal)}L`,
          });
        }
      }

      setItems(list);
    };

    window.addEventListener("trade_fr:ticker_sync", handleSync as EventListener);
    return () =>
      window.removeEventListener("trade_fr:ticker_sync", handleSync as EventListener);
  }, []);

  // 2. Default view from the shared dataset: strictly calculate for 3 Core Statuses (COMPLETED, GRN_DONE, EXPIRED).
  //    Recomputed only when the dataset itself changes (see src/lib/use-dataset.ts).
  useEffect(() => {
    const d = dataset;
    if (!d || !Array.isArray(d.rows) || !d.dims || !Array.isArray(d.dims.month)) return;
    let latestDate = 0;
    let cur = -1;
    for (const r of d.rows) {
      const dt = r[11] || 0;
      if (dt && dt > latestDate) {
        latestDate = dt;
        cur = r[0];
      }
    }
    if (cur < 0) return;
    const monthHasRows = d.dims.month.map(() => false);
    for (const r of d.rows) {
      if (r[0] !== undefined) monthHasRows[r[0]] = true;
    }
    const mName = d.dims.month[cur] || "";

    // Filter strictly for the 3 ticked statuses: COMPLETED, GRN_DONE, EXPIRED
    let poQ = 0,
      poV = 0,
      gQ = 0,
      gV = 0;
    const trades = (d.dims.trade || []).map((t: string) => ({ t, poV: 0, gV: 0, poQ: 0, gQ: 0 }));
    const cities = (d.dims.city || []).map((c: string) => ({ c, poV: 0, gV: 0, poQ: 0, gQ: 0 }));

    const byStatus = new Map<
      string,
      { poQty: number; grnQty: number; poVal: number; grnVal: number; gapVal: number; poCount: Set<number> }
    >();
    const pos = new Set<number>();

    for (const r of d.rows) {
      if (r[0] === cur) {
        const statusName = (d.dims.status?.[r[5]] || "").trim().toUpperCase();
        // Only include rows matching the 3 statuses
        if (
          statusName !== "COMPLETED" &&
          statusName !== "GRN_DONE" &&
          statusName !== "GRN_COMP" &&
          statusName !== "EXPIRED" &&
          statusName !== "FULLY SUPPLIED" &&
          statusName !== "PO FULLY SUPPLIED"
        ) {
          continue;
        }

        poQ += r[7];
        poV += r[8];
        gQ += r[9];
        gV += r[10];
        pos.add(r[12]);
        trades[r[1]].poV += r[8];
        trades[r[1]].gV += r[10];
        trades[r[1]].poQ += r[7];
        trades[r[1]].gQ += r[9];
        cities[r[3]].poV += r[8];
        cities[r[3]].gV += r[10];
        cities[r[3]].poQ += r[7];
        cities[r[3]].gQ += r[9];

        const stb = byStatus.get(statusName) || {
          poQty: 0,
          grnQty: 0,
          poVal: 0,
          grnVal: 0,
          gapVal: 0,
          poCount: new Set<number>(),
        };
        stb.poQty += r[7];
        stb.grnQty += r[9];
        stb.poVal += r[8];
        stb.grnVal += r[10];
        stb.gapVal += Math.max(0, r[8] - r[10]);
        stb.poCount.add(r[12]);
        byStatus.set(statusName, stb);
      }
    }

    const frV = fillRatePct(gQ, poQ); // Fill Rate % = GRN qty / PO qty
    const gapV = Math.max(0, poV - gV);

    setTickerBadge("3 STATUSES ACTIVE");

    const list: Item[] = [
      {
        label: `${mName.toUpperCase()} FILL RATE (3 STATUSES)`,
        value: L(frV, 1) + "%",
        delta: frV >= 90 ? "▲ TARGET MET" : "▼ BELOW TARGET",
        up: frV >= 90,
        detail: `Calculated strictly for [EXPIRED, COMPLETED, GRN_DONE]: PO ₹${L2(
          poV
        )}L · GRN ₹${L2(gV)}L · Gap ₹${L2(gapV)}L (${L(pos.size)} POs)`,
      },
      {
        label: "PO VALUE",
        value: "₹" + L2(poV) + " L",
        delta: `${L(pos.size)} Orders`,
        up: null,
        detail: `${mName} PO Value for the 3 ticked statuses: ₹${L2(poV)} Lakhs across ${L(
          pos.size
        )} orders`,
      },
      {
        label: "GRN VALUE",
        value: "₹" + L2(gV) + " L",
        delta: `${frV.toFixed(1)}% Supplied`,
        up: true,
        detail: `${mName} GRN Value for the 3 ticked statuses: ₹${L2(gV)} Lakhs`,
      },
      {
        label: "VALUE GAP",
        value: "₹" + L2(gapV) + " L",
        delta: gapV > 0 ? "Open Gap" : "Zero Gap",
        up: gapV === 0,
        detail: `Unfulfilled Gap (PO − GRN) for 3 statuses: ₹${L2(gapV)} Lakhs`,
      },
    ];

    // Add the 3 Status Cards ONLY
    for (const [status, sb] of byStatus.entries()) {
      const isDone =
        status === "COMPLETED" ||
        status === "GRN_DONE" ||
        status === "FULLY SUPPLIED";
      const isExp = status === "EXPIRED";
      const fr = fillRatePct(sb.grnQty, sb.poQty);

      list.push({
        label: `${isDone ? "✓ " : isExp ? "🚨 " : "• "}${status}`,
        value: `₹${L2(sb.grnVal > 0 ? sb.grnVal : sb.poVal)} L`,
        delta: `${sb.poCount.size} POs · ${fr.toFixed(0)}% FR`,
        up: isDone ? true : isExp ? false : null,
        detail: `Status [${status}]: PO ₹${L2(sb.poVal)}L, GRN ₹${L2(sb.grnVal)}L, Gap ₹${L2(
          sb.gapVal
        )}L across ${sb.poCount.size} POs`,
      });
    }

    // Add Trades for 3 statuses
    for (const t of trades.filter((t: any) => t.poV > 0).sort((a: any, b: any) => b.poV - a.poV)) {
      const fr = fillRatePct(t.gQ, t.poQ);
      list.push({
        label: t.t.toUpperCase(),
        value: L(fr, 1) + "%",
        delta: `Gap ₹${L2(t.poV - t.gV)}L`,
        up: fr >= frV,
        detail: `${t.t} (3 statuses): PO ₹${L2(t.poV)}L · GRN ₹${L2(t.gV)}L · Gap ₹${L2(
          t.poV - t.gV
        )}L`,
      });
    }

    // Add Cities for 3 statuses
    for (const c of cities
      .map((c: any) => ({ c: c.c, gap: c.poV - c.gV, poV: c.poV, gV: c.gV, poQ: c.poQ, gQ: c.gQ }))
      .filter((c: any) => c.gap > 0)
      .sort((a: any, b: any) => b.gap - a.gap)
      .slice(0, 5)) {
      list.push({
        label: `${c.c.toUpperCase()} GAP`,
        value: `₹${L2(c.gap)} L`,
        delta: `${fillRatePct(c.gQ, c.poQ).toFixed(0)}% FR`,
        up: false,
        detail: `${c.c} value gap for 3 statuses: ₹${L2(c.gap)} Lakhs`,
      });
    }

    setItems(list);
  }, [dataset]);

  if (!items.length) return null;
  const strip = (
    <div className="flex items-center shrink-0">
      {items.map((it, i) => (
        <span
          key={i}
          onClick={(e) => setPopup({ it, x: (e as any).clientX })}
          className="flex items-baseline gap-2 px-6 whitespace-nowrap border-r border-slate-200/60 cursor-pointer hover:bg-slate-50 transition-colors"
        >
          <span className="text-[10px] tracking-wider text-slate-500 font-bold uppercase">{it.label}</span>
          <span className="text-xs font-black text-slate-800">{it.value}</span>
          {it.delta && (
            <span
              className={
                "text-[10px] font-bold px-1.5 py-0.5 rounded border " +
                (it.up === true
                  ? "text-emerald-700 bg-emerald-50 border-emerald-200/70"
                  : it.up === false
                  ? "text-rose-700 bg-rose-50 border-rose-200/70"
                  : "text-slate-600 bg-slate-100 border-slate-200/70")
              }
            >
              {it.delta}
            </span>
          )}
          {!it.delta && it.up === false && <span className="text-rose-600 text-[11px]">▼</span>}
        </span>
      ))}
    </div>
  );

  return (
    <div
      className="bg-white/95 border-b border-slate-200/80 overflow-hidden select-none flex items-center shadow-xs relative z-30 backdrop-blur-xs"
      title={"Live figures calculated strictly from the 3 ticked statuses"}
    >
      <style>{`
        @keyframes mmtick { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        .mmticker { display: flex; width: max-content; animation: mmtick 45s linear infinite; }
        .mmticker:hover { animation-play-state: paused; }
      `}</style>
      <span className="shrink-0 z-10 bg-slate-100 text-slate-700 border-r border-slate-200 text-[10px] font-bold tracking-wider px-3.5 py-2 uppercase shadow-xs">
        {tickerBadge}
      </span>
      <div className="overflow-hidden">
        <div className="mmticker py-2">
          {strip}
          {strip}
        </div>
      </div>
      {popup && (
        <div
          className="fixed z-50 top-11 bg-white text-slate-800 text-xs rounded-2xl shadow-xl p-4 border border-slate-200 max-w-sm backdrop-blur-md animate-in fade-in zoom-in-95 duration-100"
          style={{ left: Math.min(window.innerWidth - 320, Math.max(16, popup.x - 140)) }}
          onClick={() => setPopup(null)}
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-1.5 mb-2">
            <span className="font-extrabold text-slate-700 uppercase tracking-wider text-[11px]">
              {popup.it.label}
            </span>
            <span className="text-slate-400 hover:text-slate-700 cursor-pointer font-bold">✕</span>
          </div>
          <div className="text-lg font-black text-slate-900 mb-1">{popup.it.value}</div>
          {popup.it.detail && (
            <p className="text-slate-600 font-medium text-xs leading-relaxed">{popup.it.detail}</p>
          )}
        </div>
      )}
    </div>
  );
}