import { getWhatsAppConfig, NOT_CONFIGURED_MESSAGE, sendWhatsApp, WhatsAppError, type SendInput, type SendResult } from "./whatsapp-cloud";
import { getLinkedState, isLinkedSupported, sendLinked } from "./whatsapp-linked";
import { bridgeConnectedCached, refreshBridgeState, sendViaBridge } from "./whatsapp-bridge-client";

/* Picks how a report goes out, in order of preference:
   1. "bridge" — the standalone WhatsApp bridge service on this laptop
      (whatsapp-bridge.js), if it's up and linked. This is the setup the
      earlier dashboard used.
   2. "linked" — the WhatsApp linked by QR code inside this app.
   3. "cloud"  — the official WhatsApp Business Cloud API, if configured.

   The bridge check needs a (localhost) request, so callers that depend on
   the result call refreshBridgeState() first; activeProvider() then reads
   the cached answer. */

export type Provider = "bridge" | "linked" | "cloud";

export function activeProvider(): Provider | null {
  if (bridgeConnectedCached()) return "bridge";
  if (getLinkedState().status === "connected") return "linked";
  if (getWhatsAppConfig().configured) return "cloud";
  return null;
}

export function notSetUpMessage(): string {
  return isLinkedSupported()
    ? "WhatsApp isn't ready. Start the WhatsApp bridge on this laptop, or open WhatsApp Details and scan the QR code with your phone."
    : NOT_CONFIGURED_MESSAGE;
}

export async function sendReport(input: SendInput): Promise<SendResult & { provider: Provider }> {
  await refreshBridgeState();
  const provider = activeProvider();
  if (provider === "bridge") return { ...(await sendViaBridge(input)), provider };
  if (provider === "linked") return { ...(await sendLinked(input)), provider };
  if (provider === "cloud") return { ...(await sendWhatsApp(input)), provider };
  throw new WhatsAppError(notSetUpMessage());
}
