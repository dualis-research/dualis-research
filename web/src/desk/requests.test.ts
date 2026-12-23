import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type BuildKind, buildRequests } from "@/db/schema/builds";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import { buildsAllowed, COMPUTE_FROZEN } from "@/collectors/freeze";
import { claimNext, finishBuild, latestBuild, requestAfterResults, requestBuild } from "./requests";
import { runOnce, runQueue } from "./runner";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => ({ db, close } = await testDb()));
afterEach(() => close());

describe("build requests", () => {
  it("keeps one open request per ticker", async () => {
    const a = await requestBuild(db, "MNRO", "user_1");
    const b = await requestBuild(db, "MNRO", "user_2");
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.request.id).toBe(a.request.id);
    expect((await requestBuild(db, "QMCO", "user_1")).created).toBe(true);

    // still open while building; a new one only once it is closed
    await claimNext(db);
    expect((await requestBuild(db, "MNRO", "user_2")).created).toBe(false);
    await finishBuild(db, a.request.id, { status: "done", modelUrl: "https://x/m", reportUrl: "https://x/r" });
    const c = await requestBuild(db, "MNRO", "user_2");
    expect(c.created).toBe(true);
    expect((await latestBuild(db, "MNRO"))?.id).toBe(c.request.id);
  });

  it("claims the oldest queued request first", async () => {
    await requestBuild(db, "MNRO", "u");
    await new Promise((r) => setTimeout(r, 5));
    await requestBuild(db, "QMCO", "u");
    expect((await claimNext(db))?.symbol).toBe("MNRO");
    expect((await claimNext(db))?.symbol).toBe("QMCO");
    expect(await claimNext(db)).toBeNull();
  });
});

describe("the build gate", () => {
  it("today: compute stays frozen, but builds (and only builds) are allowed", () => {
    expect(COMPUTE_FROZEN).toBe(true);
    expect(buildsAllowed()).toBe(true);
    expect(buildsAllowed({ enabled: true, frozen: true, allowedWhileFrozen: false })).toBe(false);
    expect(buildsAllowed({ enabled: true, frozen: true, allowedWhileFrozen: true })).toBe(true);
    expect(buildsAllowed({ enabled: true, frozen: false })).toBe(true);
    expect(buildsAllowed({ enabled: false, frozen: false, allowedWhileFrozen: false })).toBe(false);
  });

  it("never runs a queued request while frozen or disabled", async () => {
    await requestBuild(db, "MNRO", "u");
    const build = vi.fn();
    for (const allowed of [buildsAllowed({ enabled: true, frozen: true, allowedWhileFrozen: false }), buildsAllowed({ enabled: true, frozen: true, allowedWhileFrozen: false }), buildsAllowed({ enabled: false, frozen: false, allowedWhileFrozen: false })]) {
      expect(await runOnce(db, { allowed, build })).toBe("off");
    }
    expect(build).not.toHaveBeenCalled();
    const [row] = await db.select().from(buildRequests);
    expect(row.status).toBe("queued");
  });

  it("allowed, runs it and stores the outcome; a usage limit queues it again", async () => {
    const { request } = await requestBuild(db, "MNRO", "u");
    expect(await runOnce(db, { allowed: true, build: async () => ({ status: "done", modelUrl: "m", reportUrl: "r" }) })).toBe("done");
    expect((await latestBuild(db, "MNRO"))).toMatchObject({ id: request.id, status: "done", modelUrl: "m", reportUrl: "r" });

    await requestBuild(db, "QMCO", "u");
    const limited = async () => {
      throw new Error("You've hit your 5-hour limit · resets 3:10pm (UTC)");
    };
    expect(await runOnce(db, { allowed: true, build: limited })).toBe("queued");
    expect((await latestBuild(db, "QMCO"))?.status).toBe("queued");
    expect(await runOnce(db, { allowed: true, build: async () => { throw new Error("boom"); } })).toBe("failed");
    expect((await latestBuild(db, "QMCO"))).toMatchObject({ status: "failed", note: "boom" });
  });
});

describe("the order after results", () => {
  it("one poll does the whole chain, and stops at a Claude limit", async () => {
    for (const kind of ["refresh", "results", "update"] as const) await requestAfterResults(db, "MNRO", kind);
    const ran: string[] = [];
    let limited = true;
    const build = async (r: { kind: string }) => {
      ran.push(r.kind);
      if (r.kind === "results" && limited) throw new Error("You've hit your 5-hour limit · resets 3:10pm (UTC)");
      return { status: "done" as const };
    };
    expect(await runQueue(db, { allowed: true, build })).toBe("done, queued");
    limited = false;
    expect(await runQueue(db, { allowed: true, build })).toBe("done, done");
    expect(ran).toEqual(["update", "results", "results", "refresh"]);
    expect(await runQueue(db, { allowed: true, build })).toBe("idle");
    expect(await runQueue(db, { allowed: false, build })).toBe("off");
  });

  it("the document waits for the model, the IC report for both; other tickers do not", async () => {
    for (const kind of ["refresh", "results", "update"] as const) await requestAfterResults(db, "MNRO", kind);
    await requestAfterResults(db, "QMCO", "results");
    const all: BuildKind[] = ["update", "results", "refresh"];
    const take = async () => (await claimNext(db, all))!;
    const update = await take();
    expect([update.symbol, update.kind]).toEqual(["MNRO", "update"]);
    // still building: only the other ticker's document can start
    expect((await take()).symbol).toBe("QMCO");
    expect(await claimNext(db, all)).toBeNull();
    // back in the queue (a Claude limit): still first
    await finishBuild(db, update.id, { status: "queued" });
    const again = await take();
    expect(again.kind).toBe("update");
    await finishBuild(db, again.id, { status: "failed" });
    const results = await take();
    expect(results.kind).toBe("results");
    // the server stopped under it a day ago: it holds nothing back
    await db.update(buildRequests).set({ requestedAt: new Date(Date.now() - 2 * 86_400_000) });
    expect((await take()).kind).toBe("refresh");
  });
});
