import { describe, expect, it } from "vitest";
import { DIMENSIONS, GROWTH_DIMENSIONS, ON_DEMAND_DIMENSIONS, blocksFor, dimensionsFor, newTickersFirst, stagesFor } from "./registry";

describe("collect groups", () => {
  it("core = every dimension but Growth/content; growth = those; both cover all", () => {
    expect(GROWTH_DIMENSIONS.every((n) => DIMENSIONS.some((d) => d.name === n))).toBe(true);
    const core = dimensionsFor("core").map((d) => d.name);
    expect(core).toContain("analysis");
    expect(core).not.toContain("substack-network");
    expect([...core, ...dimensionsFor("growth").map((d) => d.name), ...ON_DEMAND_DIMENSIONS].sort()).toEqual(DIMENSIONS.map((d) => d.name).sort());
    expect(dimensionsFor("financials").map((d) => d.name)).toEqual(["financials"]);
  });

  it("steps A to F run one ticker at a time, each from A to F (Kevin 2026-12-12); what shared their stages runs once after", () => {
    const blocks = blocksFor(stagesFor(dimensionsFor("from:market-reaction"))).map((b) => [b.kind, b.dimensions.map((d) => d.name)]);
    expect(blocks.slice(0, 6)).toEqual([
      ["stage", ["market-reaction"]],
      ["stage", ["event-texts"]],
      ["tickers", ["kpi-drivers", "analysis", "kpi-reversal", "signals", "stock-story"]],
      ["stage", ["signal-alerts"]],
      ["stage", ["emphasis"]],
      ["stage", ["event-summaries"]],
    ]);
    // A run naming some steps only keeps their order.
    expect(blocksFor(stagesFor(dimensionsFor("peers,analysis,signals"))).map((b) => [b.kind, b.dimensions.map((d) => d.name)])).toEqual([["stage", ["peers"]], ["tickers", ["analysis", "signals"]]]);
  });

  it("the tickers never analysed go first, each group in its own order", () => {
    expect(newTickersFirst(["P1", "P2", "S1", "A", "B"], new Set(["P1", "S1", "B"]))).toEqual(["P2", "A", "P1", "S1", "B"]);
    expect(newTickersFirst(["A", "B"], new Set())).toEqual(["A", "B"]);
  });

  it("x-publish posts for real: only when named, never in all / core / growth", () => {
    for (const g of ["all", "core", "growth", "from:watchlist"]) expect(dimensionsFor(g).map((d) => d.name)).not.toContain("x-publish");
    expect(dimensionsFor("x-publish").map((d) => d.name)).toEqual(["x-publish"]);
  });
});
