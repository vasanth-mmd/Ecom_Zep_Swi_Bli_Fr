import { NextResponse } from "next/server";
import { getAutomationManager } from "@/lib/automation-manager";
import { isAgentMode, requireAutomationUser, getRemoteDiagnostics } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAutomationUser();
  if (auth.error) return auth.error;
  if (isAgentMode()) return NextResponse.json({ checks: await getRemoteDiagnostics() });
  const manager = getAutomationManager();
  const checks = manager.getDiagnostics();
  return NextResponse.json({ checks });
}
