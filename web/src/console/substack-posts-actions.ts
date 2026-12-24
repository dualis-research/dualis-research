"use server";

import { revalidatePath } from "next/cache";
import { withWriteDb } from "@/db/write";
import type { Db } from "@/db/types";
import { type BufferOptions, sendPost, type SendResult, syncPosted, takeBack } from "@/substack-posts/buffer";
import { currentPerson } from "@/substack-posts/person";
import { nextSlot } from "./substack-calendar";
import { type ActResult, approvePost, listPosts, confirmMoved, judgePost, markOut, markPosted, type Person, placePosts, type PostDetails, saveDetails, saveNote } from "@/substack-posts/posts";

/** The acts of the « Substack posts » page (Thierry 2026-12-23). Signed-in users only; the approver's acts are checked in `posts.ts`. */
async function run(fn: (db: Db, person: Person) => Promise<ActResult>): Promise<ActResult> {
  const person = await currentPerson();
  if (!person) return { ok: false, error: "Sign in to the console first." };
  const r = await withWriteDb((db) => fn(db, person));
  if (r.ok) revalidatePath("/substack-posts", "layout");
  return r;
}

export async function judgeAction(id: string, version: number, verdict: "liked" | "disliked" | "draft"): Promise<ActResult> {
  if (!["liked", "disliked", "draft"].includes(verdict)) return { ok: false, error: "Unknown choice." };
  return run((db, p) => judgePost(db, p, id, version, verdict));
}

export async function saveNoteAction(id: string, version: number, text: string): Promise<ActResult> {
  return run((db, p) => saveNote(db, p, id, version, text));
}

export async function saveDetailsAction(id: string, version: number, details: PostDetails): Promise<ActResult> {
  return run((db, p) => saveDetails(db, p, id, version, details));
}

/** « Schedule » on Notes (Antoine 2026-12-24): Thierry's approval of this text, then the post's first fitting time on the calendar. Returns that time. */
export async function scheduleAction(id: string, version: number, text: string): Promise<ActResult & { at?: string }> {
  const person = await currentPerson();
  if (!person) return { ok: false, error: "Sign in to the console first." };
  const r = await withWriteDb(async (db): Promise<ActResult & { at?: string }> => {
    const approved = await approvePost(db, person, id, version, text);
    if (!approved.ok) return approved;
    const all = await listPosts(db, ["scheduled", "posted"]);
    const post = all.find((p) => p.id === id)!;
    const placed = all.flatMap((p) => (p.scheduledFor && p.id !== id ? [{ id: p.id, kind: p.kind, theme: p.theme, at: p.scheduledFor }] : []));
    // A minute ahead: the time must still be to come when it is saved.
    const at = nextSlot(post, placed, new Date(Date.now() + 60_000));
    // No time left in eight weeks: approved, waiting on the Schedule tab like before.
    if (!at) return { ok: true };
    const r = await placePosts(db, person, [{ id, version: post.version, at }]);
    return r.ok ? { ok: true, at: at.toISOString() } : r;
  });
  if (r.ok) revalidatePath("/substack-posts", "layout");
  return r;
}

/** `at` = an ISO instant: the browser turns the picked local time into it; null = off the calendar. */
export async function placeAction(moves: { id: string; version: number; at: string | null }[]): Promise<ActResult> {
  if (moves.length > 100) return { ok: false, error: "Too many posts at once." };
  return run((db, p) => placePosts(db, p, moves.map((m) => ({ ...m, at: m.at === null ? null : new Date(m.at) }))));
}

const buffer = (): BufferOptions | null => (process.env.BUFFER_API_KEY ? { key: process.env.BUFFER_API_KEY } : null);

/** One post a call: the button sends them one after the other, a week of pictures would outlast one request. */
export async function sendAction(id: string, version: number): Promise<SendResult> {
  const person = await currentPerson();
  const o = buffer();
  if (!person || !o) return { ok: false, error: person ? "Buffer is not connected yet." : "Sign in to the console first.", stop: true };
  return withWriteDb((db) => sendPost(db, person, id, version, o));
}

/** Marks what went out since the last visit; true when something changed. */
export async function syncAction(): Promise<boolean> {
  if (!(await currentPerson())) return false;
  const o = buffer();
  return withWriteDb(async (db) => (await markOut(db)) + (o ? await syncPosted(db, o) : 0) > 0);
}

export async function unscheduleAction(id: string, version: number): Promise<ActResult> {
  return run((db, p) => takeBack(db, p, id, version, buffer()));
}

export async function confirmMovedAction(id: string, version: number, deleted: boolean): Promise<ActResult> {
  return run((db, p) => confirmMoved(db, p, id, version, deleted));
}

export async function markPostedAction(id: string, version: number): Promise<ActResult> {
  return run((db, p) => markPosted(db, p, id, version));
}
