import { COPY_CHANNELS, type CopyChannel, type SubstackPostKind } from "@/db/schema/substack-posts";

/** What reaches Substack for one post: read by the preview, the approval and the sending, so all three say the same. */
type Composed = { kind: SubstackPostKind; note: string; link: string; picture: boolean };

/** Substack takes a picture or a link card, never both: beside a picture the link goes at the end of the text. */
export function compose(p: Composed): { text: string; card: string | null } {
  if (!p.link || p.note.includes(p.link)) return { text: p.note, card: null };
  if (!p.picture) return { text: p.note, card: p.link };
  return { text: [p.note, p.link].filter(Boolean).join("\n\n"), card: null };
}

/** The same post on X and LinkedIn: the same words, the link always in the text. */
export const copyText = (p: Composed): string => {
  const { text, card } = compose(p);
  return card ? [text, card].filter(Boolean).join("\n\n") : text;
};

/** Someone else's post can only be restacked in Substack itself: Buffer and Substack's own scheduler both leave it out. */
export const byHand = (kind: SubstackPostKind) => kind === "restack";

/** Why a post cannot be approved yet, or null. A quote card or a meme may speak for itself; every other post needs its words. */
export function missing(p: Composed): string | null {
  if (["chart", "quote", "meme", "correlation"].includes(p.kind) && !p.picture) return "This post needs a picture.";
  if (p.kind === "restack" && !p.link) return "Add the link of the post to restack.";
  if (p.kind === "article" && !p.link) return "Add the link of the article.";
  if (!p.note && p.kind !== "quote" && p.kind !== "meme") return p.kind === "restack" ? "Write the comment first." : "Write the note first.";
  return null;
}

/** What Buffer holds for a post on one channel. */
export type Delivery = { bufferId: string | null; bufferFor: Date | null; bufferClaimedAt: Date | null; bufferError: string | null };
export type Copy = Delivery & { postedAt: Date | null };
export type Copies = Partial<Record<CopyChannel, Copy>>;
export type Channel = "substack" | CopyChannel;
export const CHANNEL_NAME: Record<Channel, string> = { substack: "Substack", x: "X", linkedin: "LinkedIn" };
/** Substack first: it is the one the calendar follows. */
export const CHANNELS: Channel[] = ["substack", ...COPY_CHANNELS];

type Sendable = { kind: SubstackPostKind; status: string; scheduledFor: Date | null; bufferId: string | null; bufferFor: Date | null; onSubstack: boolean; copies: Copies };

/** The time Substack's own scheduler still holds when the calendar moved a post Claude cannot move there, or null when both agree. */
export const substackStill = (p: Pick<Sendable, "onSubstack" | "bufferFor" | "scheduledFor">): Date | null =>
  p.onSubstack && p.bufferFor && p.bufferFor.getTime() !== p.scheduledFor?.getTime() ? p.bufferFor : null;

export type Todo = "create" | "move" | "remove";

/** What the button has to do for this post on one channel: put it there, move it, take it off, or nothing. */
export function toSendOn(p: Sendable, channel: Channel, now: Date): Todo | null {
  if (p.status !== "scheduled" || p.onSubstack || byHand(p.kind)) return null;
  if (channel !== "substack" && p.copies[channel]?.postedAt) return null;
  const held = channel === "substack" ? p : (p.copies[channel] ?? { bufferId: null, bufferFor: null });
  // Its time in Buffer has passed: it is out (or failed), there is nothing left to move.
  if (held.bufferId && (!held.bufferFor || held.bufferFor <= now)) return null;
  if (held.bufferId && !p.scheduledFor) return "remove";
  if (!p.scheduledFor || p.scheduledFor <= now) return null;
  if (!held.bufferId) return "create";
  return held.bufferFor!.getTime() === p.scheduledFor.getTime() ? null : "move";
}

/** The channels the button still has something to do on. */
export const toSend = (p: Sendable, now: Date): { channel: Channel; what: Todo }[] =>
  CHANNELS.flatMap((channel) => {
    const what = toSendOn(p, channel, now);
    return what ? [{ channel, what }] : [];
  });

/** Buffer holds it on some channel: it cannot be edited or marked posted before it is taken off. */
export const inBuffer = (p: Pick<Sendable, "bufferId" | "copies">): boolean => Boolean(p.bufferId) || COPY_CHANNELS.some((c) => p.copies[c]?.bufferId && !p.copies[c]?.postedAt);
