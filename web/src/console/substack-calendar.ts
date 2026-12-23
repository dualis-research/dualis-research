import type { SubstackPostKind } from "@/db/schema/substack-posts";

/** The calendar of the « Substack posts » page: Thierry's weekly mix, the week's times and the shuffle. Pure, in the reader's own time zone. */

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

export const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
/** Monday 00:00 of the week `d` is in. */
export const weekStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
export const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** The posting times of one day of the week that starts at `monday` (0 = Monday). */
export function daySlots(monday: Date, day: number): Date[] {
  const d = addDays(monday, day);
  return [...TIMES, ...(day === EXTRA.day ? [EXTRA.time] : [])].map(([h, m]) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m));
}
export const weekSlots = (monday: Date) => Array.from({ length: 7 }, (_, i) => daySlots(monday, i)).flat();

/** A Date as an `<input type="datetime-local">` value, in local time. */
export function localInput(d: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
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
