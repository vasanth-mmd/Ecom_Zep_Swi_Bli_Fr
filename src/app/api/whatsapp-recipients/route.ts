import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { readSettings, updateSettings } from "@/lib/whatsapp-settings";
import type { WhatsAppContact } from "@/lib/whatsapp-formatter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/* The WhatsApp member list, saved in the database so every browser and the
   automatic-send timer see the same people. contacts is null until the list
   has been saved once. */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  try {
    const s = await readSettings();
    return NextResponse.json({ contacts: s.contacts }, { headers: { "Cache-Control": "no-store" } });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session) return NextResponse.json({ success: false, error: "Please sign in again." }, { status: 401 });
  try {
    const body = await req.json();
    if (!Array.isArray(body.contacts)) {
      return NextResponse.json({ success: false, error: "contacts must be a list" }, { status: 400 });
    }
    const contacts: WhatsAppContact[] = body.contacts.filter(
      (c: any) => c && typeof c.id === "string" && typeof c.name === "string" && typeof c.phone === "string"
    );
    const saved = await updateSettings((s) => {
      s.contacts = contacts;
      // Someone removed from the list also stops receiving automatic sends.
      const ids = new Set(contacts.map((c) => c.id));
      s.schedule.recipientIds = s.schedule.recipientIds.filter((id) => ids.has(id));
    });
    return NextResponse.json({ success: true, count: contacts.length, contacts: saved.contacts });
  } catch (e: any) {
    return NextResponse.json({ success: false, error: e.message }, { status: 500 });
  }
}
