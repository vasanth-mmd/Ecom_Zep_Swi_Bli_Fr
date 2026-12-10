import fs from "fs";
import path from "path";
import { spawn, execSync, execFileSync, ChildProcess } from "child_process";
import { EventEmitter } from "events";

export interface LogEntry {
  portal: "zepto" | "swiggy";
  time: string;
  level: "INFO" | "PRIMARY" | "WARNING" | "ERROR" | "SUCCESS" | "HEADER";
  text: string;
}

export interface HistoryEntry {
  id: number;
  portal: "zepto" | "swiggy" | "both";
  status: "SUCCESS" | "FAILED" | "CANCELLED" | "RUNNING";
  started_at: string;
  duration_sec: number;
  exit_code?: number;
}

export interface PortalState {
  running: boolean;
  status: "IDLE" | "RUNNING" | "SUCCESS" | "FAILED" | "CANCELLED";
  started_at: string | null;
  duration_sec: number;
  process?: ChildProcess | null;
  cancel_requested: boolean;
}

// Global emitter for live SSE log streaming across requests
declare global {
  // eslint-disable-next-line no-var
  var __automationManager: AutomationManager | undefined;
}

export class AutomationManager extends EventEmitter {
  public portalState: Record<"zepto" | "swiggy", PortalState> = {
    zepto: {
      running: false,
      status: "IDLE",
      started_at: null,
      duration_sec: 0,
      process: null,
      cancel_requested: false,
    },
    swiggy: {
      running: false,
      status: "IDLE",
      started_at: null,
      duration_sec: 0,
      process: null,
      cancel_requested: false,
    },
  };

  public logs: { zepto: LogEntry[]; swiggy: LogEntry[] } = {
    zepto: [],
    swiggy: [],
  };

  private maxHistoryLines = 2000;

  constructor() {
    super();
    this.setMaxListeners(100);
    this.ensureDirs();
  }

  public getPythonPath(): string {
    const custom = process.env.PYTHON_PATH;
    if (custom && fs.existsSync(custom)) return custom;

    const defaultPy = "C:\\Users\\Vasanth\\AppData\\Local\\Programs\\Python\\Python313\\python.exe";
    if (fs.existsSync(defaultPy)) return defaultPy;

    // Check if 'py' or 'python' works
    try {
      execSync("py --version", { stdio: "ignore" });
      return "py";
    } catch {
      return "python";
    }
  }

  private static shortPathCache: Map<string, string> = new Map();

  public toShortPath(p: string): string {
    if (process.platform === "win32" && fs.existsSync(p)) {
      if (AutomationManager.shortPathCache.has(p)) {
        return AutomationManager.shortPathCache.get(p)!;
      }
      try {
        const abs = path.resolve(p);
        const script = `(New-Object -ComObject Scripting.FileSystemObject).GetFolder('${abs.replace(/'/g, "''")}').ShortPath`;
        const out = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
          encoding: "utf-8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        if (out && fs.existsSync(out)) {
          AutomationManager.shortPathCache.set(p, out);
          return out;
        }
      } catch {}
    }
    return p;
  }

  public getZeptoDir(): string {
    const candidates = [
      path.join(process.cwd(), "Zep_Automation_Script_File", "Direct-Trade-Automation"),
      path.join(process.cwd(), "Zep_Automation_Script_File", "Zepto-Trade-Automation"),
      path.join(process.cwd(), "Zep_Automation_Script_File"),
      "d:\\Zep_Swi_Automation_Script_File\\Direct-Trade-Automation",
    ];
    for (const c of candidates) {
      if (fs.existsSync(path.join(c, "main.py"))) return this.toShortPath(c);
    }
    return this.toShortPath(candidates[0]);
  }

  public getSwiggyDir(): string {
    const candidates = [
      path.join(process.cwd(), "Swiggy_Automation_Script_File", "Swiggy-Trade-Automation"),
      path.join(process.cwd(), "Swiggy_Automation_Script_File", "Direct-Trade-Automation"),
      path.join(process.cwd(), "Swiggy_Automation_Script_File"),
      "d:\\Zep_Swi_Automation_Script_File\\Swiggy-Trade-Automation\\Direct-Trade-Automation",
      "d:\\Zep_Swi_Automation_Script_File\\Swiggy-Trade-Automation",
    ];
    for (const c of candidates) {
      if (fs.existsSync(path.join(c, "main.py"))) return this.toShortPath(c);
    }
    return this.toShortPath(candidates[0]);
  }

  public getDataDir(): string {
    const d = path.join(this.getZeptoDir(), "dashboard_data");
    if (!fs.existsSync(d)) {
      try {
        fs.mkdirSync(d, { recursive: true });
      } catch { }
    }
    return d;
  }

  public getHistoryFile(): string {
    return path.join(this.getDataDir(), "run_history.json");
  }

  private ensureDirs() {
    try {
      this.getDataDir();
    } catch { }
  }

  public loadHistory(): HistoryEntry[] {
    const file = this.getHistoryFile();
    if (fs.existsSync(file)) {
      try {
        return JSON.parse(fs.readFileSync(file, "utf-8"));
      } catch { }
    }
    return [];
  }

  public saveHistoryEntry(entry: HistoryEntry) {
    const list = this.loadHistory();
    list.unshift(entry);
    const trimmed = list.slice(0, 60);
    try {
      fs.writeFileSync(this.getHistoryFile(), JSON.stringify(trimmed, null, 2), "utf-8");
    } catch (e) {
      console.error("[AutomationManager] Failed to save history entry:", e);
    }
  }

  public getLockStatus() {
    const zLock = path.join(this.getZeptoDir(), "run.lock");
    const sLock = path.join(this.getSwiggyDir(), "run.lock");
    return {
      zepto_locked: fs.existsSync(zLock),
      swiggy_locked: fs.existsSync(sLock),
      zepto_lock_path: zLock,
      swiggy_lock_path: sLock,
    };
  }

  public clearLocks() {
    for (const dir of [this.getZeptoDir(), this.getSwiggyDir()]) {
      const p = path.join(dir, "run.lock");
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch { }
      }
    }
  }

  public isAnyRunning(): boolean {
    return this.portalState.zepto.running || this.portalState.swiggy.running;
  }

  public isPortalRunning(portal: "zepto" | "swiggy"): boolean {
    return this.portalState[portal].running;
  }

  public clearPortalLogs(portal: "zepto" | "swiggy" | "all") {
    if (portal === "zepto" || portal === "all") {
      this.logs.zepto = [];
    }
    if (portal === "swiggy" || portal === "all") {
      this.logs.swiggy = [];
    }
    this.emit("clear", { portal });
  }

  public broadcastLog(entry: LogEntry) {
    const buffer = this.logs[entry.portal];
    buffer.push(entry);
    if (buffer.length > this.maxHistoryLines) {
      this.logs[entry.portal] = buffer.slice(-this.maxHistoryLines);
    }
    this.emit("log", entry);
  }

  public broadcastStatus(portal: "zepto" | "swiggy") {
    const st = this.portalState[portal];
    this.emit("portal_status", {
      portal,
      running: st.running,
      status: st.status,
      started_at: st.started_at,
      duration_sec: st.duration_sec,
    });
  }

  public stopPortal(target: "zepto" | "swiggy" | "all"): boolean {
    const portals: ("zepto" | "swiggy")[] = target === "all" ? ["zepto", "swiggy"] : [target];
    let stoppedAny = false;

    for (const p of portals) {
      const state = this.portalState[p];
      if (!state.running || !state.process) continue;

      state.cancel_requested = true;
      const pid = state.process.pid;

      this.broadcastLog({
        portal: p,
        time: new Date().toLocaleTimeString("en-GB", { hour12: false }),
        level: "WARNING",
        text: `⚠ Abort signal sent for ${p.toUpperCase()} (PID: ${pid})! Terminating process...`,
      });

      try {
        if (process.platform === "win32" && pid) {
          execSync(`taskkill /F /T /PID ${pid}`, { stdio: "ignore" });
        } else if (state.process) {
          state.process.kill("SIGKILL");
        }
        stoppedAny = true;
      } catch {
        try {
          state.process.kill();
          stoppedAny = true;
        } catch { }
      }
    }

    this.clearLocks();
    return stoppedAny;
  }

  public runSingleTask(
    portal: "zepto" | "swiggy",
    argsList: string[],
    label: string
  ): Promise<{ exitCode: number; status: string; duration: number }> {
    return new Promise((resolve) => {
      const targetDir = portal === "zepto" ? this.getZeptoDir() : this.getSwiggyDir();
      const pythonBin = this.getPythonPath();

      const state = this.portalState[portal];
      state.running = true;
      state.status = "RUNNING";
      state.cancel_requested = false;
      state.started_at = new Date().toISOString().replace("T", " ").slice(0, 19);
      state.duration_sec = 0;

      this.broadcastStatus(portal);

      const isPyLauncher = pythonBin === "py";
      const cmdArgs = isPyLauncher ? ["-u", "main.py", ...argsList] : ["-u", "main.py", ...argsList];
      const cmdBin = isPyLauncher ? "py" : pythonBin;

      this.broadcastLog({
        portal,
        time: new Date().toLocaleTimeString("en-GB", { hour12: false }),
        level: "HEADER",
        text: `▶ Starting ${label} (Command: ${cmdBin} ${cmdArgs.join(" ")} in ${targetDir})...`,
      });

      const startTime = Date.now();

      let proc: ChildProcess;
      try {
        proc = spawn(cmdBin, cmdArgs, {
          cwd: targetDir,
          env: {
            ...process.env,
            PYTHONUNBUFFERED: "1",
            PYTHONIOENCODING: "utf-8",
          },
          shell: isPyLauncher,
          windowsHide: true,
        });
        state.process = proc;
      } catch (err: any) {
        const errMsg = err?.message || String(err);
        this.broadcastLog({
          portal,
          time: new Date().toLocaleTimeString("en-GB", { hour12: false }),
          level: "ERROR",
          text: `Failed to spawn ${label}: ${errMsg}`,
        });

        state.running = false;
        state.status = "FAILED";
        state.process = null;
        this.broadcastStatus(portal);
        return resolve({ exitCode: -1, status: "FAILED", duration: 0 });
      }

      const handleChunk = (chunk: Buffer | string) => {
        const text = chunk.toString("utf-8");
        const lines = text.split(/\r?\n/);
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          let level: LogEntry["level"] = "INFO";
          const upper = trimmed.toUpperCase();
          // The script's own log level wins, so a "[WARNING] ... attempt 1/6
          // failed" retry notice isn't painted as an error.
          const tag = trimmed.match(/\[(DEBUG|INFO|WARNING|ERROR|CRITICAL)\]/)?.[1];
          if (
            tag === "ERROR" ||
            tag === "CRITICAL" ||
            (!tag &&
              (upper.includes("ERROR") ||
                upper.includes("FAILED") ||
                upper.includes("CRITICAL") ||
                upper.includes("EXCEPTION") ||
                upper.includes("TRACEBACK")))
          ) {
            level = "ERROR";
          } else if (
            tag === "WARNING" ||
            (!tag && (upper.includes("WARNING") || upper.includes("WARN") || upper.includes("RETRY")))
          ) {
            level = "WARNING";
          } else if (
            upper.includes("SUCCESS") ||
            upper.includes("RUN COMPLETE") ||
            upper.includes("ROW FINISHED: SUCCESS") ||
            upper.includes("OTP RETRIEVED")
          ) {
            level = "SUCCESS";
          } else if (
            upper.includes("PROCESSING ROW") ||
            upper.includes("STARTING RUN") ||
            upper.includes("FETCHED") ||
            upper.includes("TARGETING")
          ) {
            level = "PRIMARY";
          }

          this.broadcastLog({
            portal,
            time: new Date().toLocaleTimeString("en-GB", { hour12: false }),
            level,
            text: trimmed,
          });
        }
      };

      if (proc.stdout) {
        proc.stdout.on("data", handleChunk);
      }
      if (proc.stderr) {
        proc.stderr.on("data", handleChunk);
      }

      proc.on("error", (err) => {
        this.broadcastLog({
          portal,
          time: new Date().toLocaleTimeString("en-GB", { hour12: false }),
          level: "ERROR",
          text: `Process error in ${label}: ${err.message}`,
        });
      });

      proc.on("close", (code) => {
        const duration = Math.round(((Date.now() - startTime) / 1000) * 10) / 10;
        const cancelled = state.cancel_requested;

        let statusLabel: "SUCCESS" | "FAILED" | "CANCELLED" = "SUCCESS";
        if (cancelled) {
          statusLabel = "CANCELLED";
          this.broadcastLog({
            portal,
            time: new Date().toLocaleTimeString("en-GB", { hour12: false }),
            level: "WARNING",
            text: `⏹ ${label} was cancelled by user after ${duration}s.`,
          });
        } else if (code === 0) {
          statusLabel = "SUCCESS";
          this.broadcastLog({
            portal,
            time: new Date().toLocaleTimeString("en-GB", { hour12: false }),
            level: "SUCCESS",
            text: `✔ ${label} completed successfully in ${duration}s!`,
          });
        } else {
          statusLabel = "FAILED";
          this.broadcastLog({
            portal,
            time: new Date().toLocaleTimeString("en-GB", { hour12: false }),
            level: "ERROR",
            text: `❌ ${label} failed with exit code ${code} (${duration}s).`,
          });
        }

        state.running = false;
        state.status = statusLabel;
        state.duration_sec = duration;
        state.process = null;
        state.cancel_requested = false;

        this.saveHistoryEntry({
          id: Math.floor(Date.now() / 1000),
          portal,
          status: statusLabel,
          started_at: state.started_at || new Date().toISOString(),
          duration_sec: duration,
          exit_code: code ?? undefined,
        });

        this.broadcastStatus(portal);
        resolve({ exitCode: code ?? (cancelled ? -1 : 0), status: statusLabel, duration });
      });
    });
  }

  public getSavedLogFiles(): {
    portal: "Zepto" | "Swiggy";
    filename: string;
    path: string;
    size_kb: number;
    modified: string;
  }[] {
    const list: {
      portal: "Zepto" | "Swiggy";
      filename: string;
      path: string;
      size_kb: number;
      modified: string;
    }[] = [];

    const dirs: { portal: "Zepto" | "Swiggy"; dir: string }[] = [
      { portal: "Zepto", dir: path.join(this.getZeptoDir(), "logs") },
      { portal: "Swiggy", dir: path.join(this.getSwiggyDir(), "logs") },
    ];

    for (const d of dirs) {
      if (!fs.existsSync(d.dir)) continue;
      try {
        const files = fs.readdirSync(d.dir);
        for (const f of files) {
          if (f.endsWith(".log")) {
            const fullP = path.join(d.dir, f);
            const st = fs.statSync(fullP);
            list.push({
              portal: d.portal,
              filename: f,
              path: fullP,
              size_kb: Math.round((st.size / 1024) * 10) / 10,
              modified: st.mtime.toISOString().replace("T", " ").slice(0, 19),
            });
          }
        }
      } catch { }
    }

    return list.sort((a, b) => (b.modified > a.modified ? 1 : -1));
  }

  public getDiagnostics() {
    const py = this.getPythonPath();
    const zDir = this.getZeptoDir();
    const sDir = this.getSwiggyDir();
    const locks = this.getLockStatus();

    let pyVer = "Python 3";
    try {
      pyVer = execSync(`${py} --version`, { encoding: "utf-8" }).trim();
    } catch { }

    return [
      {
        name: "Python Environment",
        detail: `${py} (${pyVer})`,
        status: fs.existsSync(py) || py === "py" ? "PASS" : "FAIL",
      },
      {
        name: "Zepto Direct Trade Workspace",
        detail: zDir,
        status: fs.existsSync(path.join(zDir, "main.py")) ? "PASS" : "FAIL",
      },
      {
        name: "Swiggy Instamart Workspace",
        detail: sDir,
        status: fs.existsSync(path.join(sDir, "main.py")) ? "PASS" : "FAIL",
      },
      {
        name: "Process Locks",
        detail: `Zepto: ${locks.zepto_locked ? "Locked" : "Clear"} | Swiggy: ${locks.swiggy_locked ? "Locked" : "Clear"}`,
        status: locks.zepto_locked || locks.swiggy_locked ? "WARN" : "PASS",
      },
    ];
  }
}

export function getAutomationManager(): AutomationManager {
  if (!global.__automationManager || !("__shortPathV2" in (global.__automationManager as any))) {
    const oldLogs = global.__automationManager?.logs;
    const oldState = global.__automationManager?.portalState;
    global.__automationManager = new AutomationManager();
    (global.__automationManager as any).__shortPathV2 = true;
    if (oldLogs) global.__automationManager.logs = oldLogs;
    if (oldState) global.__automationManager.portalState = oldState;
  }
  return global.__automationManager;
}
