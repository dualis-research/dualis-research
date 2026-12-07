import { and, asc, eq, gte } from "drizzle-orm";
import { quoteStamp } from "../intraday-price";
import { narratives, type GoldNarrative, type ThesisSide } from "@/db/schema/analysis";
import * as gold from "@/db/schema/gold";
import type { Db } from "@/db/types";
import { majorUnit } from "../financials/derive";

/**
 * A ticker has ONE narrative (Kevin 2026-11-24): the analysis writes it on the trusted Price Drivers and decides its
 * side itself, reading the price and the earnings multiple against comparable companies. No code rule picks the side.
 * The narrative's id keeps the side: `<symbol>:<side>`.
 */

export const thesisId = (symbol: string, side: ThesisSide) => `${symbol}:${side}`;
/** The ticker's narrative as gold holds it (one row), or undefined when the analysis has not written one yet. */
export async function narrativeOf(db: Db, symbol: string): Promise<GoldNarrative | undefined> {
  return (await db.select().from(narratives).where(eq(narratives.symbol, symbol)))[0];
}

export type LatestPrice = { price: number; date: string; stamp: string; currency: string | null };

/**
 * The latest price of a ticker in its major unit, or null when no quote is stored. No fair value beside it since
 * Thierry 2026-12-05 (« we can't trust the fair value »): the judges read the price, its path and the earnings
 * multiple against comparable companies (`multiples.ts`).
 */
export async function latestPrice(db: Db, symbol: string): Promise<LatestPrice | null> {
  const [q] = await db.select().from(gold.quotes).where(eq(gold.quotes.symbol, symbol));
  if (!q) return null;
  const m = majorUnit(q.close, q.currency);
  return { price: m.price, date: q.date, stamp: quoteStamp(q), currency: m.currency };
}

/** How each side reads in the prompts and on screen: its story and what a turn against it is. */
export const SIDE = {
  long: {
    label: "Pessimistic narrative",
    story: "the PESSIMISTIC story the market holds on the company: it prices its earnings below comparable companies and its own past",
    reversal: "the bad reason turns: things get better than the market believes (an inflection, the setup of a BUY)",
    continuation: "the bad reason gets worse: the pessimistic story gets stronger",
    signal: "BUY",
    turn: "inflection",
  },
  short: {
    label: "Optimistic narrative",
    story: "the OPTIMISTIC story the market holds on the company: it prices its earnings above comparable companies and its own past",
    reversal: "the good reason breaks: things get worse than the market believes (a crack, the setup of a SELL)",
    continuation: "the good reason gets better: the optimistic story gets stronger",
    signal: "SELL",
    turn: "crack",
  },
} as const satisfies Record<ThesisSide, { label: string; story: string; reversal: string; continuation: string; signal: "BUY" | "SELL"; turn: "inflection" | "crack" }>;

/** The price enters a judgment key in 5% buckets (Kevin 2026-11-12): a tick never re-asks, a real move does. */
const STEP = Math.log(1.05);
const bucket = (x: number | null) => (x !== null && x > 0 ? Math.round(Math.log(x) / STEP) : "none");
export function marketKey(m: { price: number } | null): string {
  return m ? `price:${bucket(m.price)}` : "none";
}

const px = (x: number) => (x >= 100 ? x.toFixed(0) : x.toFixed(2));
/** The price today, for every judge. */
export function marketLine(m: LatestPrice | null): string {
  return m ? `Today (${m.stamp}): price ${px(m.price)} ${m.currency ?? ""}.` : "Today: no quote.";
}

/** The price path a judge reads: 12 month-end closes, the last 10 closes, the latest price (5-minute when the market is open). */
export async function pathLines(db: Db, symbol: string, now = new Date()): Promise<string> {
  const from = new Date(Date.UTC(now.getUTCFullYear() - 1, now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const [[q], bars] = await Promise.all([
    db.select().from(gold.quotes).where(eq(gold.quotes.symbol, symbol)),
    db.select({ date: gold.priceBars.date, close: gold.priceBars.close }).from(gold.priceBars).where(and(eq(gold.priceBars.symbol, symbol), gte(gold.priceBars.date, from))).orderBy(asc(gold.priceBars.date)),
  ]);
  const p = (v: number) => px(majorUnit(v, q?.currency ?? null).price);
  const months = new Map<string, number>();
  for (const b of bars) months.set(b.date.slice(0, 7), b.close);
  return [
    `Month-end closes: ${[...months].map(([m, c]) => `${m} ${p(c)}`).join("; ") || "none"}`,
    `Last closes: ${bars.slice(-10).map((b) => `${b.date} ${p(b.close)}`).join("; ") || "none"}`,
    q ? `Latest price: ${p(q.close)} (${quoteStamp(q)})` : "Latest price: none",
  ].join("\n");
}
