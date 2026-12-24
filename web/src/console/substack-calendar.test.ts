import { describe, expect, it } from "vitest";
import { addDays, backToBack, KIND_LIST, fromInput, KINDS, newYork, nextSlot, type Placed, sameDay, shuffleWeek, THEMES, toInput, weekSlots, weekStart } from "./substack-calendar";

const monday = newYork(2027, 1, 4);
const before = addDays(monday, -3);
/** Repeatable, so a failure can be looked at. */
const seeded = (s: number) => () => (s = (s * 16807) % 2147483647) / 2147483647;
const mix = () =>
  KIND_LIST.flatMap((kind) => Array.from({ length: KINDS[kind].perWeek }, (_, i) => ({ id: `${kind}${i}`, kind, theme: kind === "chart" ? THEMES[i % 5]! : "" })));
const back = (all: { id: string; kind: Placed["kind"]; theme: string }[], r: { id: string; at: Date }[]) => r.map((m) => ({ ...all.find((p) => p.id === m.id)!, at: m.at }));

describe("Substack calendar", () => {
  it("schedules one post at the soonest free time, nothing alike beside it, within the week's mix", () => {
    const slots = weekSlots(monday);
    const now = addDays(monday, 0);
    const meme = { id: "m", kind: "meme" as const, theme: "" };
    // Monday 09:00 a chart, 14:00 a quote, Tuesday 09:00 a chart.
    const placed: Placed[] = [
      { id: "c", kind: "chart", theme: "Tech", at: slots[0]! },
      { id: "q", kind: "quote", theme: "Rates", at: slots[2]! },
      { id: "c2", kind: "chart", theme: "Energy", at: slots[3]! },
    ];
    expect(nextSlot(meme, placed, now)).toEqual(slots[1]);
    // Monday 11:30 sits before the other quote: Tuesday 11:30, after a chart.
    expect(nextSlot({ id: "x", kind: "quote", theme: "Rates" }, placed, now)).toEqual(slots[4]);
    // A chart has a chart beside it everywhere: the soonest time with one alike neighbour, never between two.
    expect(nextSlot({ id: "y", kind: "chart", theme: "Energy" }, placed, now)).toEqual(slots[1]);
    expect(nextSlot({ id: "y", kind: "chart", theme: "Energy" }, [...placed, { id: "c3", kind: "chart", theme: "Rates", at: slots[1]! }], now)).toEqual(slots[4]);
    // The week has its one meme already: next week.
    const full = [...placed, { id: "m0", kind: "meme" as const, theme: "", at: slots[10]! }];
    expect(nextSlot(meme, full, now)!.getTime()).toBeGreaterThanOrEqual(addDays(monday, 7).getTime());
    // Never in the past.
    expect(nextSlot(meme, [], addDays(monday, 2))! > addDays(monday, 2)).toBe(true);
  });

  it("runs on New York's clock, through its clock changes", () => {
    expect(weekSlots(monday)[0]!.toISOString()).toBe("2027-01-04T14:00:00.000Z");
    // Clocks go forward on Sunday 14 March 2027: 09:00 is an hour earlier in UTC from then on.
    const march = weekStart(new Date("2027-03-10T12:00:00Z"));
    expect(march.toISOString()).toBe("2027-03-08T05:00:00.000Z");
    expect(weekSlots(march).at(-3)!.toISOString()).toBe("2027-03-14T13:00:00.000Z");
    expect(addDays(march, 7).toISOString()).toBe("2027-03-15T04:00:00.000Z");
    expect(toInput(new Date("2027-07-01T03:30:00Z"))).toBe("2027-06-30T23:30");
    expect(fromInput("2027-06-30T23:30").toISOString()).toBe("2027-07-01T03:30:00.000Z");
  });

  it("has 22 times a week, as many as the mix", () => {
    expect(weekSlots(monday)).toHaveLength(22);
    expect(mix()).toHaveLength(22);
    expect(weekStart(newYork(2027, 1, 10, 23))).toEqual(monday);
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
    const now = newYork(2027, 1, 6, 12);
    const out: Placed = { id: "out", kind: "quote", theme: "", at: newYork(2027, 1, 4, 9) };
    const quotes = Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, kind: "quote" as const, theme: "" }));
    const r = shuffleWeek({ monday, now, movable: [], ready: quotes, fixed: [out] });
    expect(r.map((m) => m.id).sort()).toEqual(["q0", "q1"]);
    expect(r.every((m) => m.at > now)).toBe(true);
  });

  it("keeps every post of a week that holds more than its times", () => {
    const movable = Array.from({ length: 24 }, (_, i): Placed => ({ id: `p${i}`, kind: i % 2 ? "chart" : "quote", theme: "", at: newYork(2027, 1, 4 + (i % 7), 18, i) }));
    const r = shuffleWeek({ monday, now: before, movable, ready: [], fixed: [] });
    expect(new Set(r.map((m) => m.id)).size).toBe(24);
    expect(new Set(r.map((m) => m.at.getTime())).size).toBe(24);
  });
});
