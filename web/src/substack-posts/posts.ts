import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { type SubstackPostStatus, substackPosts } from "@/db/schema/substack-posts";
import type { Db } from "@/db/types";

/** Reads and writes of the « Substack posts » page (`app.substack_posts`). Who may do what is checked by the caller's `Person`. */

export type Person = { userId: string; name: string; /** Thierry: the one who likes, dislikes and approves. */ approver: boolean };

/** One post as the page shows it, without its file (`/api/substack-posts/<id>` streams it). */
export type SubstackPost = Omit<typeof substackPosts.$inferSelect, "file" | "mime" | "uploadedBy" | "updatedBy">;

export type ActResult = { ok: true } | { ok: false; error: string };

/** Substack Notes take images up to 8 MB. */
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_NOTE_CHARS = 10_000;
export const MAX_TITLE_CHARS = 200;

const shown = {
  id: substackPosts.id,
  title: substackPosts.title,
  status: substackPosts.status,
  note: substackPosts.note,
  version: substackPosts.version,
  scheduledFor: substackPosts.scheduledFor,
  uploadedByName: substackPosts.uploadedByName,
  uploadedAt: substackPosts.uploadedAt,
  updatedAt: substackPosts.updatedAt,
};

export async function listPosts(db: Db, statuses: SubstackPostStatus[]): Promise<SubstackPost[]> {
  return db.select(shown).from(substackPosts).where(inArray(substackPosts.status, statuses)).orderBy(desc(substackPosts.uploadedAt), desc(substackPosts.id));
}

export async function countPosts(db: Db): Promise<Record<SubstackPostStatus, number>> {
  const rows = await db.select({ status: substackPosts.status, n: sql<number>`count(*)::int` }).from(substackPosts).groupBy(substackPosts.status);
  return { draft: 0, disliked: 0, liked: 0, scheduled: 0, posted: 0, ...Object.fromEntries(rows.map((r) => [r.status, r.n])) };
}

export async function postFile(db: Db, id: string): Promise<{ file: Buffer; mime: string; title: string } | null> {
  const [row] = await db.select({ file: substackPosts.file, mime: substackPosts.mime, title: substackPosts.title }).from(substackPosts).where(eq(substackPosts.id, id));
  return row ?? null;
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

export async function addPost(db: Db, person: Person, o: { title: string; file: Uint8Array; note?: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const title = o.title.trim();
  if (!title || title.length > MAX_TITLE_CHARS) return { ok: false, error: `The title must be 1 to ${MAX_TITLE_CHARS} characters.` };
  if (o.file.length > MAX_FILE_BYTES) return { ok: false, error: "The picture is over 8 MB, the most a Substack Note takes." };
  const mime = imageMime(o.file);
  if (!mime) return { ok: false, error: "Only PNG, JPG and WebP pictures can be uploaded." };
  const note = (o.note ?? "").trim();
  if (note.length > MAX_NOTE_CHARS) return { ok: false, error: tooLong(note) };
  const [row] = await db
    .insert(substackPosts)
    .values({ title, file: Buffer.from(o.file), mime, note, uploadedBy: person.userId, uploadedByName: person.name, updatedBy: person.userId })
    .returning({ id: substackPosts.id });
  return { ok: true, id: row!.id };
}

const tooLong = (note: string) => `The note is too long: ${note.length} characters, ${MAX_NOTE_CHARS} at most.`;
const CHANGED = "Someone changed this post since you opened it. Copy your text if you typed any, then reload the page.";
const APPROVER_ONLY = "Only Thierry can do this.";

/** One act on the version the person saw, from the statuses it is allowed on; anything else changes nothing. */
async function act(db: Db, person: Person, id: string, version: number, from: SubstackPostStatus[], set: Partial<typeof substackPosts.$inferInsert>): Promise<ActResult> {
  const rows = await db
    .update(substackPosts)
    .set({ ...set, version: sql`${substackPosts.version} + 1`, updatedBy: person.userId, updatedAt: sql`now()` })
    .where(and(eq(substackPosts.id, id), eq(substackPosts.version, version), inArray(substackPosts.status, from)))
    .returning({ id: substackPosts.id });
  return rows.length ? { ok: true } : { ok: false, error: CHANGED };
}

/** Like moves the chart to Notes; `draft` takes a like or a dislike back. */
export async function judgePost(db: Db, person: Person, id: string, version: number, verdict: "liked" | "disliked" | "draft"): Promise<ActResult> {
  if (!person.approver) return { ok: false, error: APPROVER_ONLY };
  return act(db, person, id, version, ["draft", "disliked", "liked"], { status: verdict });
}

export async function saveNote(db: Db, person: Person, id: string, version: number, text: string): Promise<ActResult> {
  const note = text.trim();
  if (note.length > MAX_NOTE_CHARS) return { ok: false, error: tooLong(note) };
  return act(db, person, id, version, ["liked"], { note });
}

/** Approves exactly the text on Thierry's screen, at the time he picked. */
export async function approvePost(db: Db, person: Person, id: string, version: number, text: string, when: Date): Promise<ActResult> {
  if (!person.approver) return { ok: false, error: APPROVER_ONLY };
  const note = text.trim();
  if (!note) return { ok: false, error: "Write the note first." };
  if (note.length > MAX_NOTE_CHARS) return { ok: false, error: tooLong(note) };
  if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) return { ok: false, error: "Pick a time in the future." };
  return act(db, person, id, version, ["liked"], { note, status: "scheduled", scheduledFor: when });
}

/** Back to writing: an approved note is never edited in place, so what goes out is always what Thierry approved. */
export async function unschedulePost(db: Db, person: Person, id: string, version: number): Promise<ActResult> {
  return act(db, person, id, version, ["scheduled"], { status: "liked", scheduledFor: null });
}

export async function markPosted(db: Db, person: Person, id: string, version: number): Promise<ActResult> {
  return act(db, person, id, version, ["scheduled"], { status: "posted" });
}
