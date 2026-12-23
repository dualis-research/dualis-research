"use server";

import { revalidatePath } from "next/cache";
import { withWriteDb } from "@/db/write";
import type { Db } from "@/db/types";
import { currentPerson } from "@/substack-posts/person";
import { type ActResult, approvePost, judgePost, markPosted, type Person, saveNote, unschedulePost } from "@/substack-posts/posts";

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

/** `when` = an ISO instant: the browser turns the picked local time into it. */
export async function approveAction(id: string, version: number, text: string, when: string): Promise<ActResult> {
  return run((db, p) => approvePost(db, p, id, version, text, new Date(when)));
}

export async function unscheduleAction(id: string, version: number): Promise<ActResult> {
  return run((db, p) => unschedulePost(db, p, id, version));
}

export async function markPostedAction(id: string, version: number): Promise<ActResult> {
  return run((db, p) => markPosted(db, p, id, version));
}
