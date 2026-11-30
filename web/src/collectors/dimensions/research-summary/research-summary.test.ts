import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as content from "@/db/schema/content";
import type { Db } from "@/db/types";
import type { Complete } from "@/llm/complete";
import { testDb } from "@/test/db";
import { runDimension } from "../../runner";
import type { SourceContext } from "../../types";
import { cleanSummary, researchSummary, SUMMARY_LIMIT } from ".";

const OWN = "analysisparalysis888.substack.com";
const LONG = "Miraial makes the carriers that move silicon wafers between fabs, and the market still prices it as a cyclical wafer box maker with no growth ahead of it.";
const SHORT = "A quick update on our open ideas.";

describe("research-summary", () => {
  let db: Db;
  let close: () => Promise<void>;
  let prompts: string[];
  const fakeComplete: Complete = async ({ prompt }) => {
    prompts.push(prompt);
    return { text: '"We see Miraial — a wafer carrier maker — growing faster than the market thinks."', model: "fake" };
  };
  const ctx = (): SourceContext => ({ env: { CLAUDE_OAUTH_TOKEN: "x" }, fetch: (async () => { throw new Error("no fetch"); }) as typeof fetch, db, complete: fakeComplete });
  const gold = async (slug: string) => (await db.select().from(content.goldContentLibrary).where(eq(content.goldContentLibrary.url, `https://${OWN}/p/${slug}`)))[0];

  beforeEach(async () => {
    prompts = [];
    ({ db, close } = await testDb());
    await db.insert(content.contentPublications).values({ host: OWN, name: "Analysis Paralysis", kind: "own", sources: ["substack-rss"], bronzeIds: [] });
    await db.insert(content.contentPublications).values({ host: "read.aurelionresearch.com", name: "Aurelion", kind: "reference", sources: ["substack-rss"], bronzeIds: [] });
    const base = { format: "substack-article" as const, topics: [], tickers: [], tickersBySource: {}, sources: ["substack-archive"], bronzeIds: [] };
    await db.insert(content.contentPosts).values([
      { ...base, urlKey: "own/miraial", url: `https://${OWN}/p/miraial`, title: "Miraial", subtitle: LONG, publicationHost: OWN },
      { ...base, urlKey: "own/update", url: `https://${OWN}/p/update`, title: "Portfolio update", subtitle: SHORT, publicationHost: OWN },
      { ...base, urlKey: "ref/one", url: "https://read.aurelionresearch.com/p/one", title: "One", subtitle: LONG, publicationHost: "read.aurelionresearch.com" },
    ]);
  });
  afterEach(async () => close());

  it("summarises only an own article whose subtitle is over the limit, once, without dashes; a short subtitle shows as it is", async () => {
    expect(LONG.length).toBeGreaterThan(SUMMARY_LIMIT);
    const report = await runDimension(db, researchSummary, { trigger: "test", ctx: ctx() });
    expect(report.status).toBe("succeeded");
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain(LONG);
    expect((await gold("miraial")).shortSummary).toBe("We see Miraial, a wafer carrier maker, growing faster than the market thinks.");
    expect((await gold("update")).shortSummary).toBe(SHORT);

    await runDimension(db, researchSummary, { trigger: "test", ctx: ctx() });
    expect(prompts).toHaveLength(1);
  });

  it("summarises again when the subtitle changes", async () => {
    await runDimension(db, researchSummary, { trigger: "test", ctx: ctx() });
    await db.update(content.contentPosts).set({ subtitle: `${LONG} Edited.` }).where(eq(content.contentPosts.urlKey, "own/miraial"));
    await runDimension(db, researchSummary, { trigger: "test", ctx: ctx() });
    expect(prompts).toHaveLength(2);
  });

  it("cleans quotes and dashes only", () => {
    expect(cleanSummary(' "We like it – a lot." ')).toBe("We like it, a lot.");
  });
});
