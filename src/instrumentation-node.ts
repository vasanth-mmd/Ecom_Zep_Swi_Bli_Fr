/* Server start-up work, Node runtime only (called from instrumentation.ts).
   On the automation laptop it reconnects the WhatsApp linked by QR code and
   runs the built-in timer for automatic PDF sending. On Vercel neither can
   run: cron-job.org calls /api/whatsapp-schedule/run instead. */
export async function startNodeServices() {
  if (process.env.VERCEL || process.env.WHATSAPP_LINKED === "off") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  const g = globalThis as unknown as { __mmScheduleTimer?: ReturnType<typeof setInterval> };
  if (g.__mmScheduleTimer) return; // dev-mode reloads

  const { resumeLinkedIfSaved } = await import("./lib/whatsapp-linked");
  const { runDueSlots } = await import("./lib/whatsapp-schedule-runner");
  void resumeLinkedIfSaved();

  let busy = false;
  let lastError = "";
  g.__mmScheduleTimer = setInterval(async () => {
    if (busy) return; // a long send is still running
    busy = true;
    try {
      await runDueSlots();
      lastError = "";
    } catch (e: any) {
      const msg = e?.message || String(e);
      if (msg !== lastError) console.error("[WhatsApp auto-send timer]", msg);
      lastError = msg;
    } finally {
      busy = false;
    }
  }, 60_000);
}
