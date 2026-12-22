import { connectNode } from "@/db/node";
import { kpiDrivers } from "@/db/schema/analysis";
import { completeWithSubscription } from "@/llm/complete";
import { analysedSymbols } from "./dimensions/watchlist";
import { allowedWhileFrozen, COMPUTE_FROZEN } from "./freeze";
import { blocksFor, DIMENSIONS, dimensionsFor, newTickersFirst, stagesFor, withEarningsSaves } from "./registry";
import { runDimension, type RunReport } from "./runner";
import type { Dimension } from "./types";

/**
 * pnpm collect <dimension|all>
 * Exit code 1 when a run FAILED (every source failed, or promotion threw); partial runs exit 0 and show on the Data page.
 */
async function main() {
  const arg = process.argv[2];
  if (!arg) throw new Error(`usage: pnpm collect <${["all", "core", "growth", "from:<dimension>", ...DIMENSIONS.map((d) => d.name)].join("|")}>`);
  const asked = withEarningsSaves(dimensionsFor(arg));
  // Compute freeze (Thierry 2026-12-19, freeze.ts): only the watchlist news email and the website's content sync
  // (Thierry 2026-12-21) run until he lifts it.
  const allowed = allowedWhileFrozen(asked);
  if (COMPUTE_FROZEN) {
    const skipped = asked.filter((d) => !allowed.includes(d)).map((d) => d.name);
    if (skipped.length) console.log(`[collector] compute frozen (freeze.ts): skipped ${skipped.join(", ")}`);
    console.log(`[collector] compute frozen (freeze.ts): runs ${allowed.map((d) => d.name).join(", ") || "nothing"}`);
    if (!allowed.length) return;
  }
  const stages = stagesFor(allowed);
  const trigger = process.env.COLLECT_TRIGGER ?? "local";
  const ciUrl = process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : null;

  const { db, close } = connectNode();
  let failed = false;
  try {
    const ctx = { env: process.env, fetch, complete: completeWithSubscription };
    const print = (dimension: Dimension, report: RunReport, symbol?: string) => {
      console.log(`[collector:${dimension.name}]${symbol ? ` ${symbol}` : ""} ${report.status} (run ${report.runId})`);
      for (const s of report.sources) {
        console.log(
          `  ${s.source}: ${s.status} ok=${s.succeeded} failed=${s.failed} skipped=${s.skipped} silver=${s.silverRows}` +
            (s.errors.length ? ` first error: ${s.errors[0].subject}: ${s.errors[0].message}` : ""),
        );
      }
    };
    for (const block of blocksFor(stages)) {
      if (block.kind === "stage" || process.env.COLLECT_ONLY) {
        // One stage at once: its dimensions read only what earlier stages wrote (registry STAGES). A one-ticker run
        // (COLLECT_ONLY) already is ticker by ticker: its chain runs in order, one dimension after the other.
        const groups = block.kind === "stage" ? [block.dimensions] : block.dimensions.map((d) => [d]);
        for (const group of groups) {
          const reports = await Promise.all(group.map(async (dimension) => ({ dimension, report: await runDimension(db, dimension, { trigger, ciUrl, ctx }) })));
          for (const { dimension, report } of reports) {
            print(dimension, report);
            if (report.status === "failed") failed = true;
          }
        }
        continue;
      }
      // Steps A to F, one ticker from A to F before the next (registry TICKER_CHAIN). One at a time: steps C and E
      // rebuild whole gold tables, two tickers at once would write them over each other.
      // Never analysed first (registry newTickersFirst): a ticker with price drivers stored has been through step B.
      const done = await db.selectDistinct({ symbol: kpiDrivers.symbol }).from(kpiDrivers);
      const symbols = newTickersFirst(await analysedSymbols(db), new Set(done.map((d) => d.symbol)));
      const worked = new Set<string>();
      let limit = false;
      for (const symbol of symbols) {
        for (const dimension of block.dimensions) {
          const report = await runDimension(db, dimension, { trigger, ciUrl, ctx: { ...ctx, env: { ...process.env, COLLECT_ONLY: symbol } } });
          print(dimension, report, symbol);
          if (report.status !== "failed") worked.add(dimension.name);
          if (report.sources.some((s) => s.errors.some((e) => /hit your .* limit/.test(e.message))) || /hit your .* limit/.test(report.error ?? "")) limit = true;
        }
        // The Claude limit is reached: every next call would be refused, the retry takes over at its reset.
        if (limit) {
          console.log(`[collector] Claude limit reached at ${symbol} (${symbols.indexOf(symbol) + 1} of ${symbols.length}): the tickers left wait for the next run`);
          break;
        }
      }
      // A step that failed for one ticker (no price driver yet, no quote) is that ticker's; failed for all, the run's.
      if (!limit && block.dimensions.some((d) => !worked.has(d.name))) failed = true;
    }
  } finally {
    await close();
  }
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error("[collector]", err);
  process.exit(1);
});
