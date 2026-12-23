import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildRequests } from "@/db/schema/builds";
import { tickers } from "@/db/schema/gold";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import { callConsoleTool } from "./console-tools";

let db: Db;
let close: () => Promise<void>;
beforeAll(async () => ({ db, close } = await testDb()));
afterAll(() => close());

const deps = () => ({ userId: "user_1", write: <T,>(fn: (d: Db) => Promise<T>) => fn(db) });

describe("console acts through the connector", () => {
  it("refuses an outreach change with nothing in it", async () => {
    await expect(callConsoleTool("update_outreach", { handle: "@someone" }, deps())).rejects.toThrow(/status and\/or a message/);
  });

  it("asks a build once, of a watchlist company only", async () => {
    await db.insert(tickers).values({ symbol: "MNRO", market: "US", aliases: [], inPortfolio: false, position: "watch" });
    const ask = async (symbol: string) => (await callConsoleTool("build_model_report", { symbol }, deps()))!;
    expect((await ask("ZZZZ")).isError).toBe(true);
    expect((await ask("mnro")).text).toMatch(/starts within a minute/);
    expect((await ask("MNRO")).text).toMatch(/already queued/);
    expect(await db.select().from(buildRequests)).toMatchObject([{ symbol: "MNRO", kind: "build", status: "queued", requestedBy: "user_1" }]);
  });
});
