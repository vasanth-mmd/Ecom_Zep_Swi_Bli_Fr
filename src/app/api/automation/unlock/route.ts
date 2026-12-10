import { NextResponse } from "next/server";
import { getAutomationManager } from "@/lib/automation-manager";
import { isAgentMode, requireAutomationUser, sendAgentCommand } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST() {
  const auth = await requireAutomationUser();
  if (auth.error) return auth.error;
  try {
    if (isAgentMode()) {
      const res = await sendAgentCommand("unlock", {}, 15_000);
      return NextResponse.json({
        success: res.ok,
        message: res.ok ? "All lock files cleared on the agent laptop." : res.result?.error || "Unlock failed.",
      });
    }
    const manager = getAutomationManager();
    manager.clearLocks();
    return NextResponse.json({ success: true, message: "All lock files cleared." });
  } catch (err: any) {
    return NextResponse.json({ success: false, message: err?.message }, { status: 500 });
  }
}
