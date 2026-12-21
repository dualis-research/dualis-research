import { sql } from "drizzle-orm";
import { index, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { app } from "./app";

export type BuildStatus = "queued" | "building" | "done" | "needs_review" | "failed";

/**
 * « Build model & IC report » (Analysis page button; Antoine 2026-12-21, pending Thierry's OK): one row per click.
 * The desk runner (`src/desk/`, server timer) takes the oldest queued one, builds the Excel model then the initiating
 * coverage report, saves both into the company's OneDrive folder and stores their links here.
 * At most ONE open (queued / building) request per ticker: the partial unique index refuses a second.
 */
export const buildRequests = app.table(
  "build_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    symbol: text("symbol").notNull(),
    /** The Clerk user id who clicked. */
    requestedBy: text("requested_by").notNull(),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    status: text("status").$type<BuildStatus>().notNull().default("queued"),
    /** Why it failed or needs review, in plain words. */
    note: text("note"),
    modelUrl: text("model_url"),
    reportUrl: text("report_url"),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("build_requests_symbol").on(t.symbol, t.requestedAt),
    uniqueIndex("build_requests_one_open").on(t.symbol).where(sql`status in ('queued', 'building')`),
  ],
);
export type BuildRequest = typeof buildRequests.$inferSelect;
