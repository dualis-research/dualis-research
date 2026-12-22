import { companyProfile } from "./dimensions/company-profile";
import { consensusDim } from "./dimensions/consensus";
import { contentAccounts } from "./dimensions/content-accounts";
import { contentDrafts } from "./dimensions/content-drafts";
import { contentIdeas } from "./dimensions/content-ideas";
import { contentPicks } from "./dimensions/content-picks";
import { contentVisuals } from "./dimensions/content-visuals";
import { contentPosts } from "./dimensions/content-posts";
import { coverPhotos } from "./dimensions/cover-photos";
import { researchSummary } from "./dimensions/research-summary";
import { contentVoices } from "./dimensions/content-voices";
import { news } from "./dimensions/news";
import { newsHistory } from "./dimensions/news/history";
import { onedrive } from "./dimensions/onedrive";
import { onedriveFilings } from "./dimensions/onedrive-filings";
import { earningsSaves } from "./dimensions/earnings-saves";
import { EARNINGS_SAVES, earningsSavesAllowed, EMAIL_RUNS } from "./freeze";
import { earnings } from "./dimensions/earnings";
import { financials } from "./dimensions/financials";
import { analysis } from "./dimensions/analysis";
import { peersDim } from "./dimensions/peers";
import { valuationDim } from "./dimensions/valuation";
import { fxDim } from "./dimensions/fx";
import { marketReactionDim } from "./dimensions/market-reaction";
import { eventTextsDim } from "./dimensions/event-texts";
import { kpiDriversDim } from "./dimensions/kpi-drivers";
import { kpiReversalDim } from "./dimensions/kpi-reversal";
import { signalsDim } from "./dimensions/signals";
import { stockStoryDim } from "./dimensions/stock-story";
import { signalAlertsDim } from "./dimensions/signal-alerts";
import { growthOutreach } from "./dimensions/growth-outreach";
import { sandboxAccounts } from "./dimensions/sandbox-accounts";
import { sandboxPosts } from "./dimensions/sandbox-posts";
import { sandboxImageFix } from "./dimensions/sandbox-image-fix";
import { sandboxReview } from "./dimensions/sandbox-review";
import { sandboxVisuals } from "./dimensions/sandbox-visuals";
import { substackNetwork } from "./dimensions/substack-network";
import { filingsDimension } from "./dimensions/filings";
import { filingDocumentsDim } from "./dimensions/filing-documents";
import { portfolio } from "./dimensions/portfolio";
import { price } from "./dimensions/price";
import { intradayPrice } from "./dimensions/intraday-price";
import { watchlist } from "./dimensions/watchlist";
import { xPublish } from "./dimensions/x-publish";
import { emphasisDim } from "./dimensions/emphasis";
import { eventSummariesDim } from "./dimensions/event-summaries";
import { translateDim } from "./dimensions/translate";
import { dailyEmailDim } from "./dimensions/daily-email";
import { newsAlertDim } from "./dimensions/news-alert";
import type { Dimension } from "./types";

/**
 * Every dimension, in run order (`collect all` runs them top to bottom).
 * A new dimension = a folder under dimensions/ + one line here. Watchlist first: it defines the subjects. News after company-profile: it queries the resolved names.
 * Outreach before substack-network: the drafted authors join the crawl's candidates.
 * OneDrive (Thierry's research folder) read early; its write-back right after filings.
 * Filing documents (the text of the core reports, results releases and presentations, page by page) right after filings: every claim cites its page.
 * Consensus after earnings: analyst expectations vs actuals, read by the signal that says "above / below what the market expects".
 * Financials after price and filings: EV reads the quote, EDINET the fiscal year end, the PDF extraction the annual report link.
 * Portfolio right after watchlist: Thierry's positions (his posts + console edits); price also fetches the S&P 500 (`^GSPC`) the Portfolio page compares against.
 * FX (daily exchange rates, Yahoo) after peers, before valuation: a fair value computed in the reporting currency is shown in the quote currency.
 * Peers (comparables + analyst targets) after consensus; Valuation (the fair value pyramid) after peers.
 * The analysis is ONE chain, steps A to E of docs/architecture.md (Kevin 2026-11-25), each stored once per input:
 * market-reaction (the common objects: events, significant unbiased 1-week moves, fair value history; code only) ->
 * event-texts (the article or document of each event the price moved on, read once) ->
 * kpi-drivers (A: Price Driver Candidates read in the events of the significant moves; B: the confidence that each is a
 * Price Driver) -> analysis (C: the narrative, its side and confidence, the Price Drivers that explain it) ->
 * kpi-reversal (D: each Price Driver in continuation, reversal or noise, only on a weak or strong narrative) ->
 * signals (E: is the narrative turning? the Signal is its output) -> stock-story (F: the story of the stock, Thierry
 * 2026-11-26) -> signal-alerts -> emphasis.
 * Cover photos right after content-posts: one photo per own article for the website covers (the photo of the cover he
 * made for it with the connector's make_cover, else an automatic pick; Thierry 2026-12-21); research-summary after it: the
 * line under each report on the website (Claude's summary of a subtitle over 140 characters, Thierry 2026-11-27).
 * Content ideas after content-voices (the day's Ideas, scored per channel x format); content-picks after it files the day's 2 posts (best X post, best Substack Note); content-drafts after it writes the drafts Thierry asked for and the picks; content-visuals after it draws each drafted Idea's chart, card, video and news capture.
 * Intraday price (5-minute bars, Yahoo) alone in its stage right after price (Yahoo rate limit): it moves gold.quotes to the latest 5-minute price, so EV, valuation, every judge and the live test read the real price, and market reaction the price at the minute a news item lands.
 * Sandbox accounts and posts after content-visuals (Kevin 2026-11-11; signals only since 2026-11-13): each fake account writes 5 posts a day on the day's best signal Ideas, text and picture, from the skills (content-matrix); sandbox-visuals draws each post's picture; sandbox-image-fix (skill image-correction) looks at each picture and corrects its spec until clean (3 passes); sandbox-review (skill content-review) reads them, edits the writing skills on a failure and the day is written again (3 rounds max). A connected X account publishes them (x-publish, below).
 * X publish (Kevin 2026-11-13) runs ONLY when named (x-publish.yml, every hour): it posts for real on X, and two runs at
 * once would race the account's rotating token, so `all`, `core` and `growth` never include it.
 * Signal alerts right after signals: a Signal Change landing on a strong signal goes to Kevin and Thierry by email (a reader of steps C to E, no judgment of its own).
 * Translate after news history: every non-English news or filing title gets its English, once (Kevin 2026-11-25).
 * News history (NEWS-HISTORY-1123) after news, in its own stage: 10 years of Google News per analysed ticker, each month read once, so the Price Drivers see the news around every past move.
 * Daily email (DAILY-EMAIL-1123) runs only when named, last: the one daily run (02:00 UTC, `all,daily-email`) names it
 * (every watchlist ticker); it judges each new item once and sends the morning email.
 * News alert (URGENT-NEWS-1124) runs only when named too (news-alert.yml, every 6 hours after news and filings): the same
 * judge and verdicts, an urgent email per critical item, never the morning digest.
 * Earnings saves (Thierry 2026-12-22) join the runs that scan filings for those two emails, after the email itself
 * (`withEarningsSaves`), once `EARNINGS_SAVES_ON` or for the one try (freeze.ts): each new results report saved to his OneDrive.
 * Emphasis after them (Kevin 2026-11-23): a second Claude pass bolds the key words of every text Claude wrote for the console.
 */
export const DIMENSIONS: readonly Dimension[] = [watchlist, portfolio, companyProfile, news, newsHistory, translateDim, onedrive, price, intradayPrice, filingsDimension, filingDocumentsDim, onedriveFilings, earnings, financials, consensusDim, peersDim, fxDim, valuationDim, marketReactionDim, eventTextsDim, kpiDriversDim, analysis, kpiReversalDim, signalsDim, stockStoryDim, signalAlertsDim, emphasisDim, eventSummariesDim, contentAccounts, contentPosts, coverPhotos, researchSummary, contentVoices, contentIdeas, contentPicks, contentDrafts, contentVisuals, sandboxAccounts, sandboxPosts, sandboxVisuals, sandboxImageFix, sandboxReview, growthOutreach, substackNetwork, xPublish, dailyEmailDim, newsAlertDim, earningsSaves];

/**
 * Growth and content dimensions (Substack crawl, outreach, posts, voices, drafts); `core` = everything else, the analysis chain.
 */
export const GROWTH_DIMENSIONS: readonly string[] = ["content-accounts", "content-posts", "cover-photos", "research-summary", "content-voices", "content-ideas", "content-picks", "content-drafts", "content-visuals", "sandbox-accounts", "growth-outreach", "substack-network"];

/**
 * Stages of a collect (Kevin 2026-11-06: « comment speeder x10 »): the dimensions of one stage run at the same time,
 * stages one after the other. A stage only reads what earlier stages wrote; Yahoo users (company-profile, price,
 * consensus, financials, peers) sit in different stages so they never hit its rate limit together.
 */
/**
 * Dimensions that run only when named: never part of `all`, `core` or `growth`. The Sandbox writers are off the daily run
 * since 2026-11-24 (Kevin: the Claude subscription ran out every few hours; ~95 calls a day, most refused at the limit).
 */
export const ON_DEMAND_DIMENSIONS: readonly string[] = ["sandbox-posts", "sandbox-visuals", "sandbox-image-fix", "sandbox-review", "x-publish", "daily-email", "news-alert", "earnings-saves"];

export const STAGES: readonly (readonly string[])[] = [
  ["watchlist"],
  ["portfolio", "company-profile"],
  ["news", "onedrive", "price", "filings", "earnings"],
  ["intraday-price"],
  // Ten years of Google News, one month x one term at a time, read once (NEWS-HISTORY-1123): alone, never beside the daily news (one Google rate limit).
  ["news-history"],
  // English titles (Kevin 2026-11-25): every non-English news and filing title, before anything reads them.
  ["translate"],
  ["onedrive-filings", "filing-documents", "consensus"],
  ["financials"],
  ["peers"],
  ["fx"],
  ["valuation"],
  // The common objects: events, significant unbiased 1-week moves, fair value history (code only).
  ["market-reaction"],
  // The text of the news and filings the price moved on (Thierry 2026-12-05), read once, before step A says what each contains.
  ["event-texts"],
  // A (Price Driver Candidates) and B (Price Drivers: strong | weak | noise).
  ["kpi-drivers"],
  // C: the narrative, its side and confidence, the Price Drivers that explain it.
  ["analysis"],
  // D: each Price Driver in continuation, reversal or noise (only on a weak or strong narrative).
  ["kpi-reversal"],
  // E: is the narrative turning? The Signal.
  ["signals"],
  // F: the story of the stock (episodes of its significant moves), a reader of the common objects, after the Signal.
  ["signal-alerts", "stock-story"],
  // Bold on the texts the analysis chain just wrote (Kevin 2026-11-23); the Ideas get theirs on the next run.
  ["emphasis"],
  // The reader's sentences on the quiet events and the sort of the news: after the whole analysis, on what is left of the Claude limit.
  ["event-summaries"],
  ...GROWTH_DIMENSIONS.map((d) => [d]),
  ...ON_DEMAND_DIMENSIONS.map((d) => [d]),
];

/**
 * Steps A to F, run ONE TICKER AT A TIME, each from A to F, before the next ticker starts (Kevin 2026-12-12: « un ticker
 * A -> F à la fois »). Stage by stage on 49 tickers, each 5-hour Claude limit went into step B of all of them and no new
 * ticker got its narrative or signal for a day; ticker by ticker, every window ends with finished tickers on screen.
 */
export const TICKER_CHAIN: readonly string[] = ["kpi-drivers", "analysis", "kpi-reversal", "signals", "stock-story"];

/**
 * The run as blocks, in order: a plain stage (its dimensions at once, every subject), or the ticker chain (the chain's
 * dimensions asked for, in order, per ticker) followed by what shared its stages (signal-alerts), run once after it.
 */
export type Block = { kind: "stage"; dimensions: Dimension[] } | { kind: "tickers"; dimensions: Dimension[] };
export function blocksFor(stages: Dimension[][]): Block[] {
  const blocks: Block[] = [];
  let chain: Dimension[] | null = null;
  let after: Dimension[] = [];
  const flush = () => {
    if (chain) blocks.push({ kind: "tickers", dimensions: chain });
    if (after.length) blocks.push({ kind: "stage", dimensions: after });
    chain = null;
    after = [];
  };
  for (const stage of stages) {
    const inChain = stage.filter((d) => TICKER_CHAIN.includes(d.name));
    if (inChain.length === 0) {
      flush();
      blocks.push({ kind: "stage", dimensions: stage });
      continue;
    }
    chain = [...(chain ?? []), ...inChain];
    after.push(...stage.filter((d) => !TICKER_CHAIN.includes(d.name)));
  }
  flush();
  return blocks;
}

/** The dimensions to run, grouped by stage, in order. */
export function stagesFor(dimensions: readonly Dimension[]): Dimension[][] {
  const names = new Set(dimensions.map((d) => d.name));
  return STAGES.map((stage) => stage.filter((n) => names.has(n)).map(dimensionByName)).filter((s) => s.length > 0);
}

/**
 * `all`, `core` (all but Growth/content), `growth`, one dimension name, `from:<name>` (that dimension and every later
 * core one: what a change to it can move), or a comma list of those.
 */
export function dimensionsFor(arg: string): readonly Dimension[] {
  const scheduled = DIMENSIONS.filter((d) => !ON_DEMAND_DIMENSIONS.includes(d.name));
  if (arg === "all") return scheduled;
  if (arg === "core") return scheduled.filter((d) => !GROWTH_DIMENSIONS.includes(d.name));
  if (arg === "growth") return scheduled.filter((d) => GROWTH_DIMENSIONS.includes(d.name));
  if (arg.includes(",")) {
    const names = new Set(arg.split(",").flatMap((a) => dimensionsFor(a.trim()).map((d) => d.name)));
    return DIMENSIONS.filter((d) => names.has(d.name));
  }
  if (arg.startsWith("from:")) {
    const i = DIMENSIONS.indexOf(dimensionByName(arg.slice(5)));
    return DIMENSIONS.slice(i).filter((d) => d === DIMENSIONS[i] || (!GROWTH_DIMENSIONS.includes(d.name) && !ON_DEMAND_DIMENSIONS.includes(d.name)));
  }
  return [dimensionByName(arg)];
}

/** The runs that scan filings for the watchlist emails also save the new earnings reports (server timers unchanged). */
export function withEarningsSaves(dimensions: readonly Dimension[], on = earningsSavesAllowed()): readonly Dimension[] {
  const names = dimensions.map((d) => d.name);
  const scans = names.includes("filings") && names.some((n) => (EMAIL_RUNS as readonly string[]).includes(n));
  return on && scans && !names.includes(EARNINGS_SAVES) ? [...dimensions, earningsSaves] : dimensions;
}

export function dimensionByName(name: string): Dimension {
  const d = DIMENSIONS.find((x) => x.name === name);
  if (!d) throw new Error(`unknown dimension "${name}"; known: ${DIMENSIONS.map((x) => x.name).join(", ")}`);
  return d;
}

/**
 * The order of the per-ticker chain: the tickers never analysed first, each group in the order given (portfolio,
 * then signalling, then the rest). A ticker already analysed costs calls on every run (the day's events re-ask
 * steps B and D): read first, 12 of them used up a whole Claude limit and no new ticker was analysed (2026-12-13).
 */
export function newTickersFirst(symbols: string[], analysed: ReadonlySet<string>): string[] {
  return [...symbols.filter((s) => !analysed.has(s)), ...symbols.filter((s) => analysed.has(s))];
}
