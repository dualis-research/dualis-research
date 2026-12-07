import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { valuations } from "@/db/schema/financials";
import { peers } from "@/db/schema/valuation";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import { median, multiplesOf, trailingEarnings } from "./dimensions/analysis/multiples";
import type { StoredSeries } from "./dimensions/analysis/series";

/** Step C reads the P/E against comparable companies, never our fair value (Thierry 2026-12-05). */
const S = "1161.HK";
const series = (key: string, periodType: StoredSeries["periodType"], points: [string, number][]): [string, StoredSeries] => [key, { key, label: key, unit: "currency", currency: "HKD", sources: [], periodType, points: new Map(points) } as StoredSeries];
let db: Db;
let close: () => Promise<void>;
beforeEach(async () => ({ db, close } = await testDb()));
afterEach(async () => close());

describe("the earnings multiple against comparable companies", () => {
  it("last 12 months = the 2 half years to the latest interim end, else the fiscal year", () => {
    const year = series("line:net-income", "year", [["2024-09", 100], ["2025-09", 80]]);
    expect(trailingEarnings(new Map([year]))).toEqual({ value: 80, basis: "fiscal year to 2025-09" });
    const halves = series("hline:net-income", "half", [["2025-03", 30], ["2025-09", 50], ["2026-03", 60]]);
    expect(trailingEarnings(new Map([year, halves]))).toEqual({ value: 110, basis: "the 2 half years to 2026-03" });
    // A gap in the halves: the fiscal year stands.
    const gap = series("hline:net-income", "half", [["2024-03", 30], ["2026-03", 60]]);
    expect(trailingEarnings(new Map([year, gap]))?.basis).toBe("fiscal year to 2025-09");
    expect(median([3, 1, 2, 10])).toBe(2.5);
  });

  it("prints the company's P/E, the one less net cash, each peer and the gap to their median; buckets enter the hash", async () => {
    await db.insert(valuations).values({ symbol: S, currency: "HKD", quoteCurrency: "HKD", lastFiscalYear: "2025-09", yearsCovered: 5, evEbitdaYears: [], inputs: {}, marketCap: 800, netDebt: -400 });
    const peer = (peerSymbol: string, pe: number | null) => ({ id: `${S}:${peerSymbol}`, symbol: S, peerSymbol, name: peerSymbol, pe, peForward: null, sources: ["yahoo"], asOf: new Date() });
    await db.insert(peers).values([peer("A", 10), peer("B", 20), peer("C", null)]);
    const m = await multiplesOf(db, S, new Map([series("line:net-income", "year", [["2025-09", 80]])]));
    expect(m.text).toContain("P/E 10.0x");
    expect(m.text).toContain("net cash 400 = 50% of the market cap; P/E on the market cap less net cash 5.0x");
    expect(m.text).toContain("median P/E 15.0x");
    expect(m.text).toContain("The company's P/E is -33% against the comparable companies' median.");
    expect(m.text).not.toMatch(/fair value/i);
    expect(m.bucket).toMatch(/^pe:\d+ peers:\d+$/);
    // No valuation, no peer: said, never guessed.
    const none = await multiplesOf(db, "NONE", new Map());
    expect(none.text).toContain("no P/E");
    expect(none.text).toContain("Comparable companies: none stored.");
    expect(none.bucket).toBe("pe:none peers:none");
  });
});
