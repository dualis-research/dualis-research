import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as gold from "@/db/schema/gold";
import { onedriveConnection } from "@/db/schema/onedrive";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import { buildRequest, type claude, REQUIRED_DOCS } from "./build";
import { type CompanyFile, earlierVersions, familyOf, modelByName, modelLink, pickModel } from "./model";
import { icReport } from "./refresh";
import { finishBuild, requestBuild } from "./requests";

const file = (path: string, day = "2026-01-01"): CompanyFile => ({ id: path, name: path.split("/").pop()!, path, parentId: "p", webUrl: `https://x/${path}`, lastModifiedDateTime: `${day}T00:00:00Z` });
const files = [
  file("Models/MNRO_Model - v1.1.xlsx", "2026-12-20"),
  file("Model/MNRO Model (Dualis) - 2026-12-22.xlsx", "2026-12-22"),
  file("Archive/MNRO_Model - v1.0.xlsx", "2026-12-19"),
  file("Models/~$MNRO_Model - v1.1.xlsx", "2026-12-23"),
  file("Models/MNRO_Model - v1.1 - results 2026-12-21 (needs review).xlsx", "2026-12-21"),
  file("Models/Rival_Model - v5.xlsx", "2026-12-21"),
  file("Filings (Dualis)/data.xlsx", "2026-12-23"),
];

describe("the company's one model", () => {
  it("Claude names it; never offered an archive, a lock file, a filing or a copy that failed its check", async () => {
    const asked: string[] = [];
    const pick = (answer: string) => pickModel(files, "Monro (MNRO)", async (p) => (asked.push(p), answer));
    expect(await pick("3")).toMatchObject({ model: { name: "MNRO_Model - v1.1.xlsx" } });
    expect(asked[0]).toContain("1. Model/MNRO Model (Dualis) - 2026-12-22.xlsx");
    expect(asked[0]).not.toMatch(/Archive\/|~\$|needs review|Filings|\n4\. /);
    for (const a of ["UNCLEAR", "7", "I think 1 or 2"]) expect(await pick(a)).toEqual({ model: null, why: "unclear" });
    expect(await pick("NONE")).toEqual({ model: null, why: "none" });
    expect(await pickModel([file("notes.docx")], "ADF", async () => { throw new Error("asked"); })).toEqual({ model: null, why: "none" });
  });

  it("the versions of one model share a family", () => {
    const same = ["Acme Model v4.xlsx", "Acme_Model.xlsx", "Acme_Model - v1.1.xlsx", "Acme_Model_10.12.2026_v2.xlsx", "Acme_Model_2026-12-16 - results 2026-12-23.xlsx", "Acme Model - 3.13.2026  Ver 2.xlsx"];
    expect(new Set(same.map(familyOf))).toEqual(new Set(["acme model"]));
    expect(familyOf("Acme Revenue Model.xlsx")).not.toBe("acme model");
    expect(familyOf("Acme Model (Dualis) - 2026-12-22.xlsx")).toBe("acme model dualis");
    expect(earlierVersions(files, files[0]).map((f) => f.name)).toEqual(["MNRO_Model - v1.0.xlsx"]);
  });

  it("by its name alone, for the page: his latest version, never another company's or a Dualis one; not clear = null", () => {
    expect(modelByName(files, "MNRO", "Monro, Inc.")?.name).toBe("MNRO_Model - v1.1.xlsx");
    expect(modelByName([file("BlueOasis_Model - v2.xlsx"), file("BlueOasis_Fee_Model.xlsx")], "9999.HK", "Blue Oasis Group")?.name).toBe("BlueOasis_Model - v2.xlsx");
    expect(modelByName([file("MNRO Model - A.xlsx"), file("MNRO Model - B.xlsx")], "MNRO", null)).toBeNull();
    expect(modelByName([files[1], files[5]], "MNRO", "Monro, Inc.")).toBeNull();
  });

  it("the IC report refreshed is the newest one, never an archive or a broker's", () => {
    const docs = [file("Report/MNRO IC Report (Dualis) - 2026-12-01.docx", "2026-12-01"), file("Report/MNRO IC Report (Dualis) - 2026-12-01 - results 2026-12-20.docx", "2026-12-20"), file("Old/MNRO IC Report.docx", "2026-12-22"), file("Sell Side/Bank Initiating Coverage.docx", "2026-12-23"), file("Report/Latest update - Q3 2026.docx", "2026-12-23")];
    expect(icReport(docs)?.name).toBe("MNRO IC Report (Dualis) - 2026-12-01 - results 2026-12-20.docx");
    expect(icReport([docs[4]])).toBeNull();
  });
});

const tools = (() => {
  try {
    execFileSync("python3", ["-c", "import openpyxl, lxml, docx"], { stdio: "ignore" });
    execFileSync("soffice", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

describe("the IC report and the page's link", { timeout: 120_000 }, () => {
  let db: Db;
  let close: () => Promise<void>;
  let dir: string;
  let tree: Record<string, object[]>;
  let workbook: Uint8Array;
  const drive = () =>
    ({
      item: async (id: string) => ({ id, name: id }),
      children: async (id: string) => tree[id] ?? [],
      bytes: async () => workbook,
    }) as never;
  const kid = (name: string, day: string) => ({ id: name, name, file: {}, webUrl: `https://x/${name}`, lastModifiedDateTime: `${day}T00:00:00Z` });
  beforeEach(async () => {
    ({ db, close } = await testDb());
    dir = mkdtempSync(join(tmpdir(), "one-model-"));
    tree = { root: [{ id: "co", name: "Monro (MNRO)", folder: {} }], co: [{ id: "md", name: "Models", folder: {} }], md: [kid("MNRO Model v1.xlsx", "2026-12-01"), kid("MNRO Model v2.xlsx", "2026-12-10")] };
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ 0: { cik_str: 1, ticker: "MNRO" } })));
    await db.insert(onedriveConnection).values({ id: "thierry", refreshToken: "sealed", rootItemId: "root", rootPath: "/R" });
    await db.insert(gold.tickers).values({ symbol: "MNRO", market: "US", aliases: [], inPortfolio: false, position: "watch" });
    for (const d of [...REQUIRED_DOCS, "Dualis Model Template v1.xlsx"]) writeFileSync(join(dir, d), "x");
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await close();
  });

  const build = async (answer: string) => {
    if (tools) {
      execFileSync("python3", ["-I", "-c", "import sys, openpyxl; wb = openpyxl.Workbook(); wb.active['A1'] = '=1+1'; wb.save(sys.argv[1])", join(dir, "his.xlsx")]);
      workbook = new Uint8Array(readFileSync(join(dir, "his.xlsx")));
    }
    const { request } = await requestBuild(db, "MNRO", "u");
    const prompts: string[] = [];
    const saves: { model: boolean; report: boolean }[] = [];
    const ask = (async (_env, o) => {
      if (/Which ONE/.test(o.prompt)) return answer;
      prompts.push(o.prompt);
      if (o.model === "opus") writeFileSync(join(o.cwd, "report.md"), "# Monro (MNRO): Initiating coverage\n\nDualis Research\n");
      else writeFileSync(join(o.cwd, "check.md"), "RESULT PASS");
      return "DONE";
    }) as typeof claude;
    const save = async (o: { model: Uint8Array | null; report: Uint8Array | null }) => (saves.push({ model: !!o.model, report: !!o.report }), { modelUrl: null, modelItemId: null, reportUrl: "https://x/ic" });
    const outcome = await buildRequest(db, { docs: dir, work: dir, python: "python3", token: "" }, request, async () => drive(), save, ask);
    await finishBuild(db, request.id, outcome);
    return { outcome, prompts, saves };
  };

  it.runIf(tools)("his model is there: no Dualis model is built, the report is written and checked from his", async () => {
    const { outcome, prompts, saves } = await build("1");
    expect(outcome).toMatchObject({ status: "done", modelItemId: "MNRO Model v2.xlsx", reportUrl: "https://x/ic" });
    expect(saves).toEqual([{ model: false, report: true }]);
    expect(prompts).toHaveLength(2);
    for (const p of prompts) expect(p).toContain('The model: "MNRO Model v2.xlsx" (changed 2026-12-10)');
    expect(prompts.join()).not.toMatch(/\{[A-Z0-9_]+\}/);
    expect(readdirSync(dir).some((d) => d.includes("-MNRO-"))).toBe(true);
    // he saves a new version by hand: the page's link follows it
    tree.md.push(kid("MNRO Model v3.xlsx", "2026-12-20"), kid("MNRO Comps.xlsx", "2026-12-21"));
    expect(await modelLink(db, drive(), "MNRO")).toBe("https://x/MNRO Model v3.xlsx");
  });

  it("several and no clear one: nothing is built beside them", async () => {
    const { outcome, prompts } = await build("UNCLEAR");
    expect(outcome.status).toBe("failed");
    expect(outcome.note).toMatch(/no clear main model/);
    expect(prompts).toEqual([]);
  });

  it("the link with nothing recorded: his model by its name, else the one Dualis built", async () => {
    expect(await modelLink(db, drive(), "MNRO")).toBe("https://x/MNRO Model v2.xlsx");
    tree.md = [kid("Rival Model.xlsx", "2026-12-01")];
    expect(await modelLink(db, drive(), "MNRO")).toBeNull();
    const { request } = await requestBuild(db, "MNRO", "u");
    await finishBuild(db, request.id, { status: "done", modelUrl: "https://x/dualis" });
    expect(await modelLink(db, drive(), "MNRO")).toBe("https://x/dualis");
  });
});
