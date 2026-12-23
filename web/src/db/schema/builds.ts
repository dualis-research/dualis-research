import { sql } from "drizzle-orm";
import { index, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { app } from "./app";

export type BuildStatus = "queued" | "building" | "done" | "needs_review" | "failed" | "skipped";
/**
 * build = the button (model + IC report); after new results, update = their figures put into the existing model
 * (`desk/update.ts`) and results = the short « Latest update » document (`desk/results.ts`).
 */
export type BuildKind = "build" | "update" | "results";

/**
 * « Build model & IC report » (Analysis page button; Antoine 2026-12-21, pending Thierry's OK): one row per click.
 * The desk runner (`src/desk/`, server timer) takes the oldest queued one, builds the Excel model then the initiating
 * coverage report, saves both into the company's OneDrive folder and stores their links here.
 * A saved earnings report queues an `update` and a `results` row the same way (Thierry 2026-12-22), requested by "earnings-saves".
 * At most ONE open (queued / building) request per ticker and kind: the partial unique index refuses a second.
 */
export const buildRequests = app.table(
  "build_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    symbol: text("symbol").notNull(),
    kind: text("kind").$type<BuildKind>().notNull().default("build"),
    /** The Clerk user id who clicked. */
    requestedBy: text("requested_by").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    status: text("status").$type<BuildStatus>().notNull().default("queued"),
    /** Why it failed or needs review, in plain words. */
    note: text("note"),
    /** The document's name on the page, « Latest update - Q1 2026 » (kind results). */
    title: text("title"),
    modelUrl: text("model_url"),
    reportUrl: text("report_url"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("build_requests_symbol").on(t.symbol, t.requestedAt),
    uniqueIndex("build_requests_one_open").on(t.symbol, t.kind).where(sql`status in ('queued', 'building')`),
  ],
);
export type BuildRequest = typeof buildRequests.$inferSelect;
