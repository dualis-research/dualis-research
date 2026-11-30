import { describe, expect, it } from "vitest";
import { scheduleStopped } from "./schedule-health";

describe("scheduleStopped", () => {
  const now = new Date("2026-11-30T16:00:00Z");
  it("is quiet when a scheduled run started within the last 8 hours", () => {
    expect(scheduleStopped(new Date("2026-11-30T12:40:00Z"), now)).toBe(false);
  });
  it("is red once a 6-hour slot was missed (the 2026-11-28 outage)", () => {
    expect(scheduleStopped(new Date("2026-11-28T02:00:00Z"), now)).toBe(true);
    expect(scheduleStopped(new Date("2026-11-30T07:59:00Z"), now)).toBe(true);
  });
  it("is red when no scheduled run was ever recorded", () => {
    expect(scheduleStopped(null, now)).toBe(true);
  });
});
