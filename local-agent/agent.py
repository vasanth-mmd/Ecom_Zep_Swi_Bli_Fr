"""
Trade Automation Local Agent  (Option C - hosted dashboard + local agent)

Runs on the automation laptop. It polls the hosted dashboard (Vercel) for
authorised run requests, runs the existing Zepto / Swiggy main.py scripts
locally (browser, Outlook session and downloads stay on this laptop), and
streams the console output and final result back to the website.

Only outbound HTTPS is used - no ports are opened on this machine.

Usage:
    python agent.py                 # uses agent_config.json next to this file
    python agent.py --check         # verify config + server connection, then exit

Standard library only; no pip install needed.
"""

import argparse
import collections
import ctypes
import glob
import json
import logging
import logging.handlers
import os
import platform
import re
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime

VERSION = "1.0.0"
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
CONFIG_FILE = os.path.join(BASE_DIR, "agent_config.json")
SINGLE_INSTANCE_PORT = 47831

PORTALS = ("zepto", "swiggy")
ALLOWED_FLAGS = {"--force", "--all"}
ACCOUNT_RE = re.compile(r"^[\w@.+-]{1,100}$")
LOG_FILE_RE = re.compile(r"^[\w.-]+\.log$")
PY_LEVEL_RE = re.compile(r"\[(DEBUG|INFO|WARNING|ERROR|CRITICAL)\]")

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

os.makedirs(os.path.join(BASE_DIR, "logs"), exist_ok=True)
log = logging.getLogger("agent")
log.setLevel(logging.INFO)
_fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s", "%Y-%m-%d %H:%M:%S")
_fh = logging.handlers.RotatingFileHandler(
    os.path.join(BASE_DIR, "logs", "agent.log"), maxBytes=2_000_000, backupCount=3, encoding="utf-8"
)
_fh.setFormatter(_fmt)
_sh = logging.StreamHandler(sys.stdout)
_sh.setFormatter(_fmt)
log.addHandler(_fh)
log.addHandler(_sh)


# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------

def short_path(p):
    """8.3 short path on Windows (the repo path is very long; the dashboard did the same)."""
    if os.name != "nt" or not os.path.exists(p):
        return p
    try:
        buf = ctypes.create_unicode_buffer(1024)
        if ctypes.windll.kernel32.GetShortPathNameW(os.path.abspath(p), buf, 1024):
            return buf.value
    except Exception:
        pass
    return p


def load_config(path=CONFIG_FILE):
    cfg = {}
    base = os.path.dirname(os.path.abspath(path))
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            cfg = json.load(f)

    server = (os.environ.get("AGENT_SERVER_URL") or cfg.get("server_url") or "").rstrip("/")
    token = os.environ.get("AGENT_TOKEN") or cfg.get("agent_token") or ""
    if not server or not token:
        sys.exit(
            "agent_config.json needs 'server_url' and 'agent_token'. "
            "Copy agent_config.example.json to agent_config.json and fill them in."
        )
    if not (server.startswith("https://") or server.startswith("http://localhost") or server.startswith("http://127.0.0.1")):
        sys.exit("server_url must use https:// (http is only allowed for localhost testing).")

    def resolve_dir(key, default):
        p = cfg.get(key) or default
        if not os.path.isabs(p):
            p = os.path.normpath(os.path.join(base, p))
        return short_path(p)

    return {
        "server_url": server,
        "agent_token": token,
        "python": cfg.get("python_path") or sys.executable,
        "dirs": {
            "zepto": resolve_dir("zepto_dir", "../Zep_Automation_Script_File/Direct-Trade-Automation"),
            "swiggy": resolve_dir("swiggy_dir", "../Swiggy_Automation_Script_File/Swiggy-Trade-Automation"),
        },
        "poll_idle": float(cfg.get("poll_seconds_idle", 5)),
        "poll_active": float(cfg.get("poll_seconds_active", 2)),
    }


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------

class HttpError(RuntimeError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code


class Api:
    def __init__(self, base, token):
        self.base = base
        self.token = token

    def post(self, path, body, timeout=30):
        req = urllib.request.Request(
            self.base + path,
            data=json.dumps(body).encode("utf-8"),
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {self.token}",
                "User-Agent": f"TradeAutomationAgent/{VERSION}",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw = resp.read().decode("utf-8") or "{}"
                return json.loads(raw)
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")[:300]
            if detail.lstrip().startswith("<"):
                detail = "(HTML page - is this endpoint deployed?)"
            raise HttpError(e.code, f"HTTP {e.code} from {path}: {detail}") from None


# ---------------------------------------------------------------------------
# Outbox: ships log lines and job results to the website, in order, with retry
# ---------------------------------------------------------------------------

class Outbox(threading.Thread):
    MAX_BUFFERED = 20_000

    def __init__(self, api):
        super().__init__(daemon=True, name="outbox")
        self.api = api
        self.items = collections.deque()
        self.lock = threading.Lock()
        self.wake = threading.Event()
        self.pending_completions = set()

    def log(self, portal, level, text):
        entry = {"portal": portal, "time": datetime.now().strftime("%H:%M:%S"), "level": level, "text": text}
        with self.lock:
            self.items.append(("log", entry))
            # If the internet is down for a long time, drop the oldest lines, never results.
            while len(self.items) > self.MAX_BUFFERED and self.items[0][0] == "log":
                self.items.popleft()

    def complete(self, payload):
        with self.lock:
            self.pending_completions.add(payload["job_id"])
            self.items.append(("complete", payload))
        self.wake.set()

    def pending_job_ids(self):
        with self.lock:
            return set(self.pending_completions)

    def flush_once(self):
        with self.lock:
            if not self.items:
                return True
            kind = self.items[0][0]
            if kind == "log":
                batch = []
                for k, v in self.items:
                    if k != "log" or len(batch) >= 500:
                        break
                    batch.append(v)
            else:
                batch = self.items[0][1]

        if kind == "log":
            self.api.post("/api/agent/logs", {"entries": batch})
            with self.lock:
                for _ in range(len(batch)):
                    self.items.popleft()
        else:
            self.api.post("/api/agent/complete", batch)
            with self.lock:
                self.items.popleft()
                self.pending_completions.discard(batch["job_id"])
        return False

    def drop_head(self):
        """Discard the item(s) at the front of the queue; returns a description."""
        with self.lock:
            if not self.items:
                return "nothing"
            if self.items[0][0] == "complete":
                payload = self.items.popleft()[1]
                self.pending_completions.discard(payload["job_id"])
                return f"the result of job {payload['job_id']}"
            n = 0
            while self.items and self.items[0][0] == "log" and n < 500:
                self.items.popleft()
                n += 1
            return f"{n} log line(s)"

    def run(self):
        backoff = 1
        while True:
            try:
                while not self.flush_once():
                    pass
                backoff = 1
                self.wake.wait(1.0)
                self.wake.clear()
            except HttpError as e:
                if 400 <= e.code < 500 and e.code not in (401, 408, 429):
                    # Permanent rejection: retrying forever would hold back every
                    # later job result (e.g. "cancelled") behind this item.
                    log.error("Website rejected %s (%s) - dropped it and moving on.", self.drop_head(), e)
                    continue
                log.warning("Could not send logs to the website (%s). Retrying in %ss.", e, backoff)
                time.sleep(backoff)
                backoff = min(backoff * 2, 30)
            except Exception as e:
                log.warning("Could not send logs to the website (%s). Retrying in %ss.", e, backoff)
                time.sleep(backoff)
                backoff = min(backoff * 2, 30)

    def drain(self, timeout):
        deadline = time.time() + timeout
        while time.time() < deadline:
            with self.lock:
                if not self.items:
                    return True
            time.sleep(0.3)
        return False


# ---------------------------------------------------------------------------
# Job runner
# ---------------------------------------------------------------------------

def classify(line):
    """Same colour rules as automation-manager.ts (local mode)."""
    u = line.upper()
    # The scripts' own log level wins, so a "[WARNING] ... attempt 1/6 failed"
    # retry notice isn't painted as an error.
    m = PY_LEVEL_RE.search(line)
    tag = m.group(1) if m else None
    if tag in ("ERROR", "CRITICAL"):
        return "ERROR"
    if tag == "WARNING":
        return "WARNING"
    if not tag and any(k in u for k in ("ERROR", "FAILED", "CRITICAL", "EXCEPTION", "TRACEBACK")):
        return "ERROR"
    if not tag and any(k in u for k in ("WARNING", "WARN", "RETRY")):
        return "WARNING"
    if any(k in u for k in ("SUCCESS", "RUN COMPLETE", "ROW FINISHED: SUCCESS", "OTP RETRIEVED")):
        return "SUCCESS"
    if any(k in u for k in ("PROCESSING ROW", "STARTING RUN", "FETCHED", "TARGETING")):
        return "PRIMARY"
    return "INFO"


def validate_args(args):
    """Defence in depth: only the flags main.py actually supports are ever executed."""
    out, i = [], 0
    args = [str(a) for a in (args or [])]
    while i < len(args):
        a = args[i]
        if a in ALLOWED_FLAGS:
            out.append(a)
            i += 1
        elif a == "--account" and i + 1 < len(args) and ACCOUNT_RE.match(args[i + 1]):
            out += [a, args[i + 1]]
            i += 2
        else:
            raise ValueError(f"rejected argument {a!r}")
    return out


class JobRunner(threading.Thread):
    def __init__(self, job, cfg, outbox):
        super().__init__(daemon=True, name=f"job-{job['id']}")
        self.job_id = int(job["id"])
        self.portal = job["portal"]
        self.label = job.get("label") or f"{self.portal.title()} Trade Automation"
        self.args = validate_args(job.get("args"))
        self.cfg = cfg
        self.outbox = outbox
        self.proc = None
        self.cancel_requested = False

    def cancel(self):
        if self.cancel_requested:
            return
        self.cancel_requested = True
        pid = self.proc.pid if self.proc else None
        self.outbox.log(self.portal, "WARNING", f"⚠ Abort signal received for {self.portal.upper()} (PID: {pid})! Terminating process...")
        if not self.proc:
            return
        try:
            if os.name == "nt":
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(pid)], capture_output=True)
            else:
                self.proc.kill()
        except Exception as e:
            log.error("Failed to kill PID %s: %s", pid, e)

    def release_orphaned_lock(self, started):
        """
        main.py deletes run.lock in a finally block, which never runs when Stop
        force-kills it - the next run would then refuse to start for 30 min.
        Remove the lock only if this run created it (newer than our start);
        a lock that predates us belongs to some other run and is left alone.
        """
        lock = os.path.join(self.cfg["dirs"][self.portal], "run.lock")
        try:
            if os.path.getmtime(lock) >= started - 1:
                os.remove(lock)
                self.outbox.log(self.portal, "INFO", "Cleared the run.lock left behind by the stopped run.")
        except FileNotFoundError:
            pass
        except OSError as e:
            log.warning("Could not remove %s: %s", lock, e)

    def run(self):
        workdir = self.cfg["dirs"][self.portal]
        cmd = [self.cfg["python"], "-u", "main.py", *self.args]
        self.outbox.log(self.portal, "HEADER", f"▶ Starting {self.label} on {socket.gethostname()} (Command: python {' '.join(cmd[1:])} in {workdir})...")
        log.info("Job %s: starting %s %s", self.job_id, self.portal, self.args)
        started = time.time()
        code = None

        try:
            env = dict(os.environ, PYTHONUNBUFFERED="1", PYTHONIOENCODING="utf-8")
            self.proc = subprocess.Popen(
                cmd,
                cwd=workdir,
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                stdin=subprocess.DEVNULL,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            if self.cancel_requested:  # Stop clicked while we were starting
                self.cancel_requested = False
                self.cancel()
            for raw in iter(self.proc.stdout.readline, b""):
                line = raw.decode("utf-8", "replace").strip()
                if line:
                    self.outbox.log(self.portal, classify(line), line)
            code = self.proc.wait()
        except Exception as e:
            self.outbox.log(self.portal, "ERROR", f"Failed to spawn {self.label}: {e}")
            code = -1

        duration = round(time.time() - started, 1)
        self.release_orphaned_lock(started)
        if self.cancel_requested:
            status = "CANCELLED"
            self.outbox.log(self.portal, "WARNING", f"⏹ {self.label} was cancelled by user after {duration}s.")
        elif code == 0:
            status = "SUCCESS"
            self.outbox.log(self.portal, "SUCCESS", f"✔ {self.label} completed successfully in {duration}s!")
        else:
            status = "FAILED"
            self.outbox.log(self.portal, "ERROR", f"❌ {self.label} failed with exit code {code} ({duration}s).")

        log.info("Job %s: %s (exit %s, %ss)", self.job_id, status, code, duration)
        self.outbox.complete({"job_id": self.job_id, "status": status, "exit_code": code, "duration_sec": duration})


# ---------------------------------------------------------------------------
# Agent
# ---------------------------------------------------------------------------

class Agent:
    def __init__(self, cfg):
        self.cfg = cfg
        self.api = Api(cfg["server_url"], cfg["agent_token"])
        self.outbox = Outbox(self.api)
        self.runners = {}  # job_id -> JobRunner
        self.stopping = False
        self._last_full_report = 0
        self._python_version = self._detect_python()

    def _detect_python(self):
        try:
            out = subprocess.run([self.cfg["python"], "--version"], capture_output=True, text=True, timeout=15)
            return (out.stdout or out.stderr).strip()
        except Exception as e:
            return f"not runnable ({e})"

    # -- state reported to the website ------------------------------------

    def busy_portals(self):
        return {r.portal for r in self.runners.values() if r.is_alive()}

    def active_job_ids(self):
        alive = {jid for jid, r in self.runners.items() if r.is_alive()}
        return sorted(alive | self.outbox.pending_job_ids())

    def lock_status(self):
        z = os.path.join(self.cfg["dirs"]["zepto"], "run.lock")
        s = os.path.join(self.cfg["dirs"]["swiggy"], "run.lock")
        return {"zepto_locked": os.path.exists(z), "swiggy_locked": os.path.exists(s)}

    def diagnostics(self):
        locks = self.lock_status()
        checks = [{
            "name": "Agent Python Environment",
            "detail": f"{self.cfg['python']} ({self._python_version})",
            "status": "PASS" if self._python_version.startswith("Python") else "FAIL",
        }]
        for portal, name in (("zepto", "Zepto Direct Trade Workspace"), ("swiggy", "Swiggy Instamart Workspace")):
            d = self.cfg["dirs"][portal]
            checks.append({"name": name, "detail": d, "status": "PASS" if os.path.exists(os.path.join(d, "main.py")) else "FAIL"})
        checks.append({
            "name": "Process Locks",
            "detail": f"Zepto: {'Locked' if locks['zepto_locked'] else 'Clear'} | Swiggy: {'Locked' if locks['swiggy_locked'] else 'Clear'}",
            "status": "WARN" if locks["zepto_locked"] or locks["swiggy_locked"] else "PASS",
        })
        return checks

    def log_files(self):
        files = []
        for portal in PORTALS:
            for p in glob.glob(os.path.join(self.cfg["dirs"][portal], "logs", "*.log")):
                st = os.stat(p)
                files.append({
                    "portal": portal.title(),
                    "filename": os.path.basename(p),
                    "path": f"{portal}/{os.path.basename(p)}",
                    "size_kb": round(st.st_size / 1024, 1),
                    "modified": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
                })
        files.sort(key=lambda f: f["modified"], reverse=True)
        return files[:60]

    # -- commands -----------------------------------------------------------

    def handle_command(self, cmd):
        ctype, payload = cmd.get("type"), cmd.get("payload") or {}
        try:
            if ctype == "unlock":
                busy = self.busy_portals()
                cleared, skipped = [], []
                for portal in PORTALS:
                    p = os.path.join(self.cfg["dirs"][portal], "run.lock")
                    if portal in busy:
                        skipped.append(portal)
                    elif os.path.exists(p):
                        os.remove(p)
                        cleared.append(portal)
                result, ok = {"cleared": cleared, "skipped_running": skipped}, True
            elif ctype == "read_log":
                portal, filename = payload.get("portal"), payload.get("filename", "")
                if portal not in PORTALS or not LOG_FILE_RE.match(filename):
                    raise ValueError("invalid log file request")
                path = os.path.join(self.cfg["dirs"][portal], "logs", filename)
                with open(path, "rb") as f:
                    f.seek(0, os.SEEK_END)
                    size = f.tell()
                    f.seek(max(0, size - 1_500_000))
                    content = f.read().decode("utf-8", "replace")
                result, ok = {"content": content}, True
            else:
                raise ValueError(f"unknown command {ctype!r}")
        except Exception as e:
            result, ok = {"error": str(e)}, False
        try:
            self.api.post("/api/agent/command-result", {"id": cmd.get("id"), "ok": ok, "result": result})
        except Exception as e:
            log.warning("Could not send command result: %s", e)

    # -- main loop --------------------------------------------------------

    def start_job(self, job):
        portal = job.get("portal")
        try:
            if portal not in PORTALS:
                raise ValueError(f"unknown portal {portal!r}")
            if portal in self.busy_portals():
                raise ValueError(f"{portal} is already running on this laptop")
            runner = JobRunner(job, self.cfg, self.outbox)
        except ValueError as e:
            log.error("Refusing job %s: %s", job.get("id"), e)
            if portal in PORTALS:
                self.outbox.log(portal, "ERROR", f"❌ Local agent refused the request: {e}")
            self.outbox.complete({"job_id": int(job["id"]), "status": "FAILED", "exit_code": None, "duration_sec": 0})
            return
        self.runners[runner.job_id] = runner
        runner.start()

    def poll_once(self):
        body = {"hostname": socket.gethostname(), "version": VERSION, "running": self.active_job_ids()}
        if time.time() - self._last_full_report > 30:
            body.update(diagnostics=self.diagnostics(), locks=self.lock_status(), log_files=self.log_files())
            self._last_full_report = time.time()
        else:
            body["locks"] = self.lock_status()

        resp = self.api.post("/api/agent/poll", body)

        for job in resp.get("jobs", []):
            self.start_job(job)
        for jid in resp.get("cancel", []):
            r = self.runners.get(int(jid))
            if r and r.is_alive():
                r.cancel()
        for cmd in resp.get("commands", []):
            threading.Thread(target=self.handle_command, args=(cmd,), daemon=True).start()

        # forget finished runners whose result has been delivered
        pending = self.outbox.pending_job_ids()
        for jid in [j for j, r in self.runners.items() if not r.is_alive() and j not in pending]:
            del self.runners[jid]

    def run(self):
        self.outbox.start()
        log.info("Trade Automation Local Agent %s started on %s", VERSION, socket.gethostname())
        log.info("Server : %s", self.cfg["server_url"])
        log.info("Zepto  : %s", self.cfg["dirs"]["zepto"])
        log.info("Swiggy : %s", self.cfg["dirs"]["swiggy"])
        log.info("Python : %s (%s)", self.cfg["python"], self._python_version)
        backoff, was_offline = 0, False
        while not self.stopping:
            try:
                self.poll_once()
                if was_offline:
                    log.info("Reconnected to the website.")
                was_offline, backoff = False, 0
                delay = self.cfg["poll_active"] if self.busy_portals() else self.cfg["poll_idle"]
            except Exception as e:
                backoff = min(max(backoff * 2, 2), 60)
                if not was_offline or backoff >= 60:
                    log.warning("Cannot reach the website (%s). Retrying in %ss...", e, backoff)
                was_offline, delay = True, backoff
            end = time.time() + delay
            while not self.stopping and time.time() < end:
                time.sleep(0.25)

    def shutdown(self):
        self.stopping = True
        alive = [r for r in self.runners.values() if r.is_alive()]
        if alive:
            log.info("Stopping %d running job(s)...", len(alive))
            for r in alive:
                r.cancel()
            for r in alive:
                r.join(timeout=15)
        self.outbox.drain(timeout=10)


def single_instance_guard():
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", SINGLE_INSTANCE_PORT))
        s.listen(1)
    except OSError:
        sys.exit("Another copy of the Local Agent is already running on this laptop.")
    return s


def main():
    parser = argparse.ArgumentParser(description="Trade Automation Local Agent")
    parser.add_argument("--check", action="store_true", help="verify config and server connection, then exit")
    parser.add_argument("--config", default=CONFIG_FILE, help="path to agent_config.json")
    args = parser.parse_args()

    cfg = load_config(args.config)

    if args.check:
        agent = Agent(cfg)
        for c in agent.diagnostics():
            print(f"  [{c['status']}] {c['name']}: {c['detail']}")
        try:
            agent.api.post("/api/agent/poll", {
                "hostname": socket.gethostname(), "version": VERSION, "running": [], "check_only": True,
                "diagnostics": agent.diagnostics(), "locks": agent.lock_status(), "log_files": agent.log_files(),
            })
            print(f"  [PASS] Connected to {cfg['server_url']} - token accepted.")
        except Exception as e:
            print(f"  [FAIL] Server connection: {e}")
            sys.exit(1)
        return

    _guard = single_instance_guard()  # noqa: F841 - held open for the process lifetime
    agent = Agent(cfg)

    def on_signal(*_):
        agent.stopping = True

    signal.signal(signal.SIGINT, on_signal)
    if hasattr(signal, "SIGBREAK"):
        signal.signal(signal.SIGBREAK, on_signal)

    try:
        agent.run()
    finally:
        agent.shutdown()
        log.info("Agent stopped.")


if __name__ == "__main__":
    main()
