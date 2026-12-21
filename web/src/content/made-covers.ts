import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { fetches } from "@/db/schema/bronze";
import { madeCovers } from "@/db/schema/content";
import { runSources, runs } from "@/db/schema/ops";
import type { Db } from "@/db/types";

/**
 * Every cover Thierry's Claude makes with the connector's `make_cover` is recorded (Thierry 2026-12-21: « the site
 * [should] use the same photo, automatically, with no follow-up PR each time »; the photo cannot be read back from the
 * Substack image, a rendered PNG Substack hosts itself). Recorded like every connector act: one ops run (trigger
 * "console"), one bronze row per tool call, one silver row per cover (the same cover made twice = one row).
 * `cover-photos` then gives a new article the photo of the cover made for it (`cover-photos/match.ts`).
 */
export const MADE_COVERS_DIMENSION = "made-covers";
export const MADE_COVERS_SOURCE = "claude-desktop";

export type MadeCoverInput = {
  title: string;
  shelf: string;
  /** YYYY-MM-DD, the date printed on the cover. */
  date: string;
  photo: { url: string; credit: string; link: string } | null;
  /** The picture asked for (format, size, credit burned): kept in bronze only. */
  picture?: Record<string, unknown>;
};

export function madeCoverId(c: Pick<MadeCoverInput, "title" | "shelf" | "date" | "photo">): string {
  return createHash("sha256").update(JSON.stringify([c.title, c.shelf, c.date, c.photo?.url ?? null])).digest("hex").slice(0, 32);
}

export async function recordMadeCover(db: Db, c: MadeCoverInput, userId: string, now = new Date()): Promise<string> {
  const started = Date.now();
  const id = madeCoverId(c);
  const [run] = await db.insert(runs).values({ dimension: MADE_COVERS_DIMENSION, trigger: "console" }).returning({ id: runs.id });
  try {
    const [row] = await db
      .insert(fetches)
      .values({ runId: run.id, dimension: MADE_COVERS_DIMENSION, source: MADE_COVERS_SOURCE, subject: `cover:${id}`, request: { ...c, userId }, httpStatus: null, payload: { id } })
      .returning({ id: fetches.id });
    await db
      .insert(madeCovers)
      .values({ id, title: c.title, shelf: c.shelf, date: c.date, photoUrl: c.photo?.url ?? null, photoCredit: c.photo?.credit ?? null, photoLink: c.photo?.link ?? null, userId, madeAt: now, lastMadeAt: now, sources: [MADE_COVERS_SOURCE], bronzeIds: [row.id] })
      .onConflictDoUpdate({
        target: madeCovers.id,
        set: { photoCredit: c.photo?.credit ?? null, photoLink: c.photo?.link ?? null, lastMadeAt: now, bronzeIds: sql`array_append(${madeCovers.bronzeIds}, ${row.id}::uuid)` },
      });
    await db.insert(runSources).values({ runId: run.id, source: MADE_COVERS_SOURCE, status: "ok", requested: 1, succeeded: 1, bronzeRows: 1, silverRows: 1, durationMs: Date.now() - started });
    await db.update(runs).set({ status: "succeeded", finishedAt: new Date() }).where(eq(runs.id, run.id));
  } catch (err) {
    await db.update(runs).set({ status: "failed", finishedAt: new Date(), error: err instanceof Error ? err.message : String(err) }).where(eq(runs.id, run.id));
    throw err;
  }
  return id;
}
