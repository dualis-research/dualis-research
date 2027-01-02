import { boolean, customType, index, integer, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { app } from "./app";

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array | string }>({
  dataType: () => "bytea",
  fromDriver: (v) => (typeof v === "string" ? Buffer.from(v.startsWith("\\x") ? v.slice(2) : v, "hex") : Buffer.from(v)),
});

/** draft = waiting for Thierry's like; liked = its note is being written; scheduled = he approved the note and the time. */
export const SUBSTACK_POST_STATUSES = ["draft", "disliked", "liked", "scheduled", "posted"] as const;
export type SubstackPostStatus = (typeof SUBSTACK_POST_STATUSES)[number];

/** What a post is: the weekly mix counts them (`console/substack-calendar.ts`) and two of a kind never follow each other. */
export const SUBSTACK_POST_KINDS = ["chart", "quote", "meme", "correlation", "book", "restack", "article"] as const;
export type SubstackPostKind = (typeof SUBSTACK_POST_KINDS)[number];

/** queued = liked, waiting for the desk runner; drawing = under way; done = the picture is the Dualis one; failed = see `redrawNote`. */
export const SUBSTACK_REDRAWS = ["queued", "drawing", "done", "failed"] as const;
export type SubstackRedraw = (typeof SUBSTACK_REDRAWS)[number];

/** queued = liked with no note, waiting for the desk runner; writing = under way; done = written (or someone wrote one first); failed = see `noteDraftError`. */
export const SUBSTACK_NOTE_DRAFTS = ["queued", "writing", "done", "failed"] as const;
export type SubstackNoteDraft = (typeof SUBSTACK_NOTE_DRAFTS)[number];

/**
 * « Substack posts » (Thierry 2026-12-23): a chart proposed for a Substack Note, from its upload to its post, one row.
 * Not `content_drafts` (Claude's drafts from an Idea): these charts and notes are written by people, in the console.
 */
export const substackPosts = app.table(
  "substack_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    kind: text("kind").$type<SubstackPostKind>().notNull().default("chart"),
    /** « Rates », « Energy »… or empty: two posts of the same theme never follow each other. */
    theme: text("theme").notNull().default(""),
    /** The long article, the post to restack, the book's page. */
    link: text("link").notNull().default(""),
    /** Null = a post without a picture (a restack, an article's link). */
    file: bytea("file"),
    mime: text("mime"),
    status: text("status").$type<SubstackPostStatus>().notNull().default("draft"),
    /** The picture file a post brought in without its picture waits for (« capex » = capex.png): an upload of that name lands on it. */
    pictureName: text("picture_name").unique(),
    /** Scheduled in Substack's own composer, not from here: shown on the calendar, never sent or shuffled. Moved here, `bufferFor` keeps the time Substack still holds until someone changes it there too. */
    onSubstack: boolean("on_substack").notNull().default(false),
    note: text("note").notNull().default(""),
    /** Goes up on every change of the note or the status: an act made on an older version is refused, never applied over someone else's. */
    version: integer("version").notNull().default(1),
    /** Its place on the calendar; null once approved = waiting to be placed. */
    scheduledFor: timestamp("scheduled_for", { withTimezone: true }),
    /** The Buffer post that puts it on Substack, and the time Buffer holds: another `scheduledFor` = moved since, to send again. */
    bufferId: text("buffer_id"),
    bufferFor: timestamp("buffer_for", { withTimezone: true }),
    /** Set just before the post is created in Buffer: still set with no `bufferId` = Buffer never confirmed, never created twice on its own. */
    bufferClaimedAt: timestamp("buffer_claimed_at", { withTimezone: true }),
    bufferError: text("buffer_error"),
    /**
     * The Dualis redraw of a liked chart (Antoine 2026-12-24: « only clicking on like should convert them into dualis
     * style »): queued by the Like, drawn by the desk runner (`desk/redraw.ts`) from the real numbers, never traced.
     * Null = never asked (not a chart, no picture, not liked yet). `originalFile` keeps the uploaded picture once replaced.
     */
    redraw: text("redraw").$type<SubstackRedraw>(),
    redrawNote: text("redraw_note"),
    redrawnAt: timestamp("redrawn_at", { withTimezone: true }),
    originalFile: bytea("original_file"),
    originalMime: text("original_mime"),
    /**
     * The note Claude writes for a liked picture with no note yet (Antoine 2026-12-25: « when i like a picture i want you to
     * write a comment on the note in the same writing style as the other dualis substack post in the last 10 days »):
     * queued by the Like, written by the desk runner (`desk/note.ts`). Same steps as `redraw`; null = never asked.
     */
    noteDraft: text("note_draft").$type<SubstackNoteDraft>(),
    noteDraftError: text("note_draft_error"),
    /** Clerk user ids, and the name shown beside the chart. */
    uploadedBy: text("uploaded_by").notNull(),
    uploadedByName: text("uploaded_by_name").notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("substack_posts_status").on(t.status, t.uploadedAt)],
);

/** Where the same post also goes, beside Substack (Thierry 2026-12-24: « connect to x and linkedin (dualis , not thierry) »). */
export const COPY_CHANNELS = ["x", "linkedin"] as const;
export type CopyChannel = (typeof COPY_CHANNELS)[number];

/** The post's copy on X or LinkedIn: what Buffer holds for it, read like the `buffer*` columns above. No row = never sent there. */
export const substackPostCopies = app.table(
  "substack_post_copies",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => substackPosts.id, { onDelete: "cascade" }),
    channel: text("channel").$type<CopyChannel>().notNull(),
    bufferId: text("buffer_id"),
    bufferFor: timestamp("buffer_for", { withTimezone: true }),
    bufferClaimedAt: timestamp("buffer_claimed_at", { withTimezone: true }),
    bufferError: text("buffer_error"),
    /** Out there: never sent again, whatever becomes of the Substack one. */
    postedAt: timestamp("posted_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.postId, t.channel] })],
);
