import { describe, expect, it } from "vitest";
import { waitFor, waitUntil } from "./wait";

describe("a build asked between two polls", () => {
  it("watches until just before the next 10-minute poll", () => {
    const at = (t: string) => new Date(waitUntil(Date.parse(`2026-12-23T${t}Z`))).toISOString().slice(11, 19);
    expect([at("10:00:40"), at("10:09:30"), at("10:10:00")]).toEqual(["10:09:45", "10:09:45", "10:19:45"]);
  });

  it("ends as soon as one is asked, or at the poll", async () => {
    let looks = 0;
    expect(await waitFor(async () => ++looks === 3, Date.now() + 5_000, 1)).toBe(true);
    expect(looks).toBe(3);
    expect(await waitFor(async () => false, Date.now() + 20, 1)).toBe(false);
    expect(await waitFor(async () => true, Date.now() - 1, 1)).toBe(false);
  });
});
