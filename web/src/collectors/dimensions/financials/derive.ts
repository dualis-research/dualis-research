import type { GoldFinancialLine, GoldFinancialMetric, GoldValuation } from "@/db/schema/financials";

/**
 * Derived metrics, computed deterministically from gold financial lines (no LLM, no estimate):
 * a metric exists only when every input line was published for that period.
 */
type Line = Pick<GoldFinancialLine, "periodType" | "periodEnd" | "line" | "value" | "currency" | "sources">;
type Metric = Omit<GoldFinancialMetric, "rebuiltAt">;
type Valuation = Omit<GoldValuation, "rebuiltAt">;

const MINOR_UNITS: Record<string, [string, number]> = { GBp: ["GBP", 0.01], GBX: ["GBP", 0.01], ZAc: ["ZAR", 0.01], ILA: ["ILS", 0.01] };
/** A quote in pence -> pounds. */
export function majorUnit(price: number, currency: string | null): { price: number; currency: string | null } {
  const m = currency ? MINOR_UNITS[currency] : undefined;
  return m ? { price: price * m[1], currency: m[0] } : { price, currency };
}

const minusYears = (ym: string, n: number) => `${Number(ym.slice(0, 4)) - n}${ym.slice(4)}`;
/** "2025-12" minus 3 months = "2025-09". */
export const minusMonths = (ym: string, n: number) => {
  const t = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 - n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};
const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** The reporting currency: the one most income lines carry. */
export function reportingCurrency(lines: Line[]): string | null {
  const counts = new Map<string, number>();
  for (const l of lines) if (l.currency && l.line !== "share-price") counts.set(l.currency, (counts.get(l.currency) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/**
 * The enterprise value bridge (Wall Street Prep "What is Enterprise Value?", Corporate Finance Institute "Enterprise
 * Value"): EV = equity value + total debt + preferred stock + minority interest - cash - short-term investments -
 * equity-method investments. Read from ONE balance sheet date; debt and cash are required, a line the filings do not
 * report there counts zero and says so. Leases follow the source's own debt line (borrowings and bonds in the filings).
 * Equity value from an EV = the same bridge in reverse.
 */
export const BRIDGE_LINES = [
  { line: "total-debt", sign: 1, required: true },
  { line: "preferred-stock", sign: 1, required: false },
  { line: "minority-interest", sign: 1, required: false },
  { line: "cash", sign: -1, required: true },
  { line: "short-term-investments", sign: -1, required: false },
  { line: "equity-investments", sign: -1, required: false },
] as const;
export type BridgeLine = (typeof BRIDGE_LINES)[number]["line"];
export const BRIDGE_FORMULA = "total debt + preferred stock + minority interest - cash - short-term investments - equity-method investments";

export type BridgePart = { line: BridgeLine; sign: 1 | -1; value: number; reported: boolean; source: Line | null };

/** The bridge at one balance sheet date (same period type first, then the other one at that date); null without debt and cash. */
export function bridgeAt(lines: Line[], periodType: string, periodEnd: string): { total: number; parts: BridgePart[] } | null {
  const find = (line: string) =>
    lines.find((l) => l.line === line && l.periodEnd === periodEnd && l.periodType === periodType) ?? lines.find((l) => l.line === line && l.periodEnd === periodEnd && l.periodType !== "month");
  const parts: BridgePart[] = [];
  for (const b of BRIDGE_LINES) {
    const l = find(b.line);
    if (!l && b.required) return null;
    parts.push({ line: b.line, sign: b.sign, value: l?.value ?? 0, reported: !!l, source: l ?? null });
  }
  return { total: parts.reduce((s, p) => s + p.sign * p.value, 0), parts };
}

type GoldLine = Omit<GoldFinancialLine, "rebuiltAt" | "derivation"> & { derivation?: GoldFinancialLine["derivation"] };

/** A flow over a period, so two periods add up: income and cash flow lines, segment revenue, order intake. Never a balance, a per-share figure or a share count. */
function isFlow(l: Pick<GoldLine, "line" | "statement">): boolean {
  if (/^(eps-|shares-)/.test(l.line)) return false;
  return l.statement === "income" || l.statement === "cashflow" || l.statement === "segment" || l.line === "order-intake";
}

/**
 * The second half of a fiscal year a company reports every six months (Hong Kong, HALF-YEAR-KPI-1123): the annual
 * report prints the fiscal year and the interim report the first half, never the second one. Second half = fiscal
 * year - first half, for every flow line both print in one currency, only when no document printed that half itself.
 * Each input keeps its own citation in `derivation`. Thierry 2026-11-11: skipping a half read revenue as « stalled ».
 */
export function secondHalves(lines: GoldLine[]): GoldLine[] {
  const at = new Map(lines.map((l) => [`${l.periodType}|${l.periodEnd}|${l.line}`, l]));
  const out: GoldLine[] = [];
  for (const fy of lines) {
    if (fy.periodType !== "year" || !isFlow(fy) || at.has(`half|${fy.periodEnd}|${fy.line}`)) continue;
    const h1 = at.get(`half|${minusMonths(fy.periodEnd, 6)}|${fy.line}`);
    if (!h1 || h1.currency !== fy.currency) continue;
    const input = (l: GoldLine) => ({ periodType: l.periodType, periodEnd: l.periodEnd, line: l.line, value: l.value, sources: l.sources, citation: l.citation ?? null });
    out.push({
      symbol: fy.symbol,
      periodType: "half",
      periodEnd: fy.periodEnd,
      line: fy.line,
      statement: fy.statement,
      value: fy.value - h1.value,
      currency: fy.currency,
      label: `Second half: fiscal year ${fy.periodEnd} minus the six months to ${h1.periodEnd}`,
      consolidated: fy.consolidated,
      sources: [...new Set([...fy.sources, ...h1.sources])].sort(),
      alternatives: [],
      citation: null,
      derivation: { formula: `fiscal year to ${fy.periodEnd} - first half to ${h1.periodEnd}`, inputs: [input(fy), input(h1)] },
    });
  }
  return out;
}

/** The periods whose flows add up to the 12 months to a period end: the fiscal year, the last 2 halves or the last 4 quarters. */
const LTM_STEPS = { year: [0], half: [0, 6], quarter: [0, 3, 6, 9] } as const;
const LTM_WORDS = { year: "fiscal year", half: "last 2 reported half years", quarter: "last 4 reported quarters" } as const;
const SAME_PERIOD = { year: "prior fiscal year", half: "same half prior year", quarter: "same quarter prior year" } as const;
/** Sources that look for one-off items when they read a period: only their periods can say « none reported ». */
export const ONE_OFF_SOURCES = ["pdf-extract", "sec"] as const;

export function deriveMetrics(symbol: string, lines: Line[]): Metric[] {
  const currency = reportingCurrency(lines);
  const at = new Map(lines.map((l) => [`${l.periodType}|${l.periodEnd}|${l.line}`, l]));
  const get = (pt: string, pe: string, line: string) => at.get(`${pt}|${pe}|${line}`);
  // Metrics per fiscal year, half year (companies that report every six months) and quarter.
  const periods = [...new Set(lines.filter((l) => l.periodType === "year" || l.periodType === "half" || l.periodType === "quarter").map((l) => `${l.periodType}|${l.periodEnd}`))].map((k) => k.split("|") as ["year" | "half" | "quarter", string]);
  const out: Metric[] = [];
  const metrics = new Map<string, number>();

  for (const [pt, pe] of periods) {
    const add = (metric: string, unit: Metric["unit"], formula: string, inputs: (Line | undefined)[], compute: (v: number[]) => number | null) => {
      if (inputs.some((x) => !x)) return;
      const ls = inputs as Line[];
      const value = compute(ls.map((l) => l.value));
      if (value === null || !Number.isFinite(value)) return;
      metrics.set(`${pt}|${pe}|${metric}`, value);
      out.push({
        symbol,
        periodType: pt,
        periodEnd: pe,
        metric,
        value,
        unit,
        currency: unit === "currency" || unit === "per-share" ? currency : null,
        formula,
        inputs: ls.map((l) => ({ line: l.line, periodEnd: l.periodEnd, value: l.value })),
        sources: [...new Set(ls.flatMap((l) => l.sources))].sort(),
      });
    };
    const g = (line: string) => get(pt, pe, line);
    const prior = (line: string) => get(pt, minusYears(pe, 1), line);
    // Revenue a source left out (Yahoo serves DRX.TO's annual gross profit and cost of revenue, not its annual revenue):
    // derived from what the company reported, a metric with its formula and inputs, never a reported line.
    if (!g("revenue")) {
      add("revenue", "currency", "gross profit + cost of revenue", [g("gross-profit"), g("cost-of-revenue")], ([gp, cor]) => gp + cor);
      const quarters = [0, 3, 6, 9].map((n) => get("quarter", minusMonths(pe, n), "revenue"));
      if (pt === "year" && !metrics.has(`${pt}|${pe}|revenue`)) add("revenue", "currency", "sum of the 4 reported quarters of the fiscal year", quarters, (v) => v.reduce((a, b) => a + b, 0));
    }
    add("ebitda", "currency", "operating income + depreciation and amortization", [g("operating-income"), g("depreciation-amortization")], ([oi, da]) => oi + da);
    add("fcf", "currency", "cash from operations - capital expenditure", [g("cfo"), g("capex")], ([cfo, capex]) => cfo - capex);
    add("net-debt", "currency", "total debt - cash and equivalents", [g("total-debt"), g("cash")], ([d, c]) => d - c);
    const margin = (metric: string, line: string) => add(metric, "ratio", `${line} / revenue`, [g(line), g("revenue")], ([x, r]) => (r > 0 ? x / r : null));
    margin("gross-margin", "gross-profit");
    margin("operating-margin", "operating-income");
    // A statement with no operating profit line (Hong Kong IFRS layouts go from expenses straight to « profit before
    // taxation »): operating margin = (pretax income + finance costs) / revenue, the formula says so, never an estimate.
    if (!g("operating-income"))
      add("operating-margin", "ratio", "(pretax income + interest expense) / revenue, no operating income line printed", [g("pretax-income"), g("interest-expense"), g("revenue")], ([p, i, r]) => (r > 0 ? (p + Math.abs(i)) / r : null));
    margin("net-margin", "net-income");
    add("revenue-growth", "ratio", `revenue / ${SAME_PERIOD[pt]} revenue - 1`, [g("revenue"), prior("revenue")], ([r, p]) => (p > 0 ? r / p - 1 : null));
    // The order book against revenue (Thierry 2026-11-12: « over a hundred percent… ideally 200% » of sales): a balance
    // at the period end over the revenue of the 12 months to it; order intake over the same period's revenue.
    const ltmRevenue = LTM_STEPS[pt].map((n) => get(pt, minusMonths(pe, n), "revenue"));
    const ltmWords = pt === "year" ? "fiscal year revenue" : `revenue of the ${LTM_WORDS[pt]}`;
    for (const line of ["backlog", "remaining-performance-obligations"] as const) {
      add(`${line}-to-revenue`, "multiple", `${line.replace(/-/g, " ")} / ${ltmWords}`, [g(line), ...ltmRevenue], ([b, ...r]) => {
        const rev = r.reduce((a, x) => a + x, 0);
        return rev > 0 ? b / rev : null;
      });
      add(`${line}-growth`, "ratio", `${line.replace(/-/g, " ")} / the same date a year earlier - 1`, [g(line), prior(line)], ([b, p]) => (p > 0 ? b / p - 1 : null));
    }
    add("book-to-bill", "multiple", "order intake / revenue of the same period", [g("order-intake"), g("revenue")], ([o, r]) => (r > 0 ? o / r : null));
    add("operating-income-growth", "ratio", `operating income / ${SAME_PERIOD[pt]} - 1`, [g("operating-income"), prior("operating-income")], ([r, p]) => (p > 0 ? r / p - 1 : null));
    // Normalized net income (Thierry 2026-11-26: a write-off last year makes this year's +40% look like +100%): the
    // company's own adjusted profit when it prints one; else net income without the one-off items it presents, taken at
    // their pre-tax amount; else net income itself, only when a source that looks for one-offs read the period.
    const oneOffs = lines.filter((l) => l.periodType === pt && l.periodEnd === pe && l.line.startsWith("one-off:"));
    const ni = g("net-income");
    if (g("adjusted-net-income")) add("normalized-net-income", "currency", "adjusted net income as the company prints it", [g("adjusted-net-income")], ([a]) => a);
    else if (oneOffs.length > 0)
      add("normalized-net-income", "currency", `net income - one-off items at their pre-tax amount (${oneOffs.map((o) => o.line.slice("one-off:".length)).join(", ")})`, [ni, ...oneOffs], ([n, ...o]) => n - o.reduce((a, x) => a + x, 0));
    else if (ni && ni.sources.some((s) => (ONE_OFF_SOURCES as readonly string[]).includes(s))) add("normalized-net-income", "currency", "net income, no one-off item reported for the period", [ni], ([n]) => n);
  }
  // Second pass: metrics on metrics (EBITDA margin, FCF margin) and market values at each period end.
  for (const [pt, pe] of periods) {
    const m = (metric: string) => metrics.get(`${pt}|${pe}|${metric}`);
    const rev = get(pt, pe, "revenue");
    const ebitda = m("ebitda");
    const fcf = m("fcf");
    const base = (metric: string, value: number, unit: Metric["unit"], formula: string, inputs: Line[]) =>
      out.push({ symbol, periodType: pt, periodEnd: pe, metric, value, unit, currency: unit === "currency" || unit === "per-share" ? currency : null, formula, inputs: inputs.map((l) => ({ line: l.line, periodEnd: l.periodEnd, value: l.value })), sources: [...new Set(inputs.flatMap((l) => l.sources))].sort() });
    const ebitdaInputs = [get(pt, pe, "operating-income")!, get(pt, pe, "depreciation-amortization")!];
    if (ebitda !== undefined && rev && rev.value > 0) base("ebitda-margin", ebitda / rev.value, "ratio", "EBITDA / revenue", [...ebitdaInputs, rev]);
    if (fcf !== undefined && rev && rev.value > 0) base("fcf-margin", fcf / rev.value, "ratio", "free cash flow / revenue", [get(pt, pe, "cfo")!, get(pt, pe, "capex")!, rev]);
    const norm = m("normalized-net-income");
    const normPrior = metrics.get(`${pt}|${minusYears(pe, 1)}|normalized-net-income`);
    const normInputs = [get(pt, pe, "net-income"), get(pt, minusYears(pe, 1), "net-income")].filter((l): l is Line => !!l);
    if (norm !== undefined && normPrior !== undefined && normPrior > 0) base("normalized-net-income-growth", norm / normPrior - 1, "ratio", `normalized net income / ${SAME_PERIOD[pt]} - 1`, normInputs);

    // Leverage read against earnings, the way a credit analyst reads it (Thierry 2026-11-17: debt / EBITDA, never debt
    // next to market cap): the debt at the period end over the EBITDA of the 12 months to it (the fiscal year, or the
    // last 4 reported quarters); interest cover = operating income / interest expense over the same 12 months.
    // No ratio when EBITDA (or operating income) is zero or negative: the multiple means nothing there.
    const ltmQuarters = LTM_STEPS[pt].map((n) => minusMonths(pe, n));
    const ltmWords = LTM_WORDS[pt];
    const ltmLines = (line: string) => ltmQuarters.map((p) => get(pt, p, line));
    const ltmEbitda = ltmQuarters.map((p) => metrics.get(`${pt}|${p}|ebitda`));
    if (ltmEbitda.every((v) => v !== undefined)) {
      const e = (ltmEbitda as number[]).reduce((a, b) => a + b, 0);
      const eInputs = [...ltmLines("operating-income"), ...ltmLines("depreciation-amortization")] as Line[];
      const debt = get(pt, pe, "total-debt");
      const cash = get(pt, pe, "cash");
      if (e > 0 && debt) {
        base("total-debt-to-ebitda", debt.value / e, "multiple", `total debt / EBITDA of the ${ltmWords} (EBITDA = operating income + depreciation and amortization)`, [debt, ...eInputs]);
        if (cash) base("net-debt-to-ebitda", (debt.value - cash.value) / e, "multiple", `(total debt - cash and equivalents) / EBITDA of the ${ltmWords}; below zero = more cash than debt`, [debt, cash, ...eInputs]);
      }
    }
    const oi = ltmLines("operating-income");
    const interest = ltmLines("interest-expense");
    if (oi.every(Boolean) && interest.every(Boolean)) {
      const o = (oi as Line[]).reduce((a, l) => a + l.value, 0);
      // Outflows are stored positive; a source that signs interest negative is read the same.
      const i = (interest as Line[]).reduce((a, l) => a + Math.abs(l.value), 0);
      if (o > 0 && i > 0) base("interest-cover", o / i, "multiple", `operating income / interest expense, ${ltmWords}`, [...(oi as Line[]), ...(interest as Line[])]);
    }

    const priceLine = get("month", pe, "share-price");
    const shares = get(pt, pe, "shares-outstanding") ?? get(pt, pe, "shares-diluted-avg");
    if (!priceLine || !shares) continue;
    const { price, currency: pc } = majorUnit(priceLine.value, priceLine.currency);
    if (!currency || pc !== currency) continue;
    const marketCap = price * shares.value;
    base("market-cap", marketCap, "currency", `month-end close x ${shares.line}`, [priceLine, shares]);
    // P/E = market cap / net income, never price / EPS: a report prints EPS in cents (Water Oasis:
    // « 11.9 HK cents » against a HK$0.92 close read as a 0.08x P/E).
    const earned = get(pt, pe, "net-income");
    if (pt === "year" && earned && earned.value > 0) base("pe", marketCap / earned.value, "multiple", "market cap at fiscal year-end close / fiscal year net income", [priceLine, shares, earned]);
    const bridge = bridgeAt(lines, pt, pe);
    if (!bridge) continue;
    const ev = marketCap + bridge.total;
    const ndInputs = bridge.parts.flatMap((p) => (p.source ? [p.source] : []));
    base("ev", ev, "currency", `market cap + ${BRIDGE_FORMULA}`, [priceLine, shares, ...ndInputs]);
    if (pt === "year" && ebitda !== undefined && ebitda > 0) base("ev-ebitda", ev / ebitda, "multiple", "EV at fiscal year-end close / fiscal year EBITDA", [priceLine, shares, ...ndInputs, ...ebitdaInputs]);
  }
  return out;
}

type Quote = { date: string; close: number; currency: string | null } | null;

/** Today's EV/EBITDA and the 5-year range a fair value multiple is read against. */
export function deriveValuation(symbol: string, lines: Line[], metrics: Metric[], quote: Quote): Valuation {
  const currency = reportingCurrency(lines);
  const years = [...new Set(lines.filter((l) => l.periodType === "year" && l.line === "revenue").map((l) => l.periodEnd))].sort();
  const lastFiscalYear = years.at(-1) ?? null;
  const evEbitda = metrics.filter((m) => m.periodType === "year" && m.metric === "ev-ebitda").sort((a, b) => a.periodEnd.localeCompare(b.periodEnd)).slice(-5);
  const values = evEbitda.map((m) => m.value);
  const inputs: Valuation["inputs"] = {};

  const latest = (line: string) =>
    lines.filter((l) => l.line === line && l.periodType !== "month").sort((a, b) => b.periodEnd.localeCompare(a.periodEnd) || (a.periodType === "quarter" ? -1 : 1))[0];
  const shares = latest("shares-outstanding");
  // Net debt from ONE balance sheet: the latest period carrying both debt and cash.
  const debtPeriods = lines.filter((l) => l.line === "total-debt" && l.periodType !== "month").sort((a, b) => b.periodEnd.localeCompare(a.periodEnd));
  let netDebt: number | null = null;
  let bridgeTotal: number | null = null;
  for (const d of debtPeriods) {
    const cash = lines.find((l) => l.line === "cash" && l.periodType === d.periodType && l.periodEnd === d.periodEnd);
    if (!cash) continue;
    netDebt = d.value - cash.value;
    const bridge = bridgeAt(lines, d.periodType, d.periodEnd)!;
    bridgeTotal = bridge.total;
    // Every bridge line, read on that same balance sheet: one the filings do not report there is zero, said so.
    for (const p of bridge.parts) {
      const at = p.source ?? d;
      inputs[p.line] = p.reported ? { value: p.value, period: `${at.periodType} ${at.periodEnd}`, sources: at.sources } : { value: 0, period: `${d.periodType} ${d.periodEnd}`, sources: [], reported: false };
    }
    break;
  }
  // EBITDA: the last 4 reported quarters when they run past the last fiscal year, else the last fiscal year.
  const q = metrics.filter((m) => m.periodType === "quarter" && m.metric === "ebitda").sort((a, b) => b.periodEnd.localeCompare(a.periodEnd)).slice(0, 4);
  const fy = metrics.find((m) => m.periodType === "year" && m.metric === "ebitda" && m.periodEnd === lastFiscalYear);
  let ebitda: number | null = null;
  let ebitdaBasis: string | null = null;
  const consecutive = q.length === 4 && q.every((m, i) => i === 0 || monthsBetween(m.periodEnd, q[i - 1].periodEnd) === 3);
  if (consecutive && (!lastFiscalYear || q[0].periodEnd > lastFiscalYear)) {
    ebitda = q.reduce((s, m) => s + m.value, 0);
    ebitdaBasis = `last 4 quarters to ${q[0].periodEnd}`;
    inputs.ebitda = { value: ebitda, period: ebitdaBasis, sources: [...new Set(q.flatMap((m) => m.sources))].sort() };
  } else if (fy) {
    ebitda = fy.value;
    ebitdaBasis = `fiscal year ${fy.periodEnd}`;
    inputs.ebitda = { value: ebitda, period: ebitdaBasis, sources: fy.sources };
  }
  if (shares) inputs["shares-outstanding"] = { value: shares.value, period: `${shares.periodType} ${shares.periodEnd}`, sources: shares.sources };

  const q2 = quote ? majorUnit(quote.close, quote.currency) : null;
  const sameCurrency = !!q2 && !!currency && (q2.currency === null || q2.currency === currency);
  const marketCap = sameCurrency && shares ? q2!.price * shares.value : null;
  if (marketCap !== null) inputs.quote = { value: q2!.price, period: quote!.date, sources: ["price"] };
  const ev = marketCap !== null && bridgeTotal !== null ? marketCap + bridgeTotal : null;
  return {
    symbol,
    currency,
    quoteCurrency: sameCurrency ? currency : null,
    lastFiscalYear,
    yearsCovered: years.length,
    evEbitdaLow: values.length ? Math.min(...values) : null,
    evEbitdaMedian: values.length ? median(values) : null,
    evEbitdaHigh: values.length ? Math.max(...values) : null,
    evEbitdaYears: evEbitda.map((m) => m.periodEnd),
    quoteDate: quote?.date ?? null,
    quote: q2?.price ?? null,
    sharesOutstanding: shares?.value ?? null,
    netDebt,
    ebitda,
    ebitdaBasis,
    marketCap,
    ev,
    evEbitda: ev !== null && ebitda !== null && ebitda > 0 ? ev / ebitda : null,
    inputs,
  };
}
