import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { PgUpdateSetSource } from "drizzle-orm/pg-core";
import { SUBSTACK_POST_KINDS, type SubstackPostKind, type SubstackPostStatus, substackPostCopies, substackPosts } from "@/db/schema/substack-posts";
import type { Db } from "@/db/types";
import { compose, type Copies, inBuffer, missing, substackStill } from "./compose";

/** Reads and writes of the « Substack posts » page (`app.substack_posts`). Who may do what is checked by the caller's `Person`. */

export type Person = { userId: string; name: string; /** Thierry: the one who sends the calendar to Substack. */ approver: boolean };

/** One post as the page shows it, without its file (`/api/substack-posts/<id>` streams it). */
export type SubstackPost = Omit<typeof substackPosts.$inferSelect, "file" | "mime" | "uploadedBy" | "updatedBy" | "originalFile" | "originalMime"> & { picture: boolean; original: boolean; copies: Copies };

export type ActResult = { ok: true } | { ok: false; error: string };

/** Substack Notes take images up to 8 MB. */
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_NOTE_CHARS = 10_000;
export const MAX_TITLE_CHARS = 200;
const MAX_THEME_CHARS = 40;

const shown = {
  id: substackPosts.id,
  title: substackPosts.title,
  kind: substackPosts.kind,
  theme: substackPosts.theme,
  link: substackPosts.link,
  picture: sql<boolean>`${substackPosts.file} is not null`,
  pictureName: substackPosts.pictureName,
  onSubstack: substackPosts.onSubstack,
  status: substackPosts.status,
  note: substackPosts.note,
  version: substackPosts.version,
  scheduledFor: substackPosts.scheduledFor,
  bufferId: substackPosts.bufferId,
  bufferFor: substackPosts.bufferFor,
  bufferClaimedAt: substackPosts.bufferClaimedAt,
  bufferError: substackPosts.bufferError,
  redraw: substackPosts.redraw,
  redrawNote: substackPosts.redrawNote,
  redrawnAt: substackPosts.redrawnAt,
  original: sql<boolean>`${substackPosts.originalFile} is not null`,
  noteDraft: substackPosts.noteDraft,
  noteDraftError: substackPosts.noteDraftError,
  uploadedByName: substackPosts.uploadedByName,
  uploadedAt: substackPosts.uploadedAt,
  updatedAt: substackPosts.updatedAt,
};

export async function listPosts(db: Db, statuses: SubstackPostStatus[]): Promise<SubstackPost[]> {
  return withCopies(db, await db.select(shown).from(substackPosts).where(inArray(substackPosts.status, statuses)).orderBy(desc(substackPosts.uploadedAt), desc(substackPosts.id)));
}

/** Each post with what Buffer holds for it on X and LinkedIn. */
async function withCopies<T extends { id: string }>(db: Db, posts: T[]): Promise<(T & { copies: Copies })[]> {
  const rows = posts.length ? await db.select().from(substackPostCopies).where(inArray(substackPostCopies.postId, posts.map((p) => p.id))) : [];
  const by = new Map<string, Copies>();
  for (const { postId, channel, ...copy } of rows) by.set(postId, { ...by.get(postId), [channel]: copy });
  return posts.map((p) => ({ ...p, copies: by.get(p.id) ?? {} }));
}

export async function countPosts(db: Db): Promise<Record<SubstackPostStatus, number>> {
  const rows = await db.select({ status: substackPosts.status, n: sql<number>`count(*)::int` }).from(substackPosts).groupBy(substackPosts.status);
  return { draft: 0, disliked: 0, liked: 0, scheduled: 0, posted: 0, ...Object.fromEntries(rows.map((r) => [r.status, r.n])) };
}

/** Its picture, or with `original` the one uploaded before the Dualis redraw replaced it. */
export async function postFile(db: Db, id: string, original = false): Promise<{ file: Buffer; mime: string; title: string } | null> {
  const [row] = await db
    .select({ file: original ? substackPosts.originalFile : substackPosts.file, mime: original ? substackPosts.originalMime : substackPosts.mime, title: substackPosts.title })
    .from(substackPosts)
    .where(eq(substackPosts.id, id));
  return row?.file && row.mime ? { file: row.file, mime: row.mime, title: row.title } : null;
}

export async function getPost(db: Db, id: string): Promise<SubstackPost | null> {
  const [post] = await withCopies(db, await db.select(shown).from(substackPosts).where(eq(substackPosts.id, id)));
  return post ?? null;
}

/** The type read from the file's first bytes, never from its name: only a picture Substack takes is stored and served. */
export function imageMime(file: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...file.subarray(from, to));
  if (file[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff) return "image/jpeg";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

/** « us-10y_yield.png » -> « us 10y yield ». */
export const titleFromFile = (name: string) => name.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").trim() || "Chart";

/** What a post is, as typed on its card. */
export type PostDetails = { kind: SubstackPostKind; theme: string; link: string };

function readDetails(d: PostDetails): PostDetails | string {
  const theme = d.theme.trim();
  const link = d.link.trim();
  if (!SUBSTACK_POST_KINDS.includes(d.kind)) return "Unknown format.";
  if (theme.length > MAX_THEME_CHARS) return `The theme must be ${MAX_THEME_CHARS} characters at most.`;
  // http(s) only: the link is opened from the page.
  if (link && !(URL.canParse(link) && /^https?:$/.test(new URL(link).protocol))) return "The link must start with https://";
  return { kind: d.kind, theme, link };
}

export async function addPost(
  db: Db,
  person: Person,
  o: { title: string; file: Uint8Array | null; note?: string } & Partial<PostDetails>,
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const title = o.title.trim();
  if (!title || title.length > MAX_TITLE_CHARS) return { ok: false, error: `The title must be 1 to ${MAX_TITLE_CHARS} characters.` };
  if (o.file && o.file.length > MAX_FILE_BYTES) return { ok: false, error: "The picture is over 8 MB, the most a Substack Note takes." };
  const mime = o.file && imageMime(o.file);
  if (o.file && !mime) return { ok: false, error: "Only PNG, JPG and WebP pictures can be uploaded." };
  const details = readDetails({ kind: o.kind ?? "chart", theme: o.theme ?? "", link: o.link ?? "" });
  if (typeof details === "string") return { ok: false, error: details };
  const note = (o.note ?? "").trim();
  if (note.length > MAX_NOTE_CHARS) return { ok: false, error: tooLong(note) };
  // The note may come later; the picture and the link may not.
  const lacks = missing({ ...details, note: note || "later", picture: o.file !== null });
  if (lacks) return { ok: false, error: lacks };
  const [row] = await db
    .insert(substackPosts)
    .values({ title, ...details, file: o.file && Buffer.from(o.file), mime, note, uploadedBy: person.userId, uploadedByName: person.name, updatedBy: person.userId })
    .returning({ id: substackPosts.id });
  return { ok: true, id: row!.id };
}

const WRITABLE: SubstackPostStatus[] = ["draft", "disliked", "liked"];
/** « capex (1).PNG » -> « capex »: how a file finds the post that waits for it. */
const pictureKey = (name: string) => name.replace(/\.[a-z0-9]+$/i, "").replace(/\s*\(\d+\)$/, "").trim().toLowerCase();

/** Gives its picture to a post that has none: the one named `id`, else the one waiting for a file of this name. Null = no such post. */
export async function givePicture(db: Db, person: Person, o: { id: string } | { fileName: string }, file: Uint8Array): Promise<{ ok: true; id: string } | { ok: false; error: string } | null> {
  if (file.length > MAX_FILE_BYTES) return { ok: false, error: "The picture is over 8 MB, the most a Substack Note takes." };
  const mime = imageMime(file);
  if (!mime) return { ok: false, error: "Only PNG, JPG and WebP pictures can be uploaded." };
  const [row] = await db
    .update(substackPosts)
    .set({ file: Buffer.from(file), mime, version: sql`${substackPosts.version} + 1`, updatedBy: person.userId, updatedAt: sql`now()` })
    .where(and("id" in o ? eq(substackPosts.id, o.id) : eq(substackPosts.pictureName, pictureKey(o.fileName)), isNull(substackPosts.file), inArray(substackPosts.status, WRITABLE)))
    .returning({ id: substackPosts.id });
  return row ? { ok: true, id: row.id } : null;
}

const tooLong = (note: string) => `The note is too long: ${note.length} characters, ${MAX_NOTE_CHARS} at most.`;
const CHANGED = "Someone changed this post since you opened it. Copy your text if you typed any, then reload the page.";

/** One act on the version the person saw, from the statuses it is allowed on; anything else changes nothing. */
async function act(db: Db, person: Person, id: string, version: number, from: SubstackPostStatus[], set: PgUpdateSetSource<typeof substackPosts>): Promise<ActResult> {
  const rows = await db
    .update(substackPosts)
    .set({ ...set, version: sql`${substackPosts.version} + 1`, updatedBy: person.userId, updatedAt: sql`now()` })
    .where(and(eq(substackPosts.id, id), eq(substackPosts.version, version), inArray(substackPosts.status, from)))
    .returning({ id: substackPosts.id });
  return rows.length ? { ok: true } : { ok: false, error: CHANGED };
}

/**
 * Like moves the chart to Notes; `draft` takes a like or a dislike back. Anyone signed in (Antoine 2026-12-24); approving stays Thierry's.
 * A Like also queues the chart's Dualis redraw, once (`desk/redraw.ts`), and the note Claude writes for a picture that has
 * none yet (`desk/note.ts`); taking the Like back before the runner starts cancels both.
 */
export async function judgePost(db: Db, person: Person, id: string, version: number, verdict: "liked" | "disliked" | "draft"): Promise<ActResult> {
  const redraw =
    verdict === "liked"
      ? sql`case when ${substackPosts.redraw} is null and ${substackPosts.kind} = 'chart' and ${substackPosts.file} is not null then 'queued' else ${substackPosts.redraw} end`
      : sql`case when ${substackPosts.redraw} = 'queued' then null else ${substackPosts.redraw} end`;
  const noteDraft =
    verdict === "liked"
      ? sql`case when ${substackPosts.noteDraft} is null and ${substackPosts.note} = '' and ${substackPosts.file} is not null then 'queued' else ${substackPosts.noteDraft} end`
      : sql`case when ${substackPosts.noteDraft} = 'queued' then null else ${substackPosts.noteDraft} end`;
  return act(db, person, id, version, ["draft", "disliked", "liked"], { status: verdict, redraw, noteDraft });
}

/** Its format, theme and link, until Thierry approves it. */
export async function saveDetails(db: Db, person: Person, id: string, version: number, d: PostDetails): Promise<ActResult> {
  const details = readDetails(d);
  if (typeof details === "string") return { ok: false, error: details };
  return act(db, person, id, version, ["draft", "disliked", "liked"], details);
}

export async function saveNote(db: Db, person: Person, id: string, version: number, text: string): Promise<ActResult> {
  const note = text.trim();
  if (note.length > MAX_NOTE_CHARS) return { ok: false, error: tooLong(note) };
  // Editable from the upload until Thierry approves it (Antoine 2026-12-24: « I should be able to modify the text »).
  return act(db, person, id, version, ["draft", "disliked", "liked"], { note });
}

/** Approves exactly the text on the screen; the post then waits for its place on the calendar. Anyone signed in (Antoine 2026-12-24: « not only Thierry should be able to press it »). */
export async function approvePost(db: Db, person: Person, id: string, version: number, text: string): Promise<ActResult> {
  const post = await getPost(db, id);
  if (!post) return { ok: false, error: CHANGED };
  const whole = { ...post, note: text.trim() };
  const lacks = missing(whole);
  if (lacks) return { ok: false, error: lacks };
  const sent = compose(whole).text;
  if (sent.length > MAX_NOTE_CHARS) return { ok: false, error: tooLong(sent) };
  return act(db, person, id, version, ["liked"], { note: whole.note, status: "scheduled", scheduledFor: null });
}

/** When a post scheduled in Substack itself really goes out, whatever the calendar says. */
const outAt = sql<Date>`coalesce(${substackPosts.bufferFor}, ${substackPosts.scheduledFor})`;

export type Move = { id: string; version: number; /** Null = off the calendar, back among the approved ones. */ at: Date | null };

/** Puts approved posts at their places on the calendar, all of them or none (a shuffle, a swap). Substack follows only at the button. */
export async function placePosts(db: Db, person: Person, moves: Move[]): Promise<ActResult> {
  const now = new Date();
  if (moves.some((m) => m.at && !(m.at > now))) return { ok: false, error: "Pick a time in the future." };
  try {
    await db.transaction(async (tx) => {
      for (const m of moves) {
        const rows = await tx
          .update(substackPosts)
          .set({
            scheduledFor: m.at,
            // Scheduled in Substack itself: the time it really goes out is kept, only a person can change it there.
            bufferFor: sql`case when ${substackPosts.onSubstack} then coalesce(${substackPosts.bufferFor}, ${substackPosts.scheduledFor}) else ${substackPosts.bufferFor} end`,
            version: sql`${substackPosts.version} + 1`, updatedBy: person.userId, updatedAt: sql`now()`,
          })
          // One whose time on Substack has passed is already out.
          .where(and(eq(substackPosts.id, m.id), eq(substackPosts.version, m.version), eq(substackPosts.status, "scheduled"), or(isNull(substackPosts.bufferFor), gt(substackPosts.bufferFor, sql`now()`)), or(eq(substackPosts.onSubstack, false), gt(outAt, sql`now()`))))
          .returning({ id: substackPosts.id });
        if (!rows.length) throw new Changed();
      }
    });
  } catch (e) {
    if (e instanceof Changed) return { ok: false, error: "The calendar changed since you opened it: reload the page and try again." };
    throw e;
  }
  return { ok: true };
}
class Changed extends Error {}

/** Back to writing: an approved note is never edited in place, so what goes out is always what Thierry approved. One still in Buffer goes through `takeBack` (`buffer.ts`). */
export async function unschedulePost(db: Db, person: Person, id: string, version: number): Promise<ActResult> {
  const post = await getPost(db, id);
  if (post && inBuffer(post)) return { ok: false, error: "This post is scheduled in Buffer: it must be taken off there first." };
  return act(db, person, id, version, ["scheduled"], { status: "liked", scheduledFor: null, onSubstack: false, bufferFor: null, bufferClaimedAt: null, bufferError: null });
}

/** Someone gave a post its calendar time in Substack itself, or deleted it there (`deleted`, or one off the calendar): both agree again. */
export async function confirmMoved(db: Db, person: Person, id: string, version: number, deleted = false): Promise<ActResult> {
  const post = await getPost(db, id);
  if (!post || !substackStill(post) || post.bufferFor! <= new Date()) return { ok: false, error: CHANGED };
  // Deleted there: an approved post like any other, the button sends it through Buffer from now on.
  return act(db, person, id, version, ["scheduled"], { bufferFor: null, ...((deleted || !post.scheduledFor) && { onSubstack: false }) });
}

/** Substack published by itself the ones scheduled there, once their time has passed. Returns how many. */
export async function markOut(db: Db, now = new Date()): Promise<number> {
  const rows = await db
    .update(substackPosts)
    .set({ status: "posted", scheduledFor: outAt, version: sql`${substackPosts.version} + 1`, updatedAt: now })
    .where(and(eq(substackPosts.status, "scheduled"), eq(substackPosts.onSubstack, true), lte(outAt, now)))
    .returning({ id: substackPosts.id });
  return rows.length;
}

/** A post someone published in Substack by hand. */
export async function markPosted(db: Db, person: Person, id: string, version: number): Promise<ActResult> {
  const post = await getPost(db, id);
  if (post && inBuffer(post)) return { ok: false, error: "This post is scheduled in Buffer: it is marked posted by itself once it is out." };
  return act(db, person, id, version, ["scheduled"], { status: "posted", scheduledFor: post?.scheduledFor && post.scheduledFor < new Date() ? post.scheduledFor : new Date(), bufferClaimedAt: null, bufferError: null });
}
