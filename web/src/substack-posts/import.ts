import { and, eq, isNull, ne, sql } from "drizzle-orm";
import type { SubstackPostKind } from "@/db/schema/substack-posts";
import { substackPosts } from "@/db/schema/substack-posts";
import type { Db } from "@/db/types";
import { imageMime } from "./posts";

/** A post brought in from where it was kept before this page (`scripts/substack-import.ts`). */
export type ImportedPost = {
  /** The name of its picture file, without its extension: a picture uploaded later under that name lands on the post. */
  key: string;
  title: string;
  kind: SubstackPostKind;
  theme: string;
  note: string;
  /** `on-substack` = scheduled there already, for `at`; `posted` = out since `at`. */
  status: "draft" | "liked" | "on-substack" | "posted";
  /** ISO instant. */
  at?: string;
  /** Who it came from, shown beside it. */
  from: string;
  file?: Uint8Array | null;
};

/**
 * Adds the ones not brought in yet, all or none. One already there only gets the picture it still has none of; an
 * approved one is left alone: what goes out is what Thierry approved.
 */
export async function importPosts(db: Db, posts: ImportedPost[]): Promise<{ added: number; pictures: number }> {
  const rows = posts.map((p) => {
    const dated = p.status === "on-substack" || p.status === "posted";
    if (dated !== Boolean(p.at) || (p.at && Number.isNaN(Date.parse(p.at)))) throw new Error(`${p.key}: a time goes with a scheduled or posted one, and only with them`);
    const mime = p.file ? imageMime(p.file) : null;
    if (p.file && !mime) throw new Error(`${p.key}: not a PNG, JPG or WebP picture`);
    return {
      title: p.title,
      kind: p.kind,
      theme: p.theme,
      note: p.note.trim(),
      pictureName: p.key.toLowerCase(),
      file: p.file ? Buffer.from(p.file) : null,
      mime,
      status: p.status === "on-substack" ? ("scheduled" as const) : p.status,
      onSubstack: p.status === "on-substack",
      scheduledFor: p.at ? new Date(p.at) : null,
      uploadedBy: "import",
      uploadedByName: p.from,
      updatedBy: "import",
    };
  });
  return db.transaction(async (tx) => {
    let added = 0;
    let pictures = 0;
    // One by one: a hundred pictures in one statement would be tens of megabytes.
    for (const r of rows) {
      const isNew = (await tx.insert(substackPosts).values(r).onConflictDoNothing({ target: substackPosts.pictureName }).returning({ id: substackPosts.id })).length;
      added += isNew;
      if (isNew || !r.file) continue;
      const given = await tx
        .update(substackPosts)
        .set({ file: r.file, mime: r.mime, version: sql`${substackPosts.version} + 1`, updatedBy: r.updatedBy, updatedAt: sql`now()` })
        .where(and(eq(substackPosts.pictureName, r.pictureName), isNull(substackPosts.file), ne(substackPosts.status, "scheduled")))
        .returning({ id: substackPosts.id });
      pictures += given.length;
    }
    return { added, pictures };
  });
}
