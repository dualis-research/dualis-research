import { and, desc, eq, sql } from "drizzle-orm";
import { type BuildRequest, buildRequests, type BuildStatus } from "@/db/schema/builds";
import type { Db } from "@/db/types";

/**
 * « Build model & IC report » requests (`app.build_requests`). The console inserts, the desk runner (`runner.ts`)
 * claims the oldest queued one and closes it. One open (queued / building) request per ticker: the database refuses a
 * second (partial unique index), so a double click or two people clicking at once queue ONE build.
 */

/** Queues a build for `symbol`, or returns the one already open. */
export async function requestBuild(db: Db, symbol: string, requestedBy: string): Promise<{ created: boolean; request: BuildRequest }> {
  const [created] = await db.insert(buildRequests).values({ symbol, requestedBy }).onConflictDoNothing().returning();
  if (created) return { created: true, request: created };
  const [open] = await db
    .select()
    .from(buildRequests)
    .where(and(eq(buildRequests.symbol, symbol), sql`${buildRequests.status} in ('queued', 'building')`));
  return { created: false, request: open };
}

/** The ticker's newest request, for the Analysis page. */
export async function latestBuild(db: Db, symbol: string): Promise<BuildRequest | null> {
  const [row] = await db.select().from(buildRequests).where(eq(buildRequests.symbol, symbol)).orderBy(desc(buildRequests.requestedAt)).limit(1);
  return row ?? null;
}

/** Takes the oldest queued request and marks it building (one claimer wins, even with two runners). */
export async function claimNext(db: Db): Promise<BuildRequest | null> {
  const rows = await db.execute(sql`
    UPDATE app.build_requests SET status = 'building'
    WHERE id = (SELECT id FROM app.build_requests WHERE status = 'queued' ORDER BY requested_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id`);
  const id = (Array.isArray(rows) ? rows : (rows as { rows: { id: string }[] }).rows)[0]?.id as string | undefined;
  if (!id) return null;
  const [row] = await db.select().from(buildRequests).where(eq(buildRequests.id, id));
  return row;
}

export type BuildOutcome = { status: Exclude<BuildStatus, "building">; note?: string | null; modelUrl?: string | null; reportUrl?: string | null };

/** Closes a request (or puts it back in the queue: `status: "queued"`). */
export async function finishBuild(db: Db, id: string, o: BuildOutcome): Promise<void> {
  await db
    .update(buildRequests)
    .set({
      status: o.status,
      note: o.note ?? null,
      modelUrl: o.modelUrl ?? null,
      reportUrl: o.reportUrl ?? null,
      finishedAt: o.status === "queued" ? null : new Date(),
    })
    .where(eq(buildRequests.id, id));
}
