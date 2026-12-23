import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { substackPosts } from "../src/db/schema/substack-posts";
import { connectNode } from "../src/db/node";
import type { Db } from "../src/db/types";
import { type ImportedPost, importPosts } from "../src/substack-posts/import";

/**
 * Brings posts kept elsewhere into the page « Substack posts »: `posts.json` and its pictures in one folder of the
 * private repo, never here. Usage: `pnpm tsx scripts/substack-import.ts <folder>`. Run again, it adds only what is missing:
 * posts, and the picture of a post that has none.
 */
async function main() {
  const folder = process.argv[2];
  if (!folder) throw new Error("usage: tsx scripts/substack-import.ts <folder with posts.json>");
  const root = resolve(folder);
  const posts = JSON.parse(readFileSync(join(root, "posts.json"), "utf8")) as (ImportedPost & { picture?: string })[];
  const { db, close } = connectNode();
  try {
    const { added, pictures } = await importPosts(db as unknown as Db, posts.map(({ picture, ...p }) => ({ ...p, file: picture ? readFileSync(join(root, picture)) : null })));
    // Counts only: the log never shows a note.
    console.log(`[substack-import] ${added} of ${posts.length} added, ${pictures} pictures given, ${await db.$count(substackPosts)} posts in all`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error("[substack-import]", err);
  process.exit(1);
});
