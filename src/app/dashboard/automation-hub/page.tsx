"use client";

import { useEffect, useState, useRef, useMemo } from "react";
import Link from "next/link";

interface LogEntry {
  portal: "zepto" | "swiggy";
  time: string;
  level: "INFO" | "PRIMARY" | "WARNING" | "ERROR" | "SUCCESS" | "HEADER";
  text: string;
}

interface HistoryEntry {
  id: number;
  portal: "zepto" | "swiggy" | "both";
  status: "SUCCESS" | "FAILED" | "CANCELLED" | "RUNNING";
  started_at: string;
  duration_sec: number;
  exit_code?: number;
}

interface LogFile {
  portal: "Zepto" | "Swiggy";
  filename: string;
  path: string;
  size_kb: number;
  modified: string;
}

interface DiagnosticCheck {
  name: string;
  detail: string;
  status: "PASS" | "WARN" | "FAIL";
}

export default function AutomationHubPage() {
  // State
  const [loading, setLoading] = useState(true);
  const [isRunning, setIsRunning] = useState(false);
  const [zeptoState, setZeptoState] = useState<{
    running: boolean;
    status: string;
    started_at: string | null;
    duration_sec: number;
  }>({ running: false, status: "IDLE", started_at: null, duration_sec: 0 });

  const [swiggyState, setSwiggyState] = useState<{
    running: boolean;
    status: string;
    started_at: string | null;
    duration_sec: number;
  }>({ running: false, status: "IDLE", started_at: null, duration_sec: 0 });

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [savedLogs, setSavedLogs] = useState<LogFile[]>([]);
  const [lastRuns, setLastRuns] = useState<{ zepto: HistoryEntry | null; swiggy: HistoryEntry | null }>({
    zepto: null,
    swiggy: null,
  });

  // Consoles & Logs
  const [zeptoLogs, setZeptoLogs] = useState<LogEntry[]>([]);
  const [swiggyLogs, setSwiggyLogs] = useState<LogEntry[]>([]);
  const [consoleView, setConsoleView] = useState<"both" | "zepto" | "swiggy">("both");
  const [zeptoAutoScroll, setZeptoAutoScroll] = useState(true);
  const [swiggyAutoScroll, setSwiggyAutoScroll] = useState(true);

  // Form Controls
  const [execMode, setExecMode] = useState<"parallel" | "sequential">("parallel");
  const [forceRerun, setForceRerun] = useState(true);
  const [processAllAccounts, setProcessAllAccounts] = useState(false);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  // Modals
  const [diagModalOpen, setDiagModalOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState<DiagnosticCheck[]>([]);
  const [logModalFile, setLogModalFile] = useState<{ filename: string; content: string } | null>(null);
  const [logModalLoading, setLogModalLoading] = useState(false);

  // Local agent (hosted mode): the laptop that actually runs the scripts
  const [agent, setAgent] = useState<{
    mode: "agent" | "local";
    online: boolean;
    last_seen: string | null;
    hostname: string | null;
  } | null>(null);

  // Toast / notification
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" | "info" } | null>(null);

  const zeptoConsoleRef = useRef<HTMLDivElement>(null);
  const swiggyConsoleRef = useRef<HTMLDivElement>(null);

  const showToast = (msg: string, type: "success" | "error" | "info" = "info") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4000);
  };

  // Scroll consoles automatically
  useEffect(() => {
    if (zeptoAutoScroll && zeptoConsoleRef.current) {
      zeptoConsoleRef.current.scrollTop = zeptoConsoleRef.current.scrollHeight;
    }
  }, [zeptoLogs, zeptoAutoScroll]);

  useEffect(() => {
    if (swiggyAutoScroll && swiggyConsoleRef.current) {
      swiggyConsoleRef.current.scrollTop = swiggyConsoleRef.current.scrollHeight;
    }
  }, [swiggyLogs, swiggyAutoScroll]);

  // Load Status & History
  const fetchStatus = async () => {
    try {
      const res = await fetch("/api/automation/status");
      if (res.ok) {
        const d = await res.json();
        setIsRunning(d.is_running);
        setZeptoState(d.zepto);
        setSwiggyState(d.swiggy);
        setHistory(d.history || []);
        if (d.last_runs) setLastRuns(d.last_runs);
        if (d.agent) setAgent(d.agent);
      }
    } catch {}
    setLoading(false);
  };

  // Load Saved Log Files
  const fetchSavedLogs = async () => {
    try {
      const res = await fetch("/api/automation/logs");
      if (res.ok) {
        const d = await res.json();
        setSavedLogs(d.files || []);
      }
    } catch {}
  };

  // Load Diagnostics
  const fetchDiagnostics = async () => {
    try {
      const res = await fetch("/api/automation/diagnostics");
      if (res.ok) {
        const d = await res.json();
        setDiagnostics(d.checks || []);
      }
    } catch {}
  };

  // Connect SSE Live Stream
  useEffect(() => {
    fetchStatus();
    fetchSavedLogs();

    const es = new EventSource("/api/automation/stream");

    es.addEventListener("init", (e) => {
      try {
        const d = JSON.parse(e.data);
        setIsRunning(d.zepto_running || d.swiggy_running);
      } catch {}
    });

    es.addEventListener("log", (e) => {
      try {
        const entry: LogEntry = JSON.parse(e.data);
        if (entry.portal === "zepto") {
          setZeptoLogs((prev) => [...prev.slice(-1999), entry]);
        } else if (entry.portal === "swiggy") {
          setSwiggyLogs((prev) => [...prev.slice(-1999), entry]);
        }
      } catch {}
    });

    es.addEventListener("portal_status", (e) => {
      try {
        const d = JSON.parse(e.data);
        if (d.portal === "zepto") {
          setZeptoState((prev) => ({
            ...prev,
            running: d.running,
            status: d.status,
            started_at: d.started_at || prev.started_at,
            duration_sec: d.duration_sec || prev.duration_sec,
          }));
        } else if (d.portal === "swiggy") {
          setSwiggyState((prev) => ({
            ...prev,
            running: d.running,
            status: d.status,
            started_at: d.started_at || prev.started_at,
            duration_sec: d.duration_sec || prev.duration_sec,
          }));
        }
        setIsRunning(d.running);
        fetchStatus();
      } catch {}
    });

    es.addEventListener("clear", (e) => {
      try {
        const d = JSON.parse(e.data);
        if (d.portal === "zepto" || d.portal === "all") setZeptoLogs([]);
        if (d.portal === "swiggy" || d.portal === "all") setSwiggyLogs([]);
      } catch {}
    });

    const timer = setInterval(() => {
      if (!document.hidden) fetchStatus();
    }, 10000);

    return () => {
      es.close();
      clearInterval(timer);
    };
  }, []);

  // Run Handler
  const handleRun = async (target: "both" | "zepto" | "swiggy") => {
    setActionLoading(target);
    try {
      const res = await fetch("/api/automation/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target,
          mode: execMode,
          force: forceRerun,
          all_accounts: processAllAccounts,
          clear_logs: true,
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        showToast(data.message, "success");
        fetchStatus();
      } else {
        showToast(data.message || "Failed to trigger automation", "error");
      }
    } catch (err: any) {
      showToast(err?.message || "Execution request failed", "error");
    } finally {
      setActionLoading(null);
    }
  };

  // Stop Handler
  const handleStop = async (target: "all" | "zepto" | "swiggy") => {
    setActionLoading(`stop_${target}`);
    try {
      const res = await fetch("/api/automation/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });
      const data = await res.json();
      showToast(data.message || `Stop signal dispatched for ${target}.`, "info");
      fetchStatus();
    } catch (err: any) {
      showToast(err?.message || "Stop request failed", "error");
    } finally {
      setActionLoading(null);
    }
  };

  // Clear Console Handler
  const handleClearConsole = async (portal: "zepto" | "swiggy" | "all") => {
    try {
      await fetch("/api/automation/clear", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portal }),
      });
      if (portal === "zepto" || portal === "all") setZeptoLogs([]);
      if (portal === "swiggy" || portal === "all") setSwiggyLogs([]);
      showToast(`Cleared ${portal} console.`, "info");
    } catch {}
  };

  // Unlock Locks Handler
  const handleUnlock = async () => {
    try {
      const res = await fetch("/api/automation/unlock", { method: "POST" });
      const data = await res.json();
      showToast(data.message || "Locks cleared successfully.", "success");
      fetchStatus();
    } catch {
      showToast("Failed to unlock.", "error");
    }
  };

  // View Log Modal Handler
  const handleOpenLogView = async (file: LogFile) => {
    setLogModalLoading(true);
    setLogModalFile({ filename: file.filename, content: "Loading log file content..." });
    try {
      const res = await fetch(`/api/automation/log-view?path=${encodeURIComponent(file.path)}`);
      const data = await res.json();
      if (res.ok) {
        setLogModalFile({ filename: data.filename, content: data.content });
      } else {
        setLogModalFile({ filename: file.filename, content: `Error: ${data.error}` });
      }
    } catch (err: any) {
      setLogModalFile({ filename: file.filename, content: `Error: ${err?.message}` });
    } finally {
      setLogModalLoading(false);
    }
  };

  // Copy Logs Handler
  const handleCopyLogs = (portal: "zepto" | "swiggy") => {
    const list = portal === "zepto" ? zeptoLogs : swiggyLogs;
    const text = list.map((l) => `${l.time} [${l.level}] ${l.text}`).join("\n");
    navigator.clipboard.writeText(text);
    showToast(`Copied ${portal.toUpperCase()} console logs to clipboard!`, "success");
  };

  return (
    <div className="min-h-screen bg-[#080c15] text-[#f8fafc] font-sans pb-20 selection:bg-purple-500 selection:text-white">
      {/* Background radial glowing ambient lights */}
      <div className="fixed inset-0 pointer-events-none opacity-40">
        <div className="absolute -top-32 left-10 w-[500px] h-[500px] bg-purple-600/20 blur-[120px] rounded-full" />
        <div className="absolute top-20 right-10 w-[550px] h-[550px] bg-orange-600/20 blur-[130px] rounded-full" />
        <div className="absolute bottom-10 left-1/3 w-[600px] h-[600px] bg-emerald-600/15 blur-[140px] rounded-full" />
      </div>

      <div className="relative max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 pt-6 space-y-6">
        {/* Toast Alert */}
        {toast && (
          <div
            className={`fixed top-6 right-6 z-50 px-5 py-3 rounded-2xl shadow-2xl backdrop-blur-xl border text-sm font-bold flex items-center gap-3 transition-all animate-in slide-in-from-top-4 ${
              toast.type === "success"
                ? "bg-emerald-950/90 text-emerald-300 border-emerald-500/50 shadow-emerald-900/40"
                : toast.type === "error"
                ? "bg-rose-950/90 text-rose-300 border-rose-500/50 shadow-rose-900/40"
                : "bg-slate-900/90 text-slate-200 border-slate-700 shadow-black/50"
            }`}
          >
            <span>{toast.type === "success" ? "✔" : toast.type === "error" ? "❌" : "ℹ"}</span>
            <span>{toast.msg}</span>
          </div>
        )}

        {/* 1. Header Bar */}
        <header className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 p-4 sm:p-5 rounded-2xl bg-[#0e1626]/80 backdrop-blur-xl border border-white/10 shadow-lg">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-[#7c3aed] to-[#ea580c] flex items-center justify-center text-xl shadow-[0_4px_14px_rgba(124,58,237,0.4)]">
              ⚡
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight bg-gradient-to-r from-white via-slate-100 to-slate-300 bg-clip-text text-transparent">
                Trade Automation Hub
              </h1>
              <p className="text-xs text-slate-400 font-medium">
                Zepto & Swiggy One-Click Execution & Dual Live Consoles
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            {/* Live status badge */}
            <div
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-bold border transition-all ${
                isRunning || zeptoState.running || swiggyState.running
                  ? "bg-blue-500/15 text-blue-400 border-blue-500/40 shadow-[0_0_15px_rgba(59,130,246,0.3)] animate-pulse"
                  : "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${
                  isRunning || zeptoState.running || swiggyState.running
                    ? "bg-blue-400 animate-ping"
                    : "bg-emerald-400"
                }`}
              />
              <span>
                {isRunning || zeptoState.running || swiggyState.running
                  ? `Executing... (${[
                      zeptoState.running ? "Zepto" : "",
                      swiggyState.running ? "Swiggy" : "",
                    ]
                      .filter(Boolean)
                      .join(" + ")})`
                  : "System Ready"}
              </span>
            </div>

            {/* Local agent badge (hosted mode only) */}
            {agent?.mode === "agent" && (
              <div
                title={
                  agent.last_seen
                    ? `Last heartbeat: ${new Date(agent.last_seen).toLocaleString()}`
                    : "No agent has connected yet"
                }
                className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full text-xs font-bold border ${
                  agent.online
                    ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/30"
                    : "bg-rose-500/15 text-rose-400 border-rose-500/40"
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${agent.online ? "bg-emerald-400" : "bg-rose-400"}`} />
                <span>
                  {agent.online
                    ? `💻 Agent Online${agent.hostname ? ` (${agent.hostname})` : ""}`
                    : "💻 Agent Offline"}
                </span>
              </div>
            )}

            {/* Diagnostics Modal Button */}
            <button
              onClick={() => {
                fetchDiagnostics();
                setDiagModalOpen(true);
              }}
              className="px-3.5 py-1.5 rounded-xl bg-[#152037] hover:bg-white/10 text-slate-200 border border-white/10 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <span>🛠</span> Diagnostics
            </button>

            {/* Unlock Button */}
            <button
              onClick={handleUnlock}
              title="Clear all stale run.lock files"
              className="px-3.5 py-1.5 rounded-xl bg-[#152037] hover:bg-white/10 text-slate-200 border border-white/10 text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <span>🔓</span> Unlock
            </button>
          </div>
        </header>

        {/* 2. Hero 1-Click Both Trades Execution Banner */}
        <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#152037]/95 to-[#0e1626]/98 border border-white/15 p-6 sm:p-7 shadow-2xl">
          {/* Top Rainbow Stripe */}
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-[#7c3aed] via-[#c026d3] via-[#ea580c] to-[#10b981]" />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            {/* Left Col: Master Action */}
            <div className="lg:col-span-7 space-y-3">
              <h2 className="text-2xl font-black text-white tracking-tight">
                1-Click Both Trades Execution
              </h2>
              <p className="text-xs sm:text-sm text-slate-300/90 leading-relaxed">
                Launch both Zepto and Swiggy automations simultaneously with a single click. Watch live outputs in real-time in their dedicated console panels below.
              </p>

              <div className="flex items-center gap-3 pt-2 flex-wrap">
                <button
                  onClick={() => handleRun("both")}
                  disabled={isRunning || actionLoading !== null}
                  className="px-7 py-3.5 rounded-xl bg-gradient-to-r from-[#059669] via-[#10b981] to-[#06b6d4] hover:from-[#047857] hover:to-[#0891b2] text-white font-extrabold text-sm sm:text-base flex items-center gap-2.5 shadow-[0_8px_25px_rgba(16,185,129,0.4)] hover:shadow-[0_10px_30px_rgba(16,185,129,0.55)] transition-all transform hover:-translate-y-0.5 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  <span>⚡</span>
                  <span>{actionLoading === "both" ? "Triggering Master Sync..." : "Execute Both Trades (1-Click)"}</span>
                </button>

                <button
                  onClick={() => handleStop("all")}
                  disabled={!isRunning && !zeptoState.running && !swiggyState.running}
                  className="px-5 py-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 hover:text-rose-200 border border-rose-500/40 text-sm font-bold flex items-center gap-2 transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                >
                  <span>⏹</span>
                  <span>Stop All</span>
                </button>
              </div>
            </div>

            {/* Right Col: Configuration Box */}
            <div className="lg:col-span-5 bg-[#080c15]/75 border border-white/10 rounded-xl p-4 sm:p-5 space-y-3">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Execution Configuration
              </h3>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-300 font-medium">Execution Mode:</span>
                  <select
                    value={execMode}
                    onChange={(e) => setExecMode(e.target.value as any)}
                    className="bg-[#152037] border border-white/15 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white outline-none focus:border-blue-400"
                  >
                    <option value="parallel">⚡ Parallel (Simultaneous)</option>
                    <option value="sequential">⏳ Sequential (Zepto → Swiggy)</option>
                  </select>
                </div>

                <label className="flex items-center gap-2.5 text-slate-300 font-medium cursor-pointer hover:text-white transition">
                  <input
                    type="checkbox"
                    checked={forceRerun}
                    onChange={(e) => setForceRerun(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-blue-600 focus:ring-0 accent-blue-500 cursor-pointer"
                  />
                  <span>Force Re-run (Fetch fresh data / bypass SUCCESS)</span>
                </label>

                <label className="flex items-center gap-2.5 text-slate-300 font-medium cursor-pointer hover:text-white transition">
                  <input
                    type="checkbox"
                    checked={processAllAccounts}
                    onChange={(e) => setProcessAllAccounts(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-blue-600 focus:ring-0 accent-blue-500 cursor-pointer"
                  />
                  <span>Process All Accounts</span>
                </label>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Individual Execution Trigger Cards (Zepto & Swiggy) */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Card 1: Zepto Trade Automation */}
          <div className="relative overflow-hidden rounded-2xl bg-[#0e1626] border border-white/10 p-5 sm:p-6 flex flex-col justify-between shadow-lg">
            <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-[#7c3aed] to-[#c026d3]" />

            <div className="space-y-3">
              <div className="flex justify-between items-start">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-purple-600/20 text-purple-300 flex items-center justify-center text-lg font-black border border-purple-500/30">
                    🟣
                  </div>
                  <div>
                    <h3 className="text-base font-extrabold text-white">1) Zepto Trade Automation</h3>
                    <p className="text-xs text-slate-400 font-mono">brands.zepto.co.in — Outlook Desktop OTP</p>
                  </div>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                    zeptoState.running
                      ? "bg-blue-500/20 text-blue-300 border border-blue-500/40 animate-pulse"
                      : zeptoState.status === "SUCCESS"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : zeptoState.status === "FAILED"
                      ? "bg-rose-500/20 text-rose-300"
                      : "bg-white/10 text-slate-400"
                  }`}
                >
                  {zeptoState.running ? "RUNNING" : zeptoState.status || "IDLE"}
                </span>
              </div>

              <div className="text-xs text-slate-400">
                <span>Last Run: </span>
                <span className="text-slate-200 font-semibold font-mono">
                  {lastRuns.zepto?.started_at ? `${lastRuns.zepto.started_at} (${lastRuns.zepto.duration_sec}s)` : "Never"}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-4">
              <button
                onClick={() => handleRun("zepto")}
                disabled={zeptoState.running || actionLoading !== null}
                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-[#7c3aed] to-[#c026d3] hover:from-[#6d28d9] hover:to-[#a21caf] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-[0_4px_14px_rgba(124,58,237,0.35)] transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span>▶</span>
                <span>{actionLoading === "zepto" ? "Starting..." : "Run Zepto Only"}</span>
              </button>

              <button
                onClick={() => handleStop("zepto")}
                disabled={!zeptoState.running}
                className="px-4 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-bold transition disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>⏹</span> Stop
              </button>
            </div>
          </div>

          {/* Card 2: Swiggy Trade Automation */}
          <div className="relative overflow-hidden rounded-2xl bg-[#0e1626] border border-white/10 p-5 sm:p-6 flex flex-col justify-between shadow-lg">
            <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-[#ea580c] to-[#f59e0b]" />

            <div className="space-y-3">
              <div className="flex justify-between items-start">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-orange-600/20 text-orange-300 flex items-center justify-center text-lg font-black border border-orange-500/30">
                    🟠
                  </div>
                  <div>
                    <h3 className="text-base font-extrabold text-white">2) Swiggy Trade Automation</h3>
                    <p className="text-xs text-slate-400 font-mono">partner.instamart.in — Web OTP / Desktop</p>
                  </div>
                </div>

                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider ${
                    swiggyState.running
                      ? "bg-blue-500/20 text-blue-300 border border-blue-500/40 animate-pulse"
                      : swiggyState.status === "SUCCESS"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : swiggyState.status === "FAILED"
                      ? "bg-rose-500/20 text-rose-300"
                      : "bg-white/10 text-slate-400"
                  }`}
                >
                  {swiggyState.running ? "RUNNING" : swiggyState.status || "IDLE"}
                </span>
              </div>

              <div className="text-xs text-slate-400">
                <span>Last Run: </span>
                <span className="text-slate-200 font-semibold font-mono">
                  {lastRuns.swiggy?.started_at ? `${lastRuns.swiggy.started_at} (${lastRuns.swiggy.duration_sec}s)` : "Never"}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 pt-4">
              <button
                onClick={() => handleRun("swiggy")}
                disabled={swiggyState.running || actionLoading !== null}
                className="flex-1 py-2.5 rounded-xl bg-gradient-to-r from-[#ea580c] to-[#f59e0b] hover:from-[#c2410c] hover:to-[#d97706] text-white font-bold text-xs sm:text-sm flex items-center justify-center gap-2 shadow-[0_4px_14px_rgba(234,88,12,0.35)] transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <span>▶</span>
                <span>{actionLoading === "swiggy" ? "Starting..." : "Run Swiggy Only"}</span>
              </button>

              <button
                onClick={() => handleStop("swiggy")}
                disabled={!swiggyState.running}
                className="px-4 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-bold transition disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
              >
                <span>⏹</span> Stop
              </button>
            </div>
          </div>
        </section>

        {/* 4. Dual Live Console Output Section */}
        <section className="space-y-3">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div className="flex items-center gap-3">
              <h2 className="text-base font-extrabold uppercase tracking-wider text-white">
                Live Console Output
              </h2>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[10.5px] font-bold border border-emerald-500/30">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                LIVE STREAM ACTIVE
              </span>
            </div>

            {/* View switchers */}
            <div className="flex items-center gap-1 bg-[#0e1626] p-1 rounded-xl border border-white/10 text-xs">
              <button
                onClick={() => setConsoleView("both")}
                className={`px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                  consoleView === "both" ? "bg-[#152037] text-white shadow-sm" : "text-slate-400 hover:text-white"
                }`}
              >
                ⚡ Split View (Both)
              </button>
              <button
                onClick={() => setConsoleView("zepto")}
                className={`px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                  consoleView === "zepto" ? "bg-purple-900/60 text-purple-300 shadow-sm" : "text-slate-400 hover:text-white"
                }`}
              >
                🟣 Zepto Only
              </button>
              <button
                onClick={() => setConsoleView("swiggy")}
                className={`px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                  consoleView === "swiggy" ? "bg-orange-900/60 text-orange-300 shadow-sm" : "text-slate-400 hover:text-white"
                }`}
              >
                🟠 Swiggy Only
              </button>
            </div>
          </div>

          {/* Dual Terminal Split Grid */}
          <div
            className={`grid gap-4 transition-all ${
              consoleView === "both" ? "grid-cols-1 lg:grid-cols-2" : "grid-cols-1"
            }`}
          >
            {/* Zepto Terminal */}
            {(consoleView === "both" || consoleView === "zepto") && (
              <div className="bg-[#050811] rounded-2xl border border-white/10 overflow-hidden shadow-2xl flex flex-col border-t-4 border-t-purple-500">
                {/* Terminal Top Bar */}
                <div className="bg-[#0b1120] px-4 py-2.5 border-b border-white/10 flex justify-between items-center text-xs">
                  <div className="flex items-center gap-2 font-mono font-bold text-purple-300">
                    <span>🟣</span>
                    <span>ZEPTO LIVE CONSOLE ({zeptoState.running ? "RUNNING" : "IDLE"})</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setZeptoAutoScroll(!zeptoAutoScroll)}
                      className={`px-2 py-1 rounded text-[11px] font-mono font-semibold border transition cursor-pointer ${
                        zeptoAutoScroll
                          ? "bg-purple-500/20 text-purple-300 border-purple-500/30"
                          : "bg-white/5 text-slate-400 border-white/10"
                      }`}
                    >
                      Auto-scroll: {zeptoAutoScroll ? "ON" : "OFF"}
                    </button>
                    <button
                      onClick={() => handleCopyLogs("zepto")}
                      className="px-2 py-1 rounded text-[11px] font-semibold bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 transition cursor-pointer"
                    >
                      📋 Copy
                    </button>
                    <button
                      onClick={() => handleClearConsole("zepto")}
                      className="px-2 py-1 rounded text-[11px] font-semibold bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 border border-white/10 transition cursor-pointer"
                    >
                      🧹 Clear
                    </button>
                  </div>
                </div>

                {/* Terminal Output */}
                <div
                  ref={zeptoConsoleRef}
                  className="p-4 font-mono text-xs leading-relaxed h-80 sm:h-96 overflow-y-auto bg-[#04060d] text-slate-200 space-y-1 select-text scrollbar-thin scrollbar-thumb-slate-800"
                >
                  {zeptoLogs.length === 0 ? (
                    <div className="text-slate-500 select-none py-2">
                      --:--:-- [READY] Zepto console ready. Waiting for run trigger...
                    </div>
                  ) : (
                    zeptoLogs.map((l, idx) => (
                      <div key={idx} className="flex items-start gap-2.5 break-all">
                        <span className="text-slate-500 select-none shrink-0 text-[11px]">{l.time}</span>
                        <span
                          className={`font-bold select-none shrink-0 text-[11px] ${
                            l.level === "ERROR"
                              ? "text-rose-400"
                              : l.level === "WARNING"
                              ? "text-amber-400"
                              : l.level === "SUCCESS"
                              ? "text-emerald-400"
                              : l.level === "PRIMARY"
                              ? "text-purple-400"
                              : l.level === "HEADER"
                              ? "text-fuchsia-400 font-black"
                              : "text-sky-400"
                          }`}
                        >
                          [{l.level}]
                        </span>
                        <span
                          className={`flex-1 ${
                            l.level === "ERROR"
                              ? "text-rose-300 font-semibold"
                              : l.level === "WARNING"
                              ? "text-amber-300"
                              : l.level === "SUCCESS"
                              ? "text-emerald-300 font-bold"
                              : l.level === "HEADER"
                              ? "text-fuchsia-300 font-bold"
                              : "text-slate-200"
                          }`}
                        >
                          {l.text}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* Swiggy Terminal */}
            {(consoleView === "both" || consoleView === "swiggy") && (
              <div className="bg-[#050811] rounded-2xl border border-white/10 overflow-hidden shadow-2xl flex flex-col border-t-4 border-t-orange-500">
                {/* Terminal Top Bar */}
                <div className="bg-[#0b1120] px-4 py-2.5 border-b border-white/10 flex justify-between items-center text-xs">
                  <div className="flex items-center gap-2 font-mono font-bold text-orange-300">
                    <span>🟠</span>
                    <span>SWIGGY LIVE CONSOLE ({swiggyState.running ? "RUNNING" : "IDLE"})</span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setSwiggyAutoScroll(!swiggyAutoScroll)}
                      className={`px-2 py-1 rounded text-[11px] font-mono font-semibold border transition cursor-pointer ${
                        swiggyAutoScroll
                          ? "bg-orange-500/20 text-orange-300 border-orange-500/30"
                          : "bg-white/5 text-slate-400 border-white/10"
                      }`}
                    >
                      Auto-scroll: {swiggyAutoScroll ? "ON" : "OFF"}
                    </button>
                    <button
                      onClick={() => handleCopyLogs("swiggy")}
                      className="px-2 py-1 rounded text-[11px] font-semibold bg-white/5 hover:bg-white/10 text-slate-300 border border-white/10 transition cursor-pointer"
                    >
                      📋 Copy
                    </button>
                    <button
                      onClick={() => handleClearConsole("swiggy")}
                      className="px-2 py-1 rounded text-[11px] font-semibold bg-white/5 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 border border-white/10 transition cursor-pointer"
                    >
                      🧹 Clear
                    </button>
                  </div>
                </div>

                {/* Terminal Output */}
                <div
                  ref={swiggyConsoleRef}
                  className="p-4 font-mono text-xs leading-relaxed h-80 sm:h-96 overflow-y-auto bg-[#04060d] text-slate-200 space-y-1 select-text scrollbar-thin scrollbar-thumb-slate-800"
                >
                  {swiggyLogs.length === 0 ? (
                    <div className="text-slate-500 select-none py-2">
                      --:--:-- [READY] Swiggy console ready. Waiting for run trigger...
                    </div>
                  ) : (
                    swiggyLogs.map((l, idx) => (
                      <div key={idx} className="flex items-start gap-2.5 break-all">
                        <span className="text-slate-500 select-none shrink-0 text-[11px]">{l.time}</span>
                        <span
                          className={`font-bold select-none shrink-0 text-[11px] ${
                            l.level === "ERROR"
                              ? "text-rose-400"
                              : l.level === "WARNING"
                              ? "text-amber-400"
                              : l.level === "SUCCESS"
                              ? "text-emerald-400"
                              : l.level === "PRIMARY"
                              ? "text-orange-400"
                              : l.level === "HEADER"
                              ? "text-yellow-400 font-black"
                              : "text-sky-400"
                          }`}
                        >
                          [{l.level}]
                        </span>
                        <span
                          className={`flex-1 ${
                            l.level === "ERROR"
                              ? "text-rose-300 font-semibold"
                              : l.level === "WARNING"
                              ? "text-amber-300"
                              : l.level === "SUCCESS"
                              ? "text-emerald-300 font-bold"
                              : l.level === "HEADER"
                              ? "text-yellow-300 font-bold"
                              : "text-slate-200"
                          }`}
                        >
                          {l.text}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* 5. Bottom Section: Execution History & Saved Log Files */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-5 pt-2">
          {/* Left: Execution History */}
          <div className="bg-[#0e1626] rounded-2xl border border-white/10 p-5 space-y-3 shadow-lg">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-extrabold text-white uppercase tracking-wider flex items-center gap-2">
                <span>📋</span> Execution History
              </h3>
              <button
                onClick={fetchStatus}
                className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold border border-white/10 transition cursor-pointer"
              >
                🔄 Refresh
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
              {history.length === 0 ? (
                <div className="text-xs text-slate-500 py-6 text-center font-medium">
                  No execution history recorded yet.
                </div>
              ) : (
                history.map((h, i) => (
                  <div
                    key={i}
                    className="flex items-center justify-between p-3 rounded-xl bg-[#080c15]/60 border border-white/5 text-xs font-mono"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          h.status === "SUCCESS"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : h.status === "FAILED"
                            ? "bg-rose-500/20 text-rose-300"
                            : "bg-amber-500/20 text-amber-300"
                        }`}
                      >
                        {h.status}
                      </span>
                      <span className="font-bold text-white capitalize">{h.portal}</span>
                      <span className="text-slate-400 text-[11px]">{h.started_at}</span>
                    </div>

                    <span className="text-slate-300 font-bold">{h.duration_sec}s</span>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Right: Saved Log Files */}
          <div className="bg-[#0e1626] rounded-2xl border border-white/10 p-5 space-y-3 shadow-lg">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-extrabold text-white uppercase tracking-wider flex items-center gap-2">
                <span>📁</span> Saved Log Files
              </h3>
              <button
                onClick={fetchSavedLogs}
                className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 text-xs font-semibold border border-white/10 transition cursor-pointer"
              >
                🔄 Refresh Files
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
              {savedLogs.length === 0 ? (
                <div className="text-xs text-slate-500 py-6 text-center font-medium">
                  No log files found on disk.
                </div>
              ) : (
                savedLogs.map((f, i) => (
                  <div
                    key={i}
                    onClick={() => handleOpenLogView(f)}
                    className="flex items-center justify-between p-3 rounded-xl bg-[#080c15]/60 hover:bg-[#152037] border border-white/5 hover:border-blue-500/30 text-xs transition cursor-pointer"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                            f.portal === "Zepto"
                              ? "bg-purple-500/20 text-purple-300"
                              : "bg-orange-500/20 text-orange-300"
                          }`}
                        >
                          [{f.portal}]
                        </span>
                        <span className="font-mono font-bold text-white">{f.filename}</span>
                      </div>
                      <p className="text-[11px] text-slate-400 font-mono">{f.modified}</p>
                    </div>

                    <span className="text-slate-400 font-mono text-[11px]">{f.size_kb} KB</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </section>

        {/* Diagnostics Modal */}
        {diagModalOpen && (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in">
            <div className="bg-[#0e1626] border border-white/15 rounded-2xl w-full max-w-lg p-6 space-y-4 shadow-2xl">
              <div className="flex justify-between items-center border-b border-white/10 pb-3">
                <h3 className="text-base font-extrabold text-white flex items-center gap-2">
                  <span>🛠</span> System Environment & Diagnostics
                </h3>
                <button
                  onClick={() => setDiagModalOpen(false)}
                  className="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white flex items-center justify-center text-sm cursor-pointer"
                >
                  ✕
                </button>
              </div>

              <div className="space-y-3 max-h-96 overflow-y-auto pr-1 text-xs">
                {diagnostics.length === 0 ? (
                  <div className="text-slate-400 text-center py-4">Checking system...</div>
                ) : (
                  diagnostics.map((c, i) => (
                    <div key={i} className="p-3 rounded-xl bg-[#080c15] border border-white/5 space-y-1">
                      <div className="flex justify-between items-center">
                        <span className="font-bold text-white">{c.name}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                            c.status === "PASS"
                              ? "bg-emerald-500/20 text-emerald-300"
                              : c.status === "WARN"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-rose-500/20 text-rose-300"
                          }`}
                        >
                          {c.status}
                        </span>
                      </div>
                      <p className="text-slate-400 font-mono text-[11px] break-all">{c.detail}</p>
                    </div>
                  ))
                )}
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  onClick={() => setDiagModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Log Viewer Modal */}
        {logModalFile && (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4 animate-in fade-in">
            <div className="bg-[#0e1626] border border-white/15 rounded-2xl w-full max-w-4xl p-6 space-y-4 shadow-2xl flex flex-col max-h-[90vh]">
              <div className="flex justify-between items-center border-b border-white/10 pb-3">
                <div className="flex items-center gap-2">
                  <span>📄</span>
                  <h3 className="text-base font-extrabold font-mono text-white">
                    {logModalFile.filename}
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      navigator.clipboard.writeText(logModalFile.content);
                      showToast("Log content copied to clipboard!", "success");
                    }}
                    className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-slate-200 cursor-pointer"
                  >
                    📋 Copy All
                  </button>
                  <button
                    onClick={() => setLogModalFile(null)}
                    className="w-7 h-7 rounded-lg bg-white/5 hover:bg-white/15 text-slate-400 hover:text-white flex items-center justify-center text-sm cursor-pointer"
                  >
                    ✕
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto bg-[#050811] p-4 rounded-xl border border-white/5 font-mono text-xs text-slate-300 leading-relaxed whitespace-pre-wrap select-text scrollbar-thin">
                {logModalFile.content}
              </div>

              <div className="flex justify-end pt-1">
                <button
                  onClick={() => setLogModalFile(null)}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs cursor-pointer"
                >
                  Close Viewer
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
