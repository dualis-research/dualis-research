import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { substackPosts } from "@/db/schema/substack-posts";
import type { Db } from "@/db/types";
import { isUsageLimit } from "@/llm/usage-limit";
import { claude, type Env, fill, HERE, SONNET } from "./build";

/**
 * The note of a liked picture that has none yet (Antoine 2026-12-25: « when i like a picture i want you to write a comment
 * on the note in the same writing style as the other dualis substack post in the last 10 days »). The Like queues it
 * (`judgePost`); the desk runner writes one at a time: Sonnet looks at the picture beside the notes Dualis put out in the
 * last 10 days. It never replaces a note someone typed meanwhile, and stays editable until Thierry approves it.
 */

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const OPEN = ["draft", "disliked", "liked"] as const;
const STYLE_DAYS = 10;
/** Past this, Claude wrote a paragraph, not a note like the others. */
const MAX_CHARS = 600;

export type Written = { ok: true; note: string } | { ok: false; error: string };
type Claimed = { id: string; title: string; kind: string; theme: string; file: Buffer; mime: string };
export type Example = { kind: string; note: string };

/** A note `writing` when a run starts was cut off: back in the queue. */
export async function requeueStaleNotes(db: Db): Promise<void> {
  await db.update(substackPosts).set({ noteDraft: "queued" }).where(eq(substackPosts.noteDraft, "writing"));
}

export async function claimNote(db: Db): Promise<Claimed | null> {
  const [row] = await db
    .update(substackPosts)
    .set({ noteDraft: "writing" })
    .where(
      eq(
        substackPosts.id,
        sql`(select id from app.substack_posts where note_draft = 'queued' and status = 'liked' and file is not null order by updated_at limit 1 for update skip locked)`,
      ),
    )
    .returning({ id: substackPosts.id, title: substackPosts.title, kind: substackPosts.kind, theme: substackPosts.theme, file: substackPosts.file, mime: substackPosts.mime });
  return row?.file && row.mime ? { ...row, file: row.file, mime: row.mime } : null;
}

/** The notes approved or out over the last 10 days (their time on the calendar), newest first: the voice to copy. */
export async function styleExamples(db: Db): Promise<Example[]> {
  const at = sql`coalesce(${substackPosts.bufferFor}, ${substackPosts.scheduledFor})`;
  return db
    .select({ kind: substackPosts.kind, note: substackPosts.note })
    .from(substackPosts)
    .where(and(inArray(substackPosts.status, ["scheduled", "posted"]), ne(substackPosts.note, ""), sql`${at} >= now() - make_interval(days => ${STYLE_DAYS})`))
    .orderBy(sql`${at} desc`)
    .limit(40);
}

/** Dashes never go out (house rule); what is left must read as one short note. */
export function cleanNote(raw: string): Written {
  const note = raw
    .trim()
    .replace(/^["«“]+|["»”]+$/g, "")
    .replace(/\s*[—–]\s*/g, ", ")
    .trim();
  if (!note) return { ok: false, error: "Claude wrote no note." };
  if (note.length > MAX_CHARS) return { ok: false, error: `Claude wrote ${note.length} characters, more than a note.` };
  return { ok: true, note };
}

/** The note goes in only where nobody wrote one meanwhile. A usage limit queues it again. */
export async function finishNote(db: Db, id: string, r: Written): Promise<"done" | "failed" | "queued"> {
  if (!r.ok && isUsageLimit(r.error)) {
    await db.update(substackPosts).set({ noteDraft: "queued" }).where(eq(substackPosts.id, id));
    return "queued";
  }
  if (!r.ok) {
    await db.update(substackPosts).set({ noteDraft: "failed", noteDraftError: r.error.slice(0, 500) }).where(eq(substackPosts.id, id));
    return "failed";
  }
  const [written] = await db
    .update(substackPosts)
    .set({ note: r.note, noteDraft: "done", noteDraftError: null, version: sql`${substackPosts.version} + 1`, updatedBy: "desk", updatedAt: sql`now()` })
    .where(and(eq(substackPosts.id, id), eq(substackPosts.note, ""), inArray(substackPosts.status, [...OPEN])))
    .returning({ id: substackPosts.id });
  if (!written) await db.update(substackPosts).set({ noteDraft: "done" }).where(eq(substackPosts.id, id));
  return "done";
}

/** One Sonnet look at the picture in its own folder. Throws only on a Claude error (a usage limit included). */
export async function writeNote(env: Env, post: Claimed, examples: Example[], ask: typeof claude = claude): Promise<Written> {
  if (!examples.length) return { ok: false, error: `No Dualis note out in the last ${STYLE_DAYS} days to copy the voice from.` };
  const dir = join(env.work, "note", post.id);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const picture = `picture.${EXT[post.mime] ?? "png"}`;
  await writeFile(join(dir, picture), post.file);
  const vars = {
    PICTURE: picture,
    KIND: post.kind,
    TITLE: post.title,
    THEME: post.theme || "none",
    EXAMPLES: examples.map((e) => `- (${e.kind}) ${e.note.replace(/\n+/g, " / ")}`).join("\n"),
  };
  const prompt = fill(await readFile(join(HERE, "note_prompt.md"), "utf8"), vars);
  return cleanNote(await ask(env, { prompt, model: SONNET, tools: ["Read"], cwd: dir, log: join(dir, "note.jsonl") }));
}

/** Every queued note, one after the other. */
export async function runNotes(db: Db, env: Env, write: typeof writeNote = writeNote): Promise<string[]> {
  await requeueStaleNotes(db);
  const examples = await styleExamples(db);
  const done: string[] = [];
  for (let post = await claimNote(db); post; post = await claimNote(db)) {
    console.log(`[desk] writing the note of « ${post.title} » (${post.id})`);
    const r = await write(env, post, examples).catch((err: unknown): Written => ({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    const status = await finishNote(db, post.id, r);
    done.push(status);
    if (status === "queued") break;
  }
  return done;
}
