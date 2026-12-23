import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { type BuildKind, type BuildRequest, buildRequests, type BuildStatus } from "@/db/schema/builds";
import type { Db } from "@/db/types";

/**
 * « Build model & IC report » requests (`app.build_requests`). The console inserts, the desk runner (`runner.ts`)
 * claims the oldest queued one and closes it. One open (queued / building) request per ticker: the database refuses a
 * second (partial unique index), so a double click or two people clicking at once queue ONE build.
 */

/** Queues a build for `symbol`, or returns the one already open. */
export const requestBuild = (db: Db, symbol: string, requestedBy: string) => request(db, symbol, "build", requestedBy);

/** What new results queue: the model update (Thierry 2026-12-22), then the « Latest update » document (2026-12-23). */
export const RESULTS_KINDS = ["update", "results"] as const satisfies readonly BuildKind[];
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

/** The newest file a kind made, whatever ran after it: a later request that made none never takes the link off the page. */
export async function latestFile(db: Db, symbol: string, kind: (typeof RESULTS_KINDS)[number]): Promise<{ title: string | null; url: string } | null> {
  const url = kind === "update" ? buildRequests.modelUrl : buildRequests.reportUrl;
  const [row] = await db
    .select({ title: buildRequests.title, url })
    .from(buildRequests)
    .where(and(eq(buildRequests.symbol, symbol), eq(buildRequests.kind, kind), isNotNull(url)))
    .orderBy(desc(buildRequests.requestedAt))
    .limit(1);
  return row?.url ? { title: row.title, url: row.url } : null;
}

/** Takes the oldest queued request of the kinds allowed and marks it building (one claimer wins, even with two runners). */
export async function claimNext(db: Db, kinds: BuildKind[] = ["build", ...RESULTS_KINDS]): Promise<BuildRequest | null> {
  if (!kinds.length) return null;
  const rows = await db.execute(sql`
    UPDATE app.build_requests SET status = 'building'
    WHERE id = (SELECT id FROM app.build_requests WHERE status = 'queued' AND ${inArray(sql`kind`, kinds)} ORDER BY requested_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING id`);
  const id = (Array.isArray(rows) ? rows : (rows as { rows: { id: string }[] }).rows)[0]?.id as string | undefined;
  if (!id) return null;
  const [row] = await db.select().from(buildRequests).where(eq(buildRequests.id, id));
  return row;
}

export type BuildOutcome = { status: Exclude<BuildStatus, "building">; note?: string | null; title?: string | null; modelUrl?: string | null; reportUrl?: string | null };

/** Closes a request (or puts it back in the queue: `status: "queued"`). */
export async function finishBuild(db: Db, id: string, o: BuildOutcome): Promise<void> {
  await db
    .update(buildRequests)
    .set({
      status: o.status,
      note: o.note ?? null,
      title: o.title ?? null,
      modelUrl: o.modelUrl ?? null,
      reportUrl: o.reportUrl ?? null,
      finishedAt: o.status === "queued" ? null : new Date(),
    })
    .where(eq(buildRequests.id, id));
}
