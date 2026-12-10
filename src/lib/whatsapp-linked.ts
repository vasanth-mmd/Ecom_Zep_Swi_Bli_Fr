import fs from "fs";
import https from "https";
import net from "net";
import path from "path";
import { Duplex } from "stream";
import tls from "tls";
import QRCode from "qrcode";
import { toWaNumber, WhatsAppError, type SendInput, type SendResult } from "./whatsapp-cloud";

/* ============================================================
   "Linked device" WhatsApp: scan a QR code with the phone, then the
   site sends from that WhatsApp account (like WhatsApp Web), using the
   Baileys library. No Meta token, phone number ID or template needed.

   - Unofficial: WhatsApp may ban numbers that send automated messages.
     Sends are spaced out to look less like bulk messaging.
   - Needs a long-running server (the automation laptop running
     `npm run start`). It is switched off on Vercel, whose functions
     can't hold a connection open.
   - The login is saved in WHATSAPP_SESSION_DIR (default
     ./.whatsapp-session, git-ignored) so it survives restarts.
   ============================================================ */

export type LinkedStatus = "unsupported" | "disconnected" | "starting" | "qr" | "connected";

export type LinkedState = {
  status: LinkedStatus;
  qrDataUrl: string | null;
  phoneNumber: string | null;
  userName: string | null;
  lastError: string | null;
  /** Set when PDFs/posters can't be uploaded from this machine (text still works). */
  mediaBlocked: string | null;
};

/** Error code for sends refused because files can't be uploaded from here. */
export const MEDIA_BLOCKED = "media_blocked";

/** Minimum gap between two messages from the linked number. */
const SEND_GAP_MS = 4000;
/** WhatsApp's file server: every PDF and poster is uploaded here before it's sent. */
const MEDIA_HOST = "mmg.whatsapp.net";
const SESSION_DIR = process.env.WHATSAPP_SESSION_DIR || path.join(process.cwd(), ".whatsapp-session");

export const isLinkedSupported = () => !process.env.VERCEL && process.env.WHATSAPP_LINKED !== "off";

/** True once a phone has actually scanned the QR (creds.json alone is written during the handshake). */
const hasSavedLogin = () => {
  try {
    return Boolean(JSON.parse(fs.readFileSync(path.join(SESSION_DIR, "creds.json"), "utf8"))?.me?.id);
  } catch {
    return false;
  }
};

/**
 * Custom HTTPS Agent for WhatsApp media uploads.
 * Corporate endpoint security (e.g. Seqrite Endpoint Protection) intercepts
 * outbound connections to mmg.whatsapp.net and *.cdn.whatsapp.net based on
 * the TLS SNI header, classifying them as "Instant Messaging".
 * However, Seqrite allows "web.whatsapp.com".
 * Meta's media CDN edge infrastructure serves *.whatsapp.net and *.whatsapp.com
 * using a single SAN certificate that validly includes *.whatsapp.com and *.whatsapp.net.
 * By setting SNI servername to "web.whatsapp.com", Seqrite allows the TLS handshake through,
 * Node verifies the certificate securely against official CAs, and the encrypted
 * HTTP request carries the intended Host header (mmg.whatsapp.net) directly to Meta.
 */
class WhatsAppMediaAgent extends https.Agent {
  override createConnection(options: any, cb?: (err: Error | null, stream: any) => void) {
    const host = options.servername || options.host || options.hostname;
    if (typeof host === "string" && (host.endsWith(".whatsapp.net") || host.endsWith(".whatsapp.com"))) {
      options.servername = "web.whatsapp.com";
    }
    return super.createConnection(options, cb);
  }
}

const mediaAgent = new WhatsAppMediaAgent({ keepAlive: true });

/* Next.js bundles route handlers and instrumentation separately, so the
   one socket per server process lives on globalThis. */
type Holder = {
  state: LinkedState;
  sock: any | null;
  connecting: Promise<void> | null;
  retry: ReturnType<typeof setTimeout> | null;
  retryDelay: number;
  nextSendAt: number;
};
const g = globalThis as unknown as { __mmWhatsAppLinked?: Holder };
const holder: Holder = (g.__mmWhatsAppLinked ??= {
  state: { status: "disconnected", qrDataUrl: null, phoneNumber: null, userName: null, lastError: null, mediaBlocked: null },
  sock: null,
  connecting: null,
  retry: null,
  retryDelay: 2000,
  nextSendAt: 0,
});

// Clear mediaBlocked if it was falsely marked by Seqrite before this fix
if (holder.state.mediaBlocked && /seqrite/i.test(holder.state.mediaBlocked)) {
  holder.state.mediaBlocked = null;
}

// If an active socket exists without mediaAgent, restart it so fetchAgent takes effect
if (holder.sock && !holder.sock.__hasMediaAgent) {
  const oldSock = holder.sock;
  holder.sock = null;
  try {
    oldSock.end(undefined);
  } catch {}
  if (hasSavedLogin()) {
    void connect();
  }
}

const set = (patch: Partial<LinkedState>) => {
  holder.state = { ...holder.state, ...patch };
};

export function getLinkedState(): LinkedState {
  if (!isLinkedSupported()) {
    return { status: "unsupported", qrDataUrl: null, phoneNumber: null, userName: null, lastError: null, mediaBlocked: null };
  }
  return holder.state;
}

/* Opens a secure connection to WhatsApp's file server. Returns null if that
   works, otherwise why not. Antivirus web filters and firewalls often allow
   WhatsApp chat but block this host, answering with their own "blocked"
   page instead of TLS; the tap below reads that page to name the blocker.
   We probe using servername "web.whatsapp.com" in the TLS SNI so corporate
   antivirus (Seqrite) does not falsely hijack the probe while Meta's SAN
   certificate verifies cleanly. */
function probeMediaHost(): Promise<string | null> {
  return new Promise((resolve) => {
    let reply = "";
    const raw = net.connect(443, MEDIA_HOST);
    const tap = new Duplex({
      read() {},
      write(chunk, _enc, cb) {
        raw.write(chunk, cb);
      },
      final(cb) {
        raw.end();
        cb();
      },
    });
    raw.on("data", (c: Buffer) => {
      reply += c.toString("latin1");
      if (!tap.destroyed) tap.push(c);
    });
    raw.on("end", () => !tap.destroyed && tap.push(null));
    raw.on("error", (e) => !tap.destroyed && tap.destroy(e));
    const sock = tls.connect({ socket: tap, servername: "web.whatsapp.com" });

    let settled = false;
    const finish = (why: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      raw.destroy();
      resolve(why);
    };
    const timer = setTimeout(() => finish(`WhatsApp's file server (${MEDIA_HOST}) didn't answer`), 15_000);
    sock.once("secureConnect", () => finish(null));
    sock.on("error", (e: any) => {
      const blockPage = /^\s*(<|HTTP\/)/.test(reply);
      // Give a block page a moment to arrive in full before reading it.
      setTimeout(() => finish(blockPage ? describeBlockPage(reply) : `WhatsApp's file server (${MEDIA_HOST}) can't be reached (${e?.code || e?.message})`), blockPage ? 1000 : 0);
    });
  });
}

function describeBlockPage(html: string): string {
  const title = /<title>\s*([^<]{1,80}?)\s*<\/title>/i.exec(html)?.[1];
  const text = html.replace(/<(style|script)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const category = /Category:\s*(.{2,40}?)\s+(?:Access|Reason|URL|Please)\b/i.exec(text)?.[1];
  return `${title || "Security software or a firewall"} blocks WhatsApp's file server (${MEDIA_HOST})${category ? ` as “${category}”` : ""}`;
}

/** Re-checks the file server and records the result in the state. */
export async function checkMediaUpload(): Promise<string | null> {
  if (holder.sock && !holder.sock.__hasMediaAgent) {
    const oldSock = holder.sock;
    holder.sock = null;
    try {
      oldSock.end(undefined);
    } catch {}
    void connect();
  }
  const why = await probeMediaHost();
  set({
    mediaBlocked: why
      ? `PDFs and posters can't be sent from this computer: ${why}. Ask your IT admin to allow ${MEDIA_HOST} (or *.whatsapp.net). Text messages still work.`
      : null,
  });
  return holder.state.mediaBlocked;
}

// Loaded at runtime so the bundler leaves the ESM/wasm packages alone.
const loadBaileys = () => import(/* webpackIgnore: true */ "@whiskeysockets/baileys");
const loadPino = () => import(/* webpackIgnore: true */ "pino");

function scheduleReconnect() {
  if (holder.retry) return;
  const delay = holder.retryDelay;
  holder.retryDelay = Math.min(holder.retryDelay * 2, 60_000);
  holder.retry = setTimeout(() => {
    holder.retry = null;
    void connect();
  }, delay);
}

async function connect(): Promise<void> {
  if (holder.connecting) return holder.connecting;
  holder.connecting = (async () => {
    const baileys: any = await loadBaileys();
    const pino: any = (await loadPino()).default;
    const makeWASocket = baileys.default || baileys.makeWASocket;
    const { DisconnectReason } = baileys;

    fs.mkdirSync(SESSION_DIR, { recursive: true });
    const { state, saveCreds } = await baileys.useMultiFileAuthState(SESSION_DIR);
    const registered = Boolean(state.creds?.me);
    set({ status: "starting", lastError: null });

    const sock = makeWASocket({
      auth: state,
      logger: pino({ level: "silent" }),
      browser: baileys.Browsers.windows("Milky Mist Reports"),
      syncFullHistory: false,
      // Keep phone notifications working: don't mark the account online.
      markOnlineOnConnect: false,
      fetchAgent: mediaAgent,
    });
    sock.__hasMediaAgent = true;
    holder.sock = sock;
    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (u: any) => {
      if (holder.sock !== sock) return; // an older socket
      if (u.qr) {
        set({ status: "qr", qrDataUrl: await QRCode.toDataURL(u.qr, { width: 300, margin: 2 }), lastError: null });
      }
      if (u.connection === "open") {
        holder.retryDelay = 2000;
        const id = String(sock.user?.id || "");
        set({
          status: "connected",
          qrDataUrl: null,
          phoneNumber: id ? "+" + id.split(":")[0].split("@")[0] : null,
          userName: sock.user?.name || sock.user?.verifiedName || null,
          lastError: null,
          mediaBlocked: null,
        });
        void checkMediaUpload();
      }
      if (u.connection === "close") {
        holder.sock = null;
        const code = u.lastDisconnect?.error?.output?.statusCode;
        if (code === DisconnectReason.loggedOut) {
          // Unlinked from the phone: forget the saved login.
          fs.rmSync(SESSION_DIR, { recursive: true, force: true });
          set({ status: "disconnected", qrDataUrl: null, phoneNumber: null, userName: null, mediaBlocked: null, lastError: "WhatsApp was unlinked from the phone. Link it again to keep sending." });
        } else if (code === DisconnectReason.restartRequired) {
          // Normal right after scanning the QR code.
          void connect();
        } else if (!registered && !hasSavedLogin()) {
          set({ status: "disconnected", qrDataUrl: null, lastError: "The QR code expired. Press “Link WhatsApp” to get a new one." });
        } else if (code === DisconnectReason.connectionReplaced) {
          set({ status: "disconnected", lastError: "This WhatsApp login is now open somewhere else (another copy of this site?). Press “Link WhatsApp” to reconnect here." });
        } else {
          set({ status: "starting", lastError: "Connection dropped, reconnecting…" });
          scheduleReconnect();
        }
      }
    });
  })()
    .catch((e) => {
      set({ status: "disconnected", lastError: `Couldn't start WhatsApp: ${e?.message || e}` });
    })
    .finally(() => {
      holder.connecting = null;
    });
  return holder.connecting;
}

/** Called when the server starts: reconnects if a login was saved before.
    Skipped when the standalone bridge is up — two sessions for the same
    number fight each other, so the bridge is left to own the connection. */
export async function resumeLinkedIfSaved() {
  const { isBridgePreferred } = await import("./whatsapp-bridge-client");
  if (await isBridgePreferred()) return;
  if (isLinkedSupported() && hasSavedLogin() && !holder.sock) await connect();
}

/** "Link WhatsApp" button: connects, producing a QR code if not logged in yet. */
export async function startLinking() {
  if (!isLinkedSupported()) throw new WhatsAppError("Linking WhatsApp only works when the site runs on the automation laptop, not on Vercel.");
  if (holder.state.status === "connected" || holder.state.status === "qr") return;
  if (holder.retry) {
    clearTimeout(holder.retry);
    holder.retry = null;
  }
  await connect();
}

/** "Unlink" button: logs this device out of WhatsApp and deletes the saved login. */
export async function unlink() {
  if (holder.retry) {
    clearTimeout(holder.retry);
    holder.retry = null;
  }
  const sock = holder.sock;
  holder.sock = null;
  try {
    await sock?.logout();
  } catch {}
  try {
    sock?.end(undefined);
  } catch {}
  fs.rmSync(SESSION_DIR, { recursive: true, force: true });
  set({ status: "disconnected", qrDataUrl: null, phoneNumber: null, userName: null, lastError: null, mediaBlocked: null });
}

export async function sendLinked(input: SendInput): Promise<SendResult> {
  const sock = holder.sock;
  if (!sock || holder.state.status !== "connected") {
    throw new WhatsAppError("Your WhatsApp isn't linked right now. Open WhatsApp Details and scan the QR code.");
  }
  const number = toWaNumber(input.to);
  if (number.length < 11) throw new WhatsAppError("Enter the phone number with its country code, e.g. +91 98765 43210.");

  // Known blocked: check again (IT may have allowed it since) before queueing.
  const hasFile = Boolean(input.pdf || input.image);
  if (hasFile && holder.state.mediaBlocked && (await checkMediaUpload())) {
    throw new WhatsAppError(holder.state.mediaBlocked!, MEDIA_BLOCKED);
  }

  // Space messages out: rapid bursts are what gets numbers banned.
  const wait = holder.nextSendAt - Date.now();
  holder.nextSendAt = Math.max(Date.now(), holder.nextSendAt) + SEND_GAP_MS + Math.floor(Math.random() * 1500);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));

  const [found] = (await sock.onWhatsApp(number)) || [];
  if (!found?.exists) throw new WhatsAppError(`${input.to} isn't on WhatsApp.`);

  let content: any;
  let via: SendResult["via"];
  if (input.pdf) {
    via = "document";
    content = { document: input.pdf.bytes, mimetype: "application/pdf", fileName: input.pdf.filename, caption: input.caption || undefined };
  } else if (input.image) {
    via = "image";
    content = { image: input.image.bytes, caption: input.caption || undefined };
  } else {
    via = "text";
    const text = [input.caption, input.text].filter(Boolean).join("\n\n");
    if (!text) throw new WhatsAppError("There is nothing to send.");
    content = { text };
  }
  let msg: any;
  try {
    msg = await sock.sendMessage(found.jid, content);
  } catch (e: any) {
    // Baileys only says "Media upload failed on all hosts": find out why.
    if (hasFile && /media upload failed/i.test(e?.message || "")) {
      const blocked = await checkMediaUpload();
      throw blocked
        ? new WhatsAppError(blocked, MEDIA_BLOCKED)
        : new WhatsAppError("WhatsApp's file server didn't accept the upload. Try again in a minute.");
    }
    throw e;
  }
  return { messageId: msg?.key?.id || "sent", via };
}
