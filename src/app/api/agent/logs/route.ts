import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { agentUnauthorized, isAgentRequest } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LEVELS = new Set(["INFO", "PRIMARY", "WARNING", "ERROR", "SUCCESS", "HEADER"]);

// Batched console lines from the laptop agent.
export async function POST(req: NextRequest) {
  if (!isAgentRequest(req)) return agentUnauthorized();
  try {
    const body = (await req.json().catch(() => ({}))) || {};
    const entries: any[] = Array.isArray(body.entries) ? body.entries.slice(0, 1000) : [];
    const data = entries
      .filter((e) => e && (e.portal === "zepto" || e.portal === "swiggy"))
      .map((e) => ({
        portal: e.portal as string,
        time: String(e.time || "").slice(0, 16),
        level: LEVELS.has(e.level) ? (e.level as string) : "INFO",
        text: String(e.text || "").slice(0, 4000),
      }));
    if (data.length) await prisma.automationLog.createMany({ data });
    return NextResponse.json({ ok: true, count: data.length });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "log upload failed" }, { status: 500 });
  }
}
