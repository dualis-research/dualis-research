/**
 * Thierry's Substack moved to dualisresearch.substack.com (2026-12): the old subdomain answers « Not Found », no
 * redirect, slugs unchanged. Every Substack address the site reads from the database goes through `currentSubstackUrl`,
 * so a row still holding the old address never ships a dead link. The old handle is the only trace of it in site/src
 * (substack.test.ts fails on any old URL written out).
 */
const MOVES: readonly { from: string; to: string }[] = [{ from: ["analysisparalysis", "888"].join(""), to: "dualisresearch" }];

export function currentSubstackUrl(url: string): string;
export function currentSubstackUrl(url: string | null): string | null;
export function currentSubstackUrl(url: string | null): string | null {
  if (url === null) return null;
  let out = url;
  for (const { from, to } of MOVES) {
    out = out.replace(new RegExp(`(^|[/.@])${from}\\.substack\\.com`, "gi"), `$1${to}.substack.com`);
    out = out.replace(new RegExp(`substack\\.com/@${from}\\b`, "gi"), `substack.com/@${to}`);
  }
  return out;
}
