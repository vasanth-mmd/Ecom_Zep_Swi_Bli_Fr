import { NextRequest } from "next/server";
import { getAutomationManager, LogEntry } from "@/lib/automation-manager";
import { getPortalStates, isAgentMode, requireAutomationUser } from "@/lib/automation-agent";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SSE_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
  "X-Accel-Buffering": "no",
};

export async function GET(req: NextRequest) {
  const auth = await requireAutomationUser();
  if (auth.error) return auth.error;
  return isAgentMode() ? agentStream(req) : localStream();
}

// Local mode: logs live in this Node process's memory (npm run dev on the laptop).
function localStream() {
  const manager = getAutomationManager();
  let cleanup = () => {};

  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();

      const sendEvent = (event: string, data: any) => {
        try {
          const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
          controller.enqueue(encoder.encode(payload));
        } catch {}
      };

      // Initial status handshake
      sendEvent("init", {
        zepto_running: manager.portalState.zepto.running,
        swiggy_running: manager.portalState.swiggy.running,
      });

      // Replay existing log buffer
      const zHist = [...manager.logs.zepto];
      const sHist = [...manager.logs.swiggy];
      for (const item of zHist) sendEvent("log", item);
      for (const item of sHist) sendEvent("log", item);

      // Listeners
      const onLog = (entry: LogEntry) => sendEvent("log", entry);
      const onStatus = (statusData: any) => sendEvent("portal_status", statusData);
      const onClear = (clearData: any) => sendEvent("clear", clearData);

      manager.on("log", onLog);
      manager.on("portal_status", onStatus);
      manager.on("clear", onClear);

      // Keepalive heartbeat
      const pingInterval = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {
          cleanup();
        }
      }, 15000);

      cleanup = () => {
        clearInterval(pingInterval);
        manager.off("log", onLog);
        manager.off("portal_status", onStatus);
        manager.off("clear", onClear);
      };
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}

// Agent mode (Vercel): serverless functions can't share memory, so each
// stream polls the AutomationLog table and closes before the function time
// limit. EventSource reconnects automatically and sends Last-Event-ID, so the
// browser resumes exactly where it left off without duplicate lines.
function agentStream(req: NextRequest) {
  const STREAM_MS = 50_000;
  const POLL_MS = 1500;
  const REPLAY_LIMIT = 4000;
  const lastEventId = Number(req.headers.get("last-event-id") || 0) || 0;
  let closed = false;

  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      const send = (event: string, data: any, id?: number) => {
        if (closed) return;
        try {
          const idLine = id ? `id: ${id}\n` : "";
          controller.enqueue(encoder.encode(`${idLine}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const sendRows = (rows: { id: number; portal: string; time: string; level: string; text: string }[]) => {
        for (const r of rows) {
          if (r.level === "CLEAR") send("clear", { portal: r.portal }, r.id);
          else send("log", { portal: r.portal, time: r.time, level: r.level, text: r.text }, r.id);
        }
      };

      try {
        controller.enqueue(encoder.encode("retry: 1500\n\n"));
        let cursor = lastEventId;
        let states = await getPortalStates();

        if (!cursor) {
          // Fresh page load: replay the current console buffer.
          const recent = await prisma.automationLog.findMany({ orderBy: { id: "desc" }, take: REPLAY_LIMIT });
          recent.reverse();
          const maxId = recent.length ? recent[recent.length - 1].id : 0;
          send("init", { zepto_running: states.zepto.running, swiggy_running: states.swiggy.running }, maxId || undefined);
          sendRows(recent.filter((r) => r.level !== "CLEAR"));
          cursor = maxId;
        }

        const started = Date.now();
        let lastPing = Date.now();
        while (!closed && Date.now() - started < STREAM_MS) {
          await new Promise((r) => setTimeout(r, POLL_MS));
          if (closed) break;

          const [rows, next] = await Promise.all([
            prisma.automationLog.findMany({ where: { id: { gt: cursor } }, orderBy: { id: "asc" }, take: 1000 }),
            getPortalStates(),
          ]);
          if (rows.length) {
            sendRows(rows);
            cursor = rows[rows.length - 1].id;
          }
          for (const p of ["zepto", "swiggy"] as const) {
            if (next[p].status !== states[p].status || next[p].running !== states[p].running) {
              send("portal_status", { portal: p, ...next[p] });
            }
          }
          states = next;

          if (Date.now() - lastPing > 15_000) {
            controller.enqueue(encoder.encode(": ping\n\n"));
            lastPing = Date.now();
          }
        }
      } catch {
        // DB hiccup: close and let EventSource reconnect.
      }
      if (!closed) {
        closed = true;
        try {
          controller.close();
        } catch {}
      }
    },
    cancel() {
      closed = true;
    },
  });

  return new Response(stream, { headers: SSE_HEADERS });
}
