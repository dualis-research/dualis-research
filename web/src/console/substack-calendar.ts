import type { SubstackPostKind } from "@/db/schema/substack-posts";
import { dateFormat } from "./format";

/** The calendar of the « Substack posts » page: Thierry's weekly mix, the week's times and the shuffle. Pure, on New York's clock whatever computer it is opened on (Thierry 2026-12-23: « schedule for the nyc timezone »). */
export const ZONE = "America/New_York";

/** A post's picture; a Dualis redraw changes the address, so the year-long cache never shows the old one. */
export const pictureSrc = (p: { id: string; redrawnAt: Date | null }) => `/api/substack-posts/${p.id}${p.redrawnAt ? `?v=${new Date(p.redrawnAt).getTime()}` : ""}`;

/** His mix of 2026-12-23, 22 posts a week. */
export const KINDS: Record<SubstackPostKind, { label: string; plural: string; perWeek: number }> = {
  chart: { label: "Chart", plural: "Charts", perWeek: 11 },
  quote: { label: "Quote", plural: "Quotes", perWeek: 3 },
  article: { label: "Long article", plural: "Long articles", perWeek: 3 },
  restack: { label: "Restack", plural: "Restacks", perWeek: 2 },
  meme: { label: "Meme", plural: "Memes", perWeek: 1 },
  correlation: { label: "Unrelated correlation", plural: "Unrelated correlations", perWeek: 1 },
  book: { label: "Book", plural: "Books", perWeek: 1 },
};
export const KIND_LIST = Object.keys(KINDS) as SubstackPostKind[];

/** The groups of the chartbook this page replaces. */
export const THEMES = ["Tech", "Stock market", "Positioning", "Rates", "Real estate", "Economy", "Energy", "Companies"] as const;

/** Three posts a day at the chartbook's times, and the 22nd on Wednesday evening. */
const TIMES = [[9, 0], [11, 30], [14, 0]] as const;
const EXTRA = { day: 2, time: [17, 0] } as const;

const PARTS = { timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" } as const;
/** What New York's calendar and clock read at that instant. */
function clock(d: Date): { y: number; m: number; d: number; h: number; min: number } {
  const p = Object.fromEntries(dateFormat("en-US", PARTS).formatToParts(d).map((x) => [x.type, Number(x.value)]));
  return { y: p.year!, m: p.month!, d: p.day!, h: p.hour!, min: p.minute! };
}
/** The instant New York's clock reads this (a day past the month's end rolls over). */
export function newYork(y: number, m: number, d: number, h = 0, min = 0): Date {
  const wanted = Date.UTC(y, m - 1, d, h, min);
  let t = wanted;
  // Twice: the first guess may fall on the other side of a clock change.
  for (let i = 0; i < 2; i++) {
    const c = clock(new Date(t));
    t += wanted - Date.UTC(c.y, c.m - 1, c.d, c.h, c.min);
  }
  return new Date(t);
}

/** The same time of day, `n` days later. */
export function addDays(at: Date, n: number): Date {
  const c = clock(at);
  return newYork(c.y, c.m, c.d + n, c.h, c.min);
}
/** Monday 00:00 of the week `at` is in. */
export function weekStart(at: Date): Date {
  const c = clock(at);
  const weekday = new Date(Date.UTC(c.y, c.m - 1, c.d)).getUTCDay();
  return newYork(c.y, c.m, c.d - ((weekday + 6) % 7));
}
export function sameDay(a: Date, b: Date): boolean {
  const [x, y] = [clock(a), clock(b)];
  return x.y === y.y && x.m === y.m && x.d === y.d;
}

/** The posting times of one day of the week that starts at `monday` (0 = Monday). */
export function daySlots(monday: Date, day: number): Date[] {
  const c = clock(monday);
  return [...TIMES, ...(day === EXTRA.day ? [EXTRA.time] : [])].map(([h, m]) => newYork(c.y, c.m, c.d + day, h, m));
}
export const weekSlots = (monday: Date) => Array.from({ length: 7 }, (_, i) => daySlots(monday, i)).flat();

/** An instant as an `<input type="datetime-local">` value, and back, on New York's clock. */
export function toInput(at: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const c = clock(at);
  return `${c.y}-${two(c.m)}-${two(c.d)}T${two(c.h)}:${two(c.min)}`;
}
export function fromInput(value: string): Date {
  const [y, m, d, h, min] = value.split(/\D/).map(Number);
  return newYork(y!, m!, d!, h, min);
}

export type Placed = { id: string; kind: SubstackPostKind; theme: string; at: Date };
type Unplaced = Omit<Placed, "at">;

const byTime = (a: { at: Date }, b: { at: Date }) => a.at.getTime() - b.at.getTime();
const clash = (a: Unplaced, b: Unplaced) => a.kind === b.kind || (a.theme !== "" && a.theme === b.theme);

/** The posts that directly follow one of the same format or theme. */
export function backToBack(posts: Placed[]): Placed[] {
  const s = [...posts].sort(byTime);
  return s.filter((p, i) => i > 0 && clash(s[i - 1]!, p));
}

/** Lower = better: nothing alike back to back first, then no two of a kind on one day (charts aside), then each kind spread over the week. */
function cost(sorted: Placed[]): number {
  let c = 0;
  const last = new Map<string, number>();
  const count = new Map<string, number>();
  for (const p of sorted) count.set(p.kind, (count.get(p.kind) ?? 0) + 1);
  sorted.forEach((p, i) => {
    if (i > 0 && clash(sorted[i - 1]!, p)) c += 1000;
    const before = last.get(p.kind);
    if (before !== undefined) {
      if (p.kind !== "chart" && sameDay(sorted[before]!.at, p.at)) c += 50;
      c += Math.max(0, sorted.length / (count.get(p.kind)! + 1) - (i - before));
    }
    last.set(p.kind, i);
  });
  return c;
}

/**
 * The first free time for one post (Antoine 2026-12-24, « Schedule » on Notes): the soonest time to come, in a week whose
 * mix still lacks its format, with nothing alike just before or after it. None that clean in `weeks` weeks = the
 * soonest with one alike neighbour, not two; none at all = null.
 */
export function nextSlot(post: Unplaced, placed: Placed[], now: Date, weeks = 8): Date | null {
  const s = [...placed].sort(byTime);
  const taken = new Set(s.map((p) => p.at.getTime()));
  let best: { at: Date; clashes: number } | null = null;
  for (let w = 0, monday = weekStart(now); w < weeks; w++, monday = addDays(monday, 7)) {
    const end = addDays(monday, 7);
    if (s.filter((p) => p.kind === post.kind && p.at >= monday && p.at < end).length >= KINDS[post.kind].perWeek) continue;
    for (const at of weekSlots(monday)) {
      if (at <= now || taken.has(at.getTime())) continue;
      const prev = s.findLast((p) => p.at < at);
      const next = s.find((p) => p.at > at);
      const clashes = Number(Boolean(prev && clash(prev, post))) + Number(Boolean(next && clash(next, post)));
      if (clashes === 0) return at;
      if (!best || clashes < best.clashes) best = { at, clashes };
    }
  }
  return best?.at ?? null;
}

/**
 * A new order for one week. `movable` = its posts still to come, `ready` = approved ones with no place yet (oldest
 * first): they fill what the mix lacks. `fixed` = what stays where it is: posts already out, and the neighbours on each side of the week.
 */
export function shuffleWeek(o: { monday: Date; now: Date; movable: Placed[]; ready: Unplaced[]; fixed: Placed[]; random?: () => number }): { id: string; at: Date }[] {
  const random = o.random ?? Math.random;
  const end = addDays(o.monday, 7);
  const taken = new Set(o.fixed.map((p) => p.at.getTime()));
  const free = weekSlots(o.monday).filter((s) => s > o.now && !taken.has(s.getTime()));

  const chosen: Unplaced[] = [...o.movable];
  const inWeek = [...o.movable, ...o.fixed.filter((p) => p.at >= o.monday && p.at < end)];
  const count = new Map<SubstackPostKind, number>();
  for (const p of inWeek) count.set(p.kind, (count.get(p.kind) ?? 0) + 1);
  for (const p of o.ready) {
    const n = count.get(p.kind) ?? 0;
    if (chosen.length >= free.length || n >= KINDS[p.kind].perWeek) continue;
    chosen.push(p);
    count.set(p.kind, n + 1);
  }
  if (!chosen.length) return [];

  // Fewer posts than times: the times used are spread too. More posts (placed by hand): their own times are used again.
  const n = chosen.length;
  const extra = o.movable.map((p) => p.at).filter((t) => !free.some((s) => s.getTime() === t.getTime()));
  const times = n <= free.length ? Array.from({ length: n }, (_, i) => free[Math.floor(((i + 0.5) * free.length) / n)]!) : [...free, ...extra].slice(0, n);

  let best: Placed[] = [];
  let bestCost = Infinity;
  for (let round = 0; round < 20 && bestCost > 0; round++) {
    const order = [...chosen];
    for (let i = n - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j]!, order[i]!];
    }
    const place = () => order.map((p, i) => ({ id: p.id, kind: p.kind, theme: p.theme, at: times[i]! }));
    const score = () => cost([...place(), ...o.fixed].sort(byTime));
    let now = score();
    for (let better = true; better; ) {
      better = false;
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) {
          [order[i], order[j]] = [order[j]!, order[i]!];
          const next = score();
          if (next < now) [now, better] = [next, true];
          else [order[i], order[j]] = [order[j]!, order[i]!];
        }
    }
    if (now < bestCost) [best, bestCost] = [place(), now];
  }
  return best.map((p) => ({ id: p.id, at: p.at }));
}
