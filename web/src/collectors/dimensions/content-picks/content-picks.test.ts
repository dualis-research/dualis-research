import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { signalChanges } from "@/db/schema/analysis";
import * as content from "@/db/schema/content";
import type { Db } from "@/db/types";
import { seedAnalysedTicker } from "@/test/content-seed";
import { testDb } from "@/test/db";
import { runDimension } from "../../runner";
import { contentPicks } from ".";

let db: Db;
let close: () => Promise<void>;
let ideaA: string;
let ideaB: string;

async function addIdea(rank: number, title: string, scores: { format: string; score: number }[]) {
  const [idea] = await db
    .insert(content.contentIdeas)
    .values({ generationBronzeId: crypto.randomUUID(), rank, day: new Date().toISOString().slice(0, 10), symbol: "CCLD", title, angle: "a", sourceRefs: [], model: "fake", sources: ["claude"], bronzeIds: [] })
    .returning();
  const full = scores.map((s) => ({ ...s, why: "w" }));
  await db.insert(content.goldContentIdeas).values({ ...idea, companyName: "CareCloud", scores: full, bestFormat: full[0].format, bestScore: full[0].score, requests: [], draftCount: 0 });
  return idea.id;
}

const ctx = { env: { CLAUDE_OAUTH_TOKEN: "t" }, fetch };
const run = (d: Parameters<typeof runDimension>[1]) => runDimension(db, d, { trigger: "test", ctx });

beforeEach(async () => {
  ({ db, close } = await testDb());
  await seedAnalysedTicker(db, "CCLD", { name: "CareCloud" });
  await db.update(signalChanges).set({ at: new Date(Date.now() - 2 * 86400_000) });
  ideaA = await addIdea(1, "CareCloud replaced its lost client.", [{ format: "x-post", score: 90 }, { format: "substack-note", score: 80 }, { format: "substack-article", score: 99 }]);
  ideaB = await addIdea(2, "CareCloud margins turn.", [{ format: "substack-note", score: 70 }, { format: "x-post", score: 40 }]);
});
afterEach(async () => close());

describe("content-picks", () => {
  it("files the 2 posts of the day once: best X post and best Note, on two Ideas, never an article", async () => {
    await run(contentPicks);
    await run(contentPicks);
    const reqs = await db.select().from(content.contentDraftRequests);
    expect(reqs.map((r) => `${r.format}:${r.ideaId === ideaA ? "A" : "B"}`).sort()).toEqual(["substack-note:B", "x-post:A"]);
    expect(reqs.every((r) => r.sources.includes("auto"))).toBe(true);
  });

  it("skips a format whose best Idea scores under 50", async () => {
    await db.update(content.goldContentIdeas).set({ scores: [{ format: "x-post", score: 30, why: "w" }] });
    await run(contentPicks);
    expect(await db.select().from(content.contentDraftRequests)).toHaveLength(0);
  });
});
