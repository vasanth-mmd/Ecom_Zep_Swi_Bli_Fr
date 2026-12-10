import { NextRequest, NextResponse } from "next/server";
import { getAutomationManager } from "@/lib/automation-manager";
import { isAgentMode, requireAutomationUser, requestStop } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireAutomationUser();
  if (auth.error) return auth.error;
  try {
    const data = (await req.json()) || {};
    const target = (data.target || "all").toLowerCase() as "zepto" | "swiggy" | "all";
    if (!["zepto", "swiggy", "all"].includes(target)) {
      return NextResponse.json({ success: false, message: "Invalid target." }, { status: 400 });
    }
    const stopped = isAgentMode() ? await requestStop(target) : getAutomationManager().stopPortal(target);

    return NextResponse.json({
      success: stopped,
      message: `Stop request dispatched for '${target}'.`,
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, message: err?.message }, { status: 500 });
  }
}
