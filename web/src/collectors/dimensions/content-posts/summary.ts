import { and, eq } from "drizzle-orm";
import type * as content from "@/db/schema/content";
import { facts } from "@/db/schema/silver";
import type { Db } from "@/db/types";

/** The line under each report on the website (dimension `research-summary`); its facts are read here by the gold rebuild. */
export const SUMMARY_DIMENSION = "research-summary";
export const SUMMARY_FIELD = "short-summary";
export const SUMMARY_VERSION = "research-summary@v1";
export const CLAUDE_SOURCE = "claude";
export const CONSOLE_SOURCE = "console";
/** Thierry: « under ~140 characters ». */
export const SUMMARY_LIMIT = 140;

export type SummaryValue = { text: string; subtitle: string | null; userId?: string };

export const isLong = (subtitle: string | null): boolean => (subtitle?.trim().length ?? 0) > SUMMARY_LIMIT;

/**
 * The line the site shows per post id: Thierry's latest wording, else (subtitle over the limit) Claude's latest
 * summary of the current subtitle, else the subtitle itself. A long subtitle not summarised yet shows whole.
 */
export async function shortSummariesByPost(db: Db, posts: Pick<content.SilverContentPost, "id" | "subtitle">[]): Promise<Map<string, string | null>> {
  const rows = await db.select().from(facts).where(and(eq(facts.dimension, SUMMARY_DIMENSION), eq(facts.field, SUMMARY_FIELD)));
  rows.sort((a, b) => a.lastSeenAt.getTime() - b.lastSeenAt.getTime());
  const his = new Map<string, string>();
  const claude = new Map<string, string>();
  for (const r of rows) {
    const v = r.value as SummaryValue;
    if (r.sources.includes(CONSOLE_SOURCE)) his.set(r.subject, v.text);
    else claude.set(`${r.subject}|${v.subtitle}`, v.text);
  }
  return new Map(
    posts.map((p) => [p.id, his.get(p.id) ?? (isLong(p.subtitle) ? claude.get(`${p.id}|${p.subtitle}`) : undefined) ?? p.subtitle?.trim() ?? null]),
  );
}

