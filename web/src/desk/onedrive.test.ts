import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as gold from "@/db/schema/gold";
import { onedriveConnection, onedriveFolders } from "@/db/schema/onedrive";
import type { Db } from "@/db/types";
import type { DriveItem } from "@/onedrive/graph";
import { testDb } from "@/test/db";
import { outputNames, saveBuild, TEMPLATE_SUBFOLDERS } from "./onedrive";

/** An in-memory OneDrive with the Graph client's four calls; it can only add, as the real client. */
class FakeDrive {
  items = new Map<string, DriveItem & { parentId: string | null }>();
  private seq = 0;
  constructor() {
    this.items.set("root", { id: "root", name: "Equities", folder: {}, parentId: null });
  }
  add(parentId: string, name: string, folder: boolean) {
    const id = `i${++this.seq}`;
    const it = { id, name, parentId, webUrl: `https://onedrive.test/${id}`, ...(folder ? { folder: {} } : { file: {} }) };
    this.items.set(id, it);
    return it;
  }
  kids = (id: string) => [...this.items.values()].filter((i) => i.parentId === id);
  path(id: string): string {
    const it = this.items.get(id)!;
    return it.parentId ? `${this.path(it.parentId)}/${it.name}` : it.name;
  }
  async item(id: string) {
    return this.items.get(id)!;
  }
  async children(id: string) {
    return this.kids(id);
  }
  async ensureFolder(parentId: string, name: string) {
    const hit = this.kids(parentId).find((c) => c.name.toLowerCase() === name.toLowerCase());
    return hit ? { item: hit, created: false } : { item: this.add(parentId, name, true), created: true };
  }
  async uploadNew(parentId: string, name: string) {
    const hit = this.kids(parentId).find((c) => c.name.toLowerCase() === name.toLowerCase());
    return hit ? { item: hit, created: false } : { item: this.add(parentId, name, false), created: true };
  }
  paths = () => [...this.items.keys()].map((id) => this.path(id)).sort();
}

let db: Db;
let close: () => Promise<void>;
let drive: FakeDrive;
const bytes = new Uint8Array([1]);
const date = "2026-12-21";

beforeEach(async () => {
  ({ db, close } = await testDb());
  drive = new FakeDrive();
  await db.insert(onedriveConnection).values({ id: "thierry", refreshToken: "sealed", rootItemId: "root", rootPath: "/Research/Equities" });
  for (const [symbol, name] of [["MNRO", "Monro, Inc."], ["QMCO", "Quantum Corporation"]]) {
    await db.insert(gold.tickers).values({ symbol, market: "US", aliases: [], inPortfolio: false, position: "watch" });
    await db.insert(gold.companyProfiles).values({ symbol, name, provenance: {} });
  }
});
afterEach(() => close());

describe("saving a build to OneDrive", () => {
  it("names the files by ticker and date", () => {
    expect(outputNames("1161.HK", date)).toEqual({ model: "1161.HK Model (Dualis) - 2026-12-21.xlsx", report: "1161.HK IC Report (Dualis) - 2026-12-21.docx" });
  });

  it("creates a missing company folder with his template, then saves into Model and Report", async () => {
    const urls = await saveBuild(db, drive, { symbol: "MNRO", date, model: bytes, report: bytes });
    expect(drive.paths()).toEqual(
      [
        "Equities",
        "Equities/Monro, Inc. (MNRO)",
        ...TEMPLATE_SUBFOLDERS.map((s) => `Equities/Monro, Inc. (MNRO)/${s}`),
        "Equities/Monro, Inc. (MNRO)/Model/MNRO Model (Dualis) - 2026-12-21.xlsx",
        "Equities/Monro, Inc. (MNRO)/Report/MNRO IC Report (Dualis) - 2026-12-21.docx",
      ].sort(),
    );
    expect(urls.modelUrl).toMatch(/^https:\/\/onedrive\.test\//);
    expect(urls.reportUrl).toMatch(/^https:\/\/onedrive\.test\//);
  });

  it("uses his folder found by matchFolder, adds Model / Report when his folder names them otherwise, never overwrites", async () => {
    const his = drive.add("root", "Quantum QMCO", true);
    drive.add(his.id, "Models", true);
    const report = drive.add(his.id, "Report", true);
    drive.add(report.id, "QMCO IC Report (Dualis) - 2026-12-21.docx", false);
    drive.add("root", "Monro", true);

    await saveBuild(db, drive, { symbol: "QMCO", date, model: bytes, report: bytes });
    const mine = drive.paths().filter((p) => p.startsWith("Equities/Quantum QMCO/"));
    expect(mine).toEqual(
      [
        "Equities/Quantum QMCO/Model",
        "Equities/Quantum QMCO/Model/QMCO Model (Dualis) - 2026-12-21.xlsx",
        "Equities/Quantum QMCO/Models",
        "Equities/Quantum QMCO/Report",
        "Equities/Quantum QMCO/Report/QMCO IC Report (Dualis) - 2026-12-21 (2).docx",
        "Equities/Quantum QMCO/Report/QMCO IC Report (Dualis) - 2026-12-21.docx",
      ].sort(),
    );
    // no template folders in his existing folder, no new company folder
    expect(drive.kids("root").map((c) => c.name).sort()).toEqual(["Monro", "Quantum QMCO"]);
  });

  it("prefers the folder already tied to the ticker", async () => {
    const tied = drive.add("root", "Old name", true);
    await db.insert(onedriveFolders).values({ itemId: tied.id, symbol: "MNRO", name: "Old name", matchedBy: "created", sources: ["dualis"], bronzeIds: [] });
    await saveBuild(db, drive, { symbol: "MNRO", date, model: bytes });
    expect(drive.paths()).toContain("Equities/Old name/Model/MNRO Model (Dualis) - 2026-12-21.xlsx");
  });

  it("fails clearly when OneDrive is not connected", async () => {
    await db.update(onedriveConnection).set({ refreshToken: null });
    await expect(saveBuild(db, drive, { symbol: "MNRO", date, model: bytes })).rejects.toThrow(/OneDrive is not connected/);
  });
});
