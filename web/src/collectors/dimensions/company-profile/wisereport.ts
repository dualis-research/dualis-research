import { getText } from "../../http";
import { BROWSER_HEADERS, marketOf, tickerBase } from "../../markets";
import type { ProfileSource } from "./sources";

type Overview = { lines: string[]; industry: string | null; asOf: string | null };

const plain = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

/** The company overview block of a WiseReport company page: its sentences, the WICS industry, the date it was written. */
export function readOverview(html: string): Overview {
  const block = /<div class="cmp_comment">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? "";
  const lines = [...block.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/g)].map((m) => plain(m[1])).filter(Boolean);
  const industry = /WICS\s*:\s*([^<]+)</.exec(html)?.[1]?.trim() || null;
  const asOf = /\[기준:(\d{4})\.(\d{2})\.(\d{2})\]/.exec(html);
  return { lines, industry, asOf: asOf ? `${asOf[1]}-${asOf[2]}-${asOf[3]}` : null };
}

/**
 * Korean listings: FnGuide's company overview (the page Naver Finance shows, served by WiseReport), a few sentences in
 * Korean on what the business makes and sells, and its WICS industry. Yahoo holds no profile for some Korean tickers
 * (Worldex, Sun Kwang, Value Added Technology had no description at all, 2026-12-10), and every judgment made from the
 * profile then guessed the business from the company's name. Yahoo's English text wins when it exists.
 */
export const wisereport: ProfileSource = {
  name: "wisereport",
  requiredEnv: [],
  covers: (symbol) => marketOf(symbol) === "KR",
  async fetch(symbol, ctx) {
    const url = `https://navercomp.wisereport.co.kr/v2/company/c1010001.aspx?cmp_cd=${tickerBase(symbol)}`;
    const out = await getText(ctx, url, { url }, { headers: { ...BROWSER_HEADERS, Accept: "text/html" } });
    if (out.error) return out;
    const overview = readOverview(out.payloadText ?? "");
    if (overview.lines.length === 0) return { ...out, error: "WiseReport shows no company overview for this code" };
    // The page is ~70 KB of tables we never read: the bronze row keeps the overview it holds, not the page.
    return { request: out.request, httpStatus: out.httpStatus, payload: overview };
  },
  extract(payload) {
    const o = payload as Overview;
    return { description: o.lines.join(" "), industry: o.industry ?? undefined };
  },
};
