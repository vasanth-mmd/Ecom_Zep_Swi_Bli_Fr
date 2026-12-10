import { NextResponse } from "next/server";
import { getAutomationManager } from "@/lib/automation-manager";
import { isAgentMode, requireAutomationUser, getRemoteLogFiles } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAutomationUser();
  if (auth.error) return auth.error;
  if (isAgentMode()) return NextResponse.json({ files: await getRemoteLogFiles() });
  const manager = getAutomationManager();
  const files = manager.getSavedLogFiles();
  return NextResponse.json({ files });
}
