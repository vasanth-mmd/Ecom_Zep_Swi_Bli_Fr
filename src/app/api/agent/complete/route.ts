import { NextRequest, NextResponse } from "next/server";
import { agentUnauthorized, handleAgentComplete, isAgentRequest } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Final result of a job run on the laptop.
export async function POST(req: NextRequest) {
  if (!isAgentRequest(req)) return agentUnauthorized();
  try {
    const body = (await req.json().catch(() => ({}))) || {};
    if (!body.job_id) return NextResponse.json({ error: "job_id required" }, { status: 400 });
    await handleAgentComplete(body);
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "complete failed" }, { status: 500 });
  }
}
