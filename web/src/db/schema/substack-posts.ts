import { customType, index, integer, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { app } from "./app";

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array | string }>({
  dataType: () => "bytea",
  fromDriver: (v) => (typeof v === "string" ? Buffer.from(v.startsWith("\\x") ? v.slice(2) : v, "hex") : Buffer.from(v)),
});

/** draft = waiting for Thierry's like; liked = its note is being written; scheduled = he approved the note and the time. */
export const SUBSTACK_POST_STATUSES = ["draft", "disliked", "liked", "scheduled", "posted"] as const;
export type SubstackPostStatus = (typeof SUBSTACK_POST_STATUSES)[number];

/**
 * « Substack posts » (Thierry 2026-12-23): a chart proposed for a Substack Note, from its upload to its post, one row.
 * Not `content_drafts` (Claude's drafts from an Idea): these charts and notes are written by people, in the console.
 */
export const substackPosts = app.table(
  "substack_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    file: bytea("file").notNull(),
    mime: text("mime").notNull(),
    status: text("status").$type<SubstackPostStatus>().notNull().default("draft"),
    note: text("note").notNull().default(""),
    /** Goes up on every change of the note or the status: an act made on an older version is refused, never applied over someone else's. */
    version: integer("version").notNull().default(1),
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    /** Clerk user ids, and the name shown beside the chart. */
    uploadedBy: text("uploaded_by").notNull(),
    uploadedByName: text("uploaded_by_name").notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("substack_posts_status").on(t.status, t.uploadedAt)],
);
