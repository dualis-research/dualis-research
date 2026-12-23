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

/** Adds the ones not brought in yet and never touches the others, all or none. Returns how many were added. */
export async function importPosts(db: Db, posts: ImportedPost[]): Promise<number> {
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
    // One by one: a hundred pictures in one statement would be tens of megabytes.
    for (const r of rows) added += (await tx.insert(substackPosts).values(r).onConflictDoNothing({ target: substackPosts.pictureName }).returning({ id: substackPosts.id })).length;
    return added;
  });
}
