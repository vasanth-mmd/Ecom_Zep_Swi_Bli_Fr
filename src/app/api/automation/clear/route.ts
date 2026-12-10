import { NextRequest, NextResponse } from "next/server";
import { getAutomationManager } from "@/lib/automation-manager";
import { isAgentMode, requireAutomationUser, clearLogs } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireAutomationUser();
  if (auth.error) return auth.error;
  try {
    const data = (await req.json()) || {};
    const portal = (data.portal || "all").toLowerCase() as "zepto" | "swiggy" | "all";
    if (!["zepto", "swiggy", "all"].includes(portal)) {
      return NextResponse.json({ success: false, message: "Invalid portal." }, { status: 400 });
    }
    if (isAgentMode()) {
      await clearLogs(portal);
    } else {
      getAutomationManager().clearPortalLogs(portal);
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, message: err?.message }, { status: 500 });
  }
}
