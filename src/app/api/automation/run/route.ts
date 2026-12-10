import { NextRequest, NextResponse } from "next/server";
import { getAutomationManager } from "@/lib/automation-manager";
import { isAgentMode, requireAutomationUser, queueRun } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const auth = await requireAutomationUser();
  if (auth.error) return auth.error;
  try {
    const data = (await req.json()) || {};
    const target = (data.target || "both").toLowerCase(); // "both", "zepto", "swiggy"
    const mode = (data.mode || "parallel").toLowerCase(); // "parallel", "sequential"
    const force = Boolean(data.force ?? true);
    const allAccounts = Boolean(data.all_accounts ?? false);
    const account = String(data.account || "").trim();
    const clearLogs = Boolean(data.clear_logs ?? true);

    const args: string[] = [];
    if (force) args.push("--force");
    if (allAccounts) {
      args.push("--all");
    } else if (account) {
      if (!/^[\w@.+-]{1,100}$/.test(account)) {
        return NextResponse.json({ success: false, message: "Invalid account value." }, { status: 400 });
      }
      args.push("--account", account);
    }

    if (isAgentMode()) {
      const res = await queueRun({ target, mode, args, clearLogs, requestedBy: auth.email });
      return NextResponse.json(res.body, { status: res.status });
    }

    const manager = getAutomationManager();

    if (target === "zepto") {
      if (manager.isPortalRunning("zepto")) {
        return NextResponse.json(
          { success: false, message: "Zepto automation is already running!" },
          { status: 409 }
        );
      }
      if (clearLogs) manager.clearPortalLogs("zepto");

      // Run asynchronous task
      manager.runSingleTask("zepto", args, "Zepto Trade Automation").catch(() => {});
      return NextResponse.json({ success: true, message: "Zepto automation started." });
    }

    if (target === "swiggy") {
      if (manager.isPortalRunning("swiggy")) {
        return NextResponse.json(
          { success: false, message: "Swiggy automation is already running!" },
          { status: 409 }
        );
      }
      if (clearLogs) manager.clearPortalLogs("swiggy");

      // Run asynchronous task
      manager.runSingleTask("swiggy", args, "Swiggy Trade Automation").catch(() => {});
      return NextResponse.json({ success: true, message: "Swiggy automation started." });
    }

    if (target === "both") {
      if (manager.isAnyRunning()) {
        return NextResponse.json(
          { success: false, message: "An automation process is already actively running!" },
          { status: 409 }
        );
      }
      if (clearLogs) manager.clearPortalLogs("all");

      if (mode === "parallel") {
        // Parallel execution
        Promise.all([
          manager.runSingleTask("zepto", args, "Zepto Trade Automation"),
          manager.runSingleTask("swiggy", args, "Swiggy Trade Automation"),
        ]).catch(() => {});

        return NextResponse.json({
          success: true,
          message: "Simultaneous Master Sync started! Both Zepto and Swiggy are executing in parallel.",
        });
      } else {
        // Sequential execution (Zepto first, then Swiggy)
        (async () => {
          await manager.runSingleTask("zepto", args, "Zepto Trade Automation");
          if (!manager.portalState.zepto.cancel_requested) {
            await new Promise((r) => setTimeout(r, 1000));
            await manager.runSingleTask("swiggy", args, "Swiggy Trade Automation");
          }
        })().catch(() => {});

        return NextResponse.json({
          success: true,
          message: "Sequential Master Sync started (Zepto -> Swiggy automatically).",
        });
      }
    }

    return NextResponse.json({ success: false, message: "Invalid target specified." }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ success: false, message: err?.message || "Internal server error" }, { status: 500 });
  }
}
