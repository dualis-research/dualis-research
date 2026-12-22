import { desc, eq, inArray, sql } from "drizzle-orm";
import { type ThesisVersion, thesisVersions } from "@/db/schema/theses-bank";
import type { Db } from "@/db/types";

/** Reads and writes of the thesis bank (`app.thesis_versions`): the console edits it, the news emails check against it. */

export const MAX_THESIS_CHARS = 20_000;

/** The newest version of each symbol; a symbol never written, or cleared, is absent. */
export async function thesesOf(db: Db, symbols: string[]): Promise<Map<string, ThesisVersion>> {
  if (symbols.length === 0) return new Map();
  const rows = await db
    .selectDistinctOn([thesisVersions.symbol])
    .from(thesisVersions)
    .where(inArray(thesisVersions.symbol, symbols))
    .orderBy(thesisVersions.symbol, desc(thesisVersions.savedAt));
  return new Map(rows.filter((r) => r.text).map((r) => [r.symbol, r]));
}

/** The ticker's newest version, a cleared one included (the editor needs its id), or null when none was ever saved. */
export async function latestThesis(db: Db, symbol: string): Promise<ThesisVersion | null> {
  const [row] = await db.select().from(thesisVersions).where(eq(thesisVersions.symbol, symbol)).orderBy(desc(thesisVersions.savedAt)).limit(1);
  return row ?? null;
}

/** `thesis` = the version now in the bank, so the page shows it without waiting for its next render. */
export type SaveResult = { ok: true; thesis: ThesisVersion | null } | { ok: false; error: string };

/**
 * Saves a new version. `basedOn` = the version the editor opened: when another one was saved since (a second tab), the
 * save is refused rather than hiding that text.
 */
export async function saveThesis(db: Db, o: { symbol: string; text: string; savedBy: string; basedOn: string | null }): Promise<SaveResult> {
  const text = o.text.trim();
  if (text.length > MAX_THESIS_CHARS) return { ok: false, error: `The thesis is too long: ${text.length} characters, ${MAX_THESIS_CHARS} at most.` };
  return db.transaction(async (tx) => {
    // One save per ticker at a time, so two tabs never both pass the check below.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`thesis:${o.symbol}`}))`);
    const last = await latestThesis(tx as unknown as Db, o.symbol);
    if ((last?.id ?? null) !== o.basedOn) return { ok: false, error: "This thesis was changed somewhere else since you opened it. Copy your text, reload the page, then edit again." };
    // clock_timestamp: the order of saves, whenever each transaction began.
    if (text === (last?.text ?? "")) return { ok: true, thesis: last };
    const [thesis] = await tx.insert(thesisVersions).values({ symbol: o.symbol, text, savedBy: o.savedBy, savedAt: sql`clock_timestamp()` }).returning();
    return { ok: true, thesis: thesis! };
  });
}
