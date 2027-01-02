import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as gold from "@/db/schema/gold";
import { onedriveConnection, onedriveFiles } from "@/db/schema/onedrive";
import { filings } from "@/db/schema/silver";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import { saveThesis } from "@/theses/bank";
import type { claude } from "./build";
import { finishBuild, latestBuild, latestDocument, requestAfterResults } from "./requests";
import { PERIOD, resultsRequest } from "./results";

const docx = (() => {
  try {
    execFileSync("python3", ["-c", "import docx"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

it("names the period as the company does", () => {
  for (const p of ["Q1 2026", "H2 FY2026", "9M 2026", "FY 2026", "FY2026", "Q2 FY2027"]) expect(PERIOD.test(p), p).toBe(true);
  for (const p of ["", "Q5 2026", "2026", "Q1 2026/../x", "First quarter 2026"]) expect(PERIOD.test(p), p).toBe(false);
});

describe("the « Latest update » document (Claude faked)", { timeout: 60_000 }, () => {
  let db: Db;
  let close: () => Promise<void>;
  let work: string;
  const uploads: string[] = [];
  beforeEach(async () => {
    ({ db, close } = await testDb());
    work = mkdtempSync(join(tmpdir(), "results-"));
    uploads.length = 0;
    vi.stubGlobal("fetch", async (url: string) => new Response(String(url).includes("company_tickers") ? JSON.stringify({ 0: { cik_str: 1, ticker: "MNRO" } }) : `<html>${"Total revenue 130. ".repeat(30)}</html>`, { headers: { "content-type": "text/html" } }));
    await db.insert(onedriveConnection).values({ id: "thierry", refreshToken: "sealed", rootItemId: "root", rootPath: "/R" });
    await db.insert(gold.tickers).values({ symbol: "MNRO", market: "US", aliases: [], inPortfolio: false, position: "watch" });
    const [f] = await db.insert(filings).values({ symbol: "MNRO", registry: "sec", filingKey: "k", form: "10-Q", title: "Quarterly report", filedAt: new Date(), url: "https://www.sec.gov/Archives/edgar/data/1/2/q.htm", language: "en", sources: ["sec"], bronzeIds: [] }).returning();
    await db.insert(onedriveFiles).values({ itemId: "report", folderItemId: "co", symbol: "MNRO", name: "q.htm", path: "Filings (Dualis)/q.htm", kind: "filing", filingId: f.id, sources: ["dualis"], bronzeIds: [] });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await close();
  });
  const drive = {
    item: async (id: string) => ({ id, name: id }),
    children: async () => [{ id: "co", name: "Monro (MNRO)", folder: {} }],
    ensureFolder: async (_: string, name: string) => ({ item: { id: name, name }, created: false }),
    uploadNew: async (parentId: string, name: string) => (uploads.push(`${parentId}/${name}`), { item: { id: "new", name, webUrl: "https://x/doc" }, created: true }),
    bytes: async () => new Uint8Array(Buffer.from("report")),
  } as never;
  const go = async (periods: string[], verdicts: string[]) => {
    const { request } = await requestAfterResults(db, "MNRO", "results");
    const prompts: string[] = [];
    const ask = (async (_env, o) => {
      prompts.push(o.prompt);
      if (o.model === "opus") {
        writeFileSync(join(o.cwd, "report.md"), "# Monro (MNRO): Latest update - Q3 2026\n\nDualis Research\n\n## Summary\n\n- Revenue rose.\n");
        writeFileSync(join(o.cwd, "period.txt"), `${periods.shift()}\n`);
      } else writeFileSync(join(o.cwd, "check.md"), verdicts.shift()!);
      return "DONE";
    }) as typeof claude;
    const outcome = await resultsRequest(db, { docs: "", work, python: "python3", token: "" }, request, async () => drive, ask);
    await finishBuild(db, request.id, outcome);
    const inputs = prompts[0].match(/- (\S+)\/new\//)![1];
    return { prompts, outcome, inputs };
  };

  it.runIf(docx)("writes it from the saved report and the console's thesis, checks it, saves it in « Report » under its period", async () => {
    await saveThesis(db, { symbol: "MNRO", text: "Short: margins crack.", savedBy: "u", basedOn: null });
    const { prompts, outcome, inputs } = await go(["Q3 2026"], ["RESULT PASS"]);
    expect(outcome).toMatchObject({ status: "done", title: "Latest update - Q3 2026", reportUrl: "https://x/doc" });
    expect(uploads).toEqual(["Report/Latest update - Q3 2026.docx"]);
    expect(prompts).toHaveLength(2);
    expect(prompts[0]).toContain("There is no model for this company");
    expect(prompts.join()).not.toMatch(/\{[A-Z0-9_]+\}/);
    expect(readFileSync(join(inputs, "thesis.md"), "utf8")).toMatch(/^Thesis saved \d{4}-\d{2}-\d{2}\.\n\nShort: margins crack\.$/);
    expect(readFileSync(join(inputs, "new/q.htm.md"), "utf8")).toContain("Total revenue 130");
    expect(await latestBuild(db, "MNRO", "results")).toMatchObject({ title: "Latest update - Q3 2026", status: "done" });
    const file = { title: "Latest update - Q3 2026", url: "https://x/doc" };
    expect(await latestDocument(db, "MNRO", ["results"])).toEqual(file);
    await requestAfterResults(db, "MNRO", "results");
    expect(await latestDocument(db, "MNRO", ["results"])).toEqual(file);
    expect(await latestDocument(db, "MNRO", ["build", "refresh"])).toBeNull();
  });

  it.runIf(docx)("three repair rounds; still wrong = needs review, said in the name; no thesis = said to the checker", async () => {
    const { prompts, outcome, inputs } = await go(["Q3 2026", "Q3 2026", "Q3 2026", "Q3 2026"], ["RESULT FAIL 2 problems", "RESULT FAIL 1 problems", "RESULT FAIL 1 problems", "RESULT FAIL 1 problems"]);
    expect(outcome.status).toBe("needs_review");
    expect(uploads).toEqual(["Report/Latest update - Q3 2026 (needs review).docx"]);
    expect(prompts).toHaveLength(8);
    expect(prompts[6]).toContain("check (round 3).md");
    expect(prompts[1]).toContain("There is no thesis for this company");
    expect(existsSync(join(inputs, "thesis.md"))).toBe(false);
  });

  it("a period it cannot name = failed, nothing saved", async () => {
    const { outcome } = await go(["the third quarter", "?"], []);
    expect(outcome).toMatchObject({ status: "failed" });
    expect(uploads).toEqual([]);
  });
});
