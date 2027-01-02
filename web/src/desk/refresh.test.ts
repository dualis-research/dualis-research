import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as gold from "@/db/schema/gold";
import { onedriveConnection, onedriveFiles } from "@/db/schema/onedrive";
import { filings } from "@/db/schema/silver";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import type { claude } from "./build";
import { refreshRequest } from "./refresh";
import { finishBuild, latestDocument, requestAfterResults } from "./requests";

const tools = (() => {
  try {
    execFileSync("python3", ["-c", "import openpyxl, lxml, docx, PIL"], { stdio: "ignore" });
    execFileSync("soffice", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

/** An IC report as Word leaves it: title, byline, a bold lead, a table, a picture; plus a new picture and a model. */
const MAKE = `
import sys, openpyxl
from docx import Document
from docx.shared import Inches
from PIL import Image
d = sys.argv[1]
Image.new("RGB", (400, 200), "white").save(d + "/old.png"); Image.new("RGB", (400, 100), "black").save(d + "/new.png")
doc = Document()
doc.add_heading("Monro (MNRO): Initiating coverage", 1); doc.add_paragraph("Dualis Research, 2026-12-01")
p = doc.add_paragraph(); p.add_run("Revenue").bold = True; p.add_run(" was $120m.")
doc.add_paragraph("My own hand edit.")
t = doc.add_table(rows=1, cols=2); t.cell(0, 0).text = "Value per share"; t.cell(0, 1).text = "$4.41"
doc.add_picture(d + "/old.png", width=Inches(4)); doc.save(d + "/ic.docx")
wb = openpyxl.Workbook(); wb.active["A1"] = "=1+1"; wb.save(d + "/model.xlsx")
`;
const READ = `
import sys, json
from docx import Document
from docx.oxml.ns import qn
d = Document(sys.argv[1])
s = d.inline_shapes[0]
print(json.dumps({"text": [p.text for p in d.paragraphs if p.text], "styles": [p.style.name for p in d.paragraphs if p.text], "bold": [r.text for p in d.paragraphs for r in p.runs if r.bold], "cell": d.tables[0].cell(0, 1).text, "log": len(d.tables[-1].rows), "tables": len(d.tables), "ratio": s.width / s.height}))
`;
const read = (path: string) => JSON.parse(execFileSync("python3", ["-I", "-c", READ, path], { encoding: "utf8" }));

describe.runIf(tools)("the IC report after new results (Claude faked)", { timeout: 120_000 }, () => {
  let db: Db;
  let close: () => Promise<void>;
  let dir: string;
  let modified: string;
  let uploads: { name: string; bytes: Uint8Array }[];
  let hasReport: boolean;
  beforeEach(async () => {
    ({ db, close } = await testDb());
    dir = mkdtempSync(join(tmpdir(), "refresh-"));
    execFileSync("python3", ["-I", "-c", MAKE, dir]);
    [modified, uploads, hasReport] = ["2026-12-01T00:00:00Z", [], true];
    vi.stubGlobal("fetch", async () => new Response(`<html>${"Total revenue 130. ".repeat(30)}</html>`, { headers: { "content-type": "text/html" } }));
    await db.insert(onedriveConnection).values({ id: "thierry", refreshToken: "sealed", rootItemId: "root", rootPath: "/R" });
    await db.insert(gold.tickers).values({ symbol: "MNRO", market: "US", aliases: [], inPortfolio: false, position: "watch" });
    const [f] = await db.insert(filings).values({ symbol: "MNRO", registry: "sec", filingKey: "k", form: "10-Q", title: "Quarterly report", filedAt: new Date(), url: "https://www.sec.gov/Archives/edgar/data/1/2/q.htm", language: "en", sources: ["sec"], bronzeIds: [] }).returning();
    await db.insert(onedriveFiles).values({ itemId: "report", folderItemId: "co", symbol: "MNRO", name: "q.htm", path: "Filings (Dualis)/q.htm", kind: "filing", filingId: f.id, sources: ["dualis"], bronzeIds: [] });
    const { request } = await requestAfterResults(db, "MNRO", "results");
    await finishBuild(db, request.id, { status: "done", title: "Latest update - Q3 2026", reportUrl: "https://x/doc" });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await close();
  });

  const go = async (answers: ((out: string) => object)[], verdicts: string[], report = "ic.docx") => {
    const at = { lastModifiedDateTime: "2026-12-01T00:00:00Z", file: {} };
    const tree: Record<string, object[]> = { root: [{ id: "co", name: "Monro (MNRO)", folder: {} }], co: [{ id: "model", name: "MNRO Model.xlsx", ...at }, ...(hasReport ? [{ id: "ic", name: "MNRO IC Report (Dualis) - 2026-12-01.docx", ...at }] : [])] };
    const drive = {
      item: async (id: string) => ({ id, name: id, lastModifiedDateTime: modified }),
      children: async (id: string) => tree[id],
      bytes: async (id: string) => new Uint8Array(id === "report" ? Buffer.from("report") : readFileSync(join(dir, id === "ic" ? report : "model.xlsx"))),
      uploadNew: async (_: string, name: string, bytes: Uint8Array) => (uploads.push({ name, bytes }), { item: { id: "new", name, webUrl: "https://x/ic2" }, created: true }),
    } as never;
    const { request } = await requestAfterResults(db, "MNRO", "refresh");
    const prompts: string[] = [];
    const ask = (async (_env, o) => {
      if (/Which ONE/.test(o.prompt)) return "1";
      prompts.push(o.prompt);
      if (o.model === "opus") writeFileSync(join(o.cwd, "edits.json"), JSON.stringify(answers.shift()!(o.cwd)));
      else writeFileSync(join(o.cwd, "check.md"), verdicts.shift()!);
      return "DONE";
    }) as typeof claude;
    const outcome = await refreshRequest(db, { docs: "", work: dir, python: "python3", token: "" }, request, async () => drive, ask);
    await finishBuild(db, request.id, outcome);
    return { outcome, prompts };
  };
  const EDITS = (out: string) => {
    const n = (text: string) => Number(readFileSync(join(out, "report.txt"), "utf8").split("\n").find((l) => l.endsWith(text))!.match(/\d+/)![0]);
    return {
      paragraphs: [{ n: n("Revenue was $120m."), old: "Revenue was $120m.", new: "**Revenue** was $130m.", source: "10-Q p.3" }, { n: n("$4.41"), old: "$4.41", new: "$2.51", source: "model, Summary!B4" }],
      images: [{ n: 1, file: join(dir, "new.png"), source: "10-Q p.3" }],
    };
  };

  it("a new Word file: the listed paragraphs, cell and picture only, the date under the title, the changes at the end", async () => {
    const { outcome, prompts } = await go([EDITS], ["RESULT PASS"]);
    expect(outcome).toMatchObject({ status: "done", reportUrl: "https://x/ic2", modelItemId: "model" });
    expect(prompts.join()).not.toMatch(/\{[A-Z0-9_]+\}/);
    const today = new Date().toISOString().slice(0, 10);
    expect(uploads[0].name).toBe(`MNRO IC Report (Dualis) - 2026-12-01 - results ${today}.docx`);
    writeFileSync(join(dir, "out.docx"), uploads[0].bytes);
    const after = read(join(dir, "out.docx"));
    expect(after.text).toEqual(["Monro (MNRO): Initiating coverage", "Dualis Research, 2026-12-01", `Figures updated ${today}, after the Q3 2026 results`, "Revenue was $130m.", "My own hand edit.", "Changes in this update"]);
    expect(after.styles[2]).toBe("Normal");
    expect(after.bold).toEqual(["Revenue", "Changes in this update"]);
    expect(after).toMatchObject({ cell: "$2.51", log: 4, tables: 2 });
    expect(after.ratio).toBeCloseTo(4, 1);
    expect(await latestDocument(db, "MNRO", ["build", "refresh"])).toMatchObject({ url: "https://x/ic2" });

    // the next season: one date line and one list, never two
    const next = (out: string) => ({ paragraphs: [{ n: 4, old: "Revenue was $130m.", new: "Revenue was $140m.", source: "x" }].filter(() => readFileSync(join(out, "report.txt"), "utf8").includes("[4] Revenue was $130m.")) });
    await go([next], ["RESULT PASS"], "out.docx");
    writeFileSync(join(dir, "out2.docx"), uploads[1].bytes);
    const again = read(join(dir, "out2.docx"));
    expect(again.text.filter((t: string) => t.startsWith("Figures updated"))).toHaveLength(1);
    expect(again).toMatchObject({ log: 2, tables: 2 });
  });

  it("a wrong list is refused and repaired, up to three rounds; still wrong = needs review, said in the name", async () => {
    const { outcome, prompts } = await go([() => ({ paragraphs: [{ n: 1, old: "not it", new: "x", source: "y" }] }), EDITS, EDITS, EDITS], ["RESULT FAIL 1 problems", "RESULT FAIL 1 problems", "RESULT FAIL 1 problems"]);
    expect(prompts[1]).toContain("paragraph 1: « old » is not its text");
    expect(outcome.status).toBe("needs_review");
    expect(uploads[0].name).toMatch(/\(needs review\)\.docx$/);
  });

  it("nothing out of date, no IC report, or his edit meanwhile = nothing saved", async () => {
    expect((await go([() => ({ paragraphs: [], images: [] })], [])).outcome).toMatchObject({ status: "skipped" });
    modified = "2026-12-20T00:00:00Z";
    expect((await go([EDITS], ["RESULT PASS"])).outcome.status).toBe("queued");
    hasReport = false;
    const none = await go([], []);
    expect(none.outcome.note).toBe("No IC report in the company's folder");
    expect(none.prompts).toEqual([]);
    expect(uploads).toEqual([]);
  });
});
