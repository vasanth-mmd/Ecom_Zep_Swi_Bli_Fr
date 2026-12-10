import { toWaNumber, WhatsAppError, type SendInput, type SendResult } from "./whatsapp-cloud";

/* ============================================================
   WhatsApp "bridge" sender.

   The bridge is a small standalone service (whatsapp-bridge.js) that holds
   one logged-in WhatsApp connection and exposes /status and /send over
   localhost. This file is just an HTTP client for it — the site forwards a
   report to the bridge and the bridge sends it. The WhatsApp connection,
   its login and its network handling all live in the bridge process, not
   here, so this app keeps no WhatsApp credentials of its own for it.

   It's the same wiring the earlier dashboard used. The bridge must be
   running on this laptop (WA_BRIDGE_URL, default http://127.0.0.1:3005).
   ============================================================ */

const BRIDGE_URL = (process.env.WA_BRIDGE_URL || "http://127.0.0.1:3005").replace(/\/$/, "");

export type BridgeState = {
  reachable: boolean; // the bridge service answered
  connected: boolean; // the bridge has a linked WhatsApp
  phoneNumber: string | null;
  userName: string | null;
  lastError: string | null;
};

const EMPTY: BridgeState = { reachable: false, connected: false, phoneNumber: null, userName: null, lastError: null };

// A short cache so the status poll and a send don't each hit the bridge.
const FRESH_MS = 5000;
const STALE_MS = 30_000;
let cache = { at: 0, state: EMPTY };

export function bridgeUrl() {
  return BRIDGE_URL;
}

/** Asks the bridge for its status and updates the cache. Never throws. */
export async function refreshBridgeState(): Promise<BridgeState> {
  if (Date.now() - cache.at < FRESH_MS) return cache.state;
  try {
    const r = await fetch(`${BRIDGE_URL}/status`, { signal: AbortSignal.timeout(4000), cache: "no-store" });
    const j: any = await r.json().catch(() => ({}));
    const digits = String(j?.phoneNumber || "").replace(/[^0-9]/g, "");
    cache = {
      at: Date.now(),
      state: {
        reachable: true,
        connected: j?.status === "connected",
        phoneNumber: digits ? "+" + digits : null,
        userName: j?.userName || null,
        lastError: j?.lastError || null,
      },
    };
  } catch {
    cache = { at: Date.now(), state: EMPTY };
  }
  return cache.state;
}

/** Last known bridge state without a network call (empty if stale). */
export function bridgeStateCached(): BridgeState {
  if (Date.now() - cache.at > STALE_MS) return EMPTY;
  return cache.state;
}

export function bridgeConnectedCached(): boolean {
  return bridgeStateCached().connected;
}

/** True if the bridge is up and linked right now (does a fresh check). */
export async function isBridgePreferred(): Promise<boolean> {
  return (await refreshBridgeState()).connected;
}

/** Sends one report through the bridge. Throws WhatsAppError with the
    bridge's own reason if it refuses (e.g. an upload failure). */
export async function sendViaBridge(input: SendInput): Promise<SendResult> {
  const phone = toWaNumber(input.to);
  if (phone.length < 11) throw new WhatsAppError("Enter the phone number with its country code, e.g. +91 98765 43210.");

  const body: Record<string, unknown> = { phone, caption: input.caption || undefined };
  let via: SendResult["via"];
  if (input.pdf) {
    body.pdfBase64 = input.pdf.bytes.toString("base64");
    body.fileName = input.pdf.filename;
    via = "document";
  } else if (input.image) {
    body.imageBase64 = input.image.bytes.toString("base64");
    via = "image";
  } else {
    const message = [input.caption, input.text].filter(Boolean).join("\n\n");
    if (!message) throw new WhatsAppError("There is nothing to send.");
    body.message = message;
    via = "text";
  }

  let r: Response;
  try {
    r = await fetch(`${BRIDGE_URL}/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(120_000),
    });
  } catch (e: any) {
    throw new WhatsAppError(`Couldn't reach the WhatsApp bridge at ${BRIDGE_URL}. Is it running on this laptop? (${e?.message || e})`);
  }
  const j: any = await r.json().catch(() => ({}));
  if (!r.ok || !j?.success) throw new WhatsAppError(j?.error || "The WhatsApp bridge did not accept the message.");
  return { messageId: j.messageId || "sent", via };
}
