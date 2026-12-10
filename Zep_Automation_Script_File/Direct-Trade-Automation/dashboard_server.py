"""
dashboard_server.py
Unified Dual-Stream Automation Control Center for Zepto & Swiggy Direct Trade Automation.

Features:
  - 1-Click Dual Run: Executes both Zepto and Swiggy simultaneously in parallel (or sequential)
  - Single Execution: Run Zepto Only or Swiggy Only independently
  - Separate Dedicated Live Console Output Panels for Zepto and Swiggy side-by-side
  - Real-time Server-Sent Events (SSE) log streaming with per-portal channel routing
  - Independent Stop/Abort controls for Zepto, Swiggy, or All
  - History tracking and past log inspection
"""

import os
import sys
import time
import json
import signal
import socket
import logging
import threading
import subprocess
import webbrowser
from datetime import datetime
from queue import Queue
from pathlib import Path

# Fix Windows console UTF-8 printing
if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
if hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

# pyrefly: ignore [missing-import]
from flask import Flask, render_template_string, Response, request, jsonify

# ---------------------------------------------------------------------------
# Base Directories & Configurations
# ---------------------------------------------------------------------------
DEFAULT_PYTHON = (
    r"C:\Users\Vasanth\AppData\Local\Programs\Python\Python313\python.exe"
    if os.path.exists(r"C:\Users\Vasanth\AppData\Local\Programs\Python\Python313\python.exe")
    else sys.executable
)

ZEPTO_DIR = r"d:\Zep_Swi_Automation_Script_File\Direct-Trade-Automation"
SWIGGY_DIR = r"d:\Zep_Swi_Automation_Script_File\Swiggy-Trade-Automation\Direct-Trade-Automation"

DATA_DIR = os.path.join(ZEPTO_DIR, "dashboard_data")
os.makedirs(DATA_DIR, exist_ok=True)
HISTORY_FILE = os.path.join(DATA_DIR, "run_history.json")

# ---------------------------------------------------------------------------
# Flask App Setup
# ---------------------------------------------------------------------------
app = Flask(__name__)
app.config["JSON_AS_ASCII"] = False

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [DASHBOARD] %(levelname)s: %(message)s",
)
dash_logger = logging.getLogger("dashboard")

# ---------------------------------------------------------------------------
# Multi-Process Job Manager with Dual Console Buffers
# ---------------------------------------------------------------------------
class MultiJobManager:
    def __init__(self):
        self.lock = threading.Lock()
        
        # State per portal
        self.portal_state = {
            "zepto": {
                "running": False,
                "process": None,
                "cancel_requested": False,
                "status": "IDLE",
                "started_at": None,
                "duration_sec": 0,
                "history": [],
            },
            "swiggy": {
                "running": False,
                "process": None,
                "cancel_requested": False,
                "status": "IDLE",
                "started_at": None,
                "duration_sec": 0,
                "history": [],
            }
        }
        
        self.max_history_lines = 2000
        self.subscribers = []  # SSE Queues

    def subscribe(self):
        q = Queue(maxsize=3000)
        with self.lock:
            self.subscribers.append(q)
        return q

    def unsubscribe(self, q):
        with self.lock:
            if q in self.subscribers:
                self.subscribers.remove(q)

    def broadcast(self, event_type, data):
        """Broadcast an event to all connected SSE clients."""
        payload = f"event: {event_type}\ndata: {json.dumps(data)}\n\n"
        with self.lock:
            # Store in specific portal log buffer
            if event_type == "log":
                portal = data.get("portal", "zepto")
                if portal in self.portal_state:
                    p_hist = self.portal_state[portal]["history"]
                    p_hist.append(data)
                    if len(p_hist) > self.max_history_lines:
                        self.portal_state[portal]["history"] = p_hist[-self.max_history_lines:]

            # Dispatch to subscribers
            dead_queues = []
            for q in self.subscribers:
                try:
                    q.put_nowait(payload)
                except Exception:
                    dead_queues.append(q)
            for q in dead_queues:
                if q in self.subscribers:
                    self.subscribers.remove(q)

    def clear_portal_logs(self, portal):
        with self.lock:
            if portal in self.portal_state:
                self.portal_state[portal]["history"].clear()
            elif portal == "all":
                self.portal_state["zepto"]["history"].clear()
                self.portal_state["swiggy"]["history"].clear()
        self.broadcast("clear", {"portal": portal})

    def is_any_running(self):
        with self.lock:
            return self.portal_state["zepto"]["running"] or self.portal_state["swiggy"]["running"]

    def is_portal_running(self, portal):
        with self.lock:
            return self.portal_state.get(portal, {}).get("running", False)

    def stop_portal(self, portal):
        """Stops process for a specific portal or both."""
        portals_to_stop = ["zepto", "swiggy"] if portal == "all" else [portal]
        stopped_any = False

        for p in portals_to_stop:
            with self.lock:
                state = self.portal_state.get(p)
                if not state or not state["running"] or not state["process"]:
                    continue
                state["cancel_requested"] = True
                proc = state["process"]

            self.broadcast("log", {
                "portal": p,
                "time": datetime.now().strftime("%H:%M:%S"),
                "level": "WARNING",
                "text": f"⚠ Abort signal sent for {p.upper()}! Terminating process...",
            })

            try:
                subprocess.run(
                    ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                )
                stopped_any = True
            except Exception:
                try:
                    proc.kill()
                    stopped_any = True
                except Exception:
                    pass

        # Clear locks
        clear_locks()
        return stopped_any

multi_job_manager = MultiJobManager()

# ---------------------------------------------------------------------------
# History Persistence
# ---------------------------------------------------------------------------
def load_history():
    if os.path.exists(HISTORY_FILE):
        try:
            with open(HISTORY_FILE, "r", encoding="utf-8") as f:
                return json.load(f)
        except Exception:
            pass
    return []

def save_history_entry(entry):
    history = load_history()
    history.insert(0, entry)
    history = history[:60]
    try:
        with open(HISTORY_FILE, "w", encoding="utf-8") as f:
            json.dump(history, f, indent=2)
    except Exception as e:
        dash_logger.error("Failed to save history: %s", e)

def get_last_run(portal_name):
    history = load_history()
    for h in history:
        if h.get("portal") == portal_name or (h.get("portal") == "both"):
            return h
    return None

# ---------------------------------------------------------------------------
# Lock File Helpers
# ---------------------------------------------------------------------------
def get_lock_status():
    z_lock = os.path.join(ZEPTO_DIR, "run.lock")
    s_lock = os.path.join(SWIGGY_DIR, "run.lock")
    return {
        "zepto_locked": os.path.exists(z_lock),
        "swiggy_locked": os.path.exists(s_lock),
    }

def clear_locks():
    for d in [ZEPTO_DIR, SWIGGY_DIR]:
        lock_p = os.path.join(d, "run.lock")
        if os.path.exists(lock_p):
            try:
                os.remove(lock_p)
            except Exception:
                pass

# ---------------------------------------------------------------------------
# Subprocess Runner for Single Portal
# ---------------------------------------------------------------------------
def run_single_portal_task(portal, target_dir, args_list, portal_label):
    with multi_job_manager.lock:
        state = multi_job_manager.portal_state[portal]
        state["running"] = True
        state["status"] = "RUNNING"
        state["cancel_requested"] = False
        state["started_at"] = datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    multi_job_manager.broadcast("portal_status", {
        "portal": portal,
        "running": True,
        "status": "RUNNING",
        "started_at": state["started_at"],
    })

    cmd = [DEFAULT_PYTHON, "-u", "main.py"] + args_list

    multi_job_manager.broadcast("log", {
        "portal": portal,
        "time": datetime.now().strftime("%H:%M:%S"),
        "level": "HEADER",
        "text": f"▶ Starting {portal_label} (Command: {' '.join(cmd)})...",
    })

    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    creationflags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    start_t = time.time()

    try:
        proc = subprocess.Popen(
            cmd,
            cwd=target_dir,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            env=env,
            universal_newlines=True,
            bufsize=1,
            encoding="utf-8",
            errors="replace",
            creationflags=creationflags,
        )
        with multi_job_manager.lock:
            multi_job_manager.portal_state[portal]["process"] = proc
    except Exception as e:
        multi_job_manager.broadcast("log", {
            "portal": portal,
            "time": datetime.now().strftime("%H:%M:%S"),
            "level": "ERROR",
            "text": f"Failed to spawn {portal_label}: {e}",
        })
        with multi_job_manager.lock:
            state = multi_job_manager.portal_state[portal]
            state["running"] = False
            state["status"] = "FAILED"
            state["process"] = None
        multi_job_manager.broadcast("portal_status", {
            "portal": portal,
            "running": False,
            "status": "FAILED",
        })
        return -1, str(e)

    # Stream lines in real-time
    for raw_line in iter(proc.stdout.readline, ""):
        line = raw_line.rstrip("\r\n")
        if not line:
            continue

        level = "INFO"
        upper = line.upper()
        if "ERROR" in upper or "FAILED" in upper or "CRITICAL" in upper or "EXCEPTION" in upper:
            level = "ERROR"
        elif "WARNING" in upper or "WARN" in upper or "RETRY" in upper:
            level = "WARNING"
        elif "SUCCESS" in upper or "RUN COMPLETE" in upper or "ROW FINISHED: SUCCESS" in upper or "OTP RETRIEVED" in upper:
            level = "SUCCESS"
        elif "PROCESSING ROW" in upper or "STARTING RUN" in upper or "FETCHED" in upper or "TARGETING" in upper:
            level = "PRIMARY"

        multi_job_manager.broadcast("log", {
            "portal": portal,
            "time": datetime.now().strftime("%H:%M:%S"),
            "level": level,
            "text": line,
        })

    proc.stdout.close()
    returncode = proc.wait()
    duration = round(time.time() - start_t, 1)

    cancelled = multi_job_manager.portal_state[portal]["cancel_requested"]
    if cancelled:
        status_label = "CANCELLED"
        multi_job_manager.broadcast("log", {
            "portal": portal,
            "time": datetime.now().strftime("%H:%M:%S"),
            "level": "WARNING",
            "text": f"⏹ {portal_label} was cancelled by user after {duration}s.",
        })
    elif returncode == 0:
        status_label = "SUCCESS"
        multi_job_manager.broadcast("log", {
            "portal": portal,
            "time": datetime.now().strftime("%H:%M:%S"),
            "level": "SUCCESS",
            "text": f"✔ {portal_label} completed successfully in {duration}s!",
        })
    else:
        status_label = "FAILED"
        multi_job_manager.broadcast("log", {
            "portal": portal,
            "time": datetime.now().strftime("%H:%M:%S"),
            "level": "ERROR",
            "text": f"❌ {portal_label} failed with exit code {returncode} ({duration}s).",
        })

    with multi_job_manager.lock:
        state = multi_job_manager.portal_state[portal]
        state["running"] = False
        state["status"] = status_label
        state["duration_sec"] = duration
        state["process"] = None
        state["cancel_requested"] = False

    # Save to history
    save_history_entry({
        "id": int(time.time()),
        "portal": portal,
        "status": status_label,
        "started_at": state["started_at"],
        "duration_sec": duration,
        "exit_code": returncode,
    })

    multi_job_manager.broadcast("portal_status", {
        "portal": portal,
        "running": False,
        "status": status_label,
        "duration_sec": duration,
    })

    return returncode, status_label


# ---------------------------------------------------------------------------
# API Routes
# ---------------------------------------------------------------------------
@app.route("/")
def index():
    return render_template_string(INDEX_HTML)


@app.route("/api/status")
def api_status():
    z_state = multi_job_manager.portal_state["zepto"]
    s_state = multi_job_manager.portal_state["swiggy"]
    locks = get_lock_status()
    history = load_history()[:15]

    return jsonify({
        "is_running": multi_job_manager.is_any_running(),
        "zepto": {
            "running": z_state["running"],
            "status": z_state["status"],
            "started_at": z_state["started_at"],
            "duration_sec": z_state["duration_sec"],
        },
        "swiggy": {
            "running": s_state["running"],
            "status": s_state["status"],
            "started_at": s_state["started_at"],
            "duration_sec": s_state["duration_sec"],
        },
        "locks": locks,
        "last_runs": {
            "zepto": get_last_run("zepto"),
            "swiggy": get_last_run("swiggy"),
        },
        "history": history,
        "paths": {
            "python": DEFAULT_PYTHON,
            "zepto": ZEPTO_DIR,
            "swiggy": SWIGGY_DIR,
        }
    })


@app.route("/api/run", methods=["POST"])
def api_run():
    data = request.json or {}
    target = data.get("target", "both").lower()  # "both", "zepto", "swiggy"
    mode = data.get("mode", "parallel").lower()   # "parallel" or "sequential"
    force = bool(data.get("force", True))
    all_acc = bool(data.get("all_accounts", False))
    account = str(data.get("account", "")).strip()

    args = []
    if force:
        args.append("--force")
    if all_acc:
        args.append("--all")
    elif account:
        args.extend(["--account", account])

    if target == "zepto":
        if multi_job_manager.is_portal_running("zepto"):
            return jsonify({"success": False, "message": "Zepto is already running!"}), 409
        if data.get("clear_logs", True):
            multi_job_manager.clear_portal_logs("zepto")
        threading.Thread(
            target=run_single_portal_task,
            args=("zepto", ZEPTO_DIR, args, "Zepto Trade Automation"),
            daemon=True,
        ).start()
        return jsonify({"success": True, "message": "Zepto automation started."})

    elif target == "swiggy":
        if multi_job_manager.is_portal_running("swiggy"):
            return jsonify({"success": False, "message": "Swiggy is already running!"}), 409
        if data.get("clear_logs", True):
            multi_job_manager.clear_portal_logs("swiggy")
        threading.Thread(
            target=run_single_portal_task,
            args=("swiggy", SWIGGY_DIR, args, "Swiggy Trade Automation"),
            daemon=True,
        ).start()
        return jsonify({"success": True, "message": "Swiggy automation started."})

    elif target == "both":
        if multi_job_manager.is_any_running():
            return jsonify({"success": False, "message": "An automation process is already actively running!"}), 409

        if data.get("clear_logs", True):
            multi_job_manager.clear_portal_logs("all")

        if mode == "parallel":
            # Start BOTH in parallel simultaneously!
            threading.Thread(
                target=run_single_portal_task,
                args=("zepto", ZEPTO_DIR, args, "Zepto Trade Automation"),
                daemon=True,
            ).start()
            threading.Thread(
                target=run_single_portal_task,
                args=("swiggy", SWIGGY_DIR, args, "Swiggy Trade Automation"),
                daemon=True,
            ).start()
            return jsonify({"success": True, "message": "Simultaneous Master Sync started! Both Zepto and Swiggy are executing in parallel."})
        else:
            # Sequential mode (Zepto then Swiggy automatically)
            def _sequential_worker():
                run_single_portal_task("zepto", ZEPTO_DIR, args, "Zepto Trade Automation")
                time.sleep(1.0)
                run_single_portal_task("swiggy", SWIGGY_DIR, args, "Swiggy Trade Automation")

            threading.Thread(target=_sequential_worker, daemon=True).start()
            return jsonify({"success": True, "message": "Sequential Master Sync started (Zepto -> Swiggy automatically)."})

    return jsonify({"success": False, "message": "Invalid target specified."}), 400


@app.route("/api/stop", methods=["POST"])
def api_stop():
    data = request.json or {}
    target = data.get("target", "all").lower()
    stopped = multi_job_manager.stop_portal(target)
    return jsonify({"success": stopped, "message": f"Stop request dispatched for '{target}'."})


@app.route("/api/clear_console", methods=["POST"])
def api_clear_console():
    data = request.json or {}
    portal = data.get("portal", "all").lower()
    multi_job_manager.clear_portal_logs(portal)
    return jsonify({"success": True})


@app.route("/api/unlock", methods=["POST"])
def api_unlock():
    clear_locks()
    return jsonify({"success": True, "message": "All lock files cleared."})


@app.route("/api/stream")
def api_stream():
    """SSE streaming endpoint for dual real-time consoles."""
    def event_stream():
        q = multi_job_manager.subscribe()
        try:
            # Initial handshake
            init_payload = {
                "zepto_running": multi_job_manager.portal_state["zepto"]["running"],
                "swiggy_running": multi_job_manager.portal_state["swiggy"]["running"],
            }
            yield f"event: init\ndata: {json.dumps(init_payload)}\n\n"

            # Replay buffered history for both consoles
            with multi_job_manager.lock:
                z_hist = list(multi_job_manager.portal_state["zepto"]["history"])
                s_hist = list(multi_job_manager.portal_state["swiggy"]["history"])

            for item in z_hist:
                yield f"event: log\ndata: {json.dumps(item)}\n\n"
            for item in s_hist:
                yield f"event: log\ndata: {json.dumps(item)}\n\n"

            # Stream live events
            while True:
                message = q.get()
                yield message
        except GeneratorExit:
            multi_job_manager.unsubscribe(q)

    return Response(
        event_stream(),
        mimetype="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@app.route("/api/logs_list")
def api_logs_list():
    files = []
    # Zepto logs
    z_log_dir = os.path.join(ZEPTO_DIR, "logs")
    if os.path.exists(z_log_dir):
        for f in sorted(os.listdir(z_log_dir), reverse=True):
            if f.endswith(".log"):
                p = os.path.join(z_log_dir, f)
                files.append({
                    "portal": "Zepto",
                    "filename": f,
                    "path": p,
                    "size_kb": round(os.path.getsize(p) / 1024, 1),
                    "modified": datetime.fromtimestamp(os.path.getmtime(p)).strftime("%Y-%m-%d %H:%M:%S"),
                })
    # Swiggy logs
    s_log_dir = os.path.join(SWIGGY_DIR, "logs")
    if os.path.exists(s_log_dir):
        for f in sorted(os.listdir(s_log_dir), reverse=True):
            if f.endswith(".log"):
                p = os.path.join(s_log_dir, f)
                files.append({
                    "portal": "Swiggy",
                    "filename": f,
                    "path": p,
                    "size_kb": round(os.path.getsize(p) / 1024, 1),
                    "modified": datetime.fromtimestamp(os.path.getmtime(p)).strftime("%Y-%m-%d %H:%M:%S"),
                })
    return jsonify({"files": files})


@app.route("/api/log_view")
def api_log_view():
    path = request.args.get("path", "")
    if not (path.startswith(ZEPTO_DIR) or path.startswith(SWIGGY_DIR)) or not path.endswith(".log"):
        return jsonify({"error": "Unauthorized path"}), 403
    if not os.path.exists(path):
        return jsonify({"error": "File not found"}), 404
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            return jsonify({"filename": os.path.basename(path), "content": f.read()})
    except Exception as e:
        return jsonify({"error": str(e)}), 500


@app.route("/api/diagnostics")
def api_diagnostics():
    checks = [
        {
            "name": "Python Environment",
            "detail": f"{DEFAULT_PYTHON} (v{sys.version.split()[0]})",
            "status": "PASS" if os.path.exists(DEFAULT_PYTHON) else "FAIL",
        },
        {
            "name": "Zepto Direct Trade Workspace",
            "detail": ZEPTO_DIR,
            "status": "PASS" if os.path.exists(os.path.join(ZEPTO_DIR, "main.py")) else "FAIL",
        },
        {
            "name": "Swiggy Instamart Workspace",
            "detail": SWIGGY_DIR,
            "status": "PASS" if os.path.exists(os.path.join(SWIGGY_DIR, "main.py")) else "FAIL",
        },
    ]
    locks = get_lock_status()
    checks.append({
        "name": "Process Locks",
        "detail": f"Zepto: {'Locked' if locks['zepto_locked'] else 'Clear'} | Swiggy: {'Locked' if locks['swiggy_locked'] else 'Clear'}",
        "status": "WARN" if (locks['zepto_locked'] or locks['swiggy_locked']) else "PASS",
    })
    return jsonify({"checks": checks})


# ---------------------------------------------------------------------------
# Single-Page UI (Dual Real-Time Consoles + 1-Click Multi & Single Trigger)
# ---------------------------------------------------------------------------
INDEX_HTML = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Trade Automation Hub — Zepto & Swiggy One-Click Hub</title>
  <!-- Google Fonts -->
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;700&display=swap" rel="stylesheet">
  
  <style>
    :root {
      --bg-base: #080c15;
      --bg-surface: #0e1626;
      --bg-surface-elevated: #152037;
      --bg-surface-glass: rgba(21, 32, 55, 0.78);
      --border-subtle: rgba(255, 255, 255, 0.08);
      --border-accent: rgba(255, 255, 255, 0.16);
      
      --text-main: #f8fafc;
      --text-muted: #94a3b8;
      --text-dim: #64748b;
      
      --brand-zepto: #8b5cf6;
      --brand-zepto-grad: linear-gradient(135deg, #7c3aed 0%, #c026d3 100%);
      
      --brand-swiggy: #f97316;
      --brand-swiggy-grad: linear-gradient(135deg, #ea580c 0%, #f59e0b 100%);
      
      --brand-master: #10b981;
      --brand-master-grad: linear-gradient(135deg, #059669 0%, #06b6d4 100%);
      
      --status-success: #10b981;
      --status-warning: #f59e0b;
      --status-error: #ef4444;
      --status-running: #3b82f6;

      --radius-sm: 8px;
      --radius-md: 14px;
      --radius-lg: 20px;
      --radius-full: 9999px;
      
      --shadow-sm: 0 4px 6px -1px rgba(0, 0, 0, 0.2);
      --shadow-md: 0 12px 28px -5px rgba(0, 0, 0, 0.4);
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif;
      background-color: var(--bg-base);
      color: var(--text-main);
      min-height: 100vh;
      line-height: 1.5;
      overflow-x: hidden;
      background-image: 
        radial-gradient(circle at 12% 8%, rgba(124, 58, 237, 0.14) 0%, transparent 42%),
        radial-gradient(circle at 88% 12%, rgba(234, 88, 12, 0.14) 0%, transparent 45%),
        radial-gradient(circle at 50% 90%, rgba(6, 182, 212, 0.08) 0%, transparent 50%);
      background-attachment: fixed;
    }

    .container {
      max-width: 1440px;
      margin: 0 auto;
      padding: 20px 20px 60px;
    }

    /* Header */
    header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 16px 24px;
      background: var(--bg-surface-glass);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      margin-bottom: 22px;
      box-shadow: var(--shadow-sm);
    }

    .brand-group { display: flex; align-items: center; gap: 14px; }
    .brand-icon {
      width: 44px; height: 44px; border-radius: 12px;
      background: linear-gradient(135deg, #7c3aed 0%, #ea580c 100%);
      display: flex; align-items: center; justify-content: center;
      font-size: 22px; box-shadow: 0 4px 14px rgba(124, 58, 237, 0.4);
    }
    .brand-text h1 {
      font-size: 1.25rem; font-weight: 800; letter-spacing: -0.02em;
      background: linear-gradient(to right, #ffffff, #cbd5e1);
      -webkit-background-clip: text; -webkit-text-fill-color: transparent;
    }
    .brand-text p { font-size: 0.8rem; color: var(--text-muted); font-weight: 500; }

    .header-actions { display: flex; align-items: center; gap: 10px; }
    
    .badge-status {
      display: inline-flex; align-items: center; gap: 8px;
      padding: 6px 14px; border-radius: var(--radius-full);
      font-size: 0.82rem; font-weight: 600;
      background: rgba(16, 185, 129, 0.12); color: #34d399;
      border: 1px solid rgba(16, 185, 129, 0.25);
    }
    .badge-status.running {
      background: rgba(59, 130, 246, 0.15); color: #60a5fa;
      border-color: rgba(59, 130, 246, 0.35);
      box-shadow: 0 0 15px rgba(59, 130, 246, 0.3);
    }
    .pulse-dot { width: 8px; height: 8px; border-radius: 50%; background-color: currentColor; }
    .badge-status.running .pulse-dot { animation: pulse 1.2s infinite ease-in-out; }
    @keyframes pulse { 0%, 100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.4; transform: scale(1.3); } }

    .btn-secondary {
      background: var(--bg-surface-elevated); color: var(--text-main);
      border: 1px solid var(--border-subtle); padding: 8px 14px;
      border-radius: var(--radius-md); font-size: 0.82rem; font-weight: 600;
      cursor: pointer; display: inline-flex; align-items: center; gap: 6px;
      transition: all 0.2s ease;
    }
    .btn-secondary:hover { background: rgba(255, 255, 255, 0.08); border-color: var(--border-accent); }

    /* Hero Master 1-Click Bar */
    .hero-banner {
      background: linear-gradient(135deg, rgba(21, 32, 55, 0.95) 0%, rgba(14, 22, 38, 0.98) 100%);
      border: 1px solid var(--border-accent);
      border-radius: var(--radius-lg);
      padding: 26px 28px;
      margin-bottom: 22px;
      position: relative;
      overflow: hidden;
      box-shadow: var(--shadow-md);
    }
    .hero-banner::before {
      content: ''; position: absolute; top: 0; left: 0; right: 0; height: 4px;
      background: linear-gradient(90deg, #7c3aed, #c026d3, #ea580c, #10b981);
    }

    .hero-content {
      display: grid;
      grid-template-columns: 1.3fr 1fr;
      gap: 24px;
      align-items: center;
    }

    .hero-text h2 { font-size: 1.7rem; font-weight: 800; margin-bottom: 6px; }
    .hero-text p { color: var(--text-muted); font-size: 0.9rem; margin-bottom: 18px; }

    .master-action-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 12px;
    }

    .btn-master {
      background: var(--brand-master-grad); color: #ffffff; border: none;
      padding: 14px 28px; border-radius: var(--radius-md); font-size: 1.05rem;
      font-weight: 800; cursor: pointer; display: inline-flex; align-items: center; gap: 10px;
      box-shadow: 0 8px 22px rgba(16, 185, 129, 0.35);
      transition: all 0.2s ease;
    }
    .btn-master:hover:not(:disabled) { transform: translateY(-2px) scale(1.02); box-shadow: 0 10px 28px rgba(16, 185, 129, 0.45); }
    .btn-master:disabled { opacity: 0.6; cursor: not-allowed; }

    .btn-stop {
      background: rgba(239, 68, 68, 0.15); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.3);
      padding: 14px 20px; border-radius: var(--radius-md); font-size: 0.9rem; font-weight: 700;
      cursor: pointer; display: inline-flex; align-items: center; gap: 6px; transition: all 0.2s ease;
    }
    .btn-stop:hover:not(:disabled) { background: rgba(239, 68, 68, 0.25); border-color: #ef4444; }
    .btn-stop:disabled { opacity: 0.4; cursor: not-allowed; }

    .hero-options-box {
      background: rgba(8, 12, 21, 0.6);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-md);
      padding: 16px 20px;
    }
    .hero-options-box h3 {
      font-size: 0.8rem; font-weight: 700; text-transform: uppercase;
      letter-spacing: 0.05em; color: var(--text-dim); margin-bottom: 10px;
    }
    .options-grid { display: flex; flex-direction: column; gap: 10px; }
    
    .custom-checkbox {
      display: flex; align-items: center; gap: 8px; font-size: 0.85rem;
      font-weight: 500; cursor: pointer; color: var(--text-muted);
    }
    .custom-checkbox input[type="checkbox"] {
      width: 16px; height: 16px; accent-color: #3b82f6; cursor: pointer;
    }
    .mode-select-row {
      display: flex; align-items: center; gap: 8px; font-size: 0.85rem; color: var(--text-muted);
    }
    .mode-select-row select {
      background: var(--bg-surface-elevated); color: var(--text-main);
      border: 1px solid var(--border-accent); border-radius: var(--radius-sm);
      padding: 5px 10px; font-size: 0.82rem; outline: none; font-weight: 600;
    }

    /* Individual Execution Trigger Cards */
    .cards-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
      margin-bottom: 22px;
    }

    .card {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      padding: 20px 24px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      position: relative;
      overflow: hidden;
      box-shadow: var(--shadow-sm);
    }
    .card.zepto-card::before {
      content: ''; position: absolute; top: 0; left: 0; width: 100%; height: 3px;
      background: var(--brand-zepto-grad);
    }
    .card.swiggy-card::before {
      content: ''; position: absolute; top: 0; left: 0; width: 100%; height: 3px;
      background: var(--brand-swiggy-grad);
    }

    .card-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
    .card-title-group { display: flex; align-items: center; gap: 12px; }
    .card-icon {
      width: 38px; height: 38px; border-radius: 10px;
      display: flex; align-items: center; justify-content: center; font-size: 18px;
    }
    .zepto-icon { background: rgba(124, 58, 237, 0.2); color: #c084fc; }
    .swiggy-icon { background: rgba(234, 88, 12, 0.2); color: #fb923c; }
    .card-title h3 { font-size: 1.05rem; font-weight: 700; }
    .card-title p { font-size: 0.75rem; color: var(--text-dim); }

    .history-badge {
      font-size: 0.72rem; font-weight: 700; padding: 3px 10px;
      border-radius: var(--radius-full); text-transform: uppercase;
    }
    .badge-IDLE { background: rgba(255, 255, 255, 0.08); color: var(--text-muted); }
    .badge-RUNNING { background: rgba(59, 130, 246, 0.2); color: #60a5fa; border: 1px solid rgba(59, 130, 246, 0.4); }
    .badge-SUCCESS { background: rgba(16, 185, 129, 0.15); color: #34d399; }
    .badge-FAILED { background: rgba(239, 68, 68, 0.15); color: #f87171; }
    .badge-CANCELLED { background: rgba(245, 158, 11, 0.15); color: #fbbf24; }

    .card-actions-row {
      display: flex; gap: 10px; margin-top: 14px;
    }

    .btn-card-action {
      flex: 1; padding: 12px; border-radius: var(--radius-md);
      font-size: 0.9rem; font-weight: 700; border: none; cursor: pointer;
      display: flex; align-items: center; justify-content: center; gap: 6px;
      transition: all 0.2s ease;
    }
    .btn-zepto { background: var(--brand-zepto-grad); color: white; box-shadow: 0 4px 12px rgba(124, 58, 237, 0.3); }
    .btn-zepto:hover:not(:disabled) { box-shadow: 0 6px 18px rgba(124, 58, 237, 0.45); transform: translateY(-1px); }
    .btn-swiggy { background: var(--brand-swiggy-grad); color: white; box-shadow: 0 4px 12px rgba(234, 88, 12, 0.3); }
    .btn-swiggy:hover:not(:disabled) { box-shadow: 0 6px 18px rgba(234, 88, 12, 0.45); transform: translateY(-1px); }
    .btn-card-action:disabled { opacity: 0.5; cursor: not-allowed; }

    .btn-stop-small {
      background: rgba(239, 68, 68, 0.12); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.25);
      padding: 10px 14px; border-radius: var(--radius-md); font-size: 0.82rem; font-weight: 700;
      cursor: pointer; transition: all 0.2s ease;
    }
    .btn-stop-small:hover:not(:disabled) { background: rgba(239, 68, 68, 0.25); }
    .btn-stop-small:disabled { opacity: 0.3; cursor: not-allowed; }

    /* DUAL LIVE CONSOLE SECTION */
    .consoles-wrapper {
      margin-bottom: 24px;
    }

    .consoles-view-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 12px;
    }

    .consoles-title {
      font-size: 1.1rem;
      font-weight: 800;
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .view-toggle-group {
      display: flex;
      gap: 6px;
      background: var(--bg-surface);
      padding: 4px;
      border-radius: var(--radius-md);
      border: 1px solid var(--border-subtle);
    }

    .btn-view-toggle {
      background: transparent;
      color: var(--text-muted);
      border: none;
      padding: 6px 14px;
      border-radius: var(--radius-sm);
      font-size: 0.8rem;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .btn-view-toggle.active {
      background: var(--bg-surface-elevated);
      color: var(--text-main);
      box-shadow: var(--shadow-sm);
    }

    /* Dual Terminal Split Grid */
    .dual-terminal-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 16px;
      transition: all 0.3s ease;
    }

    .dual-terminal-grid.view-zepto {
      grid-template-columns: 1fr 0fr;
    }
    .dual-terminal-grid.view-zepto .console-box-swiggy {
      display: none;
    }

    .dual-terminal-grid.view-swiggy {
      grid-template-columns: 0fr 1fr;
    }
    .dual-terminal-grid.view-swiggy .console-box-zepto {
      display: none;
    }

    .console-box {
      background: #050811;
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      overflow: hidden;
      box-shadow: var(--shadow-md);
      display: flex;
      flex-direction: column;
    }

    .console-box-zepto {
      border-top: 3px solid var(--brand-zepto);
    }

    .console-box-swiggy {
      border-top: 3px solid var(--brand-swiggy);
    }

    .terminal-topbar {
      background: #0b1120;
      padding: 10px 16px;
      border-bottom: 1px solid var(--border-subtle);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }

    .terminal-left {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .terminal-name {
      font-family: 'JetBrains Mono', monospace;
      font-size: 0.82rem;
      font-weight: 700;
    }

    .zepto-text-accent { color: #c084fc; }
    .swiggy-text-accent { color: #fb923c; }

    .terminal-actions {
      display: flex;
      align-items: center;
      gap: 6px;
    }

    .btn-terminal {
      background: transparent;
      border: 1px solid rgba(255, 255, 255, 0.1);
      color: var(--text-muted);
      padding: 4px 8px;
      border-radius: var(--radius-sm);
      font-size: 0.72rem;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
    }
    .btn-terminal:hover {
      background: rgba(255, 255, 255, 0.08);
      color: var(--text-main);
    }

    .terminal-output {
      padding: 14px 16px;
      font-family: 'JetBrains Mono', Consolas, monospace;
      font-size: 0.82rem;
      line-height: 1.55;
      height: 380px;
      overflow-y: auto;
      color: #e2e8f0;
      background: #04060d;
      scroll-behavior: smooth;
    }

    .terminal-output::-webkit-scrollbar { width: 6px; }
    .terminal-output::-webkit-scrollbar-track { background: #070a12; }
    .terminal-output::-webkit-scrollbar-thumb { background: #1e293b; border-radius: 3px; }

    .log-row {
      display: flex;
      gap: 10px;
      margin-bottom: 3px;
      word-break: break-all;
    }

    .log-time { color: var(--text-dim); font-size: 0.75rem; user-select: none; min-width: 60px; }
    .log-level { font-weight: 700; min-width: 65px; font-size: 0.75rem; user-select: none; }
    .log-text { flex: 1; }

    .level-INFO { color: #38bdf8; }
    .level-PRIMARY { color: #a78bfa; font-weight: 600; }
    .level-WARNING { color: #fbbf24; }
    .level-ERROR { color: #f87171; font-weight: 600; }
    .level-SUCCESS { color: #4ade80; font-weight: 700; }
    .level-HEADER { color: #e879f9; font-weight: 700; border-top: 1px dashed rgba(255, 255, 255, 0.12); padding-top: 4px; margin-top: 4px; }

    /* Bottom Info Tabs */
    .bottom-section {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 20px;
    }
    .section-card {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: var(--radius-lg);
      padding: 18px 22px;
    }
    .section-card-title {
      font-size: 0.95rem; font-weight: 700; margin-bottom: 14px;
      display: flex; justify-content: space-between; align-items: center;
    }
    .history-list, .logs-file-list {
      display: flex; flex-direction: column; gap: 8px; max-height: 220px; overflow-y: auto;
    }
    .history-item, .log-file-item {
      background: var(--bg-surface-elevated); border: 1px solid var(--border-subtle);
      border-radius: var(--radius-md); padding: 9px 12px;
      display: flex; justify-content: space-between; align-items: center; font-size: 0.82rem;
    }

    /* Modal */
    .modal-overlay {
      position: fixed; top: 0; left: 0; right: 0; bottom: 0;
      background: rgba(0, 0, 0, 0.75); backdrop-filter: blur(8px);
      display: none; align-items: center; justify-content: center; z-index: 1000; padding: 20px;
    }
    .modal-overlay.open { display: flex; }
    .modal-card {
      background: var(--bg-surface); border: 1px solid var(--border-accent);
      border-radius: var(--radius-lg); width: 100%; max-width: 800px; max-height: 85vh;
      display: flex; flex-direction: column; box-shadow: 0 20px 40px rgba(0,0,0,0.6);
    }
    .modal-header { padding: 16px 20px; border-bottom: 1px solid var(--border-subtle); display: flex; justify-content: space-between; align-items: center; }
    .modal-body { padding: 18px 20px; overflow-y: auto; font-family: 'JetBrains Mono', monospace; font-size: 0.82rem; white-space: pre-wrap; color: #cbd5e1; background: #050810; }

    /* Toast */
    .toast-container { position: fixed; bottom: 20px; right: 20px; z-index: 2000; display: flex; flex-direction: column; gap: 8px; }
    .toast {
      background: var(--bg-surface-elevated); border: 1px solid var(--border-accent);
      border-radius: var(--radius-md); padding: 10px 16px; color: var(--text-main);
      font-size: 0.85rem; font-weight: 600; box-shadow: var(--shadow-md);
      display: flex; align-items: center; gap: 10px; animation: slideIn 0.3s ease;
    }
    @keyframes slideIn { from { transform: translateX(100%); opacity: 0; } to { transform: translateX(0); opacity: 1; } }

    @media (max-width: 960px) {
      .hero-content, .cards-grid, .dual-terminal-grid, .bottom-section { grid-template-columns: 1fr !important; }
    }
  </style>
</head>
<body>

  <div class="container">
    <!-- Top Header -->
    <header>
      <div class="brand-group">
        <div class="brand-icon">⚡</div>
        <div class="brand-text">
          <h1>Trade Automation Hub</h1>
          <p>Zepto & Swiggy One-Click Execution & Dual Live Consoles</p>
        </div>
      </div>
      <div class="header-actions">
        <div id="systemBadge" class="badge-status">
          <span class="pulse-dot"></span>
          <span id="systemStatusText">System Ready</span>
        </div>
        <button class="btn-secondary" onclick="openDiagnosticsModal()">🛠 Diagnostics</button>
        <button class="btn-secondary" onclick="clearProcessLocks()" title="Clear stale run locks">🔓 Unlock</button>
      </div>
    </header>

    <!-- Master 1-Click Dual Trigger Card -->
    <div class="hero-banner">
      <div class="hero-content">
        <div class="hero-text">
          <h2>1-Click Both Trades Execution</h2>
          <p>Launch both Zepto and Swiggy automations simultaneously with a single click. Watch live outputs in real-time in their dedicated console panels below.</p>
          
          <div class="master-action-row">
            <button id="btnMasterRun" class="btn-master" onclick="startRun('both')">
              <span>⚡ Execute Both Trades (1-Click)</span>
            </button>
            <button id="btnAbortAll" class="btn-stop" onclick="stopExecution('all')" disabled>
              <span>⏹ Stop All</span>
            </button>
          </div>
        </div>

        <!-- Options Box -->
        <div class="hero-options-box">
          <h3>Execution Configuration</h3>
          <div class="options-grid">
            <div class="mode-select-row">
              <span>Execution Mode:</span>
              <select id="selMode">
                <option value="parallel" selected>⚡ Parallel (Simultaneous)</option>
                <option value="sequential">🔄 Sequential (Zepto then Swiggy)</option>
              </select>
            </div>
            <label class="custom-checkbox">
              <input type="checkbox" id="chkForce" checked>
              <span>Force Re-run (Fetch fresh data / bypass SUCCESS)</span>
            </label>
            <label class="custom-checkbox">
              <input type="checkbox" id="chkAllAccounts">
              <span>Process All Accounts</span>
            </label>
          </div>
        </div>
      </div>
    </div>

    <!-- Individual Execution Option Cards -->
    <div class="cards-grid">
      <!-- Zepto Card -->
      <div class="card zepto-card">
        <div>
          <div class="card-header">
            <div class="card-title-group">
              <div class="card-icon zepto-icon">🟣</div>
              <div class="card-title">
                <h3>1) Zepto Trade Automation</h3>
                <p>brands.zepto.co.in — Outlook Desktop OTP</p>
              </div>
            </div>
            <span id="zeptoStatusBadge" class="history-badge badge-IDLE">IDLE</span>
          </div>
          <div style="font-size: 0.8rem; color: var(--text-dim);">
            Last Run: <span id="zeptoLastTime" style="color: var(--text-main); font-weight: 600;">Never</span>
          </div>
        </div>
        <div class="card-actions-row">
          <button id="btnRunZepto" class="btn-card-action btn-zepto" onclick="startRun('zepto')">
            <span>▶ Run Zepto Only</span>
          </button>
          <button id="btnStopZepto" class="btn-stop-small" onclick="stopExecution('zepto')" disabled>
            <span>⏹ Stop</span>
          </button>
        </div>
      </div>

      <!-- Swiggy Card -->
      <div class="card swiggy-card">
        <div>
          <div class="card-header">
            <div class="card-title-group">
              <div class="card-icon swiggy-icon">🟠</div>
              <div class="card-title">
                <h3>2) Swiggy Trade Automation</h3>
                <p>partner.instamart.in — Web OTP / Desktop</p>
              </div>
            </div>
            <span id="swiggyStatusBadge" class="history-badge badge-IDLE">IDLE</span>
          </div>
          <div style="font-size: 0.8rem; color: var(--text-dim);">
            Last Run: <span id="swiggyLastTime" style="color: var(--text-main); font-weight: 600;">Never</span>
          </div>
        </div>
        <div class="card-actions-row">
          <button id="btnRunSwiggy" class="btn-card-action btn-swiggy" onclick="startRun('swiggy')">
            <span>▶ Run Swiggy Only</span>
          </button>
          <button id="btnStopSwiggy" class="btn-stop-small" onclick="stopExecution('swiggy')" disabled>
            <span>⏹ Stop</span>
          </button>
        </div>
      </div>
    </div>

    <!-- DUAL SEPARATE LIVE CONSOLE PANELS -->
    <div class="consoles-wrapper">
      <div class="consoles-view-header">
        <div class="consoles-title">
          <span>LIVE CONSOLE OUTPUT</span>
          <span id="sseStatus" style="font-size: 0.75rem; color: #34d399; font-weight: normal;">● LIVE STREAM ACTIVE</span>
        </div>
        <div class="view-toggle-group">
          <button class="btn-view-toggle active" onclick="switchConsoleView('split')" id="btnViewSplit">⚡ Split View (Both)</button>
          <button class="btn-view-toggle" onclick="switchConsoleView('zepto')" id="btnViewZepto">🟣 Zepto Only</button>
          <button class="btn-view-toggle" onclick="switchConsoleView('swiggy')" id="btnViewSwiggy">🟠 Swiggy Only</button>
        </div>
      </div>

      <div class="dual-terminal-grid" id="dualGrid">
        <!-- 🟣 ZEPTO CONSOLE -->
        <div class="console-box console-box-zepto">
          <div class="terminal-topbar">
            <div class="terminal-left">
              <span class="terminal-name zepto-text-accent">🟣 ZEPTO LIVE CONSOLE</span>
              <span id="zeptoConsoleIndicator" style="font-size: 0.72rem; color: var(--text-dim);">(READY)</span>
            </div>
            <div class="terminal-actions">
              <button class="btn-terminal" onclick="toggleAutoScroll('zepto')" id="btnScrollZepto">Auto-scroll: ON</button>
              <button class="btn-terminal" onclick="copyConsole('zepto')">📋 Copy</button>
              <button class="btn-terminal" onclick="clearConsole('zepto')">🧹 Clear</button>
            </div>
          </div>
          <div class="terminal-output" id="terminalZepto">
            <div class="log-row">
              <span class="log-time">--:--:--</span>
              <span class="log-level level-INFO">[READY]</span>
              <span class="log-text">Zepto console ready. Waiting for run trigger...</span>
            </div>
          </div>
        </div>

        <!-- 🟠 SWIGGY CONSOLE -->
        <div class="console-box console-box-swiggy">
          <div class="terminal-topbar">
            <div class="terminal-left">
              <span class="terminal-name swiggy-text-accent">🟠 SWIGGY LIVE CONSOLE</span>
              <span id="swiggyConsoleIndicator" style="font-size: 0.72rem; color: var(--text-dim);">(READY)</span>
            </div>
            <div class="terminal-actions">
              <button class="btn-terminal" onclick="toggleAutoScroll('swiggy')" id="btnScrollSwiggy">Auto-scroll: ON</button>
              <button class="btn-terminal" onclick="copyConsole('swiggy')">📋 Copy</button>
              <button class="btn-terminal" onclick="clearConsole('swiggy')">🧹 Clear</button>
            </div>
          </div>
          <div class="terminal-output" id="terminalSwiggy">
            <div class="log-row">
              <span class="log-time">--:--:--</span>
              <span class="log-level level-INFO">[READY]</span>
              <span class="log-text">Swiggy console ready. Waiting for run trigger...</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- History & Saved Logs Section -->
    <div class="bottom-section">
      <div class="section-card">
        <div class="section-card-title">
          <span>Execution History</span>
          <button class="btn-terminal" onclick="refreshStatus()">🔄 Refresh</button>
        </div>
        <div class="history-list" id="historyList">
          <div style="color: var(--text-dim); font-size: 0.82rem; padding: 6px;">No history recorded yet.</div>
        </div>
      </div>

      <div class="section-card">
        <div class="section-card-title">
          <span>Saved Log Files</span>
          <button class="btn-terminal" onclick="loadLogFiles()">📂 Refresh Files</button>
        </div>
        <div class="logs-file-list" id="logFilesList">
          <div style="color: var(--text-dim); font-size: 0.82rem; padding: 6px;">Loading logs...</div>
        </div>
      </div>
    </div>
  </div>

  <!-- Diagnostics Modal -->
  <div class="modal-overlay" id="diagnosticsModal">
    <div class="modal-card">
      <div class="modal-header">
        <h3 style="font-size: 1rem; font-weight: 700;">System Diagnostics</h3>
        <button class="btn-terminal" onclick="closeModal('diagnosticsModal')">✕ Close</button>
      </div>
      <div class="modal-body" id="diagnosticsContent">Running checks...</div>
    </div>
  </div>

  <!-- Log View Modal -->
  <div class="modal-overlay" id="logViewModal">
    <div class="modal-card">
      <div class="modal-header">
        <h3 id="logModalTitle" style="font-size: 1rem; font-weight: 700;">Log Viewer</h3>
        <button class="btn-terminal" onclick="closeModal('logViewModal')">✕ Close</button>
      </div>
      <div class="modal-body" id="logModalBody">Loading content...</div>
    </div>
  </div>

  <div class="toast-container" id="toastContainer"></div>

  <script>
    let scrollZepto = true;
    let scrollSwiggy = true;

    function showToast(msg, type = 'info') {
      const c = document.getElementById('toastContainer');
      const t = document.createElement('div');
      t.className = 'toast';
      t.innerHTML = `<span>${type === 'success' ? '✔' : type === 'error' ? '❌' : 'ℹ'}</span><span>${msg}</span>`;
      c.appendChild(t);
      setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, 3800);
    }

    function setupSSE() {
      const es = new EventSource('/api/stream');

      es.onopen = () => {
        document.getElementById('sseStatus').innerText = '● LIVE STREAM ACTIVE';
        document.getElementById('sseStatus').style.color = '#34d399';
      };

      es.addEventListener('log', (e) => {
        const item = JSON.parse(e.data);
        appendLog(item);
      });

      es.addEventListener('portal_status', (e) => {
        refreshStatus();
      });

      es.addEventListener('clear', (e) => {
        const data = JSON.parse(e.data);
        if (data.portal === 'zepto' || data.portal === 'all') {
          document.getElementById('terminalZepto').innerHTML = '';
        }
        if (data.portal === 'swiggy' || data.portal === 'all') {
          document.getElementById('terminalSwiggy').innerHTML = '';
        }
      });

      es.onerror = () => {
        document.getElementById('sseStatus').innerText = '● RECONNECTING...';
        document.getElementById('sseStatus').style.color = '#f59e0b';
      };
    }

    function appendLog(item) {
      const portal = item.portal || 'zepto';
      const termId = portal === 'swiggy' ? 'terminalSwiggy' : 'terminalZepto';
      const term = document.getElementById(termId);
      if (!term) return;

      const div = document.createElement('div');
      div.className = 'log-row';
      div.innerHTML = `
        <span class="log-time">${item.time || ''}</span>
        <span class="log-level level-${item.level || 'INFO'}">[${item.level || 'INFO'}]</span>
        <span class="log-text">${escapeHtml(item.text || '')}</span>
      `;
      term.appendChild(div);

      if ((portal === 'zepto' && scrollZepto) || (portal === 'swiggy' && scrollSwiggy)) {
        term.scrollTop = term.scrollHeight;
      }
    }

    function escapeHtml(t) {
      const d = document.createElement('div');
      d.innerText = t;
      return d.innerHTML;
    }

    function toggleAutoScroll(portal) {
      if (portal === 'zepto') {
        scrollZepto = !scrollZepto;
        const b = document.getElementById('btnScrollZepto');
        b.innerText = `Auto-scroll: ${scrollZepto ? 'ON' : 'OFF'}`;
        b.style.color = scrollZepto ? '#34d399' : '#94a3b8';
      } else {
        scrollSwiggy = !scrollSwiggy;
        const b = document.getElementById('btnScrollSwiggy');
        b.innerText = `Auto-scroll: ${scrollSwiggy ? 'ON' : 'OFF'}`;
        b.style.color = scrollSwiggy ? '#34d399' : '#94a3b8';
      }
    }

    function clearConsole(portal) {
      fetch('/api/clear_console', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ portal }),
      });
    }

    function copyConsole(portal) {
      const termId = portal === 'swiggy' ? 'terminalSwiggy' : 'terminalZepto';
      navigator.clipboard.writeText(document.getElementById(termId).innerText).then(() => {
        showToast(`${portal.toUpperCase()} console copied!`, 'success');
      });
    }

    function switchConsoleView(view) {
      const grid = document.getElementById('dualGrid');
      grid.className = `dual-terminal-grid view-${view}`;

      document.getElementById('btnViewSplit').classList.toggle('active', view === 'split');
      document.getElementById('btnViewZepto').classList.toggle('active', view === 'zepto');
      document.getElementById('btnViewSwiggy').classList.toggle('active', view === 'swiggy');
    }

    function startRun(target) {
      const mode = document.getElementById('selMode').value;
      const force = document.getElementById('chkForce').checked;
      const allAccounts = document.getElementById('chkAllAccounts').checked;

      fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target: target,
          mode: mode,
          force: force,
          all_accounts: allAccounts,
          clear_logs: true,
        }),
      })
      .then(res => res.json())
      .then(data => {
        if (data.success) {
          showToast(data.message, 'success');
          refreshStatus();
        } else {
          showToast(data.message, 'error');
        }
      });
    }

    function stopExecution(target) {
      fetch('/api/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target }),
      })
      .then(res => res.json())
      .then(data => {
        showToast(data.message, data.success ? 'info' : 'error');
        refreshStatus();
      });
    }

    function clearProcessLocks() {
      fetch('/api/unlock', { method: 'POST' })
        .then(res => res.json())
        .then(data => {
          showToast(data.message, 'success');
          refreshStatus();
        });
    }

    function refreshStatus() {
      fetch('/api/status')
        .then(res => res.json())
        .then(data => {
          const zRun = data.zepto?.running;
          const sRun = data.swiggy?.running;
          const anyRun = data.is_running;

          // Header Badge
          const sysB = document.getElementById('systemBadge');
          const sysT = document.getElementById('systemStatusText');
          if (anyRun) {
            sysB.className = 'badge-status running';
            sysT.innerText = `Running (${zRun ? 'Zepto' : ''}${zRun && sRun ? ' + ' : ''}${sRun ? 'Swiggy' : ''})...`;
          } else {
            sysB.className = 'badge-status';
            sysT.innerText = 'System Ready';
          }

          // Buttons State
          document.getElementById('btnMasterRun').disabled = anyRun;
          document.getElementById('btnAbortAll').disabled = !anyRun;

          document.getElementById('btnRunZepto').disabled = zRun;
          document.getElementById('btnStopZepto').disabled = !zRun;

          document.getElementById('btnRunSwiggy').disabled = sRun;
          document.getElementById('btnStopSwiggy').disabled = !sRun;

          // Zepto Badges
          const zBadge = document.getElementById('zeptoStatusBadge');
          zBadge.className = `history-badge badge-${data.zepto.status}`;
          zBadge.innerText = data.zepto.status;
          document.getElementById('zeptoConsoleIndicator').innerText = zRun ? '(RUNNING...)' : `(${data.zepto.status})`;
          document.getElementById('zeptoConsoleIndicator').style.color = zRun ? '#60a5fa' : '#64748b';

          if (data.last_runs?.zepto) {
            document.getElementById('zeptoLastTime').innerText = `${data.last_runs.zepto.started_at} (${data.last_runs.zepto.duration_sec}s)`;
          }

          // Swiggy Badges
          const sBadge = document.getElementById('swiggyStatusBadge');
          sBadge.className = `history-badge badge-${data.swiggy.status}`;
          sBadge.innerText = data.swiggy.status;
          document.getElementById('swiggyConsoleIndicator').innerText = sRun ? '(RUNNING...)' : `(${data.swiggy.status})`;
          document.getElementById('swiggyConsoleIndicator').style.color = sRun ? '#fb923c' : '#64748b';

          if (data.last_runs?.swiggy) {
            document.getElementById('swiggyLastTime').innerText = `${data.last_runs.swiggy.started_at} (${data.last_runs.swiggy.duration_sec}s)`;
          }

          // History List
          renderHistory(data.history || []);
        });
    }

    function renderHistory(list) {
      const c = document.getElementById('historyList');
      if (!list.length) {
        c.innerHTML = '<div style="color: var(--text-dim); font-size: 0.82rem; padding: 6px;">No history recorded.</div>';
        return;
      }
      c.innerHTML = list.map(item => `
        <div class="history-item">
          <div>
            <span class="history-badge badge-${item.status}">${item.status}</span>
            <strong style="text-transform: capitalize; margin-left: 6px;">${item.portal}</strong>
            <span style="color: var(--text-dim); font-size: 0.75rem; margin-left: 6px;">${item.started_at}</span>
          </div>
          <span style="font-family: 'JetBrains Mono', monospace; font-size: 0.75rem; color: var(--text-muted);">${item.duration_sec}s</span>
        </div>
      `).join('');
    }

    function loadLogFiles() {
      fetch('/api/logs_list')
        .then(res => res.json())
        .then(data => {
          const c = document.getElementById('logFilesList');
          if (!data.files || !data.files.length) {
            c.innerHTML = '<div style="color: var(--text-dim); font-size: 0.82rem; padding: 6px;">No log files.</div>';
            return;
          }
          c.innerHTML = data.files.slice(0, 10).map(f => `
            <div class="log-file-item" onclick="viewLogFile('${encodeURIComponent(f.path)}', '${f.filename}')" style="cursor: pointer;">
              <div>
                <strong>[${f.portal}]</strong> <span>${f.filename}</span>
                <div style="font-size: 0.72rem; color: var(--text-dim);">${f.modified}</div>
              </div>
              <span style="font-size: 0.75rem; color: var(--text-muted);">${f.size_kb} KB</span>
            </div>
          `).join('');
        });
    }

    function viewLogFile(p, name) {
      const m = document.getElementById('logViewModal');
      document.getElementById('logModalTitle').innerText = `Viewing: ${name}`;
      document.getElementById('logModalBody').innerText = 'Loading...';
      m.classList.add('open');

      fetch(`/api/log_view?path=${p}`)
        .then(res => res.json())
        .then(d => {
          document.getElementById('logModalBody').innerText = d.content || d.error || 'Empty';
        });
    }

    function openDiagnosticsModal() {
      const m = document.getElementById('diagnosticsModal');
      m.classList.add('open');
      document.getElementById('diagnosticsContent').innerText = 'Running checks...';

      fetch('/api/diagnostics')
        .then(res => res.json())
        .then(d => {
          document.getElementById('diagnosticsContent').innerHTML = d.checks.map(c => `
            <div style="margin-bottom: 10px; padding: 6px; border-bottom: 1px solid rgba(255,255,255,0.06);">
              <div style="display: flex; justify-content: space-between;">
                <strong>${c.name}</strong>
                <span style="color: ${c.status === 'PASS' ? '#34d399' : c.status === 'WARN' ? '#fbbf24' : '#f87171'}; font-weight: bold;">[${c.status}]</span>
              </div>
              <div style="color: #94a3b8; font-size: 0.78rem;">${c.detail}</div>
            </div>
          `).join('');
        });
    }

    function closeModal(id) { document.getElementById(id).classList.remove('open'); }

    window.addEventListener('DOMContentLoaded', () => {
      setupSSE();
      refreshStatus();
      loadLogFiles();
    });
  </script>
</body>
</html>
"""

# ---------------------------------------------------------------------------
# Server Launcher
# ---------------------------------------------------------------------------
def run_server(port=5000, open_browser=True):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    if s.connect_ex(("127.0.0.1", port)) == 0:
        dash_logger.warning("Port %d is occupied, selecting port 5050...", port)
        port = 5050
    s.close()

    url = f"http://127.0.0.1:{port}"
    print("\n=======================================================")
    print("[START] Trade Automation Dual Control Center is starting!")
    print(f"[URL] Web Dashboard URL: {url}")
    print("=======================================================\n")

    if open_browser:
        def _open():
            time.sleep(1.2)
            webbrowser.open(url)
        threading.Thread(target=_open, daemon=True).start()

    app.run(host="0.0.0.0", port=port, debug=False, threaded=True)


if __name__ == "__main__":
    port_to_use = 5000
    if len(sys.argv) > 1 and sys.argv[1].isdigit():
        port_to_use = int(sys.argv[1])
    run_server(port=port_to_use, open_browser=True)
