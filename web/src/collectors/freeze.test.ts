import { describe, expect, it } from "vitest";
import { allowedWhileFrozen, COMPUTE_FROZEN } from "./freeze";
import { dimensionsFor } from "./registry";

const run = (arg: string, frozen?: boolean) => allowedWhileFrozen(dimensionsFor(arg), frozen).map((d) => d.name);

describe("compute freeze (Thierry 2026-12-19)", () => {
  it("is on until Thierry says otherwise", () => {
    expect(COMPUTE_FROZEN).toBe(true);
  });

  it("keeps the watchlist news email and its scan", () => {
    expect(run("news,filings,translate,daily-email").sort()).toEqual(["daily-email", "filings", "news", "translate"]);
    expect(run("news,filings,translate,news-alert").sort()).toEqual(["filings", "news", "news-alert", "translate"]);
  });

  it("drops anything else named beside the email", () => {
    expect(run("news,analysis,daily-email").sort()).toEqual(["daily-email", "news"]);
  });

  it("runs nothing for every other run", () => {
    for (const arg of ["all", "core", "growth", "x-publish", "analysis", "news", "content-drafts,content-visuals", "sandbox-posts,sandbox-visuals,sandbox-image-fix,sandbox-review"]) {
      expect(run(arg)).toEqual([]);
    }
  });

  it("lifted, runs what was asked", () => {
    expect(run("all", false).length).toBe(dimensionsFor("all").length);
  });
});
