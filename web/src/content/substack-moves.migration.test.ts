import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as content from "@/db/schema/content";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";

const OLD = "analysisparalysis888.substack.com";
const NEW = "dualisresearch.substack.com";
const MIGRATION = fileURLToPath(new URL("../../drizzle/0074_substack-moved.sql", import.meta.url));

/** Replays migration 0074 on rows written under the old address, as production held them (the deploy runs it in one transaction). */
async function replay(db: Db) {
  const statements = readFileSync(MIGRATION, "utf8").split("--> statement-breakpoint");
  await db.transaction(async (tx) => {
    for (const s of statements) await tx.execute(sql.raw(s));
  });
}

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => ({ db, close } = await testDb()));
afterEach(async () => close());

describe("migration 0074: Thierry's Substack moved", () => {
  it("moves the publication, its posts (ids kept), the library, the channel and the account to the new address", async () => {
    await db.insert(content.contentPublications).values({ host: OLD, name: "Analysis Paralysis", kind: "own", sources: ["substack-archive"], bronzeIds: [] });
    const [post] = await db
      .insert(content.contentPosts)
      .values({ urlKey: `${OLD}/p/a`, url: `https://${OLD}/p/a`, publicationHost: OLD, format: "substack-article", title: "A", topics: [], tickers: [], tickersBySource: {}, sources: ["substack-archive"], bronzeIds: [] })
      .returning();
    await db.insert(content.goldContentLibrary).values({
      id: post.id, url: post.url, publicationHost: OLD, publicationName: "Analysis Paralysis", publicationKind: "own", format: "substack-article", title: "A", topics: [], tickers: [], sources: [],
    });
    await db.insert(content.goldContentChannels).values({ kind: "substack", url: `https://${OLD}`, updatedAt: new Date() });
    await db.insert(content.contentAccounts).values({ id: "substack:analysisparalysis888", channel: "substack", owner: "thierry", name: "Analysis Paralysis", url: `https://${OLD}`, handle: "analysisparalysis888", samples: [], sources: ["repo"], bronzeIds: [] });

    await replay(db);

    expect((await db.select().from(content.contentPublications)).map((p) => p.host)).toEqual([NEW]);
    const [moved] = await db.select().from(content.contentPosts);
    expect(moved).toMatchObject({ id: post.id, urlKey: `${NEW}/p/a`, url: `https://${NEW}/p/a`, publicationHost: NEW });
    const [lib] = await db.select().from(content.goldContentLibrary);
    expect(lib).toMatchObject({ id: post.id, url: `https://${NEW}/p/a`, publicationHost: NEW });
    expect((await db.select().from(content.goldContentChannels))[0].url).toBe(`https://${NEW}`);
    expect((await db.select().from(content.contentAccounts))[0]).toMatchObject({ id: "substack:dualisresearch", handle: "dualisresearch", url: `https://${NEW}` });
  });
});
