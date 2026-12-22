import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { thesisVersions } from "@/db/schema/theses-bank";
import type { Db } from "@/db/types";
import { testDb } from "@/test/db";
import { latestThesis, MAX_THESIS_CHARS, saveThesis, thesesOf } from "./bank";

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => ({ db, close } = await testDb()));
afterEach(() => close());

const save = (symbol: string, text: string, basedOn: string | null) => saveThesis(db, { symbol, text, savedBy: "user_1", basedOn });

describe("the thesis bank", () => {
  it("keeps every version, the newest is the thesis; clearing it leaves the stock with none", async () => {
    expect(await latestThesis(db, "MNRO")).toBeNull();
    expect(await save("MNRO", "  Long: margins\nrecover.  ", null)).toMatchObject({ ok: true, thesis: { text: "Long: margins\nrecover." } });
    const first = (await latestThesis(db, "MNRO"))!;
    expect(first.text).toBe("Long: margins\nrecover.");
    await save("PAL", "Short.", null);
    await save("MNRO", "Long: margins doubled.", first.id);
    expect([...(await thesesOf(db, ["MNRO", "PAL", "QMCO"]))].map(([s, t]) => [s, t.text])).toEqual([["MNRO", "Long: margins doubled."], ["PAL", "Short."]]);
    await save("MNRO", "", (await latestThesis(db, "MNRO"))!.id);
    expect((await thesesOf(db, ["MNRO"])).size).toBe(0);
    expect(await db.select().from(thesisVersions)).toHaveLength(4);
  });

  it("refuses a save made on an older version, and a text too long; the same text adds nothing", async () => {
    await save("MNRO", "One.", null);
    expect((await save("MNRO", "Two.", null)).ok).toBe(false);
    const id = (await latestThesis(db, "MNRO"))!.id;
    expect((await save("MNRO", "x".repeat(MAX_THESIS_CHARS + 1), id)).ok).toBe(false);
    expect(await save("MNRO", "One.", id)).toMatchObject({ ok: true, thesis: { id } });
    expect((await latestThesis(db, "MNRO"))!.id).toBe(id);
  });
});
