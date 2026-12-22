"use server";

import { auth } from "@clerk/nextjs/server";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import * as gold from "@/db/schema/gold";
import { withWriteDb } from "@/db/write";
import { day } from "./format";
import type { ShownThesis } from "./thesis-section";
import { type SaveResult, saveThesis } from "@/theses/bank";

/** Saves the thesis typed in the Thesis section (Thierry 2026-12-22). Signed-in users only, watchlist tickers only. */
export async function saveThesisAction(symbol: string, text: string, basedOn: string | null): Promise<{ ok: true; thesis: ShownThesis } | { ok: false; error: string }> {
  const { userId } = await auth();
  if (!userId) return { ok: false, error: "Sign in to the console first." };
  const result = await withWriteDb(async (db): Promise<SaveResult> => {
    const [ticker] = await db.select({ symbol: gold.tickers.symbol }).from(gold.tickers).where(eq(gold.tickers.symbol, symbol));
    if (!ticker) return { ok: false, error: `${symbol} is not on the watchlist.` };
    return saveThesis(db, { symbol: ticker.symbol, text, savedBy: userId, basedOn });
  });
  if (!result.ok) return result;
  revalidatePath(`/tickers/${encodeURIComponent(symbol)}`);
  revalidatePath("/");
  const t = result.thesis;
  return { ok: true, thesis: t && { id: t.id, text: t.text, day: day(t.savedAt) } };
}
