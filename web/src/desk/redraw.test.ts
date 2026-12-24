import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/types";
import { addPost, judgePost, listPosts, type Person, postFile } from "@/substack-posts/posts";
import { testDb } from "@/test/db";
import type { Env } from "./build";
import { type Redrawn, runRedraws } from "./redraw";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => ({ db, close } = await testDb()));
afterEach(() => close());

const me: Person = { userId: "user_a", name: "Antoine", approver: false };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const DUALIS = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);
const env: Env = { docs: "", work: "", python: "", token: "" };
const post = async (id: string) => (await listPosts(db, ["draft", "disliked", "liked", "scheduled", "posted"])).find((p) => p.id === id)!;

async function liked(title = "Copper") {
  const r = await addPost(db, me, { title, file: PNG });
  if (!r.ok) throw new Error(r.error);
  expect(await judgePost(db, me, r.id, 1, "liked")).toEqual({ ok: true });
  return r.id;
}

describe("Dualis redraw on Like", () => {
  it("a Like queues it once, taking the Like back before it starts cancels it", async () => {
    const id = await liked();
    expect((await post(id)).redraw).toBe("queued");
    expect(await judgePost(db, me, id, 2, "draft")).toEqual({ ok: true });
    expect((await post(id)).redraw).toBeNull();
    expect(await runRedraws(db, env, async () => ({ ok: true, file: DUALIS, note: "" }))).toEqual([]);
  });

  it("a checked chart replaces the picture and the upload is kept", async () => {
    const id = await liked();
    expect(await runRedraws(db, env, async () => ({ ok: true, file: DUALIS, note: "Checked against: FRED" }))).toEqual(["done"]);
    expect(await post(id)).toMatchObject({ redraw: "done", redrawNote: "Checked against: FRED", original: true, status: "liked" });
    expect((await postFile(db, id))!.file).toEqual(DUALIS);
    expect((await postFile(db, id, true))!.file).toEqual(Buffer.from(PNG));
    // Liked again later: never redrawn twice.
    expect(await judgePost(db, me, id, 2, "draft")).toEqual({ ok: true });
    expect(await judgePost(db, me, id, 3, "liked")).toEqual({ ok: true });
    expect((await post(id)).redraw).toBe("done");
  });

  it("no real numbers = the original stays, with why; a usage limit queues it again", async () => {
    const id = await liked();
    const none = async (): Promise<Redrawn> => ({ ok: false, note: "NO DATA: NBS monthly retail sales" });
    expect(await runRedraws(db, env, none)).toEqual(["failed"]);
    expect(await post(id)).toMatchObject({ redraw: "failed", redrawNote: "NO DATA: NBS monthly retail sales", original: false });
    expect((await postFile(db, id))!.file).toEqual(Buffer.from(PNG));

    const other = await liked("Rates");
    expect(await runRedraws(db, env, async () => { throw new Error("Claude opus failed: You have hit your session limit"); })).toEqual(["queued"]);
    expect((await post(other)).redraw).toBe("queued");
  });
});
