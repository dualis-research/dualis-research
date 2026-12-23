import { describe, expect, it } from "vitest";
import { addDays, backToBack, KIND_LIST, KINDS, type Placed, sameDay, shuffleWeek, THEMES, weekSlots, weekStart } from "./substack-calendar";

const monday = new Date(2027, 0, 4);
const before = addDays(monday, -3);
/** Repeatable, so a failure can be looked at. */
const seeded = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const mix = () =>
  KIND_LIST.flatMap((kind) => Array.from({ length: KINDS[kind].perWeek }, (_, i) => ({ id: `${kind}${i}`, kind, theme: kind === "chart" ? THEMES[i % 5]! : "" })));
const back = (all: { id: string; kind: Placed["kind"]; theme: string }[], r: { id: string; at: Date }[]) => r.map((m) => ({ ...all.find((p) => p.id === m.id)!, at: m.at }));

describe("Substack calendar", () => {
  it("has 22 times a week, as many as the mix", () => {
    expect(weekSlots(monday)).toHaveLength(22);
    expect(mix()).toHaveLength(22);
    expect(weekStart(new Date(2027, 0, 10, 23))).toEqual(monday);
  });

  it("fills a week with the mix, nothing alike back to back, no two of a kind on one day but charts", () => {
    for (let seed = 1; seed <= 25; seed++) {
      const all = mix();
      const week = back(all, shuffleWeek({ monday, now: before, movable: [], ready: all, fixed: [], random: seeded(seed) }));
      expect(new Set(week.map((p) => p.at.getTime())).size).toBe(22);
      expect(backToBack(week)).toEqual([]);
      for (const a of week) for (const b of week) if (a.id < b.id && a.kind === b.kind && a.kind !== "chart") expect(sameDay(a.at, b.at)).toBe(false);
    }
  });

  it("never fills past the mix, moves nothing already out, and uses only times still to come", () => {
    const now = new Date(2027, 0, 6, 12);
    const out: Placed = { id: "out", kind: "quote", theme: "", at: new Date(2027, 0, 4, 9) };
    const quotes = Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, kind: "quote" as const, theme: "" }));
    const r = shuffleWeek({ monday, now, movable: [], ready: quotes, fixed: [out] });
    expect(r.map((m) => m.id)).toEqual(["q0", "q1"]);
    expect(r.every((m) => m.at > now)).toBe(true);
  });

  it("keeps every post of a week that holds more than its times", () => {
    const movable = Array.from({ length: 24 }, (_, i): Placed => ({ id: `p${i}`, kind: i % 2 ? "chart" : "quote", theme: "", at: new Date(2027, 0, 4 + (i % 7), 18, i) }));
    const r = shuffleWeek({ monday, now: before, movable, ready: [], fixed: [] });
    expect(new Set(r.map((m) => m.id)).size).toBe(24);
    expect(new Set(r.map((m) => m.at.getTime())).size).toBe(24);
  });
});
