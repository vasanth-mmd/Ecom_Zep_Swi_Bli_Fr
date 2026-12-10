import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { activeProvider } from "@/lib/whatsapp-sender";
import { refreshBridgeState } from "@/lib/whatsapp-bridge-client";
import { isLinkedSupported } from "@/lib/whatsapp-linked";
import { readSettings, ScheduleSlot, updateSettings, WhatsAppSettings } from "@/lib/whatsapp-settings";
import { isValidTime, istNow, runSlot, SkipRun } from "@/lib/whatsapp-schedule-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The timer counts as connected if it checked in within this window. */
const TIMER_FRESH_MS = 15 * 60_000;

async function view(s: WhatsAppSettings) {
  await refreshBridgeState(); // count the bridge, if running, as ready
  return {
    available: true,
    configured: activeProvider() !== null,
    // On the laptop the site checks every minute itself (instrumentation.ts)
    builtInTimer: isLinkedSupported(),
    cronSecretSet: Boolean(process.env.CRON_SECRET),
    timerConnected: Boolean(s.lastTickAt && Date.now() - Date.parse(s.lastTickAt) < TIMER_FRESH_MS),
    lastTickAt: s.lastTickAt,
    contactsSaved: s.contacts !== null,
    enabled: s.schedule.enabled,
    slots: s.schedule.slots,
    recipientIds: s.schedule.recipientIds,
    runs: s.runs,
    currentIST: istNow().label,
  };
}

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  try {
    return NextResponse.json(await view(await readSettings()), { headers: { "Cache-Control": "no-store" } });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

/* action "save": { enabled?, slots?: [{ id, time?, enabled? }], recipientIds? }
   action "run":  { slotId, dryRun? }  — Send now / Test without sending */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ success: false, error: "Please sign in again." }, { status: 401 });

  try {
    const body = await req.json();

    if (body.action === "save") {
      const slotChanges: { id: string; time?: string; enabled?: boolean; name?: string; reportType?: ScheduleSlot["reportType"]; category?: string }[] = Array.isArray(body.slots) ? body.slots : [];
      for (const c of slotChanges) {
        if (c.time !== undefined && !isValidTime(c.time)) {
          return NextResponse.json({ success: false, error: `"${c.time}" isn't a valid time. Use HH:MM.` }, { status: 400 });
        }
      }
      const saved = await updateSettings((s) => {
        if (typeof body.enabled === "boolean") s.schedule.enabled = body.enabled;
        for (const c of slotChanges) {
          const slot = s.schedule.slots.find((x) => x.id === c.id);
          if (!slot) continue;
          if (c.time !== undefined) slot.time = c.time;
          if (typeof c.enabled === "boolean") slot.enabled = c.enabled;
          if (c.name !== undefined) slot.name = c.name;
          if (c.reportType !== undefined) slot.reportType = c.reportType;
          if (c.category !== undefined) slot.category = c.category;
        }
        if (Array.isArray(body.recipientIds)) {
          const known = new Set((s.contacts || []).map((c) => c.id));
          s.schedule.recipientIds = body.recipientIds.filter((id: unknown) => typeof id === "string" && known.has(id));
        }
      });
      return NextResponse.json({ success: true, ...(await view(saved)) });
    }

    if (body.action === "run") {
      try {
        const run = await runSlot(String(body.slotId), { trigger: "manual", dryRun: Boolean(body.dryRun) });
        return NextResponse.json({ success: true, dryRun: Boolean(body.dryRun), run, ...(await view(await readSettings())) });
      } catch (e: any) {
        if (e instanceof SkipRun) return NextResponse.json({ success: false, error: e.message }, { status: 409 });
        throw e;
      }
    }

    return NextResponse.json({ success: false, error: "Unknown action" }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}
