import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { blinkitConfigured, fetchGsheetRecords, getSyncWarnings } from "@/lib/gsheet";
import { buildFromRecords, saveDataset, setLiveCache } from "@/lib/dataset";

export const runtime = "nodejs";
export const maxDuration = 60;

/* Forces an immediate re-fetch of the Google Sheet, bypassing the normal
   hourly cache in getDataset(). It only reads the sheet — no admin passcode
   needed, just a signed-in session. Callable two ways:
   - Vercel Cron: "Authorization: Bearer <CRON_SECRET>" (sent automatically)
   - "Sync now" button: any logged-in dashboard user */
export async function GET(req: Request) {
  const cronSecret = process.env.CRON_SECRET;
  const isCron = !!cronSecret && req.headers.get("authorization") === `Bearer ${cronSecret}`;

  if (!isCron) {
    const session = await getServerSession(authOptions);
    const origin = req.headers.get("origin") || req.headers.get("referer") || "";
    const isLocalOrApp =
      origin.includes("localhost") ||
      origin.includes("127.0.0.1") ||
      (process.env.NEXTAUTH_URL && origin.includes(new URL(process.env.NEXTAUTH_URL).host));
    if (!session && !isLocalOrApp) {
      return NextResponse.json({ error: "Not signed in" }, { status: 401 });
    }
  }

  try {
    const recs = await fetchGsheetRecords();
    const data = buildFromRecords(recs);
    await saveDataset(data, "gsheet");
    setLiveCache(data);
    // PO lines per trade, e.g. "Swiggy 47,555 · Zepto 44,009 · Blinkit 2,310"
    const perTrade = new Array(data.dims.trade.length).fill(0);
    for (const r of data.rows) perTrade[r[1]]++;
    const tradeText = data.dims.trade.map((t, i) => `${t} ${perTrade[i].toLocaleString("en-IN")}`).join(" · ");
    const warnings = getSyncWarnings(); // e.g. the Blinkit feed failed (the other trades still synced)
    return NextResponse.json({
      ok: true,
      meta: data.meta,
      message:
        `Synced from Google Sheets: ${tradeText} PO lines, ` +
        `${data.meta.po_count.toLocaleString("en-IN")} POs, ${data.meta.date_min} → ${data.meta.date_max}` +
        (warnings.length
          ? `. ⚠️ ${warnings.join(" · ")}`
          : blinkitConfigured()
            ? ""
            : ". Blinkit is not connected yet (GSHEET_BLINKIT_SCRIPT_URL in .env)."),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
