import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import * as gold from "@/db/schema/gold";
import type { Db } from "@/db/types";
import type { claude, Env } from "./build";
import { type CompanyFile, earlierVersions, type FileDrive, OLD_FORMAT, pickModel, readable } from "./model";

/** `price.md`: today's price as the console holds it, for the model's own price input and every « against today's price ». */
export async function writePrice(db: Db, symbol: string, dir: string): Promise<void> {
  const [q] = await db.select().from(gold.quotes).where(eq(gold.quotes.symbol, symbol));
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "price.md"), q ? `Latest share price in the console: ${q.close} ${q.currency ?? "(currency not stated)"}, ${q.at ? `at ${q.at.toISOString()}` : `close of ${q.date}`}.\n` : "The console holds no share price for this company.\n");
}

export const APPLY = fileURLToPath(new URL("./apply_update.py", import.meta.url));
/** The workbook with its values: the ones Excel stored, and those a file was saved without (LibreOffice, openpyxl) worked out. */
export const recalculate = (python: string, from: string, to: string) => promisify(execFile)(python, ["-I", APPLY, "--values", from, to], { timeout: 15 * 60_000 });

/** Claude names the model; `out` is where its answer is logged. */
export const askModel = (ask: typeof claude, env: Env, files: CompanyFile[], company: string, out: string) =>
  pickModel(files, company, (prompt) => ask(env, { prompt, model: "sonnet", tools: [], cwd: out, log: join(out, "pick.jsonl") }));

const MAX_EARLIER = 3;
export type ReadModel = { file: CompanyFile; path: string; values: string; brief: string };

/**
 * The company's one model copied into `dir` for a writer, with its earlier versions when asked (their forecasts and value
 * are the « before »), and `brief` = what the prompt says about it.
 */
export async function readModel(env: Env, drive: FileDrive, files: CompanyFile[], model: CompanyFile, dir: string, o: { earlier: boolean }): Promise<ReadModel> {
  if (!readable(model)) throw new Error(OLD_FORMAT(model.name));
  await mkdir(dir, { recursive: true });
  const copy = async (f: CompanyFile, stem: string) => {
    const path = join(dir, `${stem}${extname(f.name).toLowerCase()}`);
    const values = join(dir, `${stem} (values).xlsx`);
    await writeFile(path, await drive.bytes(f.id));
    await recalculate(env.python, path, values);
    return { path, values };
  };
  const line = (f: CompanyFile, c: { path: string; values: string }) => `"${f.name}" (changed ${f.lastModifiedDateTime?.slice(0, 10) ?? "?"}): formulas in ${c.path}, values in ${c.values}`;
  const now = await copy(model, "model");
  const lines = [`- The model: ${line(model, now)}`];
  for (const [i, f] of (o.earlier ? earlierVersions(files, model).slice(0, MAX_EARLIER) : []).entries()) {
    // An old version that no longer opens only costs the comparison.
    const c = await copy(f, `earlier ${i + 1}`).catch(() => null);
    if (c) lines.push(`- Earlier version ${i + 1}: ${line(f, c)}`);
  }
  return { file: model, ...now, brief: lines.join("\n") };
}
