import { deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as gold from "@/db/schema/gold";
import { onedriveConnection } from "@/db/schema/onedrive";
import type { Db } from "@/db/types";
import { CONNECTION_ID, seal } from "@/onedrive/auth";
import { documentText } from "@/onedrive/document-text";
import { testDb } from "@/test/db";
import { callDocumentTool, isOwner } from "./document-tools";

const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const env = { AZURE_CLIENT_ID: "c", AZURE_TENANT_ID: "t", ONEDRIVE_TOKEN_KEY: KEY };

/** A real zip (deflated entries), as Office writes them. */
function zip(files: Record<string, string>): Uint8Array {
  const local: Buffer[] = [], central: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), data = deflateRawSync(Buffer.from(text));
    const l = Buffer.alloc(30), c = Buffer.alloc(46);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(data.length, 18); l.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    local.push(l, n, data); central.push(c, n);
    at += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...local, dir, end]));
}

const xlsx = zip({
  "xl/workbook.xml": `<workbook><sheets><sheet name="P&amp;L" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Type="x" Target="worksheets/sheet1.xml"/></Relationships>`,
  "xl/sharedStrings.xml": `<sst><si><t>Revenue</t></si><si><r><t>Net </t></r><r><t xml:space="preserve">income</t></r></si></sst>`,
  "xl/styles.xml": `<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`,
  "xl/worksheets/sheet1.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>100</v></c><c r="C1" s="1"><v>46022</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" s="0"><f>B1*0.1</f><v>10</v></c><c r="C2" s="0"/></row></sheetData></worksheet>`,
  "xl/media/image1.png": "not read",
});

describe("documentText", () => {
  it("reads Excel with cell addresses, formulas and dates", async () => {
    expect(await documentText("m.xlsx", xlsx)).toBe("## Sheet: P&L\nA1=Revenue | B1=100 | C1=2025-12-31\nA2=Net income | B2=10 {=B1*0.1}");
  });
  it("reads Word paragraphs and tables, PowerPoint slides in order", async () => {
    const docx = zip({ "word/document.xml": `<w:p><w:r><w:t>Long </w:t></w:r><w:r><w:t xml:space="preserve">thesis &amp; risks</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>EV</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>10x</w:t></w:r></w:p></w:tc></w:tr></w:tbl>` });
    expect(await documentText("n.docx", docx)).toBe("Long thesis & risks\nEV\t10x");
    const slide = (t: string) => `<a:p><a:r><a:t>${t}</a:t></a:r></a:p>`;
    const pptx = zip({ "ppt/slides/slide10.xml": slide("Ten"), "ppt/slides/slide2.xml": slide("Two") });
    expect(await documentText("d.pptx", pptx)).toBe("## Slide 2\nTwo\n\n## Slide 10\nTen");
  });
  it("says plainly when it cannot read a kind of file", async () => {
    await expect(documentText("photo.png", new Uint8Array())).rejects.toThrow(/cannot read/);
  });
});

describe("the connector's document tools", () => {
  let db: Db;
  let close: () => Promise<void>;
  type Item = { id: string; name: string; parent?: string; body?: Uint8Array };
  const items: Item[] = [
    { id: "drive", name: "root" },
    { id: "research", name: "Equities", parent: "drive" },
    { id: "monro", name: "Monro (MNRO)", parent: "research" },
    { id: "model", name: "Model", parent: "monro" },
    { id: "xlsx", name: "MNRO model.xlsx", parent: "model", body: xlsx },
    { id: "long", name: "call.txt", parent: "monro", body: new TextEncoder().encode("a".repeat(40_000) + "END") },
    { id: "private", name: "Passport.txt", parent: "drive", body: new TextEncoder().encode("secret") },
  ];
  const methods: string[] = [];
  const f = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const json = (b: unknown) => new Response(JSON.stringify(b));
    if (url.host === "login.microsoftonline.com") return json({ access_token: "at", refresh_token: "rt" });
    methods.push(init?.method ?? "GET");
    const [, id, sub] = decodeURIComponent(url.pathname).match(/items\/([^/]+)(?:\/(\w+))?$/)!;
    const shape = (i: Item) => ({ id: i.id, name: i.name, size: i.body?.length, ...(i.body ? { file: {} } : { folder: { childCount: 1 } }), parentReference: { id: i.parent } });
    if (sub === "children") return json({ value: items.filter((i) => i.parent === id).map(shape) });
    const item = items.find((i) => i.id === id)!;
    return sub === "content" ? new Response(item.body as BodyInit) : json(shape(item));
  }) as typeof fetch;
  const call = (name: string, args: Record<string, unknown>, emails = ["Thierry@dualisresearch.com"]) =>
    callDocumentTool(name, args, { emails, env, fetch: f, write: (fn) => fn(db) });

  beforeEach(async () => {
    ({ db, close } = await testDb());
    methods.length = 0;
    await db.insert(onedriveConnection).values({ id: CONNECTION_ID, account: "thierry@example.com", refreshToken: await seal(KEY, "rt"), rootItemId: "research", rootPath: "/Equities" });
    await db.insert(gold.tickers).values({ symbol: "MNRO", market: "US", aliases: [], inPortfolio: false, position: "watch" });
  });
  afterEach(() => close());

  it("lists a ticker's files and reads one, only ever with GET", async () => {
    const list = (await call("list_documents", { symbol: "mnro" }))!.text;
    expect(list).toContain("Monro (MNRO)/Model/MNRO model.xlsx | id: xlsx");
    expect((await call("list_documents", {}))!.text).toContain("[folder] Monro (MNRO)");
    expect((await call("read_document", { id: "xlsx" }))!.text).toContain("B2=10 {=B1*0.1}");
    expect(new Set(methods)).toEqual(new Set(["GET"]));
  });

  it("gives a long document in parts", async () => {
    expect((await call("read_document", { id: "long" }))!.text).toMatch(/Part 1 of 2[\s\S]*\[continues: part 2\]$/);
    expect((await call("read_document", { id: "long", part: 2 }))!.text).toMatch(/END$/);
    await expect(call("read_document", { id: "long", part: 3 })).rejects.toThrow(/1 to 2/);
  });

  it("refuses anything outside the research folder", async () => {
    await expect(call("read_document", { id: "private" })).rejects.toThrow(/not in the research folder/);
    await expect(call("list_documents", { folder: "drive" })).rejects.toThrow(/not in the research folder/);
  });

  it("answers nobody but the owner of the OneDrive, before any call to Microsoft", async () => {
    for (const emails of [[], ["antoine@dualisresearch.com"], ["thierry@example.org"]]) {
      expect(await call("read_document", { id: "xlsx" }, emails)).toMatchObject({ isError: true });
    }
    expect(methods).toEqual([]);
    expect(isOwner(["thierry@dualisresearch.com"], null)).toBe(false);
    expect(isOwner(["Thierry@fund.example"], "thierry@fund.example")).toBe(true); // he signs in with the connected account itself
    expect(isOwner(["antoine@fund.example"], "thierry@fund.example")).toBe(false);
    expect(isOwner([], "thierry@fund.example")).toBe(false);
  });
});
