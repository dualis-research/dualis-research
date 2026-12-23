import { and, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { type BuildKind, type BuildRequest, buildRequests, type BuildStatus } from "@/db/schema/builds";
import type { Db } from "@/db/types";

/**
 * « Build model & IC report » requests (`app.build_requests`). The console inserts, the desk runner (`runner.ts`)
 * claims the oldest queued one and closes it. One open (queued / building) request per ticker: the database refuses a
 * second (partial unique index), so a double click or two people clicking at once queue ONE build.
 */

/** Queues a build for `symbol`, or returns the one already open. */
export const requestBuild = (db: Db, symbol: string, requestedBy: string) => request(db, symbol, "build", requestedBy);

/**
 * What new results queue, in the order they run: the model update (Thierry 2026-12-22), the « Latest update » document
 * read from that model, then the IC report refreshed from both (2026-12-23). `claimNext` keeps the order.
 */
export const RESULTS_KINDS = ["update", "results", "refresh"] as const satisfies readonly BuildKind[];
export const requestAfterResults = (db: Db, symbol: string, kind: (typeof RESULTS_KINDS)[number]) => request(db, symbol, kind, "earnings-saves");
export const requestModelUpdate = (db: Db, symbol: string) => requestAfterResults(db, symbol, "update");

async function request(db: Db, symbol: string, kind: BuildKind, requestedBy: string): Promise<{ created: boolean; request: BuildRequest }> {
  const [created] = await db.insert(buildRequests).values({ symbol, kind, requestedBy }).onConflictDoNothing().returning();
  if (created) return { created: true, request: created };
  const [open] = await db
    .select()
    .from(buildRequests)
    .where(and(eq(buildRequests.symbol, symbol), eq(buildRequests.kind, kind), sql`${buildRequests.status} in ('queued', 'building')`));
  return { created: false, request: open };
}

/** The ticker's newest request of a kind, for the Analysis page. */
export async function latestBuild(db: Db, symbol: string, kind: BuildKind = "build"): Promise<BuildRequest | null> {
  const [row] = await db
    .select()
    .from(buildRequests)
    .where(and(eq(buildRequests.symbol, symbol), eq(buildRequests.kind, kind)))
    .orderBy(desc(buildRequests.requestedAt))
    .limit(1);
  return row ?? null;
}

/** The desk read or made a model for this ticker, or put results into one: the page shows its « Model » link. */
export async function hasModel(db: Db, symbol: string): Promise<boolean> {
  const [row] = await db
    .select({ id: buildRequests.id })
    .from(buildRequests)
    .where(and(eq(buildRequests.symbol, symbol), or(isNotNull(buildRequests.modelUrl), and(eq(buildRequests.kind, "update"), eq(buildRequests.status, "skipped")))))
    .limit(1);
  return !!row;
}

/** The newest document of these kinds, whatever ran after it: a later request that made none never takes the link off the page. */
export async function latestDocument(db: Db, symbol: string, kinds: BuildKind[]): Promise<{ title: string | null; url: string } | null> {
  const [row] = await db
    .select({ title: buildRequests.title, url: buildRequests.reportUrl })
    .from(buildRequests)
    .where(and(eq(buildRequests.symbol, symbol), inArray(buildRequests.kind, kinds), isNotNull(buildRequests.reportUrl)))
    .orderBy(desc(buildRequests.requestedAt))
    .limit(1);
  return row?.url ? { title: row.title, url: row.url } : null;
}

/**
 * Takes the oldest queued request of the kinds allowed and marks it building (one claimer wins, even with two runners).
 * A step after results waits for the earlier ones of its ticker: the document reads the updated model, never the one
 * before. One left « building » for a day (the server stopped under it) holds nothing back.
 */
export async function claimNext(db: Db, kinds: BuildKind[] = ["build", ...RESULTS_KINDS]): Promise<BuildRequest | null> {
  if (!kinds.length) return null;
  const step = (kind: ReturnType<typeof sql>) => sql`array_position(ARRAY['update', 'results', 'refresh'], ${kind})`;
  const rows = await db.execute(sql`
    UPDATE app.build_requests SET status = 'building'
    WHERE id = (
      SELECT r.id FROM app.build_requests r
      WHERE r.status = 'queued' AND ${inArray(sql`r.kind`, kinds)} AND NOT EXISTS (
        SELECT 1 FROM app.build_requests e
        WHERE e.symbol = r.symbol AND ${step(sql`e.kind`)} < ${step(sql`r.kind`)}
          AND (e.status = 'queued' OR (e.status = 'building' AND e.requested_at > now() - interval '1 day')))
      ORDER BY r.requested_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id`);
  const id = (Array.isArray(rows) ? rows : (rows as { rows: { id: string }[] }).rows)[0]?.id as string | undefined;
  if (!id) return null;
  const [row] = await db.select().from(buildRequests).where(eq(buildRequests.id, id));
  return row;
}

export type BuildOutcome = { status: Exclude<BuildStatus, "building">; note?: string | null; title?: string | null; modelUrl?: string | null; modelItemId?: string | null; reportUrl?: string | null };

/** Closes a request (or puts it back in the queue: `status: "queued"`). */
export async function finishBuild(db: Db, id: string, o: BuildOutcome): Promise<void> {
  await db
    .update(buildRequests)
    .set({
      status: o.status,
      note: o.note ?? null,
      title: o.title ?? null,
      modelUrl: o.modelUrl ?? null,
      modelItemId: o.modelItemId ?? null,
      reportUrl: o.reportUrl ?? null,
      finishedAt: o.status === "queued" ? null : new Date(),
    })
    .where(eq(buildRequests.id, id));
}
