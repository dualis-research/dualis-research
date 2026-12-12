import { eq, sql } from "drizzle-orm";
import type { BronzeFetch } from "@/db/schema/bronze";
import { eventReadings, type EventAbout } from "@/db/schema/analysis";
import type { Db } from "@/db/types";
import type { Complete } from "@/llm/complete";
import type { Dimension, FetchOutcome, PromoteResult, Source, SourceContext } from "../../types";
import { companyLine, eventMoved, storedEvents } from "../kpi-drivers";
import { aboutEvents, eventTexts, QUIET_BATCH, quietReadCalls, readEvents, type EventReading } from "../kpi-drivers/readings";
import { analysedSymbols } from "../watchlist";

/**
 * The reader's sentences, after the whole analysis (Kevin 2026-12-11: « still no summary »): every event the price did
 * NOT move on gets its one sentence (`event-reading@v1`), and every news item is sorted company | industry | unrelated
 * (`event-about@v1`). No step A to F reads them, so they run LAST: inside `kpi-drivers` they took the Claude limit of each
 * 5-hour window before the next tickers' analysis (2026-12-12: 8 of 49 tickers analysed in 17 hours). Newest first, a
 * few calls a ticker and run until none is left; a call the limit refuses costs this run's sentences only.
 */
export const SUMMARIES_DIMENSION = "event-summaries";

export type SummaryRow = { eventId: string; summary: string; basis: "text" | "title"; about: EventAbout | null };
export type SummariesPayload = { symbol: string; readings: SummaryRow[] };

export async function summariseEvents(db: Db, complete: Complete, symbol: string): Promise<SummariesPayload> {
  const { events } = await storedEvents(db, symbol);
  const company = await companyLine(db, symbol);
  const quiet = events.filter((e) => !eventMoved(e) && e.kind !== "release").sort((a, b) => b.day.localeCompare(a.day));
  const texts = await eventTexts(db, quiet);
  const budget = quietReadCalls();
  let quietRead = new Map<string, EventReading>();
  try {
    quietRead = await readEvents(db, complete, company, quiet, texts, { batch: QUIET_BATCH, maxCalls: budget });
  } catch (err) {
    console.warn(`[collector:${SUMMARIES_DIMENSION}] ${symbol}: quiet events not summarised this run: ${err instanceof Error ? err.message : String(err)}`);
    quietRead = await readEvents(db, complete, company, quiet, texts, { maxCalls: 0 });
  }
  // The sentences step A wrote on the events the price moved on, as gold holds them: never asked here.
  const known = new Set(events.map((e) => e.id));
  const stored = (await db.select().from(eventReadings).where(eq(eventReadings.symbol, symbol))).filter((r) => known.has(r.id) && !quietRead.has(r.id));
  const every = new Map<string, EventReading>([...stored.map((r) => [r.id, { summary: r.summary, basis: r.basis }] as [string, EventReading]), ...quietRead]);
  let about = new Map<string, EventAbout>();
  try {
    about = await aboutEvents(db, complete, company, events, every, { maxCalls: budget });
  } catch (err) {
    console.warn(`[collector:${SUMMARIES_DIMENSION}] ${symbol}: news not sorted this run: ${err instanceof Error ? err.message : String(err)}`);
    about = await aboutEvents(db, complete, company, events, every, { maxCalls: 0 });
  }
  return { symbol, readings: [...every].map(([eventId, r]) => ({ eventId, summary: r.summary, basis: r.basis, about: about.get(eventId) ?? null })) };
}

export const summariesSource: Source = {
  name: "claude",
  requiredEnv: ["CLAUDE_OAUTH_TOKEN"],
  covers: () => true,
  async fetch(symbol: string, ctx: SourceContext): Promise<FetchOutcome> {
    if (!ctx.db) throw new Error("event-summaries: needs the database");
    if (!ctx.complete) throw new Error("event-summaries: no LLM in the collector context (cli.ts sets ctx.complete)");
    const payload = await summariseEvents(ctx.db, ctx.complete, symbol);
    // Row counts only in bronze: the sentences live in silver.judgments, one per event.
    return { request: { symbol, readings: payload.readings.length }, httpStatus: null, payload };
  },
};

/** gold.event_readings gains the new sentences and sorts; what step A set aside for an event (`rejected`) stays kpi-drivers'. */
export async function promoteSummaries(db: Db, fetches: BronzeFetch[]): Promise<number> {
  const latest = new Map<string, SummariesPayload>();
  for (const f of fetches.filter((x) => !x.error).sort((a, b) => a.fetchedAt.getTime() - b.fetchedAt.getTime())) latest.set(f.subject, f.payload as SummariesPayload);
  let n = 0;
  for (const [symbol, p] of latest) {
    const rows = p.readings.map((r) => ({ id: r.eventId, symbol, summary: r.summary, basis: r.basis, about: r.about }));
    for (let i = 0; i < rows.length; i += 500) {
      await db
        .insert(eventReadings)
        .values(rows.slice(i, i + 500))
        .onConflictDoUpdate({ target: eventReadings.id, set: { summary: sql`excluded.summary`, basis: sql`excluded.basis`, about: sql`excluded.about`, rebuiltAt: sql`now()` } });
    }
    n += rows.length;
  }
  return n;
}

export const eventSummariesDim: Dimension = {
  name: SUMMARIES_DIMENSION,
  description: "The reader's sentences, last of the analysis chain: one sentence per event the price did not move on, and each news item sorted company, industry or unrelated (an unrelated one is hidden from every list). No step reads them.",
  sources: [summariesSource],
  subjects: analysedSymbols,
  promote: async (db, fetches): Promise<PromoteResult> => ({ silverRowsBySource: { claude: await promoteSummaries(db, fetches) } }),
};
