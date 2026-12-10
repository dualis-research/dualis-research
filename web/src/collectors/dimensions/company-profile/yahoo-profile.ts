import { getJson } from "../../http";
import { YAHOO_HEADERS, yahooSession } from "../consensus/sources";
import type { ProfileSource } from "./sources";

type AssetProfile = { longBusinessSummary?: unknown; sector?: unknown; industry?: unknown; country?: unknown; fullTimeEmployees?: unknown; website?: unknown };
type Summary = { quoteSummary?: { result?: { assetProfile?: AssetProfile }[] | null } };
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/**
 * Yahoo's company profile (quoteSummary `assetProfile`): what the business DOES, in a paragraph, for nearly every
 * market. Before it, 23 of 49 profiles (every one outside the US, Canada and Australia) had no description, and each
 * judgment made from the profile guessed the business from the company's NAME: Water Oasis, a beauty treatment chain,
 * got water purifier makers as comparable companies and "Hong Kong water purifiers" as industry news (2026-12-10).
 */
export const yahooProfile: ProfileSource = {
  name: "yahoo-profile",
  requiredEnv: [],
  covers: () => true,
  async fetch(symbol, ctx) {
    const session = await yahooSession(ctx);
    const path = `https://query2.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(symbol)}?modules=assetProfile`;
    if (!session.crumb) return { request: { url: path }, httpStatus: null, error: session.error ?? "Yahoo gave no crumb" };
    const headers = { ...YAHOO_HEADERS, ...(session.cookie ? { Cookie: session.cookie } : {}) };
    const out = await getJson(ctx, `${path}&crumb=${encodeURIComponent(session.crumb)}`, { url: path }, { headers });
    if (!out.error && !(out.payload as Summary)?.quoteSummary?.result?.[0]?.assetProfile) return { ...out, error: "Yahoo returned no company profile for this symbol" };
    return out;
  },
  extract(payload) {
    const a = (payload as Summary).quoteSummary!.result![0].assetProfile!;
    return {
      description: text(a.longBusinessSummary),
      sector: text(a.sector),
      industry: text(a.industry),
      country: text(a.country),
      employees: typeof a.fullTimeEmployees === "number" ? a.fullTimeEmployees : undefined,
      website: text(a.website),
    };
  },
};
