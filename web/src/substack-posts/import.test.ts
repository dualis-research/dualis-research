import { afterEach, beforeEach, expect, it } from "vitest";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import { substackStill, toSendOn } from "./compose";
import { type ImportedPost, importPosts } from "./import";
import { approvePost, confirmMoved, givePicture, judgePost, listPosts, markOut, type Person, placePosts, postFile, unschedulePost } from "./posts";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => ({ db, close } = await testDb()));
afterEach(() => close());

const thierry: Person = { userId: "user_thierry", name: "Thierry", approver: true };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const base: ImportedPost = { key: "copper", title: "Copper", kind: "chart", theme: "Energy", note: "Copper is up.", status: "draft", from: "Chartbook" };
const all = () => listPosts(db, ["draft", "disliked", "liked", "scheduled", "posted"]);

it("brings each post in once and leaves what was changed since", async () => {
  expect(await importPosts(db, [base, { ...base, key: "gas" }])).toEqual({ added: 2, pictures: 0 });
  const [first] = await all();
  await judgePost(db, thierry, first!.id, 1, "disliked");
  expect(await importPosts(db, [base, { ...base, key: "gas" }, { ...base, key: "oil" }])).toEqual({ added: 1, pictures: 0 });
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

it("never sends a post Substack already holds, and marks it posted once its time has passed", async () => {
  const at = new Date(Date.now() + 3_600_000);
  await importPosts(db, [{ ...base, status: "on-substack", at: at.toISOString(), file: PNG }]);
  const [p] = await all();
  expect(p).toMatchObject({ status: "scheduled", scheduledFor: at, onSubstack: true });
  expect(toSendOn(p!, "substack", new Date())).toBeNull();
  expect(await markOut(db)).toBe(0);
  expect(await markOut(db, new Date(at.getTime() + 1))).toBe(1);
  expect((await all())[0]).toMatchObject({ status: "posted", scheduledFor: at });
});

it("moves a post Substack holds on the calendar only, and keeps the time it really goes out", async () => {
  const at = new Date(Date.now() + 3_600_000);
  const later = new Date(at.getTime() + 3_600_000);
  await importPosts(db, [{ ...base, status: "on-substack", at: at.toISOString(), file: PNG }]);
  const { id } = (await all())[0]!;
  expect(await placePosts(db, thierry, [{ id, version: 1, at: later }])).toEqual({ ok: true });
  let [p] = await all();
  expect([p!.scheduledFor, substackStill(p!), toSendOn(p!, "substack", new Date())]).toEqual([later, at, null]);
  // Moved again: still the time Substack holds. Back at that time: both agree.
  await placePosts(db, thierry, [{ id, version: 2, at: null }]);
  expect(substackStill((await all())[0]!)).toEqual(at);
  await placePosts(db, thierry, [{ id, version: 3, at }]);
  expect(substackStill((await all())[0]!)).toBeNull();
  await placePosts(db, thierry, [{ id, version: 4, at: later }]);
  expect(await confirmMoved(db, thierry, id, 5)).toEqual({ ok: true });
  [p] = await all();
  expect([p!.scheduledFor, substackStill(p!)]).toEqual([later, null]);
  expect(await markOut(db, new Date(at.getTime() + 1))).toBe(0);
  await placePosts(db, thierry, [{ id, version: 6, at }]);
  expect(await markOut(db, new Date(later.getTime() + 1))).toBe(1);
  expect((await all())[0]).toMatchObject({ status: "posted", scheduledFor: later });
});

it("a post Substack already sent no longer moves", async () => {
  await importPosts(db, [{ ...base, status: "on-substack", at: new Date(Date.now() - 1000).toISOString(), file: PNG }]);
  const [p] = await all();
  expect((await placePosts(db, thierry, [{ id: p!.id, version: 1, at: new Date(Date.now() + 3_600_000) }])).ok).toBe(false);
});

it("a post removed from Substack by hand is written and approved again like any other", async () => {
  await importPosts(db, [{ ...base, status: "on-substack", at: new Date(Date.now() + 3_600_000).toISOString(), file: PNG }]);
  const [p] = await all();
  expect(await unschedulePost(db, thierry, p!.id, 1)).toEqual({ ok: true });
  expect((await all())[0]).toMatchObject({ status: "liked", onSubstack: false, scheduledFor: null });
});

it("gives a post already there its picture, and leaves one that has a picture or is approved", async () => {
  const other = new Uint8Array([...PNG, 4]);
  await importPosts(db, [base, { ...base, key: "gas", file: PNG }, { ...base, key: "card", kind: "book", status: "liked" }]);
  const card = (await all()).find((p) => p.pictureName === "card")!;
  expect(await approvePost(db, thierry, card.id, 1, "Text.")).toEqual({ ok: true });
  expect(await importPosts(db, [{ ...base, note: "Changed.", file: other }, { ...base, key: "gas", file: other }, { ...base, key: "card", file: other }])).toEqual({ added: 0, pictures: 1 });
  const posts = Object.fromEntries((await all()).map((p) => [p.pictureName, p]));
  expect(posts.copper).toMatchObject({ picture: true, note: "Copper is up.", status: "draft" });
  expect((await postFile(db, posts.gas!.id))!.file.length).toBe(PNG.length);
  expect(posts.card).toMatchObject({ picture: false, status: "scheduled" });
});

it("once a person removed it from Substack, a post taken off the calendar is the button's to send again", async () => {
  const later = new Date(Date.now() + 7_200_000);
  await importPosts(db, [{ ...base, status: "on-substack", at: new Date(Date.now() + 3_600_000).toISOString(), file: PNG }]);
  const { id } = (await all())[0]!;
  await placePosts(db, thierry, [{ id, version: 1, at: null }]);
  expect(await confirmMoved(db, thierry, id, 2)).toEqual({ ok: true });
  expect((await all())[0]).toMatchObject({ status: "scheduled", onSubstack: false, scheduledFor: null, bufferFor: null });
  await placePosts(db, thierry, [{ id, version: 3, at: later }]);
  expect(toSendOn((await all())[0]!, "substack", new Date())).toBe("create");
});

it("a post moved here and deleted in Substack is the button's to send at its new time", async () => {
  const later = new Date(Date.now() + 7_200_000);
  await importPosts(db, [{ ...base, status: "on-substack", at: new Date(Date.now() + 3_600_000).toISOString(), file: PNG }]);
  const { id } = (await all())[0]!;
  // Substack still holds it: never sent twice.
  await placePosts(db, thierry, [{ id, version: 1, at: later }]);
  expect(toSendOn((await all())[0]!, "substack", new Date())).toBeNull();
  expect(await confirmMoved(db, thierry, id, 2, true)).toEqual({ ok: true });
  expect((await all())[0]).toMatchObject({ onSubstack: false, scheduledFor: later, bufferFor: null });
  expect(toSendOn((await all())[0]!, "substack", new Date())).toBe("create");
});
