import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { getSenderStatus } from "@/lib/whatsapp-cloud";
import { checkMediaUpload, getLinkedState, isLinkedSupported, startLinking, unlink } from "@/lib/whatsapp-linked";
import { activeProvider } from "@/lib/whatsapp-sender";
import { bridgeStateCached, refreshBridgeState } from "@/lib/whatsapp-bridge-client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* WhatsApp sending status for the pages.
   - linked: the WhatsApp account linked by scanning a QR code on this
     server (laptop only, see whatsapp-linked.ts)
   - cloud:  the official WhatsApp Business Cloud API, if configured
   The top-level fields describe whichever one sends right now. */
async function view() {
  await refreshBridgeState();
  const bridge = bridgeStateCached();
  const linked = getLinkedState();
  const cloud = await getSenderStatus();
  const provider = activeProvider();
  const active =
    provider === "bridge"
      ? { status: "connected", phoneNumber: bridge.phoneNumber, userName: bridge.userName, lastError: null }
      : provider === "linked"
      ? { status: "connected", phoneNumber: linked.phoneNumber, userName: linked.userName, lastError: null }
      : provider === "cloud"
      ? { status: cloud.status, phoneNumber: cloud.phoneNumber, userName: cloud.userName, lastError: cloud.lastError }
      : {
          status: linked.status === "qr" || linked.status === "starting" ? "linking" : "not_configured",
          phoneNumber: null,
          userName: null,
          lastError: linked.lastError || (isLinkedSupported() ? null : cloud.lastError),
        };
  return {
    ...active,
    configured: provider !== null,
    provider,
    templateName: cloud.templateName,
    linkedSupported: isLinkedSupported(),
    linked,
    bridge,
    cloud: { configured: cloud.configured, status: cloud.status, phoneNumber: cloud.phoneNumber, lastError: cloud.lastError },
  };
}

export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  return NextResponse.json(await view(), { headers: { "Cache-Control": "no-store" } });
}

/* action "link":        start linking — a QR code appears in linked.qrDataUrl
   action "unlink":      log this server out of WhatsApp and forget the login
   action "check-media": re-test whether PDFs/posters can be uploaded (linked.mediaBlocked) */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  try {
    const { action } = await req.json();
    if (action === "link") {
      await startLinking();
      // Give WhatsApp a moment to send the first QR code.
      for (let i = 0; i < 20 && getLinkedState().status === "starting"; i++) {
        await new Promise((r) => setTimeout(r, 250));
      }
    } else if (action === "relink") {
      // Clear any broken/stuck saved session, then start fresh so a brand-new
      // QR code is produced (used when the link is stuck "reconnecting…").
      await unlink();
      await startLinking();
      for (let i = 0; i < 40 && getLinkedState().status === "starting"; i++) {
        await new Promise((r) => setTimeout(r, 250));
      }
    } else if (action === "unlink") {
      await unlink();
    } else if (action === "check-media") {
      if (getLinkedState().status === "connected") await checkMediaUpload();
    } else {
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
    }
    return NextResponse.json(await view());
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || String(e) }, { status: 400 });
  }
}
