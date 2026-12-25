import type { Dimension } from "./types";

/**
 * COMPUTE FREEZE (Thierry 2026-12-19: « pause all compute use from the Dualis Console… until I say so, I am planning on
 * re-architecting the console. The only thing I will allow is the scanning and email of watchlist news »).
 *
 * While `COMPUTE_FROZEN` is true, `pnpm collect` (every run: the server's timers, the retries, a GitHub run started by
 * hand) runs ONLY:
 * - the watchlist news email: a run that names `daily-email` (the 02:00 UTC morning email) or `news-alert` (the urgent
 *   watchlist email, the same judge) keeps those and the scan they need (news, filings, translate); the check of each
 *   item against his thesis bank is a step of those emails (Thierry 2026-12-22 asked for it before every send);
 * - the website's own content sync (Thierry 2026-12-21: « I allow the website's own content sync to run while the freeze
 *   is on: content-posts, cover-photos and research-summary. Nothing else », after his post of that day did not reach
 *   dualisresearch.com/research): those three, whenever a run names them, so the 02:00 UTC `all` run brings a new
 *   Substack post onto the site. Their Claude calls are on his OWN articles only (shelf, cover pick, short summary);
 *   the reference publications are fetched with no LLM call. content-posts needs no other dimension: his publication's
 *   address is already in the database (content-accounts stays frozen).
 * - the data refresh (Thierry 2026-12-22, relayed by Antoine: « run all this table: Every night (cheap, keeps things
 *   current) »): watchlist, portfolio, company-profile, price, intraday-price, fx, earnings, consensus, market-reaction,
 *   whenever a run names them, so the 02:00 UTC `all` run keeps the Tickers page, quotes and price reactions current.
 *   None of them calls Claude.
 * Everything else (the analysis chain A to F, the rest of Growth / content: accounts, voices, ideas, picks, drafts,
 * visuals, outreach, network; sandbox, X posting, model builds, any other dimension) runs nothing.
 *
 * Lift or widen it only on Thierry's own word: set `COMPUTE_FROZEN` to false, or add to `WEBSITE_SYNC` (a PR, as every
 * change).
 */
export const COMPUTE_FROZEN = true;

/**
 * « Build model & IC report » (Analysis page button, `src/desk/`; Antoine 2026-12-21; Thierry approved usage of this feature only, relayed by Antoine 2026-12-21: builds run during the freeze, nothing else does): the desk
 * runner builds nothing unless `BUILDS_ENABLED` is true AND compute is not frozen, or Thierry explicitly allowed builds
 * during the freeze (`BUILDS_ALLOWED_WHILE_FROZEN`). Requests still queue meanwhile; nothing runs them.
 */
export const BUILDS_ENABLED = true;
export const BUILDS_ALLOWED_WHILE_FROZEN = true;

export function buildsAllowed(o: { enabled?: boolean; frozen?: boolean; allowedWhileFrozen?: boolean } = {}): boolean {
  const { enabled = BUILDS_ENABLED, frozen = COMPUTE_FROZEN, allowedWhileFrozen = BUILDS_ALLOWED_WHILE_FROZEN } = o;
  return enabled && (!frozen || allowedWhileFrozen);
}

/**
 * After a followed company publishes its results (Thierry 2026-12-22: « when the company release earnings report, i want
 * it to be saved automatically to the drive. i want it to update the model automatically »). Two switches, each turned
 * on only on his word, in a PR; either works while the rest of the compute is frozen:
 * - `EARNINGS_SAVES_ON`: the `earnings-saves` dimension joins the runs that already scan filings for the watchlist
 *   emails (02:00 UTC and every 6 hours). No Claude call.
 * - `MODEL_UPDATES_ON`: a saved report queues a model update for the desk runner (`desk/update.ts`), Claude calls on his
 *   subscription. Needs the saves: the update starts from the saved report.
 * Before them, one try at a time, each on his word: with both switches off, `EARNINGS_TRIAL` = the ONE ticker whose
 * results reports of the last `EARNINGS_TRIAL_DAYS` days are saved and whose model is updated, ONCE in all (one request
 * ever: `earnings-saves`). Null = no try. Water Oasis (2026-12-22): saved, its model already held the results. Quantum
 * (Thierry 2026-12-23: « Try once on Quantum (QMCO) »): its November results, put in his model. Miraial (Thierry
 * 2026-12-23: « One more company », « miraial »): report saved, model updated, document written, once. All
 * three are used up. Then the three reports linked by one model, the whole chain ONCE on Water Oasis (Thierry
 * 2026-12-23, « Water Oasis, once »): `TRIAL_SINCE` = when he said so, what a ticker tried before starts over from.
 * Its document and IC report misread his model (#361), so those two are written ONCE more, no model update (Thierry
 * 2026-12-24, « Redo Water Oasis once »).
 */
export const EARNINGS_SAVES_ON = false;
export const MODEL_UPDATES_ON = false;
export const EARNINGS_TRIAL: string | null = null;
/** A request made before this belongs to an earlier try; one made after it uses this try up. */
export const TRIAL_SINCE = new Date("2026-12-24T14:30:59Z");
/** Reaches back to the last results of the company tried; the general saves read `EARNINGS_DAYS`. */
export const EARNINGS_TRIAL_DAYS = 60;
/**
 * The same, for the « Latest update » document written after results (`desk/results.ts`, Thierry 2026-12-23): it follows
 * `MODEL_UPDATES_ON`; before that, ONE document for ONE ticker (« try with water oasis », written 2026-12-23; then Miraial).
 */
export const DOCUMENT_TRIAL: string | null = "1161.HK";
export const EARNINGS_SAVES = "earnings-saves";
type EarningsSwitches = { saves?: boolean; updates?: boolean; trial?: string | null };
const earningsSwitches = ({ saves = EARNINGS_SAVES_ON, updates = MODEL_UPDATES_ON, trial = EARNINGS_TRIAL }: EarningsSwitches) => ({ saves, updates, trial });
/** The one ticker the saves and updates are limited to, or null once a general switch is on (or no try is under way). */
export function earningsTrial(o: EarningsSwitches = {}): string | null {
  const { saves, updates, trial } = earningsSwitches(o);
  return saves || updates ? null : trial;
}
export const earningsSavesAllowed = (o: EarningsSwitches = {}) => earningsSwitches(o).saves || earningsTrial(o) !== null;
export function modelUpdatesAllowed(o: EarningsSwitches = {}): boolean {
  const { saves, updates } = earningsSwitches(o);
  return (saves && updates) || earningsTrial(o) !== null;
}

/** The one ticker the « Latest update » document is limited to, or null once a general switch is on (or no try). */
export function documentTrial({ document = DOCUMENT_TRIAL, ...o }: EarningsSwitches & { document?: string | null } = {}): string | null {
  return earningsTrial({ ...o, trial: document });
}
export function documentsAllowed({ document = DOCUMENT_TRIAL, ...o }: EarningsSwitches & { document?: string | null } = {}): boolean {
  return modelUpdatesAllowed({ ...o, trial: document });
}

/** The IC report refreshed after them (`desk/refresh.ts`, Thierry 2026-12-23): the same switch, its own one try. */
export const REFRESH_TRIAL: string | null = "1161.HK";
export const refreshAllowed = (o: EarningsSwitches = {}) => modelUpdatesAllowed({ trial: REFRESH_TRIAL, ...o });
export const refreshTrial = (o: EarningsSwitches = {}) => earningsTrial({ trial: REFRESH_TRIAL, ...o });

/**
 * The Dualis redraw of a liked Substack chart (`desk/redraw.ts`, Antoine 2026-12-24: « only clicking on like should
 * convert them into dualis style »): Claude on the subscription, so OFF while compute is frozen until Thierry allows it
 * (a PR setting `REDRAWS_ON`). Likes still queue redraws meanwhile; nothing draws them.
 */
export const REDRAWS_ON = false;
export const redrawsAllowed = (on = REDRAWS_ON) => on;
/**
 * The note Claude writes for a liked picture with no note yet (`desk/note.ts`, Antoine 2026-12-25: « when i like a
 * picture i want you to write a comment on the note in the same writing style as the other dualis substack post in the
 * last 10 days »): one Sonnet call on the subscription, so OFF while compute is frozen until Thierry allows it (a PR
 * setting `NOTES_ON`). Likes still queue the note meanwhile; nothing writes it.
 */
export const NOTES_ON = false;
export const notesAllowed = (on = NOTES_ON) => on;
/** The watchlist news email: what the morning email (and the urgent one) read, nothing else. */
export const EMAIL_RUNS = ["daily-email", "news-alert"] as const;
export const EMAIL_SCAN = ["news", "filings", "translate"] as const;

/** The website's own content sync (Thierry 2026-12-21): his Substack posts, their cover photo and their short line. */
export const WEBSITE_SYNC = ["content-posts", "cover-photos", "research-summary"] as const;

/** The data refresh (Thierry 2026-12-22, relayed by Antoine): reads lists, prices and reported figures, no Claude call. */
export const DATA_REFRESH = ["watchlist", "portfolio", "company-profile", "price", "intraday-price", "fx", "earnings", "consensus", "market-reaction"] as const;

/**
 * The dimensions a run may run while frozen: the website sync and data refresh ones it names, plus the email ones and their scan when
 * the run names an email; nothing else.
 */
export function allowedWhileFrozen(dimensions: readonly Dimension[], frozen = COMPUTE_FROZEN, saves = earningsSavesAllowed()): readonly Dimension[] {
  if (!frozen) return dimensions;
  const names = dimensions.map((d) => d.name);
  const email = names.some((n) => (EMAIL_RUNS as readonly string[]).includes(n));
  const allowed: readonly string[] = [...WEBSITE_SYNC, ...DATA_REFRESH, ...(email ? [...EMAIL_RUNS, ...EMAIL_SCAN, ...(saves ? [EARNINGS_SAVES] : [])] : [])];
  return dimensions.filter((d) => allowed.includes(d.name));
}
