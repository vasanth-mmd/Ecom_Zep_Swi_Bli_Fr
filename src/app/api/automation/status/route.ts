import { NextResponse } from "next/server";
import { getAutomationManager } from "@/lib/automation-manager";
import { isAgentMode, requireAutomationUser, getRemoteStatus } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await requireAutomationUser();
  if (auth.error) return auth.error;
  if (isAgentMode()) return NextResponse.json(await getRemoteStatus());
  const manager = getAutomationManager();
  const zState = manager.portalState.zepto;
  const sState = manager.portalState.swiggy;
  const locks = manager.getLockStatus();
  const history = manager.loadHistory().slice(0, 20);

  const lastRuns = {
    zepto: history.find((h) => h.portal === "zepto" || h.portal === "both") || null,
    swiggy: history.find((h) => h.portal === "swiggy" || h.portal === "both") || null,
  };

  return NextResponse.json({
    is_running: manager.isAnyRunning(),
    zepto: {
      running: zState.running,
      status: zState.status,
      started_at: zState.started_at,
      duration_sec: zState.duration_sec,
    },
    swiggy: {
      running: sState.running,
      status: sState.status,
      started_at: sState.started_at,
      duration_sec: sState.duration_sec,
    },
    locks,
    last_runs: lastRuns,
    history,
    paths: {
      python: manager.getPythonPath(),
      zepto: manager.getZeptoDir(),
      swiggy: manager.getSwiggyDir(),
    },
    agent: { mode: "local", online: true, last_seen: null, hostname: null },
  });
}
