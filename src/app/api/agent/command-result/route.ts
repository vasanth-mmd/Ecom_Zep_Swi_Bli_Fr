import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { agentUnauthorized, isAgentRequest } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Answer to an unlock / read_log command.
export async function POST(req: NextRequest) {
  if (!isAgentRequest(req)) return agentUnauthorized();
  try {
    const body = (await req.json().catch(() => ({}))) || {};
    await prisma.agentCommand.updateMany({
      where: { id: Number(body.id) },
      data: { status: body.ok ? "DONE" : "ERROR", result: JSON.stringify(body.result ?? {}) },
    });
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "command-result failed" }, { status: 500 });
  }
}
