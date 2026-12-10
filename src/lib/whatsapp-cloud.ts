/* ============================================================
   WhatsApp Business Cloud API (Meta) — the only path that actually
   delivers messages. Configure in .env:

     WHATSAPP_CLOUD_API_TOKEN   permanent System User access token
     WHATSAPP_PHONE_NUMBER_ID   "Phone number ID" from WhatsApp Manager
     WHATSAPP_TEMPLATE_NAME     approved template with a DOCUMENT header
                                and body "… {{1}} … {{2}} …"
                                ({{1}} = recipient name, {{2}} = report label)
     WHATSAPP_TEMPLATE_LANG     template language code (default "en")
     WHATSAPP_GRAPH_VERSION     optional, default "v25.0"

   WhatsApp only lets a business start a conversation with an approved
   template. A plain text / image / document message is accepted only
   within 24 hours of the recipient's last message to the business
   number — so PDFs go out through the template, everything else is
   best-effort and fails with a clear reason outside that window.
   ============================================================ */

export type WhatsAppConfig = {
  configured: boolean;
  token: string;
  phoneNumberId: string;
  templateName: string;
  templateLang: string;
  graphVersion: string;
};

export function getWhatsAppConfig(): WhatsAppConfig {
  const token = process.env.WHATSAPP_CLOUD_API_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN || "";
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || "";
  return {
    configured: Boolean(token && phoneNumberId),
    token,
    phoneNumberId,
    templateName: process.env.WHATSAPP_TEMPLATE_NAME || "",
    templateLang: process.env.WHATSAPP_TEMPLATE_LANG || "en",
    graphVersion: process.env.WHATSAPP_GRAPH_VERSION || "v25.0",
  };
}

export const NOT_CONFIGURED_MESSAGE =
  "WhatsApp sending isn't set up yet. Add WHATSAPP_CLOUD_API_TOKEN and WHATSAPP_PHONE_NUMBER_ID to the server's environment.";

export class WhatsAppError extends Error {
  code?: number | string;
  constructor(message: string, code?: number | string) {
    super(message);
    this.code = code;
  }
}

/** Indian 10-digit numbers get the 91 prefix; everything else is digits only. */
export function toWaNumber(phone: string): string {
  const digits = String(phone || "").replace(/[^0-9]/g, "");
  return digits.length === 10 ? "91" + digits : digits;
}

/** Template parameters may not contain newlines, tabs or runs of spaces. */
function templateText(s: string, max = 200): string {
  return String(s || "").replace(/\s+/g, " ").trim().slice(0, max) || "-";
}

// Plain-language versions of the Meta error codes people actually hit.
const FRIENDLY_ERRORS: Record<number, string> = {
  190: "The WhatsApp access token is invalid or has expired. Create a new permanent token in Meta Business Settings.",
  131030: "This number isn't on the allowed test list. While using Meta's test number, add the recipient under 'To' in WhatsApp Manager › API Setup.",
  131047: "This person hasn't messaged your WhatsApp business number in the last 24 hours, so only the approved template (PDF send) can reach them.",
  131026: "WhatsApp couldn't deliver to this number. Check that it is a WhatsApp number and includes the country code.",
  132000: "The template's variables don't match. The body must have exactly two variables: {{1}} (recipient name) and {{2}} (report).",
  132001: "The template wasn't found. Check WHATSAPP_TEMPLATE_NAME and WHATSAPP_TEMPLATE_LANG match an approved template.",
  132012: "The template's header doesn't match. It needs a DOCUMENT header.",
  131056: "Too many messages to this number in a short time. Wait a minute and try again.",
};

async function graph(cfg: WhatsAppConfig, path: string, init: RequestInit): Promise<any> {
  const res = await fetch(`https://graph.facebook.com/${cfg.graphVersion}/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${cfg.token}`, ...(init.headers || {}) },
    signal: AbortSignal.timeout(30_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.error) {
    const err = json?.error || {};
    const code = Number(err.code) || undefined;
    const detail = err.error_data?.details || err.message || `HTTP ${res.status}`;
    throw new WhatsAppError((code && FRIENDLY_ERRORS[code]) || detail, code);
  }
  return json;
}

/** Uploads bytes to WhatsApp's media store; returns a media id usable for ~30 days. */
async function uploadMedia(cfg: WhatsAppConfig, bytes: Buffer, mime: string, filename: string): Promise<string> {
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mime);
  form.append("file", new Blob([new Uint8Array(bytes)], { type: mime }), filename);
  const json = await graph(cfg, `${cfg.phoneNumberId}/media`, { method: "POST", body: form });
  if (!json?.id) throw new WhatsAppError("WhatsApp did not return a media id for the upload.");
  return json.id;
}

export type SendInput = {
  to: string;
  recipientName: string;
  reportLabel: string;
  text?: string;
  caption?: string;
  pdf?: { bytes: Buffer; filename: string };
  image?: { bytes: Buffer; filename: string };
};

export type SendResult = { messageId: string; via: "template" | "document" | "image" | "text" };

export async function sendWhatsApp(input: SendInput): Promise<SendResult> {
  const cfg = getWhatsAppConfig();
  if (!cfg.configured) throw new WhatsAppError(NOT_CONFIGURED_MESSAGE);
  const to = toWaNumber(input.to);
  if (to.length < 11) throw new WhatsAppError("Enter the phone number with its country code, e.g. +91 98765 43210.");

  const base = { messaging_product: "whatsapp", recipient_type: "individual", to };
  let payload: any;
  let via: SendResult["via"];

  if (input.pdf) {
    const mediaId = await uploadMedia(cfg, input.pdf.bytes, "application/pdf", input.pdf.filename);
    if (cfg.templateName) {
      via = "template";
      payload = {
        ...base,
        type: "template",
        template: {
          name: cfg.templateName,
          language: { code: cfg.templateLang },
          components: [
            { type: "header", parameters: [{ type: "document", document: { id: mediaId, filename: input.pdf.filename } }] },
            {
              type: "body",
              parameters: [
                { type: "text", text: templateText(input.recipientName, 60) },
                { type: "text", text: templateText(input.reportLabel) },
              ],
            },
          ],
        },
      };
    } else {
      via = "document";
      payload = {
        ...base,
        type: "document",
        document: { id: mediaId, filename: input.pdf.filename, caption: (input.caption || "").slice(0, 1024) },
      };
    }
  } else if (input.image) {
    via = "image";
    const mediaId = await uploadMedia(cfg, input.image.bytes, "image/png", input.image.filename);
    payload = { ...base, type: "image", image: { id: mediaId, caption: (input.caption || "").slice(0, 1024) } };
  } else {
    via = "text";
    const body = [input.caption, input.text].filter(Boolean).join("\n\n").slice(0, 4096);
    if (!body) throw new WhatsAppError("There is nothing to send.");
    payload = { ...base, type: "text", text: { body, preview_url: false } };
  }

  const json = await graph(cfg, `${cfg.phoneNumberId}/messages`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const messageId = json?.messages?.[0]?.id;
  if (!messageId) throw new WhatsAppError("WhatsApp accepted the request but returned no message id.");
  return { messageId, via };
}

/* Sender details for the status badge. Cached so the page's status polling
   doesn't call Meta every few seconds. */
export type SenderStatus = {
  configured: boolean;
  status: "connected" | "not_configured" | "error";
  phoneNumber: string | null;
  userName: string | null;
  templateName: string | null;
  lastError: string | null;
};

let senderCache: { at: number; value: SenderStatus } | null = null;
const SENDER_TTL_MS = 5 * 60_000;

export async function getSenderStatus(): Promise<SenderStatus> {
  const cfg = getWhatsAppConfig();
  if (!cfg.configured) {
    return { configured: false, status: "not_configured", phoneNumber: null, userName: null, templateName: null, lastError: NOT_CONFIGURED_MESSAGE };
  }
  if (senderCache) {
    const ttl = senderCache.value.status === "error" ? 30_000 : SENDER_TTL_MS;
    if (Date.now() - senderCache.at < ttl) return senderCache.value;
  }
  let value: SenderStatus;
  try {
    const info = await graph(cfg, `${cfg.phoneNumberId}?fields=display_phone_number,verified_name`, { method: "GET" });
    value = {
      configured: true,
      status: "connected",
      phoneNumber: info.display_phone_number || null,
      userName: info.verified_name || null,
      templateName: cfg.templateName || null,
      lastError: cfg.templateName ? null : "No WHATSAPP_TEMPLATE_NAME set: PDFs only reach people who messaged the business number in the last 24 hours.",
    };
  } catch (e: any) {
    value = { configured: true, status: "error", phoneNumber: null, userName: null, templateName: cfg.templateName || null, lastError: e.message };
  }
  senderCache = { at: Date.now(), value };
  return value;
}
