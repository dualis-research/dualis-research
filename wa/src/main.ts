import makeWASocket, { BufferJSON, DisconnectReason, downloadMediaMessage, makeCacheableSignalKeyStore, type WAMessage, type WASocket } from "baileys";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import pino from "pino";
import postgres from "postgres";
import QRCode from "qrcode";
import { fetches } from "../../web/src/db/schema/bronze";
import { goldWhatsappConversation, whatsappLink, whatsappMessages } from "../../web/src/db/schema/whatsapp";
import type { Db } from "../../web/src/db/types";
import { type AllowedContact, allowlist, jidForm, jidUser, phoneJid } from "../../web/src/whatsapp/allowlist";
import { pairingDue } from "../../web/src/whatsapp/pairing";
import { inboundEntry, personJids, receiptEntry, stubEntry } from "../../web/src/whatsapp/inbound";
import { listenBell } from "../../web/src/whatsapp/bell";
import { failInterrupted, nextDueAt, processOutbox, type Sender } from "../../web/src/whatsapp/outbox";
import { type BronzeEntry, DIMENSION, ingest, SOURCE_HISTORY, SOURCE_WHATSAPP, SOURCE_WHISPER } from "../../web/src/whatsapp/store";
import { openAuth } from "./auth";
import { ON_IDLE_TICK, ON_INBOUND, runHosted } from "./hosted";
import { transcribe } from "./transcribe";

/**
 * Dualis's linked WhatsApp device. Neon free compute is billed while awake and sleeps after 5 idle minutes, so
 * the service touches the database only (a) when an allowlisted chat moves and (b) on an idle tick every
 * IDLE_TICK_MS (outbox poll + heartbeat + auth snapshot). After any allowlisted activity it polls the outbox every
 * ACTIVE_TICK_MS for ACTIVE_WINDOW_MS so a conversation feels live; a row scheduled later wakes it on time.
 * A queued message rings the dualis-bell Worker (web/src/whatsapp/bell.ts), which this service listens to over a
 * WebSocket: the outbox is read within a second, never after a 30-minute wait (Kevin 2026-11-16).
 */
const IDLE_TICK_MS = Number(process.env.IDLE_TICK_MS ?? 30 * 60_000);
const ACTIVE_TICK_MS = 10_000;
const ACTIVE_WINDOW_MS = 15 * 60_000;
const MAX_MEDIA_BYTES = 16 * 1024 * 1024;
/** Thierry often sends several messages in a row: answer once they settle. */
const REPLY_DEBOUNCE_MS = 20_000;
const AUTH_DIR = process.env.AUTH_DIR ?? "/data/auth";
/** While not linked, how often Settings is checked for a "link with a code" request (the QR already keeps the DB awake then). */
const PAIRING_POLL_MS = 5_000;
/** How many messages the phone is asked for per allowlisted chat, and how often at most (WA-INBOUND-1130). */
const CATCH_UP_COUNT = 50;
const CATCH_UP_MIN_GAP_MS = 5 * 60_000;
/** A message recovered from history this recent still gets the reply dimension (content-replies has its own age cap). */
const RECENT_MS = 24 * 3600_000;

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL_UNPOOLED / DATABASE_URL is not set");
const client = postgres(url, { max: 1, idle_timeout: 60, onnotice: () => {} });
const db = drizzle(client) as unknown as Db;
const logger = pino({ level: process.env.BAILEYS_LOG ?? "warn" });

const toJson = <T>(x: T): Record<string, unknown> => JSON.parse(JSON.stringify(x, BufferJSON.replacer));
const fromJson = <T>(x: unknown): T => JSON.parse(JSON.stringify(x), BufferJSON.reviver);

/** Every DB write goes through one chain: events, sends and ticks never race on the same message id. */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const next = chain.then(fn);
  chain = next.catch((err) => console.error("[wa] task failed", err));
  return next;
}

let sock: WASocket | null = null;
let linked = false;
let authDirty = false;
let activeUntil = 0;
let tickTimer: NodeJS.Timeout | null = null;
let lastHeartbeat = 0;
let reconnectDelay = 2_000;
let replyTimer: NodeJS.Timeout | null = null;

/** Runs the inbound dimension once messages settle; a message during a run queues one more run after it. */
function requestReplies() {
  if (replyTimer) clearTimeout(replyTimer);
  replyTimer = setTimeout(() => {
    replyTimer = null;
    void serial(() => runHosted(db, ON_INBOUND, "whatsapp"));
  }, REPLY_DEBOUNCE_MS);
}
let auth: Awaited<ReturnType<typeof openAuth>>;

async function setLink(patch: Partial<typeof whatsappLink.$inferInsert> & { status: (typeof whatsappLink.$inferInsert)["status"] }) {
  const now = new Date();
  await db
    .insert(whatsappLink)
    .values({ id: "default", ...patch, lastSeenAt: now, updatedAt: now })
    .onConflictDoUpdate({ target: whatsappLink.id, set: { ...patch, lastSeenAt: now, updatedAt: now } });
}

function bumpActive() {
  activeUntil = Date.now() + ACTIVE_WINDOW_MS;
  schedule(ACTIVE_TICK_MS);
}

/**
 * The phone JIDs behind the lids of a raw key, from Baileys' own lid <-> phone map: a chat WhatsApp addresses by a lid
 * we have not listed yet (a new privacy id) still matches the contact's phone (WA-INBOUND-1130).
 */
async function resolvedJids(raw: { key?: unknown }): Promise<string[]> {
  const out: string[] = [];
  for (const jid of personJids(raw)) {
    if (jidForm(jid) !== "lid") continue;
    const pn = await sock?.signalRepository.lidMapping.getPNForLID(jid).catch(() => null);
    if (pn) out.push(pn);
  }
  return out;
}

/** Only the FORMS of a key's JIDs (never the digits): enough to see a new addressing scheme in the logs. */
function jidForms(raw: { key?: unknown }): string {
  return personJids(raw).map((j) => j.slice(j.indexOf("@"))).join(",") || "none";
}

async function handleMessage(msg: WAMessage, upsertType: string) {
  const raw = toJson(msg);
  const extraJids = await resolvedJids(raw);
  const hit = inboundEntry(raw, { extraJids });
  if (!hit) {
    const stub = stubEntry(raw, extraJids);
    if (stub) {
      // The sender's phone did not give this device the content: say it, keep it, and ask the phone for the chat.
      console.warn(`[wa] ${stub.request.direction} ${stub.subject} from an allowlisted chat arrived empty: ${stub.error} (${upsertType})`);
      await ingest(db, [stub]);
      void catchUp("empty message");
    } else if (!msg.key.fromMe && msg.message && !msg.key.remoteJid?.endsWith("@g.us") && jidForms(raw) !== "none") {
      console.log(`[wa] 1:1 message off the allowlist, dropped (forms ${jidForms(raw)})`);
    }
    return;
  }
  console.log(`[wa] ${(hit.entry.request as { direction: string }).direction} ${hit.contact.name} ${hit.entry.subject} (${upsertType})`);
  await ingest(db, [hit.entry]);
  bumpActive();
  // A message FROM the contact (not our own echo) gets the reply dimension, once its transcript is in (or failed).
  if ((hit.entry.request as { direction: string }).direction !== "in") return storeMedia(msg, hit);
  try {
    await storeMedia(msg, hit);
  } finally {
    requestReplies();
  }
}

async function storeMedia(msg: WAMessage, hit: NonNullable<ReturnType<typeof inboundEntry>>) {
  if (!hit.hasMedia) return;
  const id = msg.key.id as string;
  let media: Buffer;
  try {
    media = (await downloadMediaMessage(msg, "buffer", {}, { logger, reuploadRequest: sock!.updateMediaMessage })) as Buffer;
    if (media.byteLength > MAX_MEDIA_BYTES) throw new Error(`media is ${media.byteLength} bytes, over the ${MAX_MEDIA_BYTES} kept`);
  } catch (err) {
    await ingest(db, [{ source: SOURCE_WHATSAPP, subject: `media:${id}`, request: {}, error: String(err) }]);
    return;
  }
  const mime = (msg.message?.audioMessage ?? msg.message?.imageMessage ?? msg.message?.videoMessage ?? msg.message?.documentMessage)?.mimetype ?? null;
  await ingest(db, [{ source: SOURCE_WHATSAPP, subject: `media:${id}`, request: { mime, bytes: media.byteLength }, payloadText: media.toString("base64") }]);
  if (!hit.isVoice) return;
  const entry: BronzeEntry = { source: SOURCE_WHISPER, subject: `transcript:${id}`, request: { mime, bytes: media.byteLength } };
  try {
    const t = await transcribe(media);
    console.log(`[wa] transcribed ${t.audioSeconds}s note in ${t.durationMs}ms`);
    await ingest(db, [{ ...entry, payload: t }]);
  } catch (err) {
    await ingest(db, [{ ...entry, error: err instanceof Error ? err.message : String(err) }]);
  }
}

const sender: Sender = {
  async send(jid, m) {
    if (!sock || !linked) throw new Error("WhatsApp device is not linked");
    const content = m.image
      ? { image: m.image, caption: m.text, ...(m.imageMime ? { mimetype: m.imageMime } : {}) }
      : { text: m.text };
    const sent = await sock.sendMessage(jid, content, m.quoted ? { quoted: fromJson<WAMessage>(m.quoted) } : undefined);
    if (!sent) throw new Error("WhatsApp returned nothing for the send");
    return toJson(sent) as Awaited<ReturnType<Sender["send"]>>;
  },
};

/**
 * History the phone hands over (at reconnect, or answering catchUp): every allowlisted message we do not hold yet
 * lands in bronze (source whatsapp-history) -> silver -> gold. Recovers what live delivery missed.
 */
async function handleHistory(messages: WAMessage[], syncType: unknown) {
  const hits: NonNullable<ReturnType<typeof inboundEntry>>[] = [];
  for (const m of messages) {
    const raw = toJson(m);
    const hit = inboundEntry(raw, { extraJids: await resolvedJids(raw), source: SOURCE_HISTORY });
    if (hit) hits.push(hit);
  }
  if (hits.length === 0) return;
  const ids = hits.map((h) => h.entry.subject.slice("message:".length));
  const held = new Set(
    (await db.select({ id: whatsappMessages.waMessageId }).from(whatsappMessages).where(inArray(whatsappMessages.waMessageId, ids))).map((r) => r.id),
  );
  const fresh = hits.filter((h) => !held.has(h.entry.subject.slice("message:".length)));
  console.log(`[wa] history (type ${String(syncType)}): ${hits.length} allowlisted message(s), ${fresh.length} new`);
  if (fresh.length === 0) return;
  await ingest(db, fresh.map((h) => h.entry));
  const recentIn = fresh.some((h) => {
    const ts = Number((h.entry.payload as { messageTimestamp?: unknown }).messageTimestamp);
    return (h.entry.request as { direction: string }).direction === "in" && Date.now() - ts * 1000 < RECENT_MS;
  });
  if (recentIn) requestReplies();
}

let lastCatchUp = 0;
/**
 * Asks the phone for the latest messages of every allowlisted chat (WhatsApp « history sync on demand »): the answer
 * arrives as messaging-history.set and goes through handleHistory. Live delivery can skip this device (the sender's
 * phone fans out to the devices it knows); this is the backstop, on link, on each idle tick and on an empty message.
 */
async function catchUp(reason: string) {
  if (!sock || !linked || Date.now() - lastCatchUp < CATCH_UP_MIN_GAP_MS) return;
  lastCatchUp = Date.now();
  for (const c of allowlist()) {
    try {
      await requestChat(c);
    } catch (err) {
      console.warn(`[wa] catch-up for ${c.name} failed (${reason}): ${(err as Error).message}`);
    }
  }
}

async function requestChat(c: AllowedContact) {
  const [last] = await serial(() =>
    db
      .select({ waMessageId: goldWhatsappConversation.waMessageId, direction: goldWhatsappConversation.direction, sentAt: goldWhatsappConversation.sentAt })
      .from(goldWhatsappConversation)
      .where(eq(goldWhatsappConversation.contact, c.phone))
      .orderBy(desc(goldWhatsappConversation.sentAt))
      .limit(1),
  );
  if (!last || !sock) return;
  // The chat as WhatsApp addresses it now: by lid when we know one (chats moved to lids in Nov 2026), else by phone.
  const lid = c.lids[0] ?? (await sock.signalRepository.lidMapping.getLIDForPN(phoneJid(c.phone)).catch(() => null));
  const chatJid = lid ? (lid.includes("@") ? lid : `${lid}@lid`) : phoneJid(c.phone);
  const key = { remoteJid: chatJid, id: last.waMessageId, fromMe: last.direction === "out" };
  // Two asks: the messages before our latest stored one (the gap since it), and the same anchor at « now », which
  // the phone reads as « everything before now » when it keys on the time.
  await sock.fetchMessageHistory(CATCH_UP_COUNT, key, last.sentAt.getTime());
  await sock.fetchMessageHistory(CATCH_UP_COUNT, key, Date.now());
  console.log(`[wa] asked the phone for ${c.name}'s latest ${CATCH_UP_COUNT} messages`);
}

async function tick() {
  const now = Date.now();
  if (linked) {
    const handled = await serial(() => processOutbox(db, sender));
    if (handled > 0) bumpActive();
  }
  if (now - lastHeartbeat >= IDLE_TICK_MS - 1_000) {
    lastHeartbeat = now;
    await serial(async () => {
      await db.update(whatsappLink).set({ lastSeenAt: new Date() }).where(eq(whatsappLink.id, "default"));
      if (authDirty) {
        authDirty = false;
        await auth.snapshot();
      }
    });
    await serial(() => runHosted(db, ON_IDLE_TICK, "service"));
    void catchUp("idle tick");
  }
  const due = await nextDueAt(db);
  const base = Date.now() < activeUntil ? ACTIVE_TICK_MS : IDLE_TICK_MS;
  schedule(due ? Math.max(1_000, Math.min(base, due.getTime() - Date.now())) : base);
}

function schedule(ms: number) {
  if (tickTimer) clearTimeout(tickTimer);
  tickTimer = setTimeout(() => tick().catch((err) => (console.error("[wa] tick failed", err), schedule(60_000))), ms);
}

/** Learns the lid (privacy id) behind each allowlisted phone, so chats WhatsApp addresses by lid still match. */
async function learnLids(s: WASocket) {
  for (const c of allowlist()) {
    const lid = await s.signalRepository.lidMapping.getLIDForPN(phoneJid(c.phone)).catch(() => null);
    if (lid && !c.lids.includes(jidUser(lid))) c.lids.push(jidUser(lid));
  }
}

async function getMessage(key: { id?: string | null }) {
  const [row] = await db
    .select({ subject: fetches.subject, payload: fetches.payload })
    .from(fetches)
    .where(and(eq(fetches.dimension, DIMENSION), sql`(${fetches.subject} = ${`message:${key.id}`} or ${fetches.payload}->>'waMessageId' = ${key.id ?? ""})`))
    .orderBy(desc(fetches.fetchedAt))
    .limit(1);
  if (!row) return undefined;
  const raw = row.subject.startsWith("send:") ? (row.payload as { message: unknown }).message : row.payload;
  return fromJson<WAMessage>(raw).message ?? undefined;
}

/** The connection that showed a QR (WhatsApp accepts a code request only then) and the request already answered on it. */
let qrSocket: WASocket | null = null;
let pairingAnswered: { requestedAt: number; connection: unknown } | null = null;

/** Settings asked to link with a code: ask WhatsApp for one on the current connection and write it back for the page. */
async function pairingTick() {
  const s = qrSocket;
  if (linked || !s || s !== sock) return;
  const [row] = await db
    .select({ pairingPhone: whatsappLink.pairingPhone, pairingRequestedAt: whatsappLink.pairingRequestedAt })
    .from(whatsappLink)
    .where(eq(whatsappLink.id, "default"));
  if (!pairingDue(row, pairingAnswered, s, Date.now())) return;
  pairingAnswered = { requestedAt: row!.pairingRequestedAt!.getTime(), connection: s };
  try {
    const code = await s.requestPairingCode(row!.pairingPhone!);
    console.log("[wa] pairing code ready for the number typed in Settings");
    await setLink({ status: "waiting-for-scan", pairingCode: code, error: null });
  } catch (err) {
    console.warn("[wa] WhatsApp refused the pairing code request", err);
    await setLink({ status: "waiting-for-scan", pairingCode: null, error: `WhatsApp refused the code request: ${(err as Error).message}. Check the number and try again.` });
  }
}

function start() {
  const s = makeWASocket({
    auth: { creds: auth.state.creds, keys: makeCacheableSignalKeyStore(auth.state.keys, logger) },
    logger,
    browser: ["Dualis Research", "Chrome", "1.0.0"],
    markOnlineOnConnect: false,
    syncFullHistory: false,
    getMessage,
  });
  sock = s;
  s.ev.on("creds.update", async () => {
    await auth.saveCreds();
    authDirty = true;
  });
  s.ev.on("connection.update", (u) => {
    if (u.qr) {
      const qr = u.qr;
      qrSocket = s;
      void serial(async () => {
        console.log(`[wa] not linked: scan this code from the phone (WhatsApp > Linked devices > Link a device)\n${await QRCode.toString(qr, { type: "terminal", small: true })}`);
        await setLink({ status: "waiting-for-scan", qrSvg: await QRCode.toString(qr, { type: "svg", margin: 1 }), error: null });
      });
    }
    if (u.connection === "open") {
      linked = true;
      reconnectDelay = 2_000;
      const phone = s.user?.id ? jidUser(s.user.id) : null;
      console.log(`[wa] linked to ${phone}`);
      void serial(async () => {
        await setLink({ status: "linked", qrSvg: null, phone, error: null, pairingCode: null, pairingPhone: null, pairingRequestedAt: null });
        await auth.snapshot();
        authDirty = false;
        await learnLids(s);
      });
      // Once linked, recover what live delivery missed while we were away (a minute later: the initial sync first).
      setTimeout(() => void catchUp("link"), 60_000);
      schedule(1_000);
    }
    if (u.connection === "close") {
      linked = false;
      const code = (u.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
      const reason = u.lastDisconnect?.error?.message ?? "connection closed";
      if (code === DisconnectReason.loggedOut) {
        console.warn("[wa] logged out from the phone; starting a fresh pairing");
        void serial(async () => {
          await auth.clear();
          await setLink({ status: "logged-out", qrSvg: null, error: "This device was removed from the phone. Scan the new code to link it again." });
        });
        // Fresh pairing needs fresh creds: restart the process (docker restarts it) after the clear lands.
        void chain.then(() => process.exit(0));
        return;
      }
      console.warn(`[wa] connection closed (${code ?? "?"}: ${reason}), reconnecting in ${reconnectDelay / 1000}s`);
      // A pairing code lives with its connection: the next one asks for a new code if the request is still fresh.
      if (qrSocket === s) {
        qrSocket = null;
        void serial(() => db.update(whatsappLink).set({ pairingCode: null }).where(eq(whatsappLink.id, "default")));
      }
      setTimeout(start, reconnectDelay);
      reconnectDelay = Math.min(reconnectDelay * 2, 60_000);
    }
  });
  s.ev.on("messages.upsert", ({ messages, type }) => {
    for (const m of messages) void serial(() => handleMessage(m, type));
  });
  s.ev.on("messaging-history.set", ({ messages, syncType }) => {
    void serial(() => handleHistory(messages, syncType));
  });
  s.ev.on("messages.update", (updates) => {
    const entries = updates.map((u) => receiptEntry(toJson(u))).filter((e): e is BronzeEntry => e !== null);
    if (entries.length > 0) void serial(() => ingest(db, entries));
  });
}

async function shutdown(signal: string) {
  console.log(`[wa] ${signal}: saving session snapshot`);
  if (tickTimer) clearTimeout(tickTimer);
  await chain;
  await auth.snapshot().catch((err) => console.error("[wa] snapshot failed", err));
  sock?.end(undefined);
  await client.end();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

async function main() {
  auth = await openAuth(db, AUTH_DIR);
  const interrupted = await failInterrupted(db);
  if (interrupted > 0) console.warn(`[wa] ${interrupted} outbox row(s) were mid-send at the last stop: marked failed, not re-sent`);
  await setLink({ status: "starting" });
  start();
  const bellToken = process.env.BELL_TOKEN;
  if (bellToken) listenBell({ token: bellToken, onRing: () => schedule(0) });
  else console.warn("[wa] BELL_TOKEN is not set: queued messages wait for the idle tick (30 min)");
  setInterval(() => {
    if (!linked && qrSocket) void serial(pairingTick);
  }, PAIRING_POLL_MS);
  // First tick a minute after boot: deploys restart the container more often than the idle interval fires.
  schedule(60_000);
}

main().catch((err) => {
  console.error("[wa] boot failed", err);
  process.exit(1);
});
