import { and, eq, inArray } from "drizzle-orm";
import { EVENT_ABOUT, type EventAbout, type GoldDriverEvent } from "@/db/schema/analysis";
import { dailyItemTexts } from "@/db/schema/daily-email";
import * as silver from "@/db/schema/silver";
import type { Db } from "@/db/types";
import type { Complete } from "@/llm/complete";
import { stripDashes } from "@/llm/dashes";
import { firstJsonObject } from "@/llm/judge";
import { fnv } from "../analysis/facts";

/**
 * What the AI read in each event (Thierry, call 2026-12-05: « each event needs a summary », « what do we read in an
 * event? the Yahoo link has nothing »): ONE sentence per event, written from its TEXT (a release's results pages; a
 * news article or a filing as `event-texts` stored it), from its headline only when no text could be read, and said so
 * (`basis`). One stored judgment per event and material (`silver.judgments`, kind `event-reading`): a text read later
 * asks again once.
 * Every event gets one (Kevin 2026-12-11, « still no summary » on an event the price did not react to): the events
 * with a significant reaction and the results releases in full each run (step A reads them); the others, the quiet
 * ones, newest first, `QUIET_READ_CALLS` calls of `QUIET_BATCH` events per ticker and run until none is left.
 */
export const QUIET_BATCH = 40;
export const quietReadCalls = () => Number(process.env.EVENT_READ_CALLS ?? 30);
export const READING_QUESTION = "event-reading@v1";
export const READING_SUBJECT_KIND = "event-reading";
/** Events per call and how much of each text the summary reads. */
const BATCH = 12;
const TEXT_CHARS = 3_000;

export type EventReading = { summary: string; basis: "text" | "title" };

export const READING_SYSTEM = [
  "You read the events of a listed company (results releases, company news, industry news, filings) for an equity analyst who audits what moved its share price.",
  "For each event, ONE sentence of at most 30 words: what it tells an investor, with its key figures (who, what, how much, compared with what). Plain English, facts only, no opinion, never the share price reaction.",
  "When the event's TEXT is given, write from the text. When only its headline is given, restate what the headline says and nothing more: never guess what the article contains. An event about another company (a competitor, a supplier, a customer) names that company and says what it is to this one when the text or the company's description tells.",
  "No em dash. JSON only, no prose, no code fence:",
  '{"events": [{"event": "E1", "summary": string}]}',
].join("\n");

const KIND = { release: "Results release", news: "News", filing: "Filing" } as const;

/** The stored text of each news item and filing among the events (`silver.daily_item_texts`, read by `event-texts` or the daily email). */
export async function eventTexts(db: Db, events: Pick<GoldDriverEvent, "id" | "kind" | "sourceId">[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const mine = events.filter((e) => e.kind !== "release");
  for (let i = 0; i < mine.length; i += 500) {
    const part = mine.slice(i, i + 500);
    const rows = await db
      .select({ kind: dailyItemTexts.kind, itemId: dailyItemTexts.itemId, text: dailyItemTexts.text })
      .from(dailyItemTexts)
      .where(and(eq(dailyItemTexts.status, "ok"), inArray(dailyItemTexts.itemId, part.map((e) => e.sourceId))));
    const by = new Map(rows.map((r) => [`${r.kind}|${r.itemId}`, r.text]));
    for (const e of part) {
      const t = by.get(`${e.kind}|${e.sourceId}`);
      if (t) out.set(e.id, t);
    }
  }
  return out;
}

/**
 * One reading per event, stored once per event and material. `material` = the text each event is read from (a release:
 * its results pages; else its stored article or filing text); an event without one is read from its headline.
 */
export async function readEvents(db: Db, complete: Complete, company: string, events: GoldDriverEvent[], material: Map<string, string>, opts: { batch?: number; maxCalls?: number } = {}): Promise<Map<string, EventReading>> {
  const size = opts.batch ?? BATCH;
  let calls = 0;
  const out = new Map<string, EventReading>();
  if (events.length === 0) return out;
  const textOf = (e: GoldDriverEvent) => material.get(e.id)?.slice(0, TEXT_CHARS) ?? null;
  const keyOf = (e: GoldDriverEvent) => `${READING_QUESTION}:${fnv(`${e.title}|${textOf(e) ?? ""}`)}`;
  const hit = new Map<string, EventReading>();
  for (let i = 0; i < events.length; i += 500) {
    const stored = await db
      .select({ subjectId: silver.judgments.subjectId, questionKey: silver.judgments.questionKey, raw: silver.judgments.raw })
      .from(silver.judgments)
      .where(and(eq(silver.judgments.subjectKind, READING_SUBJECT_KIND), inArray(silver.judgments.subjectId, events.slice(i, i + 500).map((e) => e.id))));
    for (const j of stored) hit.set(`${j.subjectId}|${j.questionKey}`, j.raw as EventReading);
  }
  const missing = events.filter((e) => !hit.has(`${e.id}|${keyOf(e)}`));
  for (let i = 0; i < missing.length; i += size) {
    // A capped read (the quiet events' backlog) stops here: the events left are read by the next runs, in the order given.
    if (opts.maxCalls !== undefined && calls >= opts.maxCalls) break;
    calls++;
    const batch = missing.slice(i, i + size);
    const prompt = [
      `Company: ${company}`,
      "",
      ...batch.map((e, j) => {
        const text = textOf(e);
        return [`E${j + 1} ${e.day} ${e.kind === "news" && e.scope === "industry" ? "Industry news" : KIND[e.kind]}: ${e.title.replace(/\s+/g, " ")}`, text ? `TEXT:\n${text}` : "TEXT: not available, headline only.", ""].join("\n");
      }),
    ].join("\n");
    const r = await complete({ system: READING_SYSTEM, prompt });
    const obj = JSON.parse(firstJsonObject(r.text)) as { events?: unknown };
    if (!Array.isArray(obj.events)) throw new Error(`kpi-drivers: event readings answer has no events array: ${r.text.slice(0, 200)}`);
    const byLabel = new Map((obj.events as Record<string, unknown>[]).map((x) => [String(x.event), x]));
    const rows = batch.map((e, j) => {
      const x = byLabel.get(`E${j + 1}`);
      if (!x || typeof x.summary !== "string" || !x.summary.trim()) throw new Error(`kpi-drivers: no reading of E${j + 1} (${e.title.slice(0, 60)})`);
      const reading: EventReading = { summary: stripDashes(x.summary.trim()), basis: textOf(e) ? "text" : "title" };
      hit.set(`${e.id}|${keyOf(e)}`, reading);
      return { subjectKind: READING_SUBJECT_KIND, subjectId: e.id, questionKey: keyOf(e), question: `${READING_QUESTION}: what does « ${e.title.slice(0, 160)} » say?`, verdict: reading.basis, probability: 1, citedSentence: null, reason: reading.summary, model: r.model, raw: reading };
    });
    await db.insert(silver.judgments).values(rows).onConflictDoNothing();
  }
  for (const e of events) {
    const reading = hit.get(`${e.id}|${keyOf(e)}`);
    if (reading) out.set(e.id, reading);
  }
  return out;
}

/**
 * What each NEWS event is about (Kevin 2026-12-11: « Rollins Inc (RLS.DE) balance sheet » and « The 6 Best Cooling and
 * Soothing Face Masks » sat under Water Oasis: a search on the company's name or on a brand it sells returns pages that
 * say nothing of it). One stored judgment per event and sentence (`event-about`), asked on the sentence already read,
 * never on the price; `unrelated` hides the event from every list. No step of the analysis reads it.
 */
export const ABOUT_QUESTION = "event-about@v1";
export const ABOUT_SUBJECT_KIND = "event-about";
const ABOUT_BATCH = 60;

export const ABOUT_SYSTEM = [
  "You sort the news a search tied to a listed company, for an equity analyst who follows that company.",
  "For each item: company = it is about this company itself; industry = it is about a competitor, a supplier, a customer, or the market this company sells in, in a way an investor in this company would want to know; unrelated = neither: another company's quote or data page, a consumer guide, a product ranking, celebrity or lifestyle news, a namesake.",
  "Judge from what the item says, never from where it was found. When in doubt between industry and unrelated, industry.",
  "JSON only, no prose, no code fence:",
  '{"events": [{"event": "E1", "about": "company" | "industry" | "unrelated"}]}',
].join("\n");

export async function aboutEvents(db: Db, complete: Complete, company: string, events: GoldDriverEvent[], readings: Map<string, EventReading>, opts: { maxCalls?: number } = {}): Promise<Map<string, EventAbout>> {
  const out = new Map<string, EventAbout>();
  const news = events.filter((e) => e.kind === "news" && readings.has(e.id));
  if (news.length === 0) return out;
  const keyOf = (e: GoldDriverEvent) => `${ABOUT_QUESTION}:${fnv(`${e.title}|${readings.get(e.id)!.summary}`)}`;
  const hit = new Map<string, EventAbout>();
  for (let i = 0; i < news.length; i += 500) {
    const stored = await db
      .select({ subjectId: silver.judgments.subjectId, questionKey: silver.judgments.questionKey, verdict: silver.judgments.verdict })
      .from(silver.judgments)
      .where(and(eq(silver.judgments.subjectKind, ABOUT_SUBJECT_KIND), inArray(silver.judgments.subjectId, news.slice(i, i + 500).map((e) => e.id))));
    for (const j of stored) hit.set(`${j.subjectId}|${j.questionKey}`, j.verdict as EventAbout);
  }
  const missing = news.filter((e) => !hit.has(`${e.id}|${keyOf(e)}`));
  let calls = 0;
  for (let i = 0; i < missing.length; i += ABOUT_BATCH) {
    if (opts.maxCalls !== undefined && calls >= opts.maxCalls) break;
    calls++;
    const batch = missing.slice(i, i + ABOUT_BATCH);
    const prompt = [`Company: ${company}`, "", ...batch.map((e, j) => `E${j + 1} ${e.day}: ${e.title.replace(/\s+/g, " ")}\n  Says: ${readings.get(e.id)!.summary}`)].join("\n");
    const r = await complete({ system: ABOUT_SYSTEM, prompt });
    const obj = JSON.parse(firstJsonObject(r.text)) as { events?: unknown };
    if (!Array.isArray(obj.events)) throw new Error(`kpi-drivers: event-about answer has no events array: ${r.text.slice(0, 200)}`);
    const byLabel = new Map((obj.events as Record<string, unknown>[]).map((x) => [String(x.event), x.about]));
    const rows = batch.map((e, j) => {
      const about = byLabel.get(`E${j + 1}`);
      if (typeof about !== "string" || !(EVENT_ABOUT as readonly string[]).includes(about)) throw new Error(`kpi-drivers: no « about » for E${j + 1} (${e.title.slice(0, 60)})`);
      hit.set(`${e.id}|${keyOf(e)}`, about as EventAbout);
      return { subjectKind: ABOUT_SUBJECT_KIND, subjectId: e.id, questionKey: keyOf(e), question: `${ABOUT_QUESTION}: is « ${e.title.slice(0, 160)} » about the company, its industry, or neither?`, verdict: about, probability: 1, citedSentence: null, reason: readings.get(e.id)!.summary, model: r.model, raw: { about } };
    });
    await db.insert(silver.judgments).values(rows).onConflictDoNothing();
  }
  for (const e of news) {
    const about = hit.get(`${e.id}|${keyOf(e)}`);
    if (about) out.set(e.id, about);
  }
  return out;
}
