import { and, eq, gte } from "drizzle-orm";
import type { DriverEventKind, GoldDriverEvent } from "@/db/schema/analysis";
import { documents } from "@/db/schema/documents";
import * as gold from "@/db/schema/gold";
import { goldNewsItems, goldNewsLinks } from "@/db/schema/news";
import type { Db } from "@/db/types";
import type { Bar } from "./compute";
import { eventReactions, measurer, moveOfReaction, type PriceMove } from "./moves";
import { tradingDayOf } from "../../markets";
import { HISTORY_YEARS } from "@/collectors/history";

/** The analysis reads 10 years of events (docs/architecture.md, common objects; `HISTORY_YEARS`). */
export const EVENT_YEARS = HISTORY_YEARS;
const DAY = 86_400_000;

/** A dated event before any price is put on it. */
export type RawEvent = { kind: DriverEventKind; sourceId: string; day: string; title: string; url: string | null; /** When it came out (a source that dates by day only: midnight UTC). */ at: Date; /** company = a release, a filing, news on the company itself; industry = news matched on its industry only. */ scope: "company" | "industry" };

/**
 * The events (common objects): every results release (gold.documents), news item (gold.news_links) and
 * other filing (gold.filings not already a release) of the last `EVENT_YEARS`, oldest first. Data only, no judgment.
 */
export async function rawEventsOf(db: Db, symbol: string, now = new Date()): Promise<RawEvent[]> {
  const since = new Date(now.getTime() - EVENT_YEARS * 365.25 * DAY);
  const [docs, news, filed] = await Promise.all([
    db.select({ id: documents.id, title: documents.title, filedAt: documents.filedAt }).from(documents).where(and(eq(documents.symbol, symbol), gte(documents.filedAt, since))),
    db
      .select({ id: goldNewsItems.id, title: goldNewsItems.title, url: goldNewsItems.url, publishedAt: goldNewsItems.publishedAt, firstSeenAt: goldNewsItems.firstSeenAt, matchKinds: goldNewsLinks.matchKinds })
      .from(goldNewsLinks)
      .innerJoin(goldNewsItems, eq(goldNewsItems.id, goldNewsLinks.newsItemId))
      .where(and(eq(goldNewsLinks.symbol, symbol), gte(goldNewsLinks.firstSeenAt, since))),
    db.select({ id: gold.filings.id, form: gold.filings.form, title: gold.filings.title, filedAt: gold.filings.filedAt, url: gold.filings.url }).from(gold.filings).where(and(eq(gold.filings.symbol, symbol), gte(gold.filings.filedAt, since))),
  ]);
  const releases = new Set(docs.map((d) => d.id));
  const day = (d: Date) => d.toISOString().slice(0, 10);
  return [
    ...docs.map((d) => ({ kind: "release" as const, sourceId: d.id, day: day(d.filedAt), title: d.title, url: null, at: d.filedAt, scope: "company" as const })),
    ...news.map((n) => ({ kind: "news" as const, sourceId: String(n.id), day: day(n.publishedAt ?? n.firstSeenAt), title: n.title, url: n.url, at: n.publishedAt ?? n.firstSeenAt, scope: industryOnly(n.matchKinds) ? ("industry" as const) : ("company" as const) })),
    ...filed.filter((f) => !releases.has(f.id)).map((f) => ({ kind: "filing" as const, sourceId: f.id, day: day(f.filedAt), title: f.form ? `${f.form}: ${f.title}` : f.title, url: f.url, at: f.filedAt, scope: "company" as const })),
  ]
    .filter((e) => e.day >= day(since))
    .sort((a, b) => a.day.localeCompare(b.day) || a.kind.localeCompare(b.kind) || a.sourceId.localeCompare(b.sourceId));
}

/** News tied to the ticker by an industry term only (never by its symbol, name or an alias). */
export const industryOnly = (matchKinds: string[]) => matchKinds.includes("industry") && !matchKinds.some((k) => k === "symbol" || k === "name" || k === "alias");

/**
 * Each event with its OWN reaction (`eventReactions`: the day it first traded on, then the week after, cut before the
 * next company event that moved the price) and the significant move that reaction sits in.
 */
export function pricedEvents(symbol: string, raw: RawEvent[], bars: Bar[], benchBars: Bar[], moves: PriceMove[], bench: string, measure = measurer(bars, benchBars)): Omit<GoldDriverEvent, "rebuiltAt">[] {
  const seen = new Set<string>();
  const events = raw.filter((e) => {
    const id = `${symbol}|${e.kind}:${e.sourceId}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  const reactions = eventReactions(bars, benchBars, events.map((e) => ({ tradingDay: tradingDayOf(symbol, e.at), company: e.scope === "company" })), measure);
  return events.map((e, k) => {
    const r = reactions[k];
    return {
      id: `${symbol}|${e.kind}:${e.sourceId}`,
      symbol,
      kind: e.kind,
      sourceId: e.sourceId,
      day: e.day,
      title: e.title,
      url: e.url,
      scope: e.scope,
      at: e.at,
      bar: r?.bar ?? null,
      dayStock: r?.day.stock ?? null,
      dayReaction: r?.day.reaction ?? null,
      dayZ: r?.day.z ?? null,
      weekDays: r?.weekDays ?? null,
      weekEnd: r?.weekEnd ?? null,
      stock: r?.week.stock ?? null,
      benchReturn: r?.week.bench ?? null,
      beta: r?.week.beta ?? null,
      reaction: r?.week.reaction ?? null,
      z: r?.week.z ?? null,
      basis: r?.basis ?? null,
      moved: r?.moved ?? null,
      bench,
      moveId: moveOfReaction(moves, r),
    };
  });
}
