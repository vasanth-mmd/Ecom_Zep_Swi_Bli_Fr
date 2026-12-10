import { NextRequest, NextResponse } from "next/server";
import { agentUnauthorized, handleAgentPoll, isAgentRequest } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Heartbeat from the laptop agent. Returns jobs to start, jobs to cancel,
// and pending commands (unlock / read_log).
export async function POST(req: NextRequest) {
  if (!isAgentRequest(req)) return agentUnauthorized();
  try {
    const body = (await req.json().catch(() => ({}))) || {};
    return NextResponse.json(await handleAgentPoll(body));
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "poll failed" }, { status: 500 });
  }
}
