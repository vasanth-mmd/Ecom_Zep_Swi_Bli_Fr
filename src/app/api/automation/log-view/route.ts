import { NextRequest, NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { getAutomationManager } from "@/lib/automation-manager";
import { isAgentMode, requireAutomationUser, sendAgentCommand } from "@/lib/automation-agent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAutomationUser();
  if (auth.error) return auth.error;
  const filePath = req.nextUrl.searchParams.get("path") || "";

  if (isAgentMode()) {
    // In agent mode "path" is "<portal>/<filename>" as reported by the agent.
    const [portal, filename] = filePath.split("/");
    if (!["zepto", "swiggy"].includes(portal) || !/^[\w.-]+\.log$/.test(filename || "")) {
      return NextResponse.json({ error: "Unauthorized path access" }, { status: 403 });
    }
    const res = await sendAgentCommand("read_log", { portal, filename }, 25_000);
    if (!res.ok) return NextResponse.json({ error: res.result?.error || "Could not read log" }, { status: 502 });
    return NextResponse.json({ filename, path: filePath, content: res.result.content || "" });
  }

  const manager = getAutomationManager();

  const zeptoDir = manager.getZeptoDir();
  const swiggyDir = manager.getSwiggyDir();

  const isSafe =
    (filePath.startsWith(zeptoDir) || filePath.startsWith(swiggyDir)) &&
    filePath.endsWith(".log");

  if (!isSafe) {
    return NextResponse.json({ error: "Unauthorized path access" }, { status: 403 });
  }

  if (!fs.existsSync(filePath)) {
    return NextResponse.json({ error: "Log file not found" }, { status: 404 });
  }

  try {
    const content = fs.readFileSync(filePath, "utf-8");
    return NextResponse.json({
      filename: path.basename(filePath),
      path: filePath,
      content,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
