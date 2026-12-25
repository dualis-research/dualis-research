import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { substackPosts } from "@/db/schema/substack-posts";
import type { Db } from "@/db/types";
import { addPost, judgePost, listPosts, type Person, saveNote } from "@/substack-posts/posts";
import { testDb } from "@/test/db";
import type { Env } from "./build";
import { cleanNote, runNotes, styleExamples, type Written } from "./note";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => ({ db, close } = await testDb()));
afterEach(() => close());

const me: Person = { userId: "user_a", name: "Antoine", approver: false };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const env: Env = { docs: "", work: "", python: "", token: "" };
const post = async (id: string) => (await listPosts(db, ["draft", "disliked", "liked", "scheduled", "posted"])).find((p) => p.id === id)!;

async function liked(title = "Copper") {
  const r = await addPost(db, me, { title, file: PNG });
  if (!r.ok) throw new Error(r.error);
  expect(await judgePost(db, me, r.id, 1, "liked")).toEqual({ ok: true });
  return r.id;
}

async function out(note: string, daysAgo: number) {
  const r = await addPost(db, me, { title: note, file: PNG });
  if (!r.ok) throw new Error(r.error);
  await db.update(substackPosts).set({ note, status: "posted", scheduledFor: sql`now() - make_interval(days => ${daysAgo})` }).where(eq(substackPosts.id, r.id));
}

describe("Note written on Like", () => {
  it("a Like queues it, taking the Like back cancels it", async () => {
    const id = await liked();
    expect((await post(id)).noteDraft).toBe("queued");
    expect(await judgePost(db, me, id, 2, "draft")).toEqual({ ok: true });
    expect((await post(id)).noteDraft).toBeNull();
    expect(await runNotes(db, env, async () => ({ ok: true, note: "x" }))).toEqual([]);
  });

  it("writes the note in the voice of the last 10 days only", async () => {
    await out("2027 will be the year of cyber.", 3);
    await out("An old one.", 20);
    expect((await styleExamples(db)).map((e) => e.note)).toEqual(["2027 will be the year of cyber."]);
    const id = await liked();
    let seen: string[] = [];
    const write = async (_e: Env, _p: unknown, ex: { note: string }[]): Promise<Written> => ((seen = ex.map((e) => e.note)), { ok: true, note: "Who is left to buy?" });
    expect(await runNotes(db, env, write)).toEqual(["done"]);
    expect(seen).toEqual(["2027 will be the year of cyber."]);
    expect(await post(id)).toMatchObject({ note: "Who is left to buy?", noteDraft: "done", status: "liked", version: 3 });
  });

  it("never replaces a note someone typed meanwhile; a usage limit queues it again", async () => {
    const id = await liked();
    expect(await saveNote(db, me, id, 2, "Mine.")).toEqual({ ok: true });
    // Typed after the Like: nothing left to write, nothing queued.
    expect((await post(id)).noteDraft).toBe("queued");
    expect(await runNotes(db, env, async () => ({ ok: true, note: "Claude's." }))).toEqual(["done"]);
    expect((await post(id)).note).toBe("Mine.");

    const other = await liked("Rates");
    expect(await runNotes(db, env, async () => { throw new Error("Claude sonnet failed: You have hit your session limit"); })).toEqual(["queued"]);
    expect((await post(other)).noteDraft).toBe("queued");
  });

  it("a post that already has a note is not queued", async () => {
    const r = await addPost(db, me, { title: "Quote", file: PNG });
    if (!r.ok) throw new Error(r.error);
    expect(await saveNote(db, me, r.id, 1, "Griffin on pods.")).toEqual({ ok: true });
    expect(await judgePost(db, me, r.id, 2, "liked")).toEqual({ ok: true });
    expect((await post(r.id)).noteDraft).toBeNull();
  });

  it("cleans dashes and quotes, refuses empty or long text", () => {
    expect(cleanNote(" \"Cheap — for a reason.\" ")).toEqual({ ok: true, note: "Cheap, for a reason." });
    expect(cleanNote("  ")).toMatchObject({ ok: false });
    expect(cleanNote("a".repeat(700))).toMatchObject({ ok: false });
  });
});
