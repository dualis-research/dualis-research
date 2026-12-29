import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildRequests } from "@/db/schema/builds";
import * as gold from "@/db/schema/gold";
import { onedriveConnection, onedriveFiles } from "@/db/schema/onedrive";
import { filings } from "@/db/schema/silver";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import type { claude } from "./build";
import { recalculate } from "./read-model";
import { claimNext, requestModelUpdate } from "./requests";
import { applyChanges, updatedName, updateRequest } from "./update";

describe("the new file", () => {
  it("names the new file after his, one date only", () => {
    expect(updatedName("MNRO model.xlsx", "2026-12-22", false)).toBe("MNRO model - results 2026-12-22.xlsx");
    expect(updatedName("MNRO model - results 2026-09-20.xlsx", "2026-12-22", false)).toBe("MNRO model - results 2026-12-22.xlsx");
    expect(updatedName("MNRO model.xlsm", "2026-12-22", true)).toBe("MNRO model - results 2026-12-22 (needs review).xlsm");
  });
});

const has = (cmd: string, args: string[]) => {
  try {
    execFileSync(cmd, args, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
const tools = has("python3", ["-c", "import openpyxl, lxml"]) && has("soffice", ["--version"]);

/** A small model as he could keep one: actuals, a forecast quarter, formulas, a hand note, a chart, a merged title. */
const MAKE = `
import sys, openpyxl
from openpyxl.chart import LineChart, Reference
from openpyxl.comments import Comment
wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Model"
ws.append(["$M", "Q1", "Q2", "Q3E", "Q4E"])
ws.append(["Revenue", 100, 110, 120, "=D2*1.1"])
ws.append(["Costs", 60, 66, "=D2*0.6", "=E2*0.6"])
ws.append(["Profit", "=B2-B3", "=C2-C3", "=D2-D3", "=E2-E3"])
ws["A6"] = "My growth view"; ws["B6"] = 0.1; ws["B6"].comment = Comment("hand edit", "Thierry")
ws.merge_cells("A8:C8"); ws["A8"] = "Notes"
c = LineChart(); c.add_data(Reference(ws, min_col=2, max_col=5, min_row=2), from_rows=True); ws.add_chart(c, "G2")
v = wb.create_sheet("Valuation"); v["A1"] = "=SUM(Model!B4:E4)*10"
v["A2"] = '=FDS("MNRO","P_PRICE")'; v["A3"] = "=A2+Model!D2"
wb.save("%s.tmp" % sys.argv[1])
# as Excel leaves it: every formula with a stored value (stale 1 here; FactSet's last answer 5)
import zipfile, re
z = zipfile.ZipFile("%s.tmp" % sys.argv[1])
with zipfile.ZipFile(sys.argv[1], "w") as o:
    for n in z.namelist():
        d = z.read(n)
        if "worksheets/sheet" in n and n.endswith(".xml"):
            t = re.sub(r"(<f>.*?</f>)<v\\s*/>|(<f>.*?</f>)<v></v>", lambda m: (m.group(1) or m.group(2)) + ("<v>5</v>" if "FDS" in m.group(0) else "<v>1</v>"), d.decode())
            assert "<v>1</v>" in t
            d = t.encode()
        o.writestr(n, d)
`;
const READ = `
import sys, json, openpyxl
f, v = openpyxl.load_workbook(sys.argv[1]), openpyxl.load_workbook(sys.argv[1], data_only=True)
print(json.dumps({"sheets": f.sheetnames, "f": {s.title + "!" + c.coordinate: c.value for s in f for r in s for c in r if c.value is not None}, "v": {s.title + "!" + c.coordinate: c.value for s in v for r in s for c in r if c.value is not None}, "charts": len(f["Model"]._charts), "comment": f["Model"]["B6"].comment.text}))
`;
const read = (path: string) => JSON.parse(execFileSync("python3", ["-I", "-c", READ, path], { encoding: "utf8" })) as { sheets: string[]; f: Record<string, unknown>; v: Record<string, unknown>; charts: number; comment: string };
const Q3 = [
  { sheet: "Model", cell: "D1", value: "Q3", source: "10-Q p.1", why: "reported" },
  { sheet: "Model", cell: "D2", value: 130, source: "10-Q p.3: Total revenue 130", why: "Q3 actual, was the forecast" },
  { sheet: "Model", cell: "D3", formula: "=210-60-66", source: "10-Q p.3: nine months 210", why: "Q3 actual, was the forecast" },
];

describe.runIf(tools)("putting the results in (real workbook)", { timeout: 120_000 }, () => {
  let dir: string;
  let model: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "desk-"));
    model = join(dir, "model.xlsx");
    execFileSync("python3", ["-I", "-c", MAKE, model]);
  });
  const apply = (changes: unknown[]) => {
    writeFileSync(join(dir, "changes.json"), JSON.stringify({ changes }));
    return applyChanges("python3", model, join(dir, "changes.json"), join(dir, "out.xlsx"), "2026-12-22");
  };

  it("changes the listed cells only, recalculates the rest, and lists each change in a sheet", async () => {
    const before = read(model);
    const bytes = readFileSync(model);
    expect(await apply(Q3)).toEqual({ ok: true, errors: [], changed: 3, new_errors: [] });
    const after = read(join(dir, "out.xlsx"));
    const touched = new Set(Q3.map((c) => `Model!${c.cell}`));
    for (const [cell, v] of Object.entries(before.f)) if (!touched.has(cell)) expect(after.f[cell], cell).toEqual(v);
    expect(after.f).toMatchObject({ "Model!D1": "Q3", "Model!D2": 130, "Model!D3": "=210-60-66", "Model!B6": 0.1 });
    // his later forecast follows the new actual, and the valuation follows it
    expect(after.v["Model!D4"]).toBe(46);
    expect(after.v["Model!E2"]).toBeCloseTo(143);
    expect(after.v["Valuation!A1"]).toBeCloseTo((40 + 44 + 46 + 57.2) * 10);
    // FactSet keeps its formula and last value, and what reads it follows the new actual
    expect(after.f["Valuation!A2"]).toBe('=FDS("MNRO","P_PRICE")');
    expect(after.v).toMatchObject({ "Valuation!A2": 5, "Valuation!A3": 135 });
    expect(after).toMatchObject({ charts: 1, comment: before.comment, sheets: ["Model", "Valuation", "Dualis update 2026-12-22"] });
    expect(after.v["Dualis update 2026-12-22!C3"]).toBe(120);
    expect(after.v["Dualis update 2026-12-22!C4"]).toBe("=D2*0.6");
    expect(readFileSync(model).equals(bytes)).toBe(true);
  });

  it("reads the values Excel stored, fills only the blank ones, and answers XLOOKUP itself", async () => {
    const sheet = (stored: string) => `
import sys, zipfile, openpyxl
wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Model"
for r in (["Year", 2026, 2027], ["Base", 0.31, 0.62], ["Return", "=_xlfn.XLOOKUP(2027,B1:C1,B2:C2)"], ["Twice", "=B3*2"], ["None", '=_xlfn.XLOOKUP(2030,B1:C1,B2:C2,"a, b")']): ws.append(r)
wb.save("%s.tmp" % sys.argv[1])
z = zipfile.ZipFile("%s.tmp" % sys.argv[1])
with zipfile.ZipFile(sys.argv[1], "w") as o:
    for n in z.namelist():
        d = z.read(n).decode()
        o.writestr(n, d.replace("B2:C2)</f><v />", "B2:C2)</f><v>${stored}</v>").replace("B2:C2)</f><v></v>", "B2:C2)</f><v>${stored}</v>") if "worksheets/sheet" in n else d)
`;
    const values = async (stored: string) => {
      const file = join(dir, "lookup.xlsx");
      execFileSync("python3", ["-I", "-c", sheet(stored), file]);
      await recalculate("python3", file, join(dir, "values.xlsx"));
      return JSON.parse(execFileSync("python3", ["-I", "-c", "import sys, json, openpyxl; ws = openpyxl.load_workbook(sys.argv[1], data_only=True).active; print(json.dumps([ws['B3'].value, ws['B4'].value, ws['B5'].value]))", join(dir, "values.xlsx")], { encoding: "utf8" }));
    };
    expect(await values("")).toEqual([0.62, 1.24, "a, b"]);
    expect((await values("0.7"))[0]).toBe(0.7);
  });

  it("refuses an unexplained overwrite, an emptied cell, a missing source or sheet, a merged cell; reports new errors", async () => {
    const r = await apply([
      { sheet: "Model", cell: "B6", value: 0.2, source: "x" },
      { sheet: "Model", cell: "C2", value: "", source: "x", why: "y" },
      { sheet: "Model", cell: "F2", value: 1 },
      { sheet: "Nope", cell: "A1", value: 1, source: "x" },
      { sheet: "Model", cell: "B8", value: 1, source: "x" },
    ]);
    expect(r.ok).toBe(false);
    expect(r.errors.join("\n")).toMatch(/B6.*say why[\s\S]*C2.*never emptied[\s\S]*F2: no source[\s\S]*Nope!A1: no such sheet[\s\S]*B8: inside a merged cell/);
    const broken = await apply([{ sheet: "Model", cell: "D2", formula: "=1/0", source: "x", why: "y" }]);
    expect(broken.new_errors).toContain("Valuation!A1: #DIV/0!");
  });

  describe("one update end to end (Claude faked)", () => {
    let db: Db;
    let close: () => Promise<void>;
    let modified: string;
    const uploads: { parentId: string; name: string }[] = [];
    beforeEach(async () => {
      ({ db, close } = await testDb());
      uploads.length = 0;
      modified = "2026-12-01T00:00:00Z";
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
    const tree: Record<string, object[]> = { root: [{ id: "co", name: "Monro (MNRO)", folder: {} }], co: [{ id: "md", name: "Model", folder: {} }], md: [{ id: "his", name: "MNRO model.xlsx", file: {} }] };
    const drive = (hasModel = true) =>
      ({
        item: async (id: string) => ({ id, name: id, lastModifiedDateTime: modified }),
        children: async (id: string) => (id === "md" && !hasModel ? [] : tree[id].map((i) => ({ ...i, lastModifiedDateTime: "2026-12-01T00:00:00Z" }))),
        ensureFolder: async () => { throw new Error("no folder is made by an update"); },
        uploadNew: async (parentId: string, name: string) => (uploads.push({ parentId, name }), { item: { id: "new", name, webUrl: "https://x/new" }, created: true }),
        bytes: async (id: string) => new Uint8Array(id === "his" ? readFileSync(model) : Buffer.from("report")),
      }) as never;
    const go = async (answers: unknown[][], verdicts: string[], hasModel = true) => {
      const { request } = await requestModelUpdate(db, "MNRO");
      const prompts: string[] = [];
      const ask = (async (_env, o) => {
        if (/Which ONE/.test(o.prompt)) return "1";
        prompts.push(o.prompt);
        if (o.model === "opus") writeFileSync(join(o.cwd, "changes.json"), JSON.stringify({ changes: answers.shift() }));
        else writeFileSync(join(o.cwd, "check.md"), verdicts.shift()!);
        return "DONE";
      }) as typeof claude;
      return { prompts, outcome: await updateRequest(db, { docs: "", work: dir, python: "python3", token: "" }, request, async () => drive(hasModel), ask) };
    };

    it("saves a new file beside his model, his own never written to", async () => {
      const { prompts, outcome } = await go([Q3], ["RESULT PASS"]);
      expect(outcome).toMatchObject({ status: "done", modelUrl: "https://x/new", modelItemId: "new" });
      expect(uploads).toEqual([{ parentId: "md", name: `MNRO model - results ${new Date().toISOString().slice(0, 10)}.xlsx` }]);
      expect(prompts[0]).not.toMatch(/\{[A-Z0-9_]+\}/);
    });
    it("three repair rounds; still wrong = saved as needs review", async () => {
      const { prompts, outcome } = await go([[{ sheet: "Model", cell: "D2", value: 1, source: "x" }], Q3, Q3, Q3], ["RESULT FAIL 2 problems", "RESULT FAIL 1 problems", "RESULT FAIL 1 problems"]);
      expect(prompts[1]).toMatch(/refused: Model!D2: the cell already holds 120/);
      expect(outcome).toMatchObject({ status: "needs_review" });
      expect(uploads[0].name).toMatch(/\(needs review\)\.xlsx$/);
    });
    it("nothing to add, or no model = nothing saved", async () => {
      expect((await go([[]], [])).outcome).toMatchObject({ status: "skipped", note: "The model already holds these results", modelItemId: "his" });
      await db.delete(buildRequests).where(eq(buildRequests.symbol, "MNRO"));
      const none = await go([], [], false);
      expect(none.outcome.status).toBe("skipped");
      expect(none.prompts).toEqual([]);
      expect(uploads).toEqual([]);
    });
    it("his edit during the update starts it again, nothing saved", async () => {
      modified = "2026-12-22T00:00:00Z";
      expect((await go([Q3], ["RESULT PASS"])).outcome.status).toBe("queued");
      expect(uploads).toEqual([]);
    });
  });
});

describe("the queue by kind", () => {
  it("a build and an update of one ticker can both wait; only the kinds allowed are taken", async () => {
    const { db, close } = await testDb();
    const { requestBuild, latestBuild } = await import("./requests");
    await requestModelUpdate(db, "MNRO");
    expect((await requestModelUpdate(db, "MNRO")).created).toBe(false);
    expect((await requestBuild(db, "MNRO", "u")).created).toBe(true);
    expect((await claimNext(db, ["build"]))?.kind).toBe("build");
    expect(await claimNext(db, ["build"])).toBeNull();
    expect(await claimNext(db, [])).toBeNull();
    expect((await latestBuild(db, "MNRO"))?.kind).toBe("build");
    expect((await claimNext(db, ["build", "update"]))?.kind).toBe("update");
    await close();
  });
});
