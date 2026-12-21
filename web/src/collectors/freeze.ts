import type { Dimension } from "./types";

/**
 * COMPUTE FREEZE (Thierry 2026-12-19: « pause all compute use from the Dualis Console… until I say so, I am planning on
 * re-architecting the console. The only thing I will allow is the scanning and email of watchlist news »).
 *
 * While `COMPUTE_FROZEN` is true, `pnpm collect` (every run: the server's timers, the retries, a GitHub run started by
 * hand) runs ONLY the watchlist news email: a run that names `daily-email` (the 02:00 UTC morning email) or `news-alert`
 * (the urgent watchlist email, the same judge) keeps those and the scan they need (news, filings, translate); every
 * other run (the `all` analysis chain A to F, Growth / content, sandbox, X posting, any one dimension) runs nothing.
 *
 * Lift it only on Thierry's own word: set `COMPUTE_FROZEN` to false (a PR, as every change).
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

/** The watchlist news email: what the morning email (and the urgent one) read, nothing else. */
export const EMAIL_RUNS = ["daily-email", "news-alert"] as const;
export const EMAIL_SCAN = ["news", "filings", "translate"] as const;

/** The dimensions a run may run while frozen: the email ones and their scan when the run names an email, else none. */
export function allowedWhileFrozen(dimensions: readonly Dimension[], frozen = COMPUTE_FROZEN): readonly Dimension[] {
  if (!frozen) return dimensions;
  const names = dimensions.map((d) => d.name);
  if (!names.some((n) => (EMAIL_RUNS as readonly string[]).includes(n))) return [];
  const allowed: readonly string[] = [...EMAIL_RUNS, ...EMAIL_SCAN];
  return dimensions.filter((d) => allowed.includes(d.name));
}
