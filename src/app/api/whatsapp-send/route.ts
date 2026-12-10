import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { toWaNumber, WhatsAppError } from "@/lib/whatsapp-cloud";
import { activeProvider, notSetUpMessage, sendReport } from "@/lib/whatsapp-sender";
import { refreshBridgeState } from "@/lib/whatsapp-bridge-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* Sends one report to one person, through the WhatsApp linked by QR code
   on this server, or the WhatsApp Cloud API (see whatsapp-sender.ts).
   success is true only when WhatsApp accepted the message — nothing is
   reported as sent otherwise. */
export async function POST(req: Request) {
  // This route spends money and speaks for the company: signed-in users only.
  const session = await getServerSession(authOptions);
  if (!session) {
    return NextResponse.json({ success: false, error: "Please sign in again." }, { status: 401 });
  }

  try {
    const body = await req.json();
    const { phone, message, contactName, imageBase64, pdfBase64, fileName, caption, reportLabel } = body;

    if (!phone) {
      return NextResponse.json({ success: false, error: "Phone number is required" }, { status: 400 });
    }

    await refreshBridgeState(); // so the bridge, if running, counts as ready
    if (!activeProvider()) {
      return NextResponse.json(
        { success: false, configured: false, error: `Nothing was sent. ${notSetUpMessage()}` },
        { status: 503 }
      );
    }

    const safeFileName = String(fileName || `MilkyMist_Report_${Date.now()}.pdf`).replace(/[^a-zA-Z0-9._-]/g, "_");
    const pdf = pdfBase64
      ? { bytes: Buffer.from(String(pdfBase64).replace(/^data:application\/pdf;base64,/, ""), "base64"), filename: safeFileName }
      : undefined;
    const image =
      !pdf && imageBase64
        ? {
            bytes: Buffer.from(String(imageBase64).replace(/^data:image\/[a-zA-Z]+;base64,/, ""), "base64"),
            filename: `Poster_${toWaNumber(phone)}_${Date.now()}.png`,
          }
        : undefined;

    const result = await sendReport({
      to: phone,
      recipientName: contactName || "Team",
      reportLabel: reportLabel || "Milky Mist report",
      text: message,
      caption,
      pdf,
      image,
    });

    return NextResponse.json({
      success: true,
      configured: true,
      messageId: result.messageId,
      via: result.via,
      provider: result.provider,
      recipient: { name: contactName || "Team Member", phone: toWaNumber(phone) },
      fileName: pdf ? safeFileName : null,
      // "accepted" = WhatsApp took the message; delivery/read receipts need a webhook.
      status: "accepted",
      sentAt: new Date().toISOString(),
    });
  } catch (e: any) {
    const status = e instanceof WhatsAppError ? 502 : 500;
    return NextResponse.json({ success: false, configured: true, error: e.message, code: e.code }, { status });
  }
}
