import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import { addPost, approvePost, countPosts, judgePost, listPosts, markPosted, MAX_FILE_BYTES, type Person, placePosts, postFile, saveDetails, saveNote, titleFromFile, unschedulePost } from "./posts";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => ({ db, close } = await testDb()));
afterEach(() => close());

const writer: Person = { userId: "user_writer", name: "Writer", approver: false };
const thierry: Person = { userId: "user_thierry", name: "Thierry", approver: true };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const tomorrow = () => new Date(Date.now() + 86_400_000);

async function upload(title = "Copper") {
  const r = await addPost(db, writer, { title, file: PNG });
  if (!r.ok) throw new Error(r.error);
  return r.id;
}
const post = async (id: string) => (await listPosts(db, ["draft", "disliked", "liked", "scheduled", "posted"])).find((p) => p.id === id)!;

describe("Substack posts", () => {
  it("goes from upload to like, note, approval and posted", async () => {
    const id = await upload();
    expect(await postFile(db, id)).toMatchObject({ mime: "image/png", title: "Copper", file: Buffer.from(PNG) });
    expect(await judgePost(db, thierry, id, 1, "liked")).toEqual({ ok: true });
    expect(await saveNote(db, writer, id, 2, " Copper is up. ")).toEqual({ ok: true });
    expect((await post(id)).note).toBe("Copper is up.");
    const when = tomorrow();
    expect(await approvePost(db, thierry, id, 3, "Copper is up 4%.")).toEqual({ ok: true });
    expect(await post(id)).toMatchObject({ status: "scheduled", scheduledFor: null });
    expect(await placePosts(db, writer, [{ id, version: 4, at: when }])).toEqual({ ok: true });
    expect(await post(id)).toMatchObject({ status: "scheduled", note: "Copper is up 4%.", scheduledFor: when });
    expect(await markPosted(db, writer, id, 5)).toEqual({ ok: true });
    expect(await countPosts(db)).toEqual({ draft: 0, disliked: 0, liked: 0, scheduled: 0, posted: 1 });
  });

  it("anyone likes, dislikes and approves", async () => {
    const id = await upload();
    expect(await judgePost(db, writer, id, 1, "liked")).toEqual({ ok: true });
    expect(await approvePost(db, writer, id, 2, "Text.")).toEqual({ ok: true });
    expect((await post(id)).status).toBe("scheduled");
  });

  it("refuses an act on an older version, so nobody's text is overwritten or approved unseen", async () => {
    const id = await upload();
    await judgePost(db, thierry, id, 1, "liked");
    await saveNote(db, writer, id, 2, "New text.");
    expect((await saveNote(db, writer, id, 2, "Other text.")).ok).toBe(false);
    expect((await approvePost(db, thierry, id, 2, "Old text.")).ok).toBe(false);
    expect(await post(id)).toMatchObject({ status: "liked", note: "New text." });
  });

  it("a draft's note can be edited before Thierry likes it", async () => {
    const id = await upload();
    expect(await saveNote(db, writer, id, 1, " Draft text. ")).toEqual({ ok: true });
    expect(await post(id)).toMatchObject({ status: "draft", note: "Draft text." });
  });

  it("an approved note cannot be edited until it is unscheduled", async () => {
    const id = await upload();
    await judgePost(db, thierry, id, 1, "liked");
    expect((await approvePost(db, thierry, id, 2, "  ")).ok).toBe(false);
    await approvePost(db, thierry, id, 2, "Text.");
    expect((await saveNote(db, writer, id, 3, "Sneaky.")).ok).toBe(false);
    expect(await unschedulePost(db, writer, id, 3)).toEqual({ ok: true });
    expect(await post(id)).toMatchObject({ status: "liked", note: "Text.", scheduledFor: null });
  });

  it("a dislike can be taken back; a file that is no picture, or too big, is refused", async () => {
    const id = await upload();
    await judgePost(db, thierry, id, 1, "disliked");
    expect(await listPosts(db, ["draft"])).toHaveLength(0);
    await judgePost(db, thierry, id, 2, "draft");
    expect(await listPosts(db, ["draft"])).toHaveLength(1);
    // [x] on Notes: a liked one goes straight to Disliked.
    await judgePost(db, thierry, id, 3, "liked");
    expect(await judgePost(db, writer, id, 4, "disliked")).toEqual({ ok: true });
    expect(await post(id)).toMatchObject({ status: "disliked" });
    expect((await addPost(db, writer, { title: "x", file: new TextEncoder().encode("<svg onload=alert(1)>") })).ok).toBe(false);
    const big = new Uint8Array(MAX_FILE_BYTES + 1);
    big.set(PNG);
    expect((await addPost(db, writer, { title: "x", file: big })).ok).toBe(false);
    expect(titleFromFile("us-10y_yield.png")).toBe("us 10y yield");
  });

  it("moves several posts together or not at all, never into the past", async () => {
    const [a, b] = [await upload("A"), await upload("B")];
    for (const id of [a, b]) {
      await judgePost(db, thierry, id, 1, "liked");
      await approvePost(db, thierry, id, 2, "Text.");
    }
    const at = tomorrow();
    expect((await placePosts(db, writer, [{ id: a, version: 3, at }, { id: b, version: 2, at }])).ok).toBe(false);
    expect((await post(a)).scheduledFor).toBeNull();
    expect((await placePosts(db, writer, [{ id: a, version: 3, at: new Date(Date.now() - 1000) }])).ok).toBe(false);
    expect(await placePosts(db, writer, [{ id: a, version: 3, at }, { id: b, version: 3, at }])).toEqual({ ok: true });
  });

  it("takes restacks and articles by their link, without a picture; a chart needs one", async () => {
    const add = (o: object) => addPost(db, writer, { title: "x", file: null, ...o });
    expect((await add({ kind: "chart" })).ok).toBe(false);
    expect((await add({ kind: "restack" })).ok).toBe(false);
    expect((await add({ kind: "restack", link: "javascript:alert(1)" })).ok).toBe(false);
    const r = await add({ kind: "restack", link: "https://example.com/p/a" });
    if (!r.ok) throw new Error(r.error);
    expect(await postFile(db, r.id)).toBeNull();
    expect(await saveDetails(db, writer, r.id, 1, { kind: "article", theme: " Rates ", link: "https://example.com/p/b" })).toEqual({ ok: true });
    expect(await post(r.id)).toMatchObject({ kind: "article", theme: "Rates", picture: false });
  });
});
