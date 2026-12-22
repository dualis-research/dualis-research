import { index, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { app } from "./app";

/**
 * The thesis bank (Thierry 2026-12-22: « i want to keep a bank of theses »): his thesis on each stock, in his words,
 * typed in the console's Thesis section. Append-only: one row per save, the newest row of a symbol is its thesis, so an
 * edit never loses the text before it. An empty text = the thesis was cleared. Not the old `gold.theses` (unread).
 */
export const thesisVersions = app.table(
  "thesis_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    symbol: text("symbol").notNull(),
    text: text("text").notNull(),
    /** The Clerk user id who saved it. */
    savedBy: text("saved_by").notNull(),
    savedAt: timestamp("saved_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("thesis_versions_symbol").on(t.symbol, t.savedAt)],
);
export type ThesisVersion = typeof thesisVersions.$inferSelect;
