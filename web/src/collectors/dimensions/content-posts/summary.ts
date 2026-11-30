import { and, eq } from "drizzle-orm";
import type * as content from "@/db/schema/content";
import { facts } from "@/db/schema/silver";
import type { Db } from "@/db/types";

/** The line under each report on the website (dimension `research-summary`); its facts are read here by the gold rebuild. */
export const SUMMARY_DIMENSION = "research-summary";
export const SUMMARY_FIELD = "short-summary";
export const SUMMARY_VERSION = "research-summary@v1";
export const CLAUDE_SOURCE = "claude";
/** Thierry: « under ~140 characters ». */
export const SUMMARY_LIMIT = 140;

export type SummaryValue = { text: string; subtitle: string | null };

export const isLong = (subtitle: string | null): boolean => (subtitle?.trim().length ?? 0) > SUMMARY_LIMIT;

/**
 * The line gold serves per post id: the subtitle when SUMMARY_LIMIT characters or less, else Claude's latest summary of
 * the current subtitle (a long subtitle not summarised yet shows whole). Thierry's own wording lives in the site's
 * `lib/summaries.ts` and wins there.
 */
export async function shortSummariesByPost(db: Db, posts: Pick<content.SilverContentPost, "id" | "subtitle">[]): Promise<Map<string, string | null>> {
  const rows = await db.select().from(facts).where(and(eq(facts.dimension, SUMMARY_DIMENSION), eq(facts.field, SUMMARY_FIELD)));
  rows.sort((a, b) => a.lastSeenAt.getTime() - b.lastSeenAt.getTime());
  const claude = new Map(rows.map((r) => [`${r.subject}|${(r.value as SummaryValue).subtitle}`, (r.value as SummaryValue).text]));
  return new Map(posts.map((p) => [p.id, (isLong(p.subtitle) ? claude.get(`${p.id}|${p.subtitle}`) : undefined) ?? p.subtitle?.trim() ?? null]));
}
