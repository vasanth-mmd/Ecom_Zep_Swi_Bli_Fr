"use client";

/* Data Cleaning & Mapping Check
   Portal data -> Dump_Data sheet -> cleaning rules (src/lib/dump-cleaner.ts,
   same as Data_Cleaning_Script/build_data_source.py) -> dashboard.
   Lists every PO line whose City / Category / Region / MMD Item Code did not
   map, and the mapping file in Data_Cleaning_Script/mappings to fix. */

import { useCallback, useEffect, useMemo, useState } from "react";
import { refreshDataset } from "@/lib/use-dataset";

type IssueKind = "unmapped" | "empty" | "blank" | "data";
type IssueGroup = {
  field: string; kind: IssueKind; value: string; keyLabel: string; file: string; context: string;
  rows: number; poCount: number; samplePos: string[]; suggestion: string;
};
type IssueRow = {
  po: string; poDate: string; sku: string; skuName: string; citySource: string;
  city: string; category: string; region: string; mmdCode: string;
  issues: { field: string; kind: IssueKind; value: string }[];
};
type DuplicateLine = {
  po: string; sku: string; removedDesc: string; keptDesc: string; removedStatus: string; keptStatus: string;
  removedQty: number; keptQty: number; removedGrn: number; keptGrn: number;
};
type Report = {
  kind: "swiggy" | "zepto"; trade: string; checkedAt: string; error?: string; sheetUrl: string;
  dumpRows: number; rows: number; duplicatesRemoved: number; issueRowCount: number;
  groups: IssueGroup[]; issueRows: IssueRow[]; duplicates: DuplicateLine[];
  files: Record<string, string>; mappingSource: Record<string, string>; mappingErrors: string[];
};

const FIELDS = ["City", "Region", "Category", "MMD Item Code", "MMD SKU name", "Po Date", "PO Qty"];
const CITY_SOURCE: Record<string, string> = { swiggy: "FacilityName", zepto: "Del Location" };
const MAPPING_USE: Record<string, Record<string, string>> = {
  swiggy: { city: "FacilityName to City", category: "SKU Name to Category", region: "City to Region", sku: "SkuCode to MMD Item Code, MMD SKU name" },
  zepto: { city: "Del Location to City", category: "SKU Name to Category", region: "City to Region", sku: "SKU to MMD Item Code, MMD SKU name" },
};
const PAGE = 50;

/* Status chips: color + icon + label, never color alone. */
const KIND_STYLE: Record<IssueKind, { icon: string; label: string; cls: string }> = {
  unmapped: { icon: "✕", label: "Not in mapping file", cls: "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30" },
  empty: { icon: "!", label: "Mapping row has no value", cls: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30" },
  blank: { icon: "○", label: "Blank in Dump_Data", cls: "bg-orange-50 text-orange-800 border-orange-200 dark:bg-orange-500/10 dark:text-orange-300 dark:border-orange-500/30" },
  data: { icon: "i", label: "Data problem", cls: "bg-slate-100 text-slate-700 border-slate-200 dark:bg-white/5 dark:text-slate-300 dark:border-white/10" },
};

const nf = (n: number) => n.toLocaleString("en-IN");
const when = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

function KindChip({ kind, compact = false }: { kind: IssueKind; compact?: boolean }) {
  const s = KIND_STYLE[kind];
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-bold whitespace-nowrap ${s.cls}`}>
      <span aria-hidden className="font-black">{s.icon}</span>
      {compact ? null : s.label}
    </span>
  );
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-white/10 bg-slate-50/60 dark:bg-white/[0.03] px-3 py-2.5 min-w-0">
      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{label}</div>
      <div className="text-lg font-semibold text-slate-900 dark:text-white tabular-nums">{value}</div>
      {note ? <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">{note}</div> : null}
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch { /* clipboard blocked: the text is visible to copy by hand */ }
      }}
      className="px-2 py-0.5 rounded-md border border-indigo-200 dark:border-indigo-500/40 text-[10px] font-bold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-50 dark:hover:bg-indigo-500/10 cursor-pointer"
    >
      {done ? "Copied" : "Copy"}
    </button>
  );
}

function downloadCsv(name: string, header: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [header, ...rows].map((r) => r.map(esc).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const card = "rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c1024] shadow-sm";
const th = "px-3 py-2 text-left text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400 whitespace-nowrap";
const td = "px-3 py-2 align-top text-slate-700 dark:text-slate-300";

export default function MappingCheckPage() {
  const [reports, setReports] = useState<Report[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trade, setTrade] = useState<"all" | "swiggy" | "zepto">("all");
  const [field, setField] = useState("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [showDups, setShowDups] = useState(false);

  const load = useCallback(async (refresh: boolean) => {
    if (refresh) setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/data-quality${refresh ? "?refresh=1" : ""}`, { cache: "no-store" });
      const d = await res.json().catch(() => ({ error: `Server returned HTTP ${res.status}` }));
      if (!res.ok) throw new Error(d.error || `Server returned HTTP ${res.status}`);
      setReports(d.reports);
      if (refresh) refreshDataset().catch(() => {}); // the re-check also rebuilt the dashboard data
    } catch (e: any) {
      setError(e.message || "Could not load the mapping check");
    } finally {
      setLoading(false);
      setBusy(false);
    }
  }, []);

  useEffect(() => { load(false); }, [load]);
  useEffect(() => { setPage(0); }, [trade, field, query]);

  const shown = useMemo(() => (reports || []).filter((r) => trade === "all" || r.kind === trade), [reports, trade]);
  const q = query.trim().toLowerCase();

  const groups = useMemo(() => {
    const out: (IssueGroup & { kindKey: string; tradeLabel: string })[] = [];
    for (const r of shown) {
      for (const g of r.groups) {
        if (field !== "all" && g.field !== field) continue;
        if (q && ![g.value, g.context, g.samplePos.join(" "), g.field].some((s) => s.toLowerCase().includes(q))) continue;
        out.push({ ...g, kindKey: r.kind, tradeLabel: r.trade });
      }
    }
    return out;
  }, [shown, field, q]);

  const issueRows = useMemo(() => {
    const out: (IssueRow & { kindKey: string; tradeLabel: string })[] = [];
    for (const r of shown) {
      for (const row of r.issueRows) {
        if (field !== "all" && !row.issues.some((i) => i.field === field)) continue;
        if (q && ![row.po, row.sku, row.skuName, row.citySource, ...row.issues.map((i) => i.value)].some((s) => s.toLowerCase().includes(q))) continue;
        out.push({ ...row, kindKey: r.kind, tradeLabel: r.trade });
      }
    }
    return out;
  }, [shown, field, q]);

  const duplicates = useMemo(() => {
    const out: (DuplicateLine & { tradeLabel: string })[] = [];
    for (const r of shown) {
      for (const d of r.duplicates) {
        if (q && ![d.po, d.sku, d.removedDesc, d.keptDesc].some((s) => s.toLowerCase().includes(q))) continue;
        out.push({ ...d, tradeLabel: r.trade });
      }
    }
    return out;
  }, [shown, q]);

  const mappingErrors = (reports || []).flatMap((r) => r.mappingErrors.map((e) => `${r.trade}: ${e}`));
  const readErrors = (reports || []).filter((r) => r.error);
  // Files not on disk at all (a deployed copy); a typo fallback is shown by the error banner instead
  const usesBundled = (reports || []).some((r) => !r.mappingErrors.length && Object.values(r.mappingSource).includes("bundled"));
  const truncated = shown.filter((r) => r.issueRowCount > r.issueRows.length);
  const pageRows = issueRows.slice(page * PAGE, page * PAGE + PAGE);
  const pages = Math.max(1, Math.ceil(issueRows.length / PAGE));

  return (
    <div className="p-4 sm:p-6 space-y-4 max-w-[1400px] mx-auto">
      {/* Header */}
      <div className="rounded-2xl p-5 bg-gradient-to-r from-indigo-700 via-blue-700 to-indigo-800 text-white shadow-lg">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-white/20 border border-white/30 flex items-center justify-center text-2xl">🧹</div>
            <div>
              <h1 className="text-lg sm:text-xl font-black">Data Cleaning &amp; Mapping Check</h1>
              <p className="text-[12px] text-indigo-100 mt-0.5 max-w-3xl">
                Portal data lands in each sheet&apos;s Dump_Data tab, the cleaning rules turn it into the dashboard data,
                and every PO line whose City, Category, Region or MMD Item Code did not map is listed here with the mapping file to fix.
              </p>
            </div>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <button
              type="button"
              onClick={() => load(true)}
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-white text-indigo-700 text-sm font-black shadow hover:bg-indigo-50 disabled:opacity-60 cursor-pointer inline-flex items-center gap-2"
            >
              <span className={busy ? "animate-spin" : ""}>🔄</span>
              {busy ? "Checking both sheets…" : "Re-check now"}
            </button>
            {reports?.length ? (
              <span className="text-[11px] text-indigo-100">
                Last checked {reports.map((r) => `${r.trade} ${when(r.checkedAt)}`).join(" · ")}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      {/* How to fix */}
      <div className={`${card} p-4`}>
        <div className="grid gap-3 sm:grid-cols-3 text-xs text-slate-600 dark:text-slate-300">
          <div><span className="font-black text-indigo-600 dark:text-indigo-400">1.</span> Find the value under <b>Values to map</b> below. Each line says which mapping file needs it.</div>
          <div><span className="font-black text-indigo-600 dark:text-indigo-400">2.</span> Click <b>Copy</b> and paste the row in that file as the first line under <code className="px-1 rounded bg-slate-100 dark:bg-white/10">&quot;rows&quot;: [</code> (so every comma stays right), then fill in the empty value.</div>
          <div><span className="font-black text-indigo-600 dark:text-indigo-400">3.</span> Save the file and click <b>Re-check now</b>. The dashboard picks the mapping up at the same time.</div>
        </div>
        {usesBundled ? (
          <p className="mt-3 text-[11px] text-amber-700 dark:text-amber-300">
            ! This server uses the mapping files built into the site, so a mapping edit shows up here after the site is redeployed.
          </p>
        ) : null}
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300 flex items-center justify-between gap-3">
          <span><b>✕ Could not run the check.</b> {error}</span>
          <button type="button" onClick={() => load(true)} className="px-3 py-1 rounded-lg border border-rose-300 dark:border-rose-500/40 text-xs font-bold cursor-pointer">Try again</button>
        </div>
      ) : null}
      {mappingErrors.length ? (
        <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300 space-y-1">
          <div className="font-black">✕ A mapping file has a typo. Its previous copy is used until it is fixed.</div>
          {mappingErrors.map((e) => <div key={e} className="font-mono text-xs break-all">{e}</div>)}
        </div>
      ) : null}
      {readErrors.map((r) => (
        <div key={r.kind} className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
          <b>! {r.trade} sheet could not be read at {when(r.checkedAt)}.</b> {r.error}
          {r.dumpRows ? " The numbers below are from the last good check." : ""}
        </div>
      ))}

      {loading ? (
        <div className={`${card} p-10 text-center text-sm text-slate-500 dark:text-slate-400`}>
          <span className="animate-spin inline-block mr-2">🔄</span>Reading Dump_Data from both sheets and applying the cleaning rules…
        </div>
      ) : null}

      {/* Per-trade summary */}
      {reports?.length ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {reports.map((r) => {
            const toMap = r.groups.filter((g) => g.kind === "unmapped" || g.kind === "empty").length;
            const other = r.groups.filter((g) => g.kind === "blank" || g.kind === "data").reduce((s, g) => s + g.rows, 0);
            return (
              <div key={r.kind} className={`${card} p-4 space-y-3`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <h2 className="text-base font-black text-slate-900 dark:text-white">{r.trade}</h2>
                    {toMap === 0 && other === 0 ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30">✓ Everything mapped</span>
                    ) : toMap > 0 ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-500/10 dark:text-rose-300 dark:border-rose-500/30">✕ {toMap} value{toMap === 1 ? "" : "s"} to map</span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-bold bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-300 dark:border-emerald-500/30">✓ All mappings found</span>
                    )}
                  </div>
                  <a href={r.sheetUrl} target="_blank" rel="noreferrer" className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline">Open Dump_Data sheet</a>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <Stat label="Dump_Data rows" value={nf(r.dumpRows)} />
                  <Stat label="Dashboard rows" value={nf(r.rows)} note={r.duplicatesRemoved ? `${nf(r.duplicatesRemoved)} repeated lines removed` : "no repeated lines"} />
                  <Stat label="PO lines with issues" value={nf(r.issueRowCount)} />
                  <Stat label="Blank or data problems" value={nf(other)} note="fix in the portal data" />
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 space-y-0.5">
                  {Object.entries(r.files).map(([k, f]) => (
                    <div key={k} className="flex gap-2 min-w-0">
                      <span className="shrink-0 w-44 truncate text-slate-600 dark:text-slate-300">{MAPPING_USE[r.kind]?.[k] || k}</span>
                      <code className="truncate">{f}</code>
                      {r.mappingSource[k] === "bundled" ? <span className="shrink-0 text-amber-700 dark:text-amber-300">(built-in copy)</span> : null}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {/* Filters */}
      {reports?.length ? (
        <div className={`${card} p-3 flex flex-wrap items-center gap-2`}>
          <select value={trade} onChange={(e) => setTrade(e.target.value as typeof trade)} className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c1024] text-xs text-slate-700 dark:text-slate-200">
            <option value="all">Both trades</option>
            {reports.map((r) => <option key={r.kind} value={r.kind}>{r.trade}</option>)}
          </select>
          <select value={field} onChange={(e) => setField(e.target.value)} className="px-2 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c1024] text-xs text-slate-700 dark:text-slate-200">
            <option value="all">All fields</option>
            {FIELDS.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search PO, SKU, value…"
            className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 bg-white dark:bg-[#0c1024] text-xs text-slate-700 dark:text-slate-200"
          />
        </div>
      ) : null}

      {/* Values to map */}
      {reports?.length ? (
        <div className={card}>
          <div className="px-4 py-3 flex items-center justify-between gap-2 border-b border-slate-100 dark:border-white/5">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">Values to map</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">One line per missing value. Add the row to the file shown, then re-check.</p>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">{nf(groups.length)} line{groups.length === 1 ? "" : "s"}</span>
          </div>
          {groups.length === 0 ? (
            <div className="p-6 text-center text-sm text-emerald-700 dark:text-emerald-300">✓ Nothing to map{field !== "all" || q ? " for this filter" : ""}.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-white/[0.04]">
                  <tr>
                    <th className={th}>Trade</th><th className={th}>Field</th><th className={th}>Problem</th>
                    <th className={th}>Value</th><th className={th}>Rows</th><th className={th}>POs</th>
                    <th className={th}>Example POs</th><th className={th}>Fix in</th><th className={th}>Row to add</th>
                  </tr>
                </thead>
                <tbody>
                  {groups.map((g) => (
                    <tr key={`${g.kindKey}|${g.field}|${g.kind}|${g.value}`} className="border-t border-slate-100 dark:border-white/5">
                      <td className={td}>{g.tradeLabel}</td>
                      <td className={`${td} font-bold text-slate-900 dark:text-white whitespace-nowrap`}>{g.field}</td>
                      <td className={td}><KindChip kind={g.kind} /></td>
                      <td className={td}>
                        <div className="font-mono break-all">{g.value || <span className="italic text-slate-400">(blank)</span>}</div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400">{g.keyLabel}{g.context ? ` · ${g.context}` : ""}</div>
                      </td>
                      <td className={`${td} tabular-nums`}>{nf(g.rows)}</td>
                      <td className={`${td} tabular-nums`}>{nf(g.poCount)}</td>
                      <td className={`${td} font-mono text-[10px] max-w-[220px]`}>{g.samplePos.join(", ")}{g.poCount > g.samplePos.length ? " …" : ""}</td>
                      <td className={`${td} font-mono text-[10px] break-all max-w-[240px]`}>
                        {g.file || (g.kind === "blank" ? "Portal data: the cell is empty in Dump_Data" : "Portal data")}
                      </td>
                      <td className={td}>
                        {g.suggestion ? (
                          <div className="flex items-center gap-2">
                            <code className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-slate-100 dark:bg-white/10 break-all">{g.suggestion}</code>
                            <CopyButton text={g.suggestion} />
                          </div>
                        ) : g.kind === "empty" ? (
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">Fill in the empty value of the row for this {g.keyLabel}</span>
                        ) : (
                          <span className="text-[10px] text-slate-400">-</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : null}

      {/* PO lines with issues */}
      {reports?.length ? (
        <div className={card}>
          <div className="px-4 py-3 flex items-center justify-between gap-2 flex-wrap border-b border-slate-100 dark:border-white/5">
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">PO lines with issues</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Every PO line that did not fully map, and which field failed.</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">{nf(issueRows.length)} line{issueRows.length === 1 ? "" : "s"}</span>
              <button
                type="button"
                disabled={!issueRows.length}
                onClick={() => downloadCsv(
                  "mapping-check-po-lines.csv",
                  ["Trade", "PO Number", "Po Date", "SKU Code", "SKU Name", "City source", "City", "Category", "Region", "MMD Item Code", "Not mapped"],
                  issueRows.map((r) => [r.tradeLabel, r.po, r.poDate, r.sku, r.skuName, r.citySource, r.city, r.category, r.region, r.mmdCode,
                    r.issues.map((i) => `${i.field}: ${KIND_STYLE[i.kind].label}${i.value && i.kind !== "data" ? ` (${i.value})` : ""}`).join("; ")])
                )}
                className="px-3 py-1 rounded-lg border border-slate-200 dark:border-white/10 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 disabled:opacity-50 cursor-pointer"
              >
                Download CSV
              </button>
            </div>
          </div>
          {truncated.length ? (
            <p className="px-4 pt-2 text-[11px] text-amber-700 dark:text-amber-300">
              ! {truncated.map((r) => `${r.trade}: showing ${nf(r.issueRows.length)} of ${nf(r.issueRowCount)} lines`).join(" · ")}. The Python script lists all of them in output/&lt;Trade&gt;_Data_Source.xlsx.
            </p>
          ) : null}
          {issueRows.length === 0 ? (
            <div className="p-6 text-center text-sm text-emerald-700 dark:text-emerald-300">✓ No PO line has an issue{field !== "all" || q ? " for this filter" : ""}.</div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 dark:bg-white/[0.04]">
                    <tr>
                      <th className={th}>Trade</th><th className={th}>PO Number</th><th className={th}>Po Date</th>
                      <th className={th}>SKU Code</th><th className={th}>SKU Name</th><th className={th}>City source</th>
                      <th className={th}>City</th><th className={th}>Category</th><th className={th}>Region</th>
                      <th className={th}>MMD Item Code</th><th className={th}>Not mapped</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((r, i) => (
                      <tr key={`${r.kindKey}|${r.po}|${r.sku}|${i}`} className="border-t border-slate-100 dark:border-white/5">
                        <td className={td}>{r.tradeLabel}</td>
                        <td className={`${td} font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap`}>{r.po}</td>
                        <td className={`${td} whitespace-nowrap`}>{r.poDate}</td>
                        <td className={`${td} font-mono text-[10px] break-all max-w-[160px]`}>{r.sku}</td>
                        <td className={`${td} max-w-[240px]`}>{r.skuName}</td>
                        <td className={`${td} font-mono text-[10px]`}>
                          {r.citySource || <span className="italic text-slate-400">(blank)</span>}
                          <div className="text-[9px] text-slate-400 font-sans">{CITY_SOURCE[r.kindKey]}</div>
                        </td>
                        {[r.city, r.category, r.region, r.mmdCode].map((v, j) => (
                          <td key={j} className={`${td} whitespace-nowrap ${v === "#N/A" || v === "0" ? "text-rose-600 dark:text-rose-400 font-bold" : ""}`}>{v}</td>
                        ))}
                        <td className={td}>
                          <div className="flex flex-col gap-1">
                            {r.issues.map((x, j) => (
                              <span key={j} className="inline-flex items-center gap-1.5">
                                <KindChip kind={x.kind} compact />
                                <span className="font-bold text-slate-900 dark:text-white">{x.field}</span>
                                <span className="text-[10px] text-slate-500 dark:text-slate-400">{KIND_STYLE[x.kind].label.toLowerCase()}</span>
                              </span>
                            ))}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {pages > 1 ? (
                <div className="px-4 py-2 flex items-center justify-end gap-2 border-t border-slate-100 dark:border-white/5 text-[11px] text-slate-600 dark:text-slate-300">
                  <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="px-2 py-1 rounded border border-slate-200 dark:border-white/10 disabled:opacity-40 cursor-pointer">Previous</button>
                  <span>Page {page + 1} of {pages}</span>
                  <button type="button" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)} className="px-2 py-1 rounded border border-slate-200 dark:border-white/10 disabled:opacity-40 cursor-pointer">Next</button>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {/* Repeated lines removed */}
      {reports?.length ? (
        <div className={card}>
          <button
            type="button"
            onClick={() => setShowDups((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left cursor-pointer"
          >
            <div>
              <h3 className="text-sm font-black text-slate-900 dark:text-white">Repeated PO lines removed ({nf(duplicates.length)})</h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                The same PO + SKU appeared twice in Dump_Data (usually a SKU renamed between downloads). The latest copy is kept so the line is counted once.
              </p>
            </div>
            <span className="text-slate-500 text-sm">{showDups ? "▲" : "▼"}</span>
          </button>
          {showDups && duplicates.length ? (
            <div className="overflow-x-auto max-h-[480px] border-t border-slate-100 dark:border-white/5">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-white/[0.04] sticky top-0">
                  <tr>
                    <th className={th}>Trade</th><th className={th}>PO Number</th><th className={th}>SKU Code</th>
                    <th className={th}>Removed copy</th><th className={th}>Kept copy</th>
                    <th className={th}>PO Qty</th><th className={th}>GRN Qty (removed / kept)</th>
                  </tr>
                </thead>
                <tbody>
                  {duplicates.map((d, i) => (
                    <tr key={`${d.po}|${d.sku}|${i}`} className="border-t border-slate-100 dark:border-white/5">
                      <td className={td}>{d.tradeLabel}</td>
                      <td className={`${td} font-mono font-bold text-slate-900 dark:text-white`}>{d.po}</td>
                      <td className={`${td} font-mono text-[10px]`}>{d.sku}</td>
                      <td className={td}>{d.removedDesc}<div className="text-[10px] text-slate-500">{d.removedStatus}</div></td>
                      <td className={td}>{d.keptDesc}<div className="text-[10px] text-slate-500">{d.keptStatus}</div></td>
                      <td className={`${td} tabular-nums`}>{nf(d.keptQty)}</td>
                      <td className={`${td} tabular-nums`}>{nf(d.removedGrn)} / {nf(d.keptGrn)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Mapping files reference */}
      {reports?.length ? (
        <div className={`${card} p-4`}>
          <h3 className="text-sm font-black text-slate-900 dark:text-white mb-2">Mapping files</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-white/[0.04]">
                <tr><th className={th}>Trade</th><th className={th}>Maps</th><th className={th}>File</th></tr>
              </thead>
              <tbody>
                {reports.flatMap((r) => Object.entries(r.files).map(([k, f]) => (
                  <tr key={`${r.kind}|${k}`} className="border-t border-slate-100 dark:border-white/5">
                    <td className={td}>{r.trade}</td>
                    <td className={td}>{MAPPING_USE[r.kind]?.[k] || k}</td>
                    <td className={`${td} font-mono text-[11px]`}>{f}</td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
            The same files feed <code>Data_Cleaning_Script/build_data_source.py</code>, which writes this check to <code>output/&lt;Trade&gt;_Data_Source.xlsx</code> (sheets Unmapped, Issues, Duplicates).
          </p>
        </div>
      ) : null}
    </div>
  );
}
