/**
 * Substack publications that changed address. Thierry's moved from analysisparalysis888.substack.com to
 * dualisresearch.substack.com (2026-12); the old subdomain answers « Not Found », no redirect, slugs unchanged.
 * Every Substack address read from a file, a feed or a stored row goes through here, so a stale one never comes back.
 */
export const SUBSTACK_MOVES: Readonly<Record<string, string>> = {
  "analysisparalysis888.substack.com": "dualisresearch.substack.com",
};

const handleOf = (host: string) => host.split(".")[0];

/** The publication's current host (lower case). */
export function movedHost(host: string): string {
  const h = host.toLowerCase();
  return SUBSTACK_MOVES[h] ?? SUBSTACK_MOVES[h.replace(/^www\./, "")] ?? h;
}

/** A Substack handle's current one (`analysisparalysis888` -> `dualisresearch`). */
export function movedHandle(handle: string): string {
  const h = handle.replace(/^@/, "").toLowerCase();
  for (const [from, to] of Object.entries(SUBSTACK_MOVES)) if (handleOf(from) === h) return handleOf(to);
  return handle;
}

/** Every old address in a text (URL, bare host, `substack.com/@handle`) rewritten to the new one. */
export function movedText(text: string): string {
  let out = text;
  for (const [from, to] of Object.entries(SUBSTACK_MOVES)) {
    out = out.replace(new RegExp(from.replace(/\./g, "\\."), "gi"), to);
    out = out.replace(new RegExp(`substack\\.com/@${handleOf(from)}\\b`, "gi"), `substack.com/@${handleOf(to)}`);
  }
  return out;
}

/** A URL on its publication's current host (unparsable text is returned rewritten as text). */
export function movedUrl(url: string): string {
  return movedText(url);
}
