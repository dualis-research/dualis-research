import { REPO } from "@/content/dispatch";

/**
 * GitHub side of the Claude connector: reads a skill on main through the API (fresh, unlike raw.githubusercontent.com's
 * 5-minute CDN) with the console's DRAFT_DISPATCH_TOKEN (the public repo's contents are readable by any token). The
 * connector never writes to GitHub: changes to the site, the console or the skills go through Claude Code (a PR).
 */
const API = `https://api.github.com/repos/${REPO}`;

type Env = Record<string, string | undefined>;

async function gh(path: string, env: Env, f: typeof fetch, init: RequestInit & { raw?: boolean } = {}): Promise<Response> {
  const token = env.DRAFT_DISPATCH_TOKEN;
  if (!token) throw new Error("DRAFT_DISPATCH_TOKEN is not set on the console: it cannot reach GitHub");
  const res = await f(`${API}${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      authorization: `Bearer ${token}`,
      accept: init.raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "dualis-console",
      ...(init.headers ?? {}),
    },
  });
  return res;
}

/** A file of main as text. Throws on a missing file. */
export async function readFile(path: string, env: Env = process.env, f: typeof fetch = fetch): Promise<string> {
  const res = await gh(`/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=main`, env, f, { raw: true });
  if (res.status === 404) throw new Error(`No file ${path} on main`);
  if (!res.ok) throw new Error(`GitHub answered ${res.status} for ${path}`);
  return res.text();
}
