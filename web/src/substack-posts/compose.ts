import type { SubstackPostKind } from "@/db/schema/substack-posts";

/** What reaches Substack for one post: read by the preview, the approval and the sending, so all three say the same. */
type Composed = { kind: SubstackPostKind; note: string; link: string; picture: boolean };

/** Substack takes a picture or a link card, never both: beside a picture the link goes at the end of the text. */
export function compose(p: Composed): { text: string; card: string | null } {
  if (!p.link || p.note.includes(p.link)) return { text: p.note, card: null };
  if (!p.picture) return { text: p.note, card: p.link };
  return { text: [p.note, p.link].filter(Boolean).join("\n\n"), card: null };
}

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

type Sendable = { kind: SubstackPostKind; status: string; scheduledFor: Date | null; bufferId: string | null; bufferFor: Date | null; onSubstack: boolean };

/** The time Substack's own scheduler still holds when the calendar moved a post Claude cannot move there, or null when both agree. */
export const substackStill = (p: Pick<Sendable, "onSubstack" | "bufferFor" | "scheduledFor">): Date | null =>
  p.onSubstack && p.bufferFor && p.bufferFor.getTime() !== p.scheduledFor?.getTime() ? p.bufferFor : null;

/** What the button has to do for this post: put it on Substack, move it there, take it off, or nothing. */
export function toSend(p: Sendable, now: Date): "create" | "move" | "remove" | null {
  if (p.status !== "scheduled" || p.onSubstack || byHand(p.kind)) return null;
  // Its time in Buffer has passed: it is out (or failed), there is nothing left to move.
  if (p.bufferId && (!p.bufferFor || p.bufferFor <= now)) return null;
  if (p.bufferId && !p.scheduledFor) return "remove";
  if (!p.scheduledFor || p.scheduledFor <= now) return null;
  if (!p.bufferId) return "create";
  return p.bufferFor!.getTime() === p.scheduledFor.getTime() ? null : "move";
}
