import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { kpiDrivers, signalChanges } from "@/db/schema/analysis";
import { eq } from "drizzle-orm";
import { reversal, setReversal } from "@/test/price-drivers";
import { priceBars } from "@/db/schema/gold";
import { fairValues } from "@/db/schema/analysis";
import { urgentAlertSends } from "@/db/schema/daily-email";
import type { Db } from "@/db/types";
import { seedAnalysedTicker } from "@/test/content-seed";
import { testDb } from "@/test/db";
import { runDimension } from "../../runner";
import { alertInput } from "./data";
import { renderSignalAlert } from "./email";
import { signalAlertsDim } from ".";

const RECIPIENTS = JSON.stringify([{ email: "kevin@test.dev", role: "test" }, { email: "thierry@test.dev", role: "client" }]);
type Sent = { to: string[]; subject: string; text: string; html: string };
let sent: Sent[];
let mailStatus = 200;
const mailer = (async (_url: string | URL | Request, init?: RequestInit) => {
  const body = JSON.parse(String(init!.body)) as Sent;
  if (mailStatus !== 200) return new Response("down", { status: mailStatus });
  sent.push(body);
  return new Response(JSON.stringify({ results: body.to.map((to) => ({ to, status: "sent" })) }), { status: 200 });
}) as typeof fetch;

let db: Db;
let close: () => Promise<void>;
const run = (env: Record<string, string> = {}) => runDimension(db, signalAlertsDim, { trigger: "test", ctx: { env: { MAIL_TOKEN: "mail-secret", MAIL_RECIPIENTS: RECIPIENTS, COLLECT_TRIGGER: "schedule", ...env }, fetch: mailer } });
const change = (symbol: string, from: [string, string], to: [string, string], hoursAgo = 0) => ({
  id: crypto.randomUUID(), symbol, fromSignal: from[0] as "none", fromStrength: from[1] as "noise", toSignal: to[0] as "BUY", toStrength: to[1] as "weak",
  at: new Date(Date.now() - hoursAgo * 3600_000), updateNote: `${symbol} note.`, evidenceIds: [],
});

beforeEach(async () => {
  ({ db, close } = await testDb());
  sent = [];
  mailStatus = 200;
  await seedAnalysedTicker(db, "CCLD", { name: "CareCloud" });
  await db.delete(signalChanges);
  const days = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - (30 - i) * 86400_000).toISOString().slice(0, 10));
  await db.insert(priceBars).values(days.map((date, i) => ({ symbol: "CCLD", date, close: 3 + i / 30, sources: ["yahoo"], observations: [], alternatives: [] })) as never);
  await db.insert(fairValues).values({ symbol: "CCLD", value: 6, currency: "USD", low: 4.5, high: 8, author: "claude", inputs: [] });
  // The Price Driver behind the driver turns against the pessimistic story (kpi-reversal).
  await setReversal(db, "CCLD", reversal("long", { headline: "New client signed", pricedIn: "partly" }));
});
afterEach(async () => close());

describe("signal-alerts", () => {
  it("emails a new strong signal to Kevin and Thierry, once; a weak one, a downgrade and a stale one send nothing", async () => {
    const up = change("CCLD", ["none", "noise"], ["BUY", "strong"]);
    const weak = change("CCLD", ["none", "noise"], ["SELL", "weak"]);
    const down = change("CCLD", ["BUY", "strong"], ["BUY", "weak"]);
    const gone = change("CCLD", ["BUY", "weak"], ["none", "noise"]);
    const stale = change("CCLD", ["none", "noise"], ["BUY", "strong"], 100);
    await db.insert(signalChanges).values([up, weak, down, gone, stale]);
    await run();
    await run();
    expect(sent).toHaveLength(1);
    expect(sent[0].to.sort()).toEqual(["kevin@test.dev", "thierry@test.dev"]);
    expect(sent[0].subject).toBe("Strong BUY: CareCloud (CCLD)");
    expect(sent[0].text).toContain("CareCloud (CCLD): Strong BUY, was no signal.");
    expect(sent[0].text).toContain("CCLD note.");
    const rows = await db.select().from(urgentAlertSends);
    expect(rows.map((r) => [r.kind, r.itemId, r.status, r.mode])).toEqual([["signal", up.id, "sent", "full"]]);
  });

  it("a run started by hand never sends; the next scheduled run does", async () => {
    await db.insert(signalChanges).values(change("CCLD", ["none", "noise"], ["BUY", "strong"], 30));
    await run({ COLLECT_TRIGGER: "manual" });
    expect(sent).toHaveLength(0);
    expect(await db.select().from(urgentAlertSends)).toHaveLength(0);
    await run();
    expect(sent).toHaveLength(1);
  });

  it("a strong signal that flickers off and back on is one alert; a side flip still alerts", async () => {
    await db.insert(signalChanges).values(change("CCLD", ["none", "noise"], ["SELL", "strong"], 3));
    await run();
    await db.insert(signalChanges).values([change("CCLD", ["SELL", "strong"], ["none", "noise"], 2), change("CCLD", ["none", "noise"], ["SELL", "strong"], 1)]);
    await run();
    expect(sent).toHaveLength(1);
    await db.insert(signalChanges).values(change("CCLD", ["SELL", "strong"], ["BUY", "strong"]));
    await run();
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain("Strong BUY, was Strong SELL.");
  });

  it("the same strong signal is sent once in 30 days: blocked 10 days later, sent again after 31", async () => {
    await db.insert(signalChanges).values(change("CCLD", ["none", "noise"], ["SELL", "strong"]));
    await run();
    expect(sent).toHaveLength(1);
    await db.update(urgentAlertSends).set({ sentAt: new Date(Date.now() - 10 * 86400_000) });
    await db.insert(signalChanges).values(change("CCLD", ["none", "noise"], ["SELL", "strong"]));
    await run();
    expect(sent).toHaveLength(1);
    await db.update(urgentAlertSends).set({ sentAt: new Date(Date.now() - 31 * 86400_000) });
    await run();
    expect(sent).toHaveLength(2);
  });

  it("a send the mailer refused is tried again by the next run", async () => {
    await db.insert(signalChanges).values(change("CCLD", ["none", "noise"], ["BUY", "strong"]));
    mailStatus = 503;
    await run();
    expect(sent).toHaveLength(0);
    expect((await db.select().from(urgentAlertSends)).map((r) => r.status)).toEqual(["failed"]);
    mailStatus = 200;
    await run();
    expect(sent).toHaveLength(1);
  });

  it("the email shows the signal, the story, the reported figure that breaks it and each driver's reversal; never a fair value (Thierry 2026-11-16)", async () => {
    await setReversal(db, "CCLD", reversal("long", { pricedIn: "partly" }));
    const quarters = ["2025-09-30", "2025-12-31", "2026-03-31", "2026-06-30", "2026-09-30"];
    await db
      .update(kpiDrivers)
      .set({ measure: { source: "series", label: "Revenue per quarter", periodType: "quarter", unit: "currency", currency: "USD", providers: ["sec"] }, periods: quarters.map((period, i) => ({ period, periodType: "quarter" as const, value: [40, 41, 43, 44, 46][i] * 1e6, prior: null, change: null, changeKind: "relative" as const, significant: false, why: null, releaseId: null, releaseDay: null, cite: null })) })
      .where(eq(kpiDrivers.id, "CCLD:kpi:client-revenue"));
    const judge = async () => ({ text: JSON.stringify({ verdict: "2025-09-30", probability: 0.9, cited_sentence: null, reason: "a year earlier" }), model: "fake" });
    const input = await alertInput(db, change("CCLD", ["SELL", "weak"], ["BUY", "strong"]), judge);
    expect(input.side).toBe("long");
    expect(input.narrative).toBe("The market thinks CCLD lost its biggest client.");
    expect(input.drivers).toEqual([{ title: "Client revenue", summary: "The market thinks the lost client is gone for good.", state: { effect: "reversal", strength: "strong", headline: "Q3 revenue $46.0M, up from $40.0M a year earlier", since: null, pricedIn: "partly" } }]);
    expect(input.breaks.map((b) => [b.driver, b.headline, b.base])).toEqual([["Client revenue", "Q3 revenue $46.0M, up from $40.0M a year earlier", "2025-09-30"]]);
    expect(JSON.stringify(input)).not.toMatch(/fair|quote/i);
    const email = renderSignalAlert("2026-12-14", input, { updateNote: "Orders turn up.", logo: null, assets: "https://assets.test" });
    for (const t of ["STRONG BUY", "was Weak SELL", "CareCloud", "THE MARKET BELIEVES", "lost its biggest client", "THE REPORTED FIGURE", "Q3 revenue $46.0M, up from $40.0M a year earlier", "Orders turn up.", "PRICE DRIVERS", "Client revenue", "The market thinks the lost", "Partly in the price", "/tickers/CCLD", "Not investment advice"]) {
      expect(email.html).toContain(t);
    }
    for (const part of [email.html, email.text, email.subject]) expect(part).not.toMatch(/fair value|Range |below fair|above fair|opportunity|[—–]/i);
    if (process.env.RENDER_DIR) (await import("node:fs")).writeFileSync(`${process.env.RENDER_DIR}/signal-alert.html`, email.html);
  });
});
