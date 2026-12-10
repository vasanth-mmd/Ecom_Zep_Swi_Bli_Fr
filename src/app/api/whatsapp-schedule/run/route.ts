import { NextResponse } from "next/server";
import { runDueSlots } from "@/lib/whatsapp-schedule-runner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/* Timer endpoint for automatic WhatsApp PDF sending on Vercel.
   Call every 5 minutes from cron-job.org (the Vercel Hobby plan only
   allows once-a-day cron jobs) with the header
     Authorization: Bearer <CRON_SECRET>
   When the site runs on the laptop, the built-in timer in
   instrumentation.ts does this instead. Safe to repeat. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "CRON_SECRET is not set on the server, so the timer can't be verified." }, { status: 503 });
  }
  if (req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await runDueSlots()) });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || String(e) }, { status: 500 });
  }
}
