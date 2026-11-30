import { createHash } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { handleRpc } from "./mcp";
import { approve, bearerUser, checkAuthorize, exchange, OAuthError, registerClient, seal, unseal } from "./oauth";
import { callTool } from "./tools";

beforeAll(() => {
  process.env.MCP_OAUTH_KEY = "test-key-not-a-secret";
});

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const verifier = "a-long-random-verifier-string-of-43-chars-or-more-xxxxxxxx";
const challenge = createHash("sha256").update(verifier).digest("base64url");

function authorize(clientId: string, extra: Record<string, string> = {}) {
  return checkAuthorize(
    new URLSearchParams({ client_id: clientId, redirect_uri: CLAUDE, response_type: "code", code_challenge: challenge, code_challenge_method: "S256", state: "s1", ...extra }),
  );
}

describe("connector OAuth", () => {
  it("registers Claude, signs Thierry in, trades the code with PKCE and refreshes", () => {
    const client = registerClient({ redirect_uris: [CLAUDE], client_name: "Claude" });
    const back = new URL(approve(authorize(client.client_id), "user_123"));
    expect(back.origin + back.pathname).toBe(CLAUDE);
    expect(back.searchParams.get("state")).toBe("s1");
    const tokens = exchange(
      new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code")!, code_verifier: verifier, client_id: client.client_id, redirect_uri: CLAUDE }),
    );
    expect(bearerUser(`Bearer ${tokens.access_token}`)).toBe("user_123");
    const refreshed = exchange(new URLSearchParams({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }));
    expect(bearerUser(`Bearer ${refreshed.access_token}`)).toBe("user_123");
    expect(refreshed.refresh_token).not.toBe(tokens.refresh_token);
  });

  it("refuses a wrong verifier, a refresh token used as access token and a foreign callback", () => {
    const client = registerClient({ redirect_uris: [CLAUDE] });
    const code = new URL(approve(authorize(client.client_id), "u")).searchParams.get("code")!;
    expect(() => exchange(new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: "wrong" }))).toThrow(OAuthError);
    const t = exchange(new URLSearchParams({ grant_type: "authorization_code", code, code_verifier: verifier }));
    expect(bearerUser(`Bearer ${t.refresh_token}`)).toBeNull();
    expect(bearerUser("Bearer forged")).toBeNull();
    expect(() => registerClient({ redirect_uris: ["https://evil.example/cb"] })).toThrow(/Claude's callback/);
    expect(() => authorize(client.client_id, { redirect_uri: "https://claude.com/api/mcp/auth_callback" })).toThrow(/not registered/);
  });

  it("accepts Claude Code's loopback on any port", () => {
    const client = registerClient({ redirect_uris: ["http://localhost/callback"] });
    expect(authorize(client.client_id, { redirect_uri: "http://localhost:3118/callback" }).redirectUri).toBe("http://localhost:3118/callback");
  });

  it("refuses an expired token", () => {
    expect(unseal(seal({ k: "access", exp: 1, u: "u" }), "access")).toBeNull();
  });
});

describe("tools", () => {
  it("read_skill serves a skill from main and refuses any other file", async () => {
    const urls: string[] = [];
    const f = (async (url: string | URL) => {
      urls.push(String(url));
      return new Response("# skill");
    }) as typeof fetch;
    const r = await callTool("read_skill", { name: "site-wording" }, { author: "Thierry", env: { DRAFT_DISPATCH_TOKEN: "t" }, fetch: f });
    expect(r.text).toBe("# skill");
    expect(urls[0]).toContain("/contents/.claude/skills/site-wording/SKILL.md?ref=main");
    await expect(callTool("read_skill", { name: "../../.env" }, { author: "Thierry", fetch: f })).rejects.toThrow(/Skills:/);
  });
});

describe("MCP", () => {
  const ctx = { author: "Kevin", userId: "user_1" };
  it("initializes, lists the tools and ignores notifications", async () => {
    const init = (await handleRpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }, ctx)) as { result: { protocolVersion: string; instructions: string } };
    expect(init.result.protocolVersion).toBe("2025-06-18");
    expect(init.result.instructions).toMatch(/never changes the website/);
    expect(init.result.instructions).toMatch(/first call record_inputs with each event in his own words/);
    const list = (await handleRpc({ jsonrpc: "2.0", id: 2, method: "tools/list" }, ctx)) as { result: { tools: { name: string }[] } };
    expect(list.result.tools.map((t) => t.name)).toEqual([
      "read_skill",
      "update_outreach", "record_inputs", "list_research_summaries", "set_research_summary",
      "get_ticker", "get_watchlist", "get_portfolio", "get_daily_email", "list_inputs",
      "list_report_covers", "get_report_cover", "find_cover_photos", "make_cover",
    ]);
    expect(await handleRpc({ jsonrpc: "2.0", method: "notifications/initialized" }, ctx)).toBeNull();
  });

  it("returns a tool's refusal as a tool error Claude can read", async () => {
    const r = (await handleRpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "read_skill", arguments: { name: ".env" } } }, ctx)) as {
      result: { isError: boolean; content: { text: string }[] };
    };
    expect(r.result.isError).toBe(true);
    expect(r.result.content[0].text).toMatch(/Skills:/);
  });
});
