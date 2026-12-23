import { and, eq, gte, isNotNull, isNull } from "drizzle-orm";
import type { BronzeFetch } from "@/db/schema/bronze";
import { onedriveFiles } from "@/db/schema/onedrive";
import { filings } from "@/db/schema/silver";
import type { Db } from "@/db/types";
import { latestBuild, requestAfterResults, RESULTS_KINDS } from "@/desk/requests";
import { documentsAllowed, documentTrial, EARNINGS_TRIAL_DAYS, earningsTrial, modelUpdatesAllowed, refreshAllowed, refreshTrial, TRIAL_SINCE } from "../../freeze";
import { SEC_HEADERS } from "../../markets";
import type { Dimension, PromoteResult, Source, SourceContext } from "../../types";
import { documentKind, pressRelease, secIndexUrl } from "../filing-documents/sources";
import { htmlToText } from "../filing-documents/text";
import { connectedRoot, MS_ENV } from "../onedrive/shared";
import { download, promoteWrites, writeBack } from "../onedrive-filings";
import { activeSymbols } from "../watchlist";

/**
 * earnings-saves (Thierry 2026-12-22: « when the company release earnings report, i want it to be saved automatically to
 * the drive »): every results report a followed company filed in the last `EARNINGS_DAYS` days goes into its « Filings
 * (Dualis) » folder: the results press release (SEC 8-K item 2.02 = its exhibit 99.1, a foreign filer's 6-K that carries
 * results, HKEX results announcements) and the periodic reports (`isCoreFiling`). Runs with the watchlist emails' filing
 * scan (registry `withEarningsSaves`), no Claude call; nothing new = no call to his drive. Each saved report then queues
 * ONE model update and, once per results season, ONE « Latest update » document then ONE IC report refresh for the desk runner, once
 * `MODEL_UPDATES_ON` (freeze.ts). During the one try (`earningsTrial`): that ticker only, its reports of the last
 * `EARNINGS_TRIAL_DAYS` days, and nothing more once its one update has been asked. The document has its own one try
 * (`documentTrial`), on a report already saved.
 */
export const EARNINGS_SOURCE = "earnings-write";
/** Also the days a failed save is tried again. No 10-year backlog: that is `onedrive-filings`. */
export const EARNINGS_DAYS = 14;
const since = (trial: string | null) => new Date(Date.now() - (trial ? EARNINGS_TRIAL_DAYS : EARNINGS_DAYS) * 86_400_000);

type Kind = { registry: string; form: string | null; title: string };
const is6K = (f: Kind) => f.registry === "sec" && /^6-K(\/A)?$/.test(f.form ?? "");
/** A results report by its form and title. A 6-K says nothing there: its text decides (`isResultsText`). */
export const isEarningsReport = (f: Kind) => ["report", "results-release"].includes(documentKind(f) ?? "");

/** A press release that prints a period's results: names the period up front and prints revenue and profit figures. */
export function isResultsText(text: string): boolean {
  const head = text.slice(0, 4000);
  return (
    /\b(results|earnings)\b/i.test(head) &&
    /\b(first|second|third|fourth|full|half|fiscal|three|six|nine|twelve)[\s-]+(quarter|half|year|months?)\b|\bQ[1-4]\b|\bH[12]\b/i.test(head) &&
    /\brevenues?\b|\bnet sales\b/i.test(text) &&
    /\bnet (income|loss|profit|\(loss\))/i.test(text)
  );
}

type F = Kind & { url: string; filingKey: string };

async function get(ctx: SourceContext, f: F) {
  if (!is6K(f) && documentKind(f) !== "results-release") return download(ctx, f);
  if (f.registry !== "sec") return download(ctx, f);
  // An 8-K's or 6-K's own page is a cover: the results are in its exhibit 99.
  const index = await ctx.fetch(secIndexUrl(f), { headers: SEC_HEADERS });
  if (!index.ok) throw new Error(`filing index HTTP ${index.status} from ${secIndexUrl(f)}`);
  const release = pressRelease(await index.text());
  const file = await download(ctx, { registry: f.registry, url: release?.url ?? f.url });
  // A 6-K carries any news of a foreign company; one we cannot read as text (a PDF) is left out, never guessed.
  if (is6K(f) && (file.ext === "pdf" || !isResultsText(htmlToText(new TextDecoder().decode(file.bytes))))) return null;
  return file;
}

const earningsWrite = (trial: string | null): Source => ({
  name: EARNINGS_SOURCE,
  requiredEnv: MS_ENV,
  covers: (symbol) => !trial || symbol === trial,
  fetch: (symbol, ctx) => writeBack(symbol, ctx, { since: since(trial), accept: (f) => isEarningsReport(f) || is6K(f), get }),
});

/** The try is over once its one request was asked since he named it, whatever came of it. */
const tried = async (db: Db, trial: string, kind: (typeof RESULTS_KINDS)[number] = "update") => ((await latestBuild(db, trial, kind))?.requestedAt ?? 0) >= TRIAL_SINCE;

/** Followed tickers with a results report not in his OneDrive yet. */
async function waiting(db: Db, trial: string | null): Promise<string[]> {
  if (!(await connectedRoot(db)) || (trial && (await tried(db, trial)))) return [];
  const rows = await db
    .select({ symbol: filings.symbol, registry: filings.registry, form: filings.form, title: filings.title })
    .from(filings)
    .leftJoin(onedriveFiles, eq(onedriveFiles.filingId, filings.id))
    .where(and(gte(filings.filedAt, since(trial)), isNotNull(filings.url), isNull(onedriveFiles.itemId)));
  const due = new Set(rows.filter((f) => isEarningsReport(f) || is6K(f)).map((f) => f.symbol));
  return (await activeSymbols(db)).filter((s) => due.has(s) && (!trial || s === trial));
}

/** Per kind: null = every followed ticker, a ticker = its one try, "off" = nothing. */
export type AfterResults = Record<(typeof RESULTS_KINDS)[number], string | null | "off">;
const afterResults = (): AfterResults => ({ update: modelUpdatesAllowed() ? earningsTrial() : "off", results: documentsAllowed() ? documentTrial() : "off", refresh: refreshAllowed() ? refreshTrial() : "off" });

/** The announcement and the full report of one period come within weeks: one document and one IC report refresh for both, never two. */
export const ONE_DOCUMENT_DAYS = 45;

/**
 * Per kind, one request per ticker whose newest saved report came after its last request of that kind. Read from what
 * is stored, not from this run: a report saved while an update was building is picked up by the next run.
 */
export async function queueAfterResults(db: Db, after: AfterResults = afterResults()): Promise<string[]> {
  const saved = await db
    .select({ symbol: filings.symbol, registry: filings.registry, form: filings.form, title: filings.title, filedAt: filings.filedAt, savedAt: onedriveFiles.firstSeenAt })
    .from(onedriveFiles)
    .innerJoin(filings, eq(onedriveFiles.filingId, filings.id))
    .where(gte(filings.filedAt, new Date(Date.now() - EARNINGS_TRIAL_DAYS * 86_400_000)));
  const active = new Set(await activeSymbols(db));
  const all = saved.filter((f) => active.has(f.symbol) && (isEarningsReport(f) || is6K(f)));
  const queued: string[] = [];
  for (const kind of RESULTS_KINDS) {
    const trial = after[kind];
    if (trial === "off" || (trial && (await tried(db, trial, kind)))) continue;
    const reports = all.filter((f) => (!trial || f.symbol === trial) && f.filedAt >= since(trial));
    for (const symbol of new Set(reports.map((f) => f.symbol))) {
      // A try reads the reports already saved: what came of an earlier one never holds it back.
      const last = trial ? null : await latestBuild(db, symbol, kind);
      if (last && !reports.some((f) => f.symbol === symbol && f.savedAt > last.requestedAt)) continue;
      const written = last && !["failed", "skipped"].includes(last.status);
      if (kind !== "update" && written && Date.now() - last.requestedAt.getTime() < ONE_DOCUMENT_DAYS * 86_400_000) continue;
      if ((await requestAfterResults(db, symbol, kind)).created) queued.push(`${symbol} ${kind}`);
    }
  }
  return queued;
}

export async function promoteEarningsSaves(db: Db, fetches: BronzeFetch[], after = afterResults()): Promise<PromoteResult> {
  const mine = fetches.filter((f) => f.source === EARNINGS_SOURCE);
  const result = mine.length ? await promoteWrites(db, mine, EARNINGS_SOURCE) : { silverRowsBySource: {} };
  const queued = await queueAfterResults(db, after);
  if (queued.length) console.log(`[earnings-saves] queued: ${queued.join(", ")}`);
  return result;
}

export const earningsSavesFor = (trial: string | null, after?: AfterResults): Dimension => ({
  name: "earnings-saves",
  description: "Saves each new results report of a followed company into its \"Filings (Dualis)\" folder in Thierry's OneDrive, then queues its model update, its « Latest update » document and the refresh of its IC report.",
  sources: [earningsWrite(trial)],
  subjects: (db) => waiting(db, trial),
  promote: (db, fetches) => promoteEarningsSaves(db, fetches, after),
});
export const earningsSaves = earningsSavesFor(earningsTrial());
