import { afterEach, beforeEach, expect, it } from "vitest";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import { toSend } from "./compose";
import { type ImportedPost, importPosts } from "./import";
import { approvePost, givePicture, judgePost, listPosts, markOut, type Person, placePosts, unschedulePost } from "./posts";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => ({ db, close } = await testDb()));
afterEach(() => close());

const thierry: Person = { userId: "user_thierry", name: "Thierry", approver: true };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const base: ImportedPost = { key: "copper", title: "Copper", kind: "chart", theme: "Energy", note: "Copper is up.", status: "draft", from: "Chartbook" };
const all = () => listPosts(db, ["draft", "disliked", "liked", "scheduled", "posted"]);

it("brings each post in once and leaves what was changed since", async () => {
  expect(await importPosts(db, [base, { ...base, key: "gas" }])).toBe(2);
  const [first] = await all();
  await judgePost(db, thierry, first!.id, 1, "disliked");
  expect(await importPosts(db, [base, { ...base, key: "gas" }, { ...base, key: "oil" }])).toBe(1);
  expect((await all()).map((p) => p.status).sort()).toEqual(["disliked", "draft", "draft"]);
});

it("puts an uploaded picture on the post that waits for that file, once", async () => {
  await importPosts(db, [{ ...base, status: "liked" }]);
  const [p] = await all();
  expect(await approvePost(db, thierry, p!.id, 1, "Text.")).toMatchObject({ ok: false });
  expect(await givePicture(db, thierry, { fileName: "other.png" }, PNG)).toBeNull();
  expect(await givePicture(db, thierry, { fileName: "Copper (1).png" }, PNG)).toEqual({ ok: true, id: p!.id });
  expect(await givePicture(db, thierry, { id: p!.id }, PNG)).toBeNull();
  expect(await approvePost(db, thierry, p!.id, 2, "Text.")).toEqual({ ok: true });
});

it("never sends or moves a post Substack already holds, and marks it posted once its time has passed", async () => {
  const at = new Date(Date.now() + 3_600_000);
  await importPosts(db, [{ ...base, status: "on-substack", at: at.toISOString(), file: PNG }]);
  const [p] = await all();
  expect(p).toMatchObject({ status: "scheduled", scheduledFor: at, onSubstack: true });
  expect(toSend(p!, new Date())).toBeNull();
  expect((await placePosts(db, thierry, [{ id: p!.id, version: 1, at: null }])).ok).toBe(false);
  expect(await markOut(db)).toBe(0);
  expect(await markOut(db, new Date(at.getTime() + 1))).toBe(1);
  expect((await all())[0]).toMatchObject({ status: "posted", scheduledFor: at });
});

it("a post removed from Substack by hand is written and approved again like any other", async () => {
  await importPosts(db, [{ ...base, status: "on-substack", at: new Date(Date.now() + 3_600_000).toISOString(), file: PNG }]);
  const [p] = await all();
  expect(await unschedulePost(db, thierry, p!.id, 1)).toEqual({ ok: true });
  expect((await all())[0]).toMatchObject({ status: "liked", onSubstack: false, scheduledFor: null });
});
