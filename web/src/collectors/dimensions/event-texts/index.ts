import { and, desc, inArray, isNotNull, ne } from "drizzle-orm";
import { driverEvents } from "@/db/schema/analysis";
import { dailyItemTexts } from "@/db/schema/daily-email";
import type { Db } from "@/db/types";
import type { Dimension, PromoteResult } from "../../types";
import { articleSource, MAX_TEXT_TRIES, textSubject, writeTexts } from "../daily-email/article";
import { analysedSymbols } from "../watchlist";

/**
 * The TEXT of the events the analysis reads (Thierry, call 2026-12-05: « what do we read in an event? the Yahoo link
 * has nothing »): every news item and filing on which an analysed stock made a significant unbiased move gets its
 * article or document read, the same way and into the same table as the morning email's items
 * (`silver.daily_item_texts`, one text per item whatever asks for it; every way to a text tried in one fetch). Step A
 * then writes what each event says from that text, never from its headline alone. A stored text is never fetched
 * again; a failure is tried MAX_TEXT_TRIES times. Newest events first, `EVENT_TEXTS_PER_RUN` a run (the reader is rate
 * limited): the backlog of 10 years drains over a few runs.
 */
export const EVENT_TEXTS_DIMENSION = "event-texts";
export const EVENT_TEXTS_PER_RUN = 150;

export async function eventTextSubjects(db: Db, limit = EVENT_TEXTS_PER_RUN): Promise<string[]> {
  const symbols = await analysedSymbols(db);
  if (symbols.length === 0) return [];
  const moved = await db
    .select({ symbol: driverEvents.symbol, kind: driverEvents.kind, sourceId: driverEvents.sourceId })
    .from(driverEvents)
    .where(and(inArray(driverEvents.symbol, symbols), ne(driverEvents.kind, "release"), isNotNull(driverEvents.moved)))
    .orderBy(desc(driverEvents.day), driverEvents.id);
  if (moved.length === 0) return [];
  const done = new Set<string>();
  const ids = [...new Set(moved.map((e) => e.sourceId))];
  for (let i = 0; i < ids.length; i += 500) {
    const rows = await db.select({ kind: dailyItemTexts.kind, itemId: dailyItemTexts.itemId, status: dailyItemTexts.status, attempts: dailyItemTexts.attempts }).from(dailyItemTexts).where(inArray(dailyItemTexts.itemId, ids.slice(i, i + 500)));
    for (const r of rows) if (r.status === "ok" || r.attempts >= MAX_TEXT_TRIES) done.add(`${r.kind}|${r.itemId}`);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const e of moved) {
    const k = `${e.kind}|${e.sourceId}`;
    if (done.has(k) || seen.has(k)) continue;
    seen.add(k);
    out.push(textSubject(e.symbol, e.kind, e.sourceId));
    if (out.length >= limit) break;
  }
  return out;
}

export const eventTextsDim: Dimension = {
  name: EVENT_TEXTS_DIMENSION,
  description: "The article or document text of every news item and filing an analysed stock made a significant unbiased move on, read once (same reader and table as the morning email's items), so step A says what each event contains.",
  sources: [articleSource],
  subjects: (db) => eventTextSubjects(db),
  promote: async (db, fetches): Promise<PromoteResult> => ({ silverRowsBySource: { [articleSource.name]: await writeTexts(db, fetches) } }),
};
