import { describe, expect, it } from "vitest";
import { eventReactions, findMoves, moveOf, moveOfReaction, moveWindows, MOVE_Z, windowOf } from "./dimensions/market-reaction/moves";

/** `n` trading days from 2025-01-01, one a calendar day (weekends do not matter to the maths). */
function days(n: number): string[] {
  return Array.from({ length: n }, (_, i) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000).toISOString().slice(0, 10));
}

/** A deterministic wobble: small daily returns of +-1% around zero. */
const wobble = (i: number) => 0.01 * Math.sin(i * 1.7) * Math.cos(i * 0.37);

function series(dates: string[], ret: (i: number) => number): { date: string; close: number }[] {
  let close = 100;
  return dates.map((date, i) => {
    if (i > 0) close *= 1 + ret(i);
    return { date, close };
  });
}

describe("significant price moves: one definition, 5 trading days against the local index", () => {
  const dates = days(300);
  const JUMP = 280;

  it("finds a +15% day against a flat index as one move, the 5-day windows that hold it merged", () => {
    const bench = series(dates, () => 0);
    const stock = series(dates, (i) => (i === JUMP ? 0.15 : wobble(i)));
    const moves = findMoves("TEST", stock, bench, "Hang Seng");
    expect(moves).toHaveLength(1);
    // Every 5-day window holding the jump is significant: from the window starting 4 days before it to the one starting on it.
    expect(moves[0]).toMatchObject({ id: `TEST:${dates[JUMP - 4]}`, startDay: dates[JUMP - 4], lastStart: dates[JUMP], endDay: dates[JUMP + 4], days: 9, direction: "up", bench: "Hang Seng" });
    expect(moves[0].z).toBeGreaterThanOrEqual(MOVE_Z);
    expect(moves[0].abnormal).toBeGreaterThan(0.12);
  });

  it("finds nothing when the stock only follows its market", () => {
    const market = (i: number) => (i === JUMP ? -0.1 : wobble(i));
    expect(findMoves("TEST", series(dates, market), series(dates, market), "Hang Seng")).toHaveLength(0);
  });

  it("ties an event to the move its own 5-day window sits in, never one outside it", () => {
    const bench = series(dates, () => 0);
    const stock = series(dates, (i) => (i === JUMP ? -0.12 : wobble(i)));
    const windows = moveWindows(stock, bench);
    const moves = findMoves("TEST", stock, bench, "Hang Seng", windows);
    expect(moves).toHaveLength(1);
    expect(moves[0].direction).toBe("down");
    expect(moveOf(moves, windowOf(windows, dates[JUMP]))).toBe(moves[0].id);
    expect(moveOf(moves, windowOf(windows, dates[JUMP - 2]))).toBe(moves[0].id);
    expect(moveOf(moves, windowOf(windows, dates[JUMP + 1]))).toBeNull();
    expect(moveOf(moves, windowOf(windows, dates[200]))).toBeNull();
    // The event's own window: the close before its day to the 5th close.
    const w = windowOf(windows, dates[JUMP])!;
    expect(w.first).toBe(dates[JUMP]);
    expect(w.end).toBe(dates[JUMP + 4]);
    expect(Math.abs(w.z!)).toBeGreaterThanOrEqual(MOVE_Z);
  });
});

describe("an event's own reaction: the day of first, the week after only when that day was quiet (Thierry 2026-12-05)", () => {
  const dates = days(300);
  const bench = series(dates, () => 0);

  it("a significant day counts alone, whatever the week after did", () => {
    // +12% on the day of, then the stock gives it all back over the next four days for another reason.
    const stock = series(dates, (i) => (i === 280 ? 0.12 : i > 280 && i <= 284 ? -0.028 : wobble(i)));
    const [r] = eventReactions(stock, bench, [{ tradingDay: dates[280], company: true }]);
    expect(r).toMatchObject({ bar: dates[280], basis: "day", moved: "up", weekDays: 5, weekEnd: dates[284] });
    expect(r!.day.reaction).toBeCloseTo(0.12);
    expect(Math.abs(r!.week.z!)).toBeLessThan(MOVE_Z);
  });

  it("a quiet day then a rally in the week after is a late reaction", () => {
    const stock = series(dates, (i) => (i > 280 && i <= 284 ? 0.035 : wobble(i)));
    const [r] = eventReactions(stock, bench, [{ tradingDay: dates[280], company: true }]);
    expect(r).toMatchObject({ basis: "week", moved: "up", weekDays: 5 });
    expect(Math.abs(r!.day.z!)).toBeLessThan(MOVE_Z);
  });

  it("the week after stops before the next company event that itself moved the price; an industry news never cuts it", () => {
    const stock = series(dates, (i) => (i === 283 ? -0.15 : wobble(i)));
    const [first, warning, quiet] = eventReactions(stock, bench, [{ tradingDay: dates[280], company: true }, { tradingDay: dates[283], company: true }, { tradingDay: dates[282], company: true }]);
    // The fall of day 283 belongs to the event of day 283, not to the one three days before it.
    expect(first).toMatchObject({ weekDays: 3, weekEnd: dates[282], basis: null, moved: null });
    expect(warning).toMatchObject({ basis: "day", moved: "down" });
    expect(quiet).toMatchObject({ weekDays: 1, basis: null });
    // The same fall with only an industry news on its day: nothing cuts the week, it is the first event's late move.
    const [alone, industry] = eventReactions(stock, bench, [{ tradingDay: dates[280], company: true }, { tradingDay: dates[283], company: false }]);
    expect(alone).toMatchObject({ weekDays: 5, basis: "week", moved: "down" });
    expect(industry).toMatchObject({ basis: "day", moved: "down" });
    // The move each reaction sits in: the one of its direction that overlaps its bars.
    const moves = findMoves("TEST", stock, bench, "Hang Seng");
    expect(moveOfReaction(moves, warning)).toBe(moves[0].id);
    expect(moveOfReaction(moves, first)).toBeNull();
  });

  it("an event on a day the market was shut is measured on the next bar; one after the last close has no reaction yet", () => {
    const stock = series(dates.filter((_, i) => i !== 280), (i) => wobble(i));
    const [r, none] = eventReactions(stock, bench, [{ tradingDay: dates[280], company: true }, { tradingDay: "2030-01-01", company: true }]);
    expect(r!.bar).toBe(dates[281]);
    expect(none).toBeNull();
  });
});

