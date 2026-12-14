import { isoDate } from "@/collectors/markets";
import { CONSOLE_URL } from "@/console-url";
import { GOAL, planned, progress } from "./goal";

/** Pure growth figures, read by the Growth page. */

type OutreachLike = { status: string; statusAt: Date | null; recommendsUsSince: Date | null } | null;

/** The Astana day (UTC+5) of an instant: Thierry's and Kevin's calendar. */
export const astanaDay = (d: Date) => isoDate(new Date(d.getTime() + 5 * 3_600_000));

const nextDay = (d: string) => isoDate(new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000));

/** Day by day since the goal started (Astana days), newest first: contacts (status set that day), recommendations first seen, subscribers. */
export function dailyOutreach(live: { outreach: OutreachLike }[], audience: { date: string; subscribers: number }[], today: string) {
  const out: { date: string; contacted: number; recommended: number; subscribers: number | null }[] = [];
  for (let d: string = GOAL.startDate; d <= today && d <= GOAL.endDate; d = nextDay(d)) {
    out.push({
      date: d,
      contacted: live.filter((r) => r.outreach && r.outreach.status !== "draft" && r.outreach.status !== "dropped" && r.outreach.statusAt && astanaDay(r.outreach.statusAt) === d).length,
      recommended: live.filter((r) => r.outreach?.recommendsUsSince && astanaDay(r.outreach.recommendsUsSince) === d).length,
      subscribers: audience.find((a) => a.date === d)?.subscribers ?? null,
    });
  }
  return out.reverse();
}

const fmt = (n: number) => new Intl.NumberFormat("en-US").format(n);
export const dayLabel = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

export type GrowthBrief = {
  /** Astana day the brief is for. */
  date: string;
  current: number;
  gained: number;
  remaining: number;
  perDayNeeded: number;
  daysLeft: number;
  vsPlan: number;
  /** Day the count was read (the latest count may be from yesterday). */
  countedOn: string | null;
  yesterday: { contacted: number; recommended: number };
  /** Subscribers per day, oldest first, for the chart. */
  actual: { date: string; value: number }[];
  /** The straight line from the start to the goal. */
  plan: { date: string; value: number }[];
};

/** Everything the morning brief shows, from the same gold rows the Growth page reads. */
export function growthBrief(audience: { date: string; subscribers: number }[], live: { outreach: OutreachLike }[], today: string): GrowthBrief {
  const latest = audience.at(-1) ?? null;
  const p = progress(latest, today);
  const yesterdayIso = isoDate(new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000));
  const y = dailyOutreach(live, audience, today).find((d) => d.date === yesterdayIso);
  return {
    date: today,
    current: p.current,
    gained: p.gained,
    remaining: p.remaining,
    perDayNeeded: p.perDayNeeded,
    daysLeft: p.daysLeft,
    vsPlan: p.vsPlan,
    countedOn: latest?.date ?? null,
    yesterday: { contacted: y?.contacted ?? 0, recommended: y?.recommended ?? 0 },
    actual: audience.filter((a) => a.date >= GOAL.startDate).map((a) => ({ date: a.date, value: a.subscribers })),
    plan: [GOAL.startDate, GOAL.endDate].map((date) => ({ date, value: planned(date) })),
  };
}
