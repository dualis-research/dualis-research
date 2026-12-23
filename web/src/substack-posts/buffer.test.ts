import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import { type BufferOptions, sendPost, syncPosted, takeBack } from "./buffer";
import { addPost, approvePost, getPost, judgePost, type Person, placePosts } from "./posts";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => ({ db, close } = await testDb()));
afterEach(() => close());

const thierry: Person = { userId: "t", name: "Thierry", approver: true };
const writer: Person = { userId: "w", name: "Writer", approver: false };
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
const HOUR = 3_600_000;
const inHours = (n: number) => new Date(Date.now() + n * HOUR);

/** A Buffer that remembers what it was asked; `answers` overrides one operation. */
function fakeBuffer(answers: Record<string, unknown> = {}) {
  const calls: { op: string; input?: Record<string, unknown> }[] = [];
  const fetchFake = (async (url: string, init: RequestInit) => {
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
    if (url.includes("uploads")) {
      calls.push({ op: "upload" });
      return json({ id: "asset1", status: "ready" }, 201);
    }
    const { query, variables } = JSON.parse(init.body as string) as { query: string; variables: { input?: Record<string, unknown> } };
    const op = /\{\s*(\w+)/.exec(query)![1]!;
    calls.push({ op, input: variables.input });
    const answer = answers[op];
    if (answer instanceof Error) throw answer;
    const ok: Record<string, unknown> = {
      account: { organizations: [{ id: "org" }] },
      channels: [{ id: "x", service: "twitter" }, { id: "sub", service: "substack" }],
      createPost: { __typename: "PostActionSuccess", post: { id: "buf1" } },
      editPost: { __typename: "PostActionSuccess", post: { id: "buf1" } },
      deletePost: { __typename: "DeletePostSuccess", id: "buf1" },
    };
    return json({ data: { [op]: answer ?? ok[op] } });
  }) as unknown as typeof fetch;
  const o: BufferOptions = { key: "k", fetch: fetchFake };
  return { o, calls, count: (op: string) => calls.filter((c) => c.op === op).length };
}

async function onCalendar(at: Date, extra: Partial<Parameters<typeof addPost>[2]> = {}) {
  const r = await addPost(db, writer, { title: "A", file: PNG, ...extra });
  if (!r.ok) throw new Error(r.error);
  await judgePost(db, thierry, r.id, 1, "liked");
  await approvePost(db, thierry, r.id, 2, "Text.");
  await placePosts(db, writer, [{ id: r.id, version: 3, at }]);
  return r.id;
}
const send = async (id: string, o: BufferOptions, person = thierry) => sendPost(db, person, id, (await getPost(db, id))!.version, o);
const move = async (id: string, at: Date | null) => placePosts(db, writer, [{ id, version: (await getPost(db, id))!.version, at }]);

describe("Substack through Buffer", () => {
  it("schedules once at the calendar time, moves it once it moved, and does nothing in between", async () => {
    const b = fakeBuffer();
    const at = inHours(5);
    const id = await onCalendar(at);
    expect((await send(id, b.o, writer)).ok).toBe(false);
    expect(await send(id, b.o)).toEqual({ ok: true });
    expect(b.calls.at(-1)).toMatchObject({ op: "createPost", input: { channelId: "sub", text: "Text.", mode: "customScheduled", dueAt: at.toISOString(), assets: [{ image: { id: "asset1" } }] } });
    expect(await getPost(db, id)).toMatchObject({ bufferId: "buf1", bufferFor: at, bufferClaimedAt: null });
    await send(id, b.o);
    expect(b.count("createPost") + b.count("editPost")).toBe(1);
    const later = inHours(30);
    await move(id, later);
    expect(await send(id, b.o)).toEqual({ ok: true });
    expect(b.calls.at(-1)).toMatchObject({ op: "editPost", input: { id: "buf1", dueAt: later.toISOString() } });
    await move(id, null);
    expect(await send(id, b.o)).toEqual({ ok: true });
    expect(b.count("deletePost")).toBe(1);
    expect(await getPost(db, id)).toMatchObject({ status: "scheduled", bufferId: null });
  });

  it("an article goes with its link card; a restack is never sent", async () => {
    const b = fakeBuffer();
    const link = "https://example.com/p/a";
    await send(await onCalendar(inHours(2), { file: null, kind: "article", link }), b.o);
    expect(b.calls.at(-1)!.input).toMatchObject({ metadata: { substack: { linkAttachment: { url: link } } } });
    expect(b.calls.at(-1)!.input).not.toHaveProperty("assets");
    const n = b.calls.length;
    await send(await onCalendar(inHours(3), { file: null, kind: "restack", link }), b.o);
    expect(b.calls).toHaveLength(n);
  });

  it("stops on a full queue and sends the post on a later click", async () => {
    const id = await onCalendar(inHours(5));
    const full = fakeBuffer({ createPost: { __typename: "LimitReachedError", message: "10 posts" } });
    expect(await send(id, full.o)).toMatchObject({ ok: false, stop: true });
    expect(await getPost(db, id)).toMatchObject({ bufferId: null, bufferClaimedAt: null });
    expect(await send(id, fakeBuffer().o)).toEqual({ ok: true });
  });

  it("never makes a post twice when Buffer did not confirm the first", async () => {
    const id = await onCalendar(inHours(5));
    expect((await send(id, fakeBuffer({ createPost: new TypeError("fetch failed") }).o)).ok).toBe(false);
    const b = fakeBuffer();
    expect((await send(id, b.o)).ok).toBe(false);
    expect(b.calls).toEqual([]);
  });

  it("going back to writing takes the post off Substack first, and stays put when that fails", async () => {
    const id = await onCalendar(inHours(5));
    await send(id, fakeBuffer().o);
    const v = (await getPost(db, id))!.version;
    expect((await takeBack(db, writer, id, v, null)).ok).toBe(false);
    expect((await takeBack(db, writer, id, v, fakeBuffer({ deletePost: new TypeError("fetch failed") }).o)).ok).toBe(false);
    expect((await getPost(db, id))!.status).toBe("scheduled");
    const b = fakeBuffer();
    expect(await takeBack(db, writer, id, v, b.o)).toEqual({ ok: true });
    expect(b.count("deletePost")).toBe(1);
    expect(await getPost(db, id)).toMatchObject({ status: "liked", bufferId: null });
  });

  it("marks posted what went out, and brings back what failed with its reason", async () => {
    const [a, c] = [await onCalendar(inHours(1)), await onCalendar(inHours(1))];
    for (const id of [a, c]) await send(id, fakeBuffer().o);
    const later = { now: () => inHours(2) };
    const sentAt = inHours(1);
    expect(await syncPosted(db, { ...fakeBuffer({ post: { status: "scheduled", sentAt: null, error: null } }).o, ...later })).toBe(0);
    expect(await syncPosted(db, { ...fakeBuffer({ post: { status: "error", sentAt: null, error: { message: "Reconnect Substack" } } }).o, ...later })).toBe(2);
    expect(await getPost(db, a)).toMatchObject({ status: "scheduled", scheduledFor: null, bufferId: null, bufferError: "Not posted: Reconnect Substack" });
    await move(a, inHours(1));
    await send(a, fakeBuffer().o);
    expect(await syncPosted(db, { ...fakeBuffer({ post: { status: "sent", sentAt: sentAt.toISOString(), error: null } }).o, ...later })).toBe(1);
    expect(await getPost(db, a)).toMatchObject({ status: "posted", scheduledFor: sentAt });
  });
});
