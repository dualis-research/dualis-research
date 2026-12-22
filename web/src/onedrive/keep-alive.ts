import type { Db } from "@/db/types";
import { accessToken, getConnection, MS_ENV, pollDeviceLogin } from "./auth";

/**
 * Thierry signs in to OneDrive once and stays connected (Thierry 2026-12-22: « it should always be connected »).
 * Microsoft drops a refresh token left unused for 90 days, and nothing used it while the collectors are frozen; a
 * sign-in was also only finished while its Settings page stayed open. The console server does both by itself, every
 * minute (`src/instrumentation.ts`): no Claude call, no file read or written, so it is no part of the compute freeze.
 */
export const KEEP_ALIVE_EVERY_MS = 60_000;
/** The token is renewed once a day; a failed renewal is tried again an hour later. */
const RENEW_AFTER_MS = 24 * 3_600_000;
const RETRY_AFTER_MS = 3_600_000;

type Env = Record<string, string | undefined>;
export type KeepAlive = "off" | "idle" | "signing-in" | "connected" | "failed" | "renewed";

export async function keepOnedriveConnected(db: Db, env: Env, fetchFn: typeof fetch, now = new Date()): Promise<KeepAlive> {
  if (MS_ENV.some((n) => !env[n])) return "off";
  const row = await getConnection(db);
  if (row?.pendingDeviceCode) {
    const { state } = await pollDeviceLogin(db, env, fetchFn, now);
    return state === "pending" ? "signing-in" : state;
  }
  if (!row?.refreshToken) return "idle";
  const age = (d: Date | null) => (d ? now.getTime() - d.getTime() : Infinity);
  if (age(row.tokenRefreshedAt) < RENEW_AFTER_MS) return "idle";
  if (row.lastError && age(row.updatedAt) < RETRY_AFTER_MS) return "idle";
  await accessToken(db, env, fetchFn, now);
  return "renewed";
}
