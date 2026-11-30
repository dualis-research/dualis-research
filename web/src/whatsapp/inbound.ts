import type { DeliveryState } from "../db/schema/whatsapp";
import { type AllowedContact, allowedContact } from "./allowlist";
import { isNoise, parseMessage } from "./parse";
import { type BronzeEntry, type MessageRequest, SOURCE_WHATSAPP } from "./store";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = any;

/** Every JID WhatsApp may use for the other side of a 1:1 chat (phone or lid, plus Baileys' alternates). */
function chatJids(key: Raw): string[] {
  return [key?.remoteJid, key?.remoteJidAlt, key?.senderPn, key?.senderLid, key?.participant, key?.participantAlt, key?.participantPn, key?.participantLid].filter(
    (j): j is string => typeof j === "string" && j.length > 0,
  );
}

/** A group, broadcast (status) or newsletter chat: never ours. */
function isSharedChat(remote: string): boolean {
  return remote.endsWith("@g.us") || remote.endsWith("@broadcast") || remote.endsWith("@newsletter");
}

/**
 * A raw message from the socket -> its bronze entry, or null when it is not ours to keep: a chat outside the
 * allowlist (the number's other assistant keeps those), a group, or protocol noise.
 */
export function inboundEntry(
  raw: Raw,
  opts: { extraJids?: string[]; source?: BronzeEntry["source"] } = {},
): { contact: AllowedContact; entry: BronzeEntry; hasMedia: boolean; isVoice: boolean } | null {
  const remote: string = raw?.key?.remoteJid ?? "";
  if (!remote || isSharedChat(remote)) return null;
  const contact = allowedContact([...chatJids(raw.key), ...(opts.extraJids ?? [])]);
  if (!contact || isNoise(raw)) return null;
  const p = parseMessage(raw);
  const request: MessageRequest = { contact: contact.phone, direction: p.fromMe ? "out" : "in" };
  return {
    contact,
    entry: { source: opts.source ?? SOURCE_WHATSAPP, subject: `message:${p.waMessageId}`, request, payload: raw },
    hasMedia: p.hasMedia,
    isVoice: p.kind === "voice" || p.kind === "audio",
  };
}

/**
 * An allowlisted 1:1 message that reached us WITHOUT content (a stub: the sender's phone did not encrypt it for this
 * device, or it failed to decrypt). Never silent: one bronze error row `stub:<wa id>` says what WhatsApp gave, so a
 * lost message shows on the Data page instead of vanishing (WA-INBOUND-1130). Null for anything else.
 */
export function stubEntry(raw: Raw, extraJids: string[] = []): BronzeEntry | null {
  const remote: string = raw?.key?.remoteJid ?? "";
  if (!remote || isSharedChat(remote) || raw?.message || !raw?.key?.id) return null;
  const contact = allowedContact([...chatJids(raw.key), ...extraJids]);
  if (!contact) return null;
  const params: string[] = Array.isArray(raw.messageStubParameters) ? raw.messageStubParameters.map(String) : [];
  return {
    source: SOURCE_WHATSAPP,
    subject: `stub:${raw.key.id}`,
    request: { contact: contact.phone, direction: raw.key.fromMe ? "out" : "in" },
    error: `arrived without content (stub ${raw.messageStubType ?? "none"}${params.length ? `: ${params.join(", ")}` : ""})`,
  };
}

/** The JIDs of a raw key that address a person (for logs and LID lookups): never the digits, only their forms. */
export function personJids(raw: Raw): string[] {
  return chatJids(raw?.key).filter((j) => !isSharedChat(j));
}

/** WhatsApp's numeric message status (proto WebMessageInfo.Status) -> our delivery ladder. */
const STATUS: Record<number, DeliveryState> = { 1: "pending", 2: "sent", 3: "delivered", 4: "read", 5: "played" };

/** A status update from the socket -> a receipt entry, or null (not an allowlisted chat, or not a status). */
export function receiptEntry(update: Raw): BronzeEntry | null {
  const status = STATUS[update?.update?.status as number];
  if (!status || !update?.key?.id) return null;
  const contact = allowedContact(chatJids(update.key));
  if (!contact) return null;
  return { source: SOURCE_WHATSAPP, subject: `receipt:${update.key.id}`, request: { contact: contact.phone }, payload: { status } };
}
