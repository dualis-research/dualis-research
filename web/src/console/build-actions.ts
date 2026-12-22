"use server";

import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import * as gold from "@/db/schema/gold";
import { withWriteDb } from "@/db/write";
import { requestBuild } from "@/desk/requests";

/**
 * « Build model & IC report » on the Analysis page: queues one build for the desk runner (server timer). One of the
 * two action buttons of the console, with Edit on the Thesis section (Antoine 2026-12-21, pending Thierry's OK). Signed-in users only, watchlist tickers only.
 */
export async function requestBuildAction(symbol: string): Promise<void> {
  const { userId } = await auth();
  if (!userId) throw new Error("Sign in to the console first");
  await withWriteDb(async (db) => {
    const [ticker] = await db.select({ symbol: gold.tickers.symbol }).from(gold.tickers).where(eq(gold.tickers.symbol, symbol));
    if (!ticker) throw new Error(`${symbol} is not on the watchlist`);
    await requestBuild(db, ticker.symbol, userId);
  });
  revalidatePath(`/tickers/${encodeURIComponent(symbol)}`);
}
