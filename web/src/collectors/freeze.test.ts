import { describe, expect, it } from "vitest";
import { allowedWhileFrozen, COMPUTE_FROZEN, EARNINGS_SAVES_ON, documentsAllowed, documentTrial, earningsSavesAllowed, earningsTrial, MODEL_UPDATES_ON, modelUpdatesAllowed, refreshAllowed, refreshTrial, DATA_REFRESH, WEBSITE_SYNC } from "./freeze";
import { dimensionsFor, withEarningsSaves } from "./registry";

const run = (arg: string, frozen?: boolean) => allowedWhileFrozen(dimensionsFor(arg), frozen).map((d) => d.name);

describe("compute freeze (Thierry 2026-12-19; the website sync let through, Thierry 2026-12-21)", () => {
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

  it("lets the website's own content sync through (Thierry 2026-12-21), and nothing else of Growth / content", () => {
    const site = ["content-posts", "cover-photos", "research-summary"];
    expect([...WEBSITE_SYNC]).toEqual(site);
    // The 02:00 UTC run (`all`), `growth`, and the three named by hand.
    expect(run("all").sort()).toEqual([...site, ...DATA_REFRESH].sort());
    expect(run("growth")).toEqual(site);
    expect(run("content-posts,cover-photos,research-summary")).toEqual(site);
    expect(run("content-posts")).toEqual(["content-posts"]);
    // Beside the news email: both, each with what it needs.
    expect(run("all,daily-email").sort()).toEqual([...site, ...DATA_REFRESH, "daily-email", "filings", "news", "translate"].sort());
    // The rest of Growth / content named beside them stays frozen.
    expect(run("content-accounts,content-posts,content-voices,content-ideas,content-picks,content-drafts,content-visuals,growth-outreach,substack-network")).toEqual(["content-posts"]);
  });

  it("lets the data refresh through (Thierry 2026-12-22), none of it calling Claude", () => {
    expect(run("core").sort()).toEqual([...DATA_REFRESH].sort());
    expect(run("watchlist")).toEqual(["watchlist"]);
    expect(run("watchlist,analysis,kpi-drivers,valuation")).toEqual(["watchlist"]);
  });

  it("runs nothing for every other run", () => {
    for (const arg of ["x-publish", "analysis", "news", "news,filings,translate", "content-accounts", "content-voices,content-ideas,content-picks", "content-drafts,content-visuals", "growth-outreach,substack-network", "sandbox-posts,sandbox-visuals,sandbox-image-fix,sandbox-review"]) {
      expect(run(arg)).toEqual([]);
    }
  });

  it("earnings saves and model updates: off until Thierry says yes; then the saves join the email runs only", () => {
    expect([EARNINGS_SAVES_ON, MODEL_UPDATES_ON]).toEqual([false, false]);
    const on = (arg: string, saves: boolean) => allowedWhileFrozen(withEarningsSaves(dimensionsFor(arg), saves), true, saves).map((d) => d.name);
    for (const arg of ["news,filings,translate,news-alert", "news,filings,translate,daily-email"]) {
      expect(on(arg, false)).not.toContain("earnings-saves");
      expect(on(arg, true)).toContain("earnings-saves");
      expect(on(arg, true)).not.toContain("onedrive-filings");
    }
    expect(on("all", true)).not.toContain("earnings-saves");
    expect(run("earnings-saves")).toEqual([]);
    expect(modelUpdatesAllowed({ saves: false, updates: true, trial: null })).toBe(false);
    expect(modelUpdatesAllowed({ saves: true, updates: false, trial: "MNRO" })).toBe(false);
    expect(modelUpdatesAllowed({ saves: true, updates: true })).toBe(true);
  });

  it("one try is under way (Water Oasis, its two documents again, no model update, Thierry 2026-12-24); it ends when a general switch turns on", () => {
    expect([EARNINGS_SAVES_ON, MODEL_UPDATES_ON]).toEqual([false, false]);
    expect([earningsTrial(), documentTrial(), refreshTrial()]).toEqual([null, "1161.HK", "1161.HK"]);
    expect([earningsTrial({ trial: "MNRO" }), earningsSavesAllowed({ trial: "MNRO" }), modelUpdatesAllowed({ trial: "MNRO" })]).toEqual(["MNRO", true, true]);
    expect(earningsTrial({ saves: true, trial: "MNRO" })).toBeNull();
    expect([earningsSavesAllowed({ trial: null }), modelUpdatesAllowed({ trial: null })]).toEqual([false, false]);
  });

  it("the « Latest update » document and the refreshed IC report each have their own one try", () => {
    expect([documentTrial({ document: "MNRO" }), documentsAllowed({ document: "MNRO" }), refreshAllowed({ trial: "MNRO" })]).toEqual(["MNRO", true, true]);
    expect([refreshAllowed({ saves: true, updates: true }), refreshAllowed({ saves: true })]).toEqual([true, false]);
    expect(documentsAllowed({ document: null })).toBe(false);
    expect([documentTrial({ saves: true, updates: true }), documentsAllowed({ saves: true, updates: true })]).toEqual([null, true]);
    expect(documentsAllowed({ saves: true })).toBe(false);
  });

  it("lifted, runs what was asked", () => {
    expect(run("all", false).length).toBe(dimensionsFor("all").length);
  });
});
