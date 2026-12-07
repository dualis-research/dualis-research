import { eq } from "drizzle-orm";
import { valuations } from "@/db/schema/financials";
import { peers } from "@/db/schema/valuation";
import type { Db } from "@/db/types";
import type { StoredSeries } from "./series";

/**
 * How the market prices the company's EARNINGS against comparable listed companies (Thierry 2026-12-05: the narrative
 * is argued on « the P/E ratio… versus comparable companies », never on our fair value, which he does not trust; and
 * an EV multiple « doesn't really work for a company that has a ton of cash »). Code computes every multiple from
 * stored figures, each with its formula; whether the company is cheap or dear, and why, is the model's call.
 */
export type Multiples = { text: string; bucket: string };

const x = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "n/a" : `${v.toFixed(1)}x`);
const big = (v: number) => (Math.abs(v) >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : v.toFixed(0));
const pct = (v: number | null | undefined) => (v === null || v === undefined ? "n/a" : `${(v * 100).toFixed(0)}%`);
export const median = (xs: number[]): number | null => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length === 0 ? null : s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const latest = (s: StoredSeries | undefined): { period: string; value: number } | null => {
  if (!s) return null;
  const [period] = [...s.points.keys()].sort().slice(-1);
  return period ? { period, value: s.points.get(period)! } : null;
};
/** 15% buckets, as the quote enters the analysis hash: a daily tick never re-asks, a real re-rating does. */
const bucket = (v: number | null) => (v !== null && v > 0 ? String(Math.round(Math.log(v) / Math.log(1.15))) : "none");

/**
 * The earnings of the last 12 months: the last fiscal year, or (a newer interim period stored) the periods since it
 * plus the fiscal year minus the same periods a year earlier. Null when no net income is stored.
 */
export function trailingEarnings(catalog: Map<string, StoredSeries>, line = "net-income"): { value: number; basis: string } | null {
  const year = latest(catalog.get(`line:${line}`) ?? catalog.get(`metric:${line}`));
  if (!year) return null;
  for (const [prefix, months, n] of [["q", 3, 4], ["h", 6, 2]] as const) {
    const s = catalog.get(`${prefix}line:${line}`) ?? catalog.get(`${prefix}metric:${line}`);
    const ends = s ? [...s.points.keys()].sort() : [];
    const last = ends.at(-1);
    if (!s || !last || last <= year.period) continue;
    const window = ends.slice(-n);
    // n consecutive periods ending at the latest one: their sum is the last 12 months.
    const expected = Array.from({ length: n }, (_, i) => addMonths(last, -months * (n - 1 - i)));
    if (window.length === n && window.every((p, i) => p === expected[i])) return { value: window.reduce((a, p) => a + s.points.get(p)!, 0), basis: `the ${n} ${months === 3 ? "quarters" : "half years"} to ${last}` };
  }
  return { value: year.value, basis: `fiscal year to ${year.period}` };
}
function addMonths(ym: string, d: number): string {
  const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + d;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

export async function multiplesOf(db: Db, symbol: string, catalog: Map<string, StoredSeries>): Promise<Multiples> {
  const [[v], rows] = await Promise.all([db.select().from(valuations).where(eq(valuations.symbol, symbol)), db.select().from(peers).where(eq(peers.symbol, symbol))]);
  const cap = v?.marketCap ?? null;
  const earned = trailingEarnings(catalog);
  const normal = trailingEarnings(catalog, "normalized-net-income");
  const pe = cap && earned && earned.value > 0 ? cap / earned.value : null;
  const peNormal = cap && normal && normal.value > 0 ? cap / normal.value : null;
  const netCash = v?.netDebt !== null && v?.netDebt !== undefined ? -v.netDebt : null;
  const peExCash = cap && netCash !== null && netCash > 0 && earned && earned.value > 0 && cap - netCash > 0 ? (cap - netCash) / earned.value : null;
  const own = [...(catalog.get("metric:pe")?.points ?? [])].sort((a, b) => a[0].localeCompare(b[0])).slice(-5);
  const peerPe = median(rows.map((p) => p.pe).filter((n): n is number => n !== null && n > 0));
  const peerFwd = median(rows.map((p) => p.peForward).filter((n): n is number => n !== null && n > 0));
  const lines = [
    "Earnings multiple against comparable listed companies (P/E = market cap / net income; computed from stored figures):",
    cap && earned
      ? `- The company: market cap ${big(cap)} ${v?.currency ?? ""}; net income ${big(earned.value)} (${earned.basis}); P/E ${earned.value > 0 ? x(pe) : "not meaningful (a loss)"}.${normal && normal.value !== earned.value ? ` On normalized net income (one-off items removed) ${big(normal.value)} (${normal.basis}): P/E ${normal.value > 0 ? x(peNormal) : "not meaningful (a loss)"}.` : ""}`
      : "- The company: no P/E (no market cap in the statements' currency, or no net income stored).",
    cap && netCash !== null
      ? netCash > 0
        ? `- Cash: net cash ${big(netCash)} = ${pct(netCash / cap)} of the market cap${peExCash !== null ? `; P/E on the market cap less net cash ${x(peExCash)}` : ""}. With that much cash an enterprise-value multiple (EV/EBITDA) says little: read the earnings multiple.`
        : `- Debt: net debt ${big(-netCash)} = ${pct(-netCash / cap)} of the market cap.`
      : null,
    own.length ? `- Its own P/E at each fiscal year end: ${own.map(([p, n]) => `${p} ${x(n)}`).join("; ")}.` : null,
    rows.length
      ? `- Comparable companies (${rows.length}): median P/E ${x(peerPe)}, median forward P/E ${x(peerFwd)}. ${rows.map((p) => `${p.name ?? p.peerSymbol} (${p.peerSymbol}): P/E ${x(p.pe)}, forward ${x(p.peForward)}, market cap ${p.marketCap ? big(p.marketCap) : "n/a"} ${p.currency ?? ""}, revenue growth ${pct(p.revenueGrowth)}, EBITDA margin ${pct(p.ebitdaMargin)}`).join("; ")}.`
      : "- Comparable companies: none stored.",
    pe !== null && peerPe !== null ? `- The company's P/E is ${pct(pe / peerPe - 1).replace(/^(?!-)/, "+")} against the comparable companies' median.` : null,
  ];
  return { text: lines.filter((l) => l !== null).join("\n"), bucket: `pe:${bucket(pe)} peers:${bucket(peerPe)}` };
}
