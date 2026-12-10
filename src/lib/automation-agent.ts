// Option C - Hosted dashboard + local agent.
//
// On Vercel there is no Python, no browser and no persistent memory, so the
// website cannot run main.py itself. Instead it queues jobs in Postgres and
// the small Python agent on the automation laptop (local-agent/agent.py)
// polls for them, runs the existing scripts locally, and reports logs and
// results back through /api/agent/*.
//
// When the Next.js server runs on the laptop itself (npm run dev), the old
// direct-spawn path in automation-manager.ts is still used.

import crypto from "crypto";
import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export type Portal = "zepto" | "swiggy";
export const PORTALS: Portal[] = ["zepto", "swiggy"];

const AGENT_ID = "default";
const AGENT_ONLINE_WINDOW_MS = 45_000;
// A QUEUED job the agent never picked up (laptop went offline right after
// the click) is dropped rather than surprising everyone hours later.
const QUEUED_EXPIRY_MS = 10 * 60_000;
// Jobs claimed this recently may not yet show in the agent's running list.
const CLAIM_GRACE_MS = 20_000;

export function isAgentMode(): boolean {
  const mode = (process.env.AUTOMATION_MODE || "").toLowerCase();
  if (mode === "agent") return true;
  if (mode === "local") return false;
  return Boolean(process.env.VERCEL);
}

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

/** Website users: must be signed in, and on AUTOMATION_ALLOWED_EMAILS if set. */
export async function requireAutomationUser(): Promise<
  { email: string; error?: undefined } | { email?: undefined; error: NextResponse }
> {
  const session = await getServerSession(authOptions);
  const email = session?.user?.email?.toLowerCase().trim();
  if (!email) {
    return { error: NextResponse.json({ success: false, message: "Not signed in" }, { status: 401 }) };
  }
  const allowed = (process.env.AUTOMATION_ALLOWED_EMAILS || "")
    .split(",")
    .map((e) => e.trim().replace(/^["']+|["']+$/g, "").trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length && !allowed.includes(email)) {
    return {
      error: NextResponse.json(
        { success: false, message: "Your account is not authorised to control the automation." },
        { status: 403 }
      ),
    };
  }
  return { email };
}

/** The laptop agent: Authorization: Bearer <AGENT_TOKEN>. */
export function isAgentRequest(req: Request): boolean {
  const expected = process.env.AGENT_TOKEN || "";
  if (expected.length < 16) return false;
  const header = req.headers.get("authorization") || "";
  const given = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const a = crypto.createHash("sha256").update(given).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function agentUnauthorized() {
  return NextResponse.json({ error: "Invalid agent token" }, { status: 401 });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtTs(d: Date | null | undefined): string | null {
  return d ? d.toISOString().replace("T", " ").slice(0, 19) : null;
}

function nowTime(): string {
  return new Date().toLocaleTimeString("en-GB", { hour12: false, timeZone: "Asia/Kolkata" });
}

function parseJson<T>(s: string | null | undefined, fallback: T): T {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function getAgentInfo() {
  const hb = await prisma.agentHeartbeat.findUnique({ where: { id: AGENT_ID } });
  if (!hb) return { online: false, last_seen: null as string | null, hostname: null as string | null, hb: null };
  return {
    online: Date.now() - hb.lastSeen.getTime() < AGENT_ONLINE_WINDOW_MS,
    last_seen: hb.lastSeen.toISOString(),
    hostname: hb.hostname,
    hb,
  };
}

export async function appendLog(portal: Portal, level: string, text: string) {
  await prisma.automationLog.create({ data: { portal, level, text, time: nowTime() } });
}

/** Deletes a portal's logs and leaves a CLEAR marker so open consoles reset too. */
export async function clearLogs(target: Portal | "all") {
  const portals = target === "all" ? PORTALS : [target];
  for (const p of portals) {
    const marker = await prisma.automationLog.create({
      data: { portal: p, level: "CLEAR", text: "", time: nowTime() },
    });
    await prisma.automationLog.deleteMany({ where: { portal: p, id: { lt: marker.id } } });
  }
}

// ---------------------------------------------------------------------------
// Website-facing operations (used by /api/automation/* in agent mode)
// ---------------------------------------------------------------------------

function portalStateFromJob(job: Awaited<ReturnType<typeof prisma.automationJob.findFirst>>) {
  if (!job) return { running: false, status: "IDLE", started_at: null as string | null, duration_sec: 0 };
  const active = job.status === "QUEUED" || job.status === "RUNNING";
  const duration =
    job.status === "RUNNING" && job.startedAt
      ? Math.round((Date.now() - job.startedAt.getTime()) / 100) / 10
      : job.durationSec ?? 0;
  return {
    running: active,
    status: job.status,
    started_at: fmtTs(job.startedAt ?? job.createdAt),
    duration_sec: duration,
  };
}

export async function getPortalStates() {
  const [z, s] = await Promise.all(
    PORTALS.map((p) => prisma.automationJob.findFirst({ where: { portal: p }, orderBy: { id: "desc" } }))
  );
  return { zepto: portalStateFromJob(z), swiggy: portalStateFromJob(s) };
}

export async function getRemoteStatus() {
  const [states, agent, jobs] = await Promise.all([
    getPortalStates(),
    getAgentInfo(),
    prisma.automationJob.findMany({
      where: { status: { in: ["SUCCESS", "FAILED", "CANCELLED"] } },
      orderBy: { id: "desc" },
      take: 20,
    }),
  ]);

  const history = jobs.map((j) => ({
    id: j.id,
    portal: j.portal,
    status: j.status,
    started_at: fmtTs(j.startedAt ?? j.createdAt),
    duration_sec: j.durationSec ?? 0,
    exit_code: j.exitCode ?? undefined,
  }));
  const locks = parseJson(agent.hb?.locks, { zepto_locked: false, swiggy_locked: false });

  return {
    is_running: states.zepto.running || states.swiggy.running,
    zepto: states.zepto,
    swiggy: states.swiggy,
    locks,
    last_runs: {
      zepto: history.find((h) => h.portal === "zepto") || null,
      swiggy: history.find((h) => h.portal === "swiggy") || null,
    },
    history,
    paths: { python: "(on agent laptop)", zepto: "(on agent laptop)", swiggy: "(on agent laptop)" },
    agent: { mode: "agent", online: agent.online, last_seen: agent.last_seen, hostname: agent.hostname },
  };
}

export async function queueRun(opts: {
  target: string;
  mode: string;
  args: string[];
  clearLogs: boolean;
  requestedBy: string;
}): Promise<{ status: number; body: { success: boolean; message: string } }> {
  const agent = await getAgentInfo();
  if (!agent.online) {
    return {
      status: 503,
      body: {
        success: false,
        message:
          "The automation laptop is offline. Make sure the laptop is on, connected to the internet, and the Local Agent is running.",
      },
    };
  }

  const portals: Portal[] =
    opts.target === "zepto" ? ["zepto"] : opts.target === "swiggy" ? ["swiggy"] : opts.target === "both" ? PORTALS : [];
  if (!portals.length) return { status: 400, body: { success: false, message: "Invalid target specified." } };

  const busy = await prisma.automationJob.findFirst({
    where: { portal: { in: portals }, status: { in: ["QUEUED", "RUNNING"] } },
  });
  if (busy) {
    const msg =
      opts.target === "both"
        ? "An automation process is already actively running!"
        : `${opts.target === "zepto" ? "Zepto" : "Swiggy"} automation is already running!`;
    return { status: 409, body: { success: false, message: msg } };
  }

  if (opts.clearLogs) await clearLogs(portals.length === 2 ? "all" : portals[0]);

  const args = JSON.stringify(opts.args);
  const label = (p: Portal) => (p === "zepto" ? "Zepto Trade Automation" : "Swiggy Trade Automation");
  let prevId: number | null = null;
  for (const p of portals) {
    const job: { id: number } = await prisma.automationJob.create({
      data: {
        portal: p,
        args,
        label: label(p),
        status: "QUEUED",
        requestedBy: opts.requestedBy,
        afterJobId: opts.target === "both" && opts.mode === "sequential" ? prevId : null,
      },
    });
    prevId = job.id;
    await appendLog(p, "HEADER", `⏳ ${label(p)} requested by ${opts.requestedBy} - sent to agent on ${agent.hostname}...`);
  }

  const host = agent.hostname ? ` on ${agent.hostname}` : "";
  const message =
    opts.target === "both"
      ? opts.mode === "sequential"
        ? `Sequential Master Sync queued${host} (Zepto -> Swiggy automatically).`
        : `Simultaneous Master Sync queued${host}! Both Zepto and Swiggy will execute in parallel.`
      : `${opts.target === "zepto" ? "Zepto" : "Swiggy"} automation sent to the local agent${host}.`;
  return { status: 200, body: { success: true, message } };
}

export async function requestStop(target: Portal | "all") {
  const portals = target === "all" ? PORTALS : [target];
  const now = new Date();
  const queued = await prisma.automationJob.updateMany({
    where: { portal: { in: portals }, status: "QUEUED" },
    data: { status: "CANCELLED", finishedAt: now, durationSec: 0 },
  });

  const agent = await getAgentInfo();
  if (agent.online) {
    // The agent picks this up on its next poll and kills the process.
    const running = await prisma.automationJob.updateMany({
      where: { portal: { in: portals }, status: "RUNNING" },
      data: { cancelRequested: true },
    });
    return queued.count + running.count > 0;
  }

  // Agent offline: nobody can act on a cancel flag, so close the job here.
  // If the agent comes back still running it, handleAgentPoll tells it to kill it.
  const running = await prisma.automationJob.findMany({ where: { portal: { in: portals }, status: "RUNNING" } });
  for (const job of running) {
    await prisma.automationJob.update({
      where: { id: job.id },
      data: {
        status: "CANCELLED",
        cancelRequested: true,
        finishedAt: now,
        durationSec: job.startedAt ? Math.round((now.getTime() - job.startedAt.getTime()) / 100) / 10 : 0,
      },
    });
    await appendLog(
      job.portal as Portal,
      "WARNING",
      `⏹ ${job.label} marked as cancelled - the local agent is offline, so it was closed on the website.`
    );
  }
  return queued.count + running.length > 0;
}

/** Queues a command for the agent and waits (briefly) for its answer. */
export async function sendAgentCommand(type: string, payload: object, timeoutMs = 20_000) {
  const cmd = await prisma.agentCommand.create({ data: { type, payload: JSON.stringify(payload) } });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    const cur = await prisma.agentCommand.findUnique({ where: { id: cmd.id } });
    if (cur && (cur.status === "DONE" || cur.status === "ERROR")) {
      return { ok: cur.status === "DONE", result: parseJson<any>(cur.result, {}) };
    }
  }
  return { ok: false, result: { error: "The local agent did not respond in time." } };
}

export async function getRemoteDiagnostics() {
  const agent = await getAgentInfo();
  const ago = agent.last_seen ? Math.round((Date.now() - new Date(agent.last_seen).getTime()) / 1000) : null;
  const checks = [
    {
      name: "Local Agent Connection",
      detail: agent.hb
        ? `${agent.hostname} - last seen ${ago}s ago${agent.online ? "" : " (OFFLINE)"}`
        : "No agent has ever connected. Start local-agent/Start_Agent.bat on the automation laptop.",
      status: agent.online ? "PASS" : "FAIL",
    },
    ...parseJson<any[]>(agent.hb?.diagnostics, []),
  ];
  return checks;
}

export async function getRemoteLogFiles() {
  const agent = await getAgentInfo();
  return parseJson<any[]>(agent.hb?.logFiles, []);
}

// ---------------------------------------------------------------------------
// Agent-facing operations (used by /api/agent/*)
// ---------------------------------------------------------------------------

export interface AgentPollBody {
  hostname?: string;
  version?: string;
  running?: number[];
  diagnostics?: unknown[];
  locks?: unknown;
  log_files?: unknown[];
  check_only?: boolean; // agent.py --check: heartbeat only, never claims or reconciles jobs
}

export async function handleAgentPoll(body: AgentPollBody) {
  const now = new Date();
  const runningIds = new Set((body.running || []).map(Number));

  await prisma.agentHeartbeat.upsert({
    where: { id: AGENT_ID },
    create: {
      id: AGENT_ID,
      hostname: String(body.hostname || "unknown"),
      version: String(body.version || ""),
      lastSeen: now,
      diagnostics: JSON.stringify(body.diagnostics || []),
      locks: JSON.stringify(body.locks || {}),
      logFiles: JSON.stringify(body.log_files || []),
    },
    update: {
      hostname: String(body.hostname || "unknown"),
      version: String(body.version || ""),
      lastSeen: now,
      ...(body.diagnostics ? { diagnostics: JSON.stringify(body.diagnostics) } : {}),
      ...(body.locks ? { locks: JSON.stringify(body.locks) } : {}),
      ...(body.log_files ? { logFiles: JSON.stringify(body.log_files) } : {}),
    },
  });
  if (body.check_only) return { jobs: [], cancel: [], commands: [] };

  // 1. Reconcile: RUNNING jobs the agent no longer knows about (agent restarted,
  //    laptop rebooted, poll response lost) are marked FAILED so the UI unblocks.
  const running = await prisma.automationJob.findMany({ where: { status: "RUNNING" } });
  for (const job of running) {
    const claimedAgo = now.getTime() - (job.startedAt?.getTime() ?? 0);
    if (!runningIds.has(job.id) && claimedAgo > CLAIM_GRACE_MS) {
      await prisma.automationJob.update({
        where: { id: job.id },
        data: {
          status: job.cancelRequested ? "CANCELLED" : "FAILED",
          finishedAt: now,
          durationSec: Math.round(claimedAgo / 100) / 10,
        },
      });
      await appendLog(job.portal as Portal, "ERROR", `❌ ${job.label} lost contact with the local agent (agent restarted?).`);
    }
  }

  // 2. Expire stale queue entries and resolve sequential dependencies.
  await prisma.automationJob.updateMany({
    where: { status: "QUEUED", createdAt: { lt: new Date(now.getTime() - QUEUED_EXPIRY_MS) } },
    data: { status: "CANCELLED", finishedAt: now, durationSec: 0 },
  });

  const queued = await prisma.automationJob.findMany({ where: { status: "QUEUED" }, orderBy: { id: "asc" } });
  const stillRunning = await prisma.automationJob.findMany({ where: { status: "RUNNING" }, select: { portal: true } });
  const busyPortals = new Set(stillRunning.map((j) => j.portal));
  const toStart: { id: number; portal: string; args: string[]; label: string }[] = [];

  for (const job of queued) {
    if (busyPortals.has(job.portal)) continue;
    if (job.afterJobId) {
      const dep = await prisma.automationJob.findUnique({ where: { id: job.afterJobId } });
      if (dep && (dep.status === "QUEUED" || dep.status === "RUNNING")) continue;
      if (!dep || dep.status === "CANCELLED") {
        await prisma.automationJob.update({
          where: { id: job.id },
          data: { status: "CANCELLED", finishedAt: now, durationSec: 0 },
        });
        await appendLog(job.portal as Portal, "WARNING", `⏹ ${job.label} skipped because the previous run was cancelled.`);
        continue;
      }
    }
    // Atomic claim: only one poll can move a job from QUEUED to RUNNING.
    const claimed = await prisma.automationJob.updateMany({
      where: { id: job.id, status: "QUEUED" },
      data: { status: "RUNNING", startedAt: now },
    });
    if (claimed.count === 1) {
      busyPortals.add(job.portal);
      toStart.push({ id: job.id, portal: job.portal, args: parseJson<string[]>(job.args, []), label: job.label });
    }
  }

  // 3. Cancel requests for jobs that are running on the agent, plus any job the
  //    agent is still running that the website already closed (Stop pressed
  //    while the agent was offline).
  const cancels = await prisma.automationJob.findMany({
    where: {
      OR: [
        { status: "RUNNING", cancelRequested: true },
        { id: { in: Array.from(runningIds) }, status: { in: ["CANCELLED", "FAILED"] } },
      ],
    },
    select: { id: true },
  });

  // 4. Pending commands (unlock, read_log). Old ones are abandoned.
  await prisma.agentCommand.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 10 * 60_000) } } });
  const commands = await prisma.agentCommand.findMany({ where: { status: "PENDING" }, orderBy: { id: "asc" } });
  if (commands.length) {
    await prisma.agentCommand.updateMany({
      where: { id: { in: commands.map((c) => c.id) } },
      data: { status: "SENT" },
    });
  }

  return {
    jobs: toStart,
    cancel: cancels.map((c) => c.id),
    commands: commands.map((c) => ({ id: c.id, type: c.type, payload: parseJson(c.payload, {}) })),
  };
}

export async function handleAgentComplete(body: {
  job_id: number;
  status: string;
  exit_code?: number | null;
  duration_sec?: number;
}) {
  const status = ["SUCCESS", "FAILED", "CANCELLED"].includes(body.status) ? body.status : "FAILED";
  await prisma.automationJob.updateMany({
    where: { id: Number(body.job_id), status: "RUNNING" },
    data: {
      status,
      exitCode: typeof body.exit_code === "number" ? body.exit_code : null,
      durationSec: Number(body.duration_sec) || 0,
      finishedAt: new Date(),
    },
  });
  // Keep the log table bounded: drop lines older than 7 days.
  await prisma.automationLog.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 7 * 86_400_000) } } });
}
