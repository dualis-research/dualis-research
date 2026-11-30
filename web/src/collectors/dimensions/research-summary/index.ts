import { and, eq, inArray } from "drizzle-orm";
import type { BronzeFetch } from "@/db/schema/bronze";
import * as content from "@/db/schema/content";
import { facts } from "@/db/schema/silver";
import type { Db } from "@/db/types";
import { rebuildGoldContent } from "../content-posts";
import { CLAUDE_SOURCE, isLong, SUMMARY_DIMENSION, SUMMARY_FIELD, SUMMARY_LIMIT, SUMMARY_VERSION, type SummaryValue } from "../content-posts/summary";
import type { Dimension, FetchOutcome, PromoteResult, Source } from "../../types";

export { CLAUDE_SOURCE, SUMMARY_DIMENSION, SUMMARY_FIELD, SUMMARY_LIMIT, SUMMARY_VERSION };

/**
 * The line under each report's title on the website's Research page (Thierry 2026-11-27, RESEARCH-SHORT-SUMMARY-1127:
 * « If the subtitle is under ~140 characters, show it as it is. If it's longer, show a short AI summary of the post
 * that fits the limit. Generate it once… Let me override that summary from the console or through Claude »).
 * Per own article whose Substack subtitle is longer than SUMMARY_LIMIT: Claude writes the summary ONCE per subtitle
 * (bronze = its answer), a `short-summary` fact keeps it, gold.content_library.short_summary serves it (else the
 * subtitle). Thierry's own wording is a line of the site's `lib/summaries.ts`, changed through Claude Code like every
 * word on the site.
 */
export const SYSTEM = [
  "You write the one line shown under the title of one of our equity research reports on our website, Dualis Research.",
  `At most ${SUMMARY_LIMIT} characters, one plain English sentence that says what the report finds, most important first.`,
  "We speak as \"we\" when a subject is needed, never \"I\", never the author's name.",
  "No em dash or en dash. No price target, upside, fair value, return figure or horizon. No hype, no question, no hashtag.",
  "Answer with the sentence only, no quotes, no prefix.",
].join(" ");

/** Deterministic cleanup only (the writer is trusted): outer quotes and whitespace, and never a dash on the site. */
export function cleanSummary(text: string): string {
  return text
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
}

async function ownArticles(db: Db): Promise<content.SilverContentPost[]> {
  const own = (await db.select({ host: content.contentPublications.host }).from(content.contentPublications).where(eq(content.contentPublications.kind, "own"))).map((p) => p.host);
  if (own.length === 0) return [];
  return db
    .select()
    .from(content.contentPosts)
    .where(and(inArray(content.contentPosts.publicationHost, own), eq(content.contentPosts.format, "substack-article")));
}

/** Own articles with a long subtitle and no Claude summary of THIS subtitle yet (a new subtitle is summarised again). */
export async function postsToSummarise(db: Db): Promise<string[]> {
  const posts = (await ownArticles(db)).filter((p) => isLong(p.subtitle));
  if (posts.length === 0) return [];
  const done = await db
    .select({ subject: facts.subject, value: facts.value })
    .from(facts)
    .where(and(eq(facts.dimension, SUMMARY_DIMENSION), eq(facts.field, SUMMARY_FIELD), inArray(facts.subject, posts.map((p) => p.id))));
  const have = new Set(done.filter((d) => (d.value as SummaryValue).subtitle !== undefined).map((d) => `${d.subject}|${(d.value as SummaryValue).subtitle}`));
  return posts.filter((p) => !have.has(`${p.id}|${p.subtitle}`)).map((p) => p.id);
}

export const claudeSummary: Source = {
  name: CLAUDE_SOURCE,
  requiredEnv: ["CLAUDE_OAUTH_TOKEN"],
  covers: () => true,
  fetch: async (postId, ctx): Promise<FetchOutcome> => {
    if (!ctx.db) throw new Error("research-summary: the runner must pass ctx.db");
    if (!ctx.complete) throw new Error("research-summary: no LLM is set (ctx.complete)");
    const [post] = await ctx.db.select().from(content.contentPosts).where(eq(content.contentPosts.id, postId));
    if (!post) return { request: { version: SUMMARY_VERSION, postId }, httpStatus: null, error: `post ${postId} not found` };
    const prompt = [`Title: ${post.title}`, `Subtitle: ${post.subtitle}`, post.excerpt ? `Opening text: ${post.excerpt}` : null].filter(Boolean).join("\n");
    const { text, model } = await ctx.complete({ system: SYSTEM, prompt });
    return { request: { version: SUMMARY_VERSION, postId, subtitle: post.subtitle }, httpStatus: null, payload: { subtitle: post.subtitle, answer: text, model } };
  },
};

export const researchSummary: Dimension = {
  name: SUMMARY_DIMENSION,
  description: "The short line under each report on the website's Research page: Claude's summary of a subtitle over 140 characters, once (Thierry's own wording lives in the site's lib/summaries.ts).",
  sources: [claudeSummary],
  subjects: postsToSummarise,
  promote: promoteResearchSummary,
};

export async function promoteResearchSummary(db: Db, rows: BronzeFetch[]): Promise<PromoteResult> {
  const counts: Record<string, number> = {};
  for (const f of rows.filter((r) => !r.error)) {
    if (f.source !== CLAUDE_SOURCE) throw new Error(`research-summary: no promotion for source "${f.source}"`);
    const p = f.payload as { subtitle: string | null; answer: string };
    const value: SummaryValue = { text: cleanSummary(p.answer), subtitle: p.subtitle };
    if (!value.text) throw new Error(`research-summary: empty summary in bronze row ${f.id}`);
    await db
      .insert(facts)
      .values({ dimension: SUMMARY_DIMENSION, subject: f.subject, field: SUMMARY_FIELD, value, valueKey: `${f.source}:${value.text}`, sources: [f.source], bronzeIds: [f.id] })
      .onConflictDoUpdate({ target: [facts.dimension, facts.subject, facts.field, facts.valueKey], set: { value, bronzeIds: [f.id], lastSeenAt: new Date() } });
    counts[f.source] = (counts[f.source] ?? 0) + 1;
  }
  await rebuildGoldContent(db);
  return { silverRowsBySource: counts };
}
