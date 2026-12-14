import { and, eq, gte, inArray, ne, sql } from "drizzle-orm";
import { signalChanges } from "@/db/schema/analysis";
import type { BronzeFetch } from "@/db/schema/bronze";
import { urgentAlertSends } from "@/db/schema/daily-email";
import { companyProfiles } from "@/db/schema/gold";
import type { Db } from "@/db/types";
import { isUpgrade } from "@/content/signal-alert";
import { astanaDay } from "@/growth/daily";
import type { Dimension, PromoteResult, Source, SourceContext } from "../../types";
import { ASSETS_URL, postMail, RECIPIENT_ROLES, recipientsFor } from "../daily-email/mail";
import { type AlertInput, alertInput } from "./data";
import { renderSignalAlert } from "./email";

/**
 * Signal Change alerts by email (Kevin 2026-12-13: WhatsApp is gone; on WhatsApp since 2026-11-09): only when a STRONG
 * signal appears (`isUpgrade`, Thierry 2026-11-11: no signal or weak -> strong, a side flip landing strong; a weak signal
 * never sends), ONE email to Kevin AND Thierry (the morning email's recipients, through the `dualis-mail` Worker): the
 * signal, the story the market holds, the reported figure that breaks it, the Update Note and the Price Drivers with
 * their reversal (`email.ts`; never a fair value: Thierry 2026-11-16).
 * Runs right after `signals`. Only a scheduled run sends (a run started by hand never reaches Thierry).
 * Bronze = what the email is written from (one fetch per change); each send is one row of silver.urgent_alert_sends
 * (kind `signal`, item id = the Signal Change id; claimed before the send, a failed send is tried again the next run).
 */

export const SIGNAL_ALERTS_DIMENSION = "signal-alerts";
export const ALERT_SOURCE = "signal-alerts";
export const ALERT_KIND = "signal";
/** A change older than this is never sent (stale news); wide enough for the next scheduled run to pick up a change a manual run made. */
const MAX_AGE_HOURS = 72;
/**
 * The same reading (ticker x signal x strength) is sent at most once per this window, rolling 30 days (Kevin 2026-11-12:
 * « ne pas renvoyer 2x le même dans le même mois »): a signal that flickers off and back on is one alert a month; a side
 * flip is a new reading and sends.
 */
const REPEAT_HOURS = 30 * 24;

type Planned = { changeId: string; symbol: string; updateNote: string | null; logo: string | null; input: AlertInput };
const planned = new Map<string, Planned>();

export const alertPlan: Source = {
  name: ALERT_SOURCE,
  requiredEnv: [],
  covers: () => true,
  async fetch(subject) {
    const p = planned.get(subject);
    if (!p) throw new Error(`no planned alert for ${subject}`);
    return { request: { subject }, httpStatus: null, payload: p };
  },
};

export const signalAlertsDim: Dimension = {
  name: SIGNAL_ALERTS_DIMENSION,
  description: "Email to Kevin and Thierry when a strong signal appears (no signal or weak -> strong, a side flip landing strong; a weak signal never sends): the reported figure that breaks the story and each Price Driver's reversal.",
  sources: [alertPlan],
  subjects: planAlerts,
  promote: promoteAlerts,
};

/** Every upgrade of the last days whose reading was not emailed in the repeat window, oldest first. */
export async function planAlerts(db: Db, ctx?: SourceContext, now = new Date()): Promise<string[]> {
  planned.clear();
  const changes = (await db.select().from(signalChanges).where(gte(signalChanges.at, new Date(now.getTime() - MAX_AGE_HOURS * 3600_000)))).filter(isUpgrade);
  if (changes.length === 0) return [];
  if (ctx?.env.COLLECT_TRIGGER !== "schedule") {
    console.log(`[signal-alerts] ${changes.length} strong signal change(s), not sent (only the scheduled run sends)`);
    return [];
  }
  // Readings already emailed in the repeat window (ticker x signal x strength), whatever change carried them.
  const recent = await db
    .select({ changeId: urgentAlertSends.itemId, symbol: signalChanges.symbol, toSignal: signalChanges.toSignal, toStrength: signalChanges.toStrength })
    .from(urgentAlertSends)
    .innerJoin(signalChanges, eq(sql`${signalChanges.id}::text`, urgentAlertSends.itemId))
    .where(and(eq(urgentAlertSends.kind, ALERT_KIND), eq(urgentAlertSends.mode, "full"), ne(urgentAlertSends.status, "failed"), gte(urgentAlertSends.sentAt, new Date(now.getTime() - REPEAT_HOURS * 3600_000))));
  const reading = (c: { symbol: string; toSignal: string; toStrength: string }) => `${c.symbol}|${c.toSignal}|${c.toStrength}`;
  const got = new Set(recent.map(reading));
  // A change already emailed, whenever, is never planned again (its claim would refuse it and hide a later one of the same reading).
  const done = new Set(
    (await db.select({ id: urgentAlertSends.itemId }).from(urgentAlertSends).where(and(eq(urgentAlertSends.kind, ALERT_KIND), eq(urgentAlertSends.mode, "full"), ne(urgentAlertSends.status, "failed"), inArray(urgentAlertSends.itemId, changes.map((c) => c.id))))).map((r) => r.id),
  );
  const out: string[] = [];
  for (const c of changes.sort((a, b) => a.at.getTime() - b.at.getTime())) {
    if (done.has(c.id) || got.has(reading(c))) continue;
    got.add(reading(c));
    const [input, [profile]] = await Promise.all([
      alertInput(db, c, ctx?.complete),
      db.select({ logo: companyProfiles.logoUrl }).from(companyProfiles).where(eq(companyProfiles.symbol, c.symbol)),
    ]);
    const key = `signal:${c.id}`;
    planned.set(key, { changeId: c.id, symbol: c.symbol, updateNote: c.updateNote, logo: profile?.logo ?? null, input });
    out.push(key);
  }
  return out;
}

/** Each planned alert -> one email to every recipient, claimed first so two overlapping runs never both send. */
export async function promoteAlerts(db: Db, rows: BronzeFetch[], ctx: SourceContext, now = new Date()): Promise<PromoteResult> {
  const ok = rows.filter((r) => !r.error && r.source === ALERT_SOURCE);
  if (ok.length === 0) return { silverRowsBySource: { [ALERT_SOURCE]: 0 } };
  const roles = [...RECIPIENT_ROLES];
  const to = recipientsFor(ctx.env, roles);
  const day = astanaDay(now);
  const failed: string[] = [];
  let n = 0;
  for (const f of ok) {
    const p = f.payload as Planned;
    const email = renderSignalAlert(day, p.input, { updateNote: p.updateNote, logo: p.logo, assets: ASSETS_URL });
    const [claim] = await db
      .insert(urgentAlertSends)
      .values({ symbol: p.symbol, kind: ALERT_KIND, itemId: p.changeId, mode: "full", roles, recipients: to, subject: email.subject, status: "sending", response: {} })
      .onConflictDoNothing()
      .returning({ id: urgentAlertSends.id });
    if (!claim) continue;
    let sent: Awaited<ReturnType<typeof postMail>>;
    try {
      sent = await postMail(ctx, to, email);
    } catch (err) {
      sent = { status: "failed", response: { error: (err as Error).message } };
    }
    await db.update(urgentAlertSends).set({ status: sent.status, response: sent.response, sentAt: new Date() }).where(eq(urgentAlertSends.id, claim.id));
    console.log(`[signal-alerts] ${p.symbol}: ${sent.status} to ${to.length} recipient(s) (${email.subject})`);
    if (sent.status === "failed") failed.push(`${p.symbol}: ${JSON.stringify(sent.response).slice(0, 200)}`);
    else n += 1;
  }
  if (failed.length) throw new Error(`signal email not sent (retried by the next run): ${failed.join("; ")}`);
  return { silverRowsBySource: { [ALERT_SOURCE]: n } };
}
