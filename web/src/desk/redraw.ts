import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { and, eq, inArray, sql } from "drizzle-orm";
import { substackPosts } from "@/db/schema/substack-posts";
import type { Db } from "@/db/types";
import { isUsageLimit } from "@/llm/usage-limit";
import { BUILD_TOOLS, claude, type Env, fill, HERE, OPUS, SKILL, SONNET } from "./build";

/**
 * The Dualis redraw of a liked Substack chart (Antoine 2026-12-24: « only clicking on like should convert them into
 * dualis style »). The Like queues it (`judgePost`); the desk runner draws one at a time: Opus finds the real numbers
 * and draws with the dualis-charts skill, a fresh Sonnet checks them against their sources. Only a checked chart
 * replaces the picture, the uploaded one is kept (`originalFile`). No real numbers = no redraw, never a traced chart.
 */

const WEB_TOOLS = ["WebSearch", "WebFetch"];
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
/** A post Thierry approved meanwhile keeps the picture he approved. */
const OPEN = ["draft", "disliked", "liked"] as const;

export type Redrawn = { ok: true; file: Buffer; note: string } | { ok: false; note: string };
type Claimed = { id: string; title: string; file: Buffer; mime: string };

const lastLine = (s: string) => s.trim().split("\n").pop()?.trim() ?? "";

/** One runner at a time (the timer's lock): a redraw still `drawing` when a run starts was cut off, it goes back in the queue. */
export async function requeueStale(db: Db): Promise<void> {
  await db.update(substackPosts).set({ redraw: "queued" }).where(eq(substackPosts.redraw, "drawing"));
}

/** The oldest queued redraw of a chart still liked, now `drawing`; null = none. */
export async function claimRedraw(db: Db): Promise<Claimed | null> {
  const [row] = await db
    .update(substackPosts)
    .set({ redraw: "drawing" })
    .where(
      eq(
        substackPosts.id,
        sql`(select id from app.substack_posts where redraw = 'queued' and status = 'liked' and file is not null order by updated_at limit 1 for update skip locked)`,
      ),
    )
    .returning({ id: substackPosts.id, title: substackPosts.title, file: substackPosts.file, mime: substackPosts.mime });
  return row?.file && row.mime ? { id: row.id, title: row.title, file: row.file, mime: row.mime } : null;
}

/** Puts the checked chart in place of the picture (the first upload kept), or says why not. A usage limit queues it again. */
export async function finishRedraw(db: Db, id: string, r: Redrawn): Promise<"done" | "failed" | "queued"> {
  if (!r.ok && isUsageLimit(r.note)) {
    await db.update(substackPosts).set({ redraw: "queued" }).where(eq(substackPosts.id, id));
    return "queued";
  }
  if (r.ok) {
    const [swapped] = await db
      .update(substackPosts)
      .set({
        originalFile: sql`coalesce(${substackPosts.originalFile}, ${substackPosts.file})`,
        originalMime: sql`coalesce(${substackPosts.originalMime}, ${substackPosts.mime})`,
        file: r.file,
        mime: "image/png",
        redraw: "done",
        redrawNote: r.note,
        redrawnAt: sql`now()`,
      })
      .where(and(eq(substackPosts.id, id), inArray(substackPosts.status, [...OPEN])))
      .returning({ id: substackPosts.id });
    if (swapped) return "done";
    r = { ok: false, note: "Approved before the redraw was ready: the approved picture stays." };
  }
  await db.update(substackPosts).set({ redraw: "failed", redrawNote: r.note.slice(0, 500) }).where(eq(substackPosts.id, id));
  return "failed";
}

/** Draws and checks one chart in its own folder under the desk's work dir. Throws only on a Claude error (a usage limit included). */
export async function redrawChart(env: Env, post: Claimed, ask: typeof claude = claude): Promise<Redrawn> {
  const dir = join(env.work, "redraw", post.id);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const original = `original.${EXT[post.mime] ?? "png"}`;
  await writeFile(join(dir, original), post.file);
  const vars = { ORIGINAL: original, TITLE: post.title, SKILL, PYTHON: env.python };
  const draw = lastLine(
    await ask(env, { prompt: fill(await readFile(join(HERE, "redraw_prompt.md"), "utf8"), vars), model: OPUS, tools: [...BUILD_TOOLS, ...WEB_TOOLS], cwd: dir, log: join(dir, "draw.jsonl") }),
  );
  if (!draw.startsWith("RESULT DRAWN")) return { ok: false, note: draw.replace(/^RESULT\s*/, "") || "No chart came out." };
  const chart = await readFile(join(dir, "chart.png")).catch(() => null);
  if (!chart?.length) return { ok: false, note: "The drawing step wrote no chart.png." };
  const check = lastLine(
    await ask(env, { prompt: fill(await readFile(join(HERE, "redraw_check_prompt.md"), "utf8"), vars), model: SONNET, tools: [...BUILD_TOOLS, ...WEB_TOOLS], cwd: dir, log: join(dir, "check.jsonl") }),
  );
  if (!check.startsWith("RESULT PASS")) return { ok: false, note: `Check failed: ${check.replace(/^RESULT FAIL:?\s*/, "") || "no verdict"}` };
  const sources = await readFile(join(dir, "sources.csv"), "utf8").catch(() => "");
  return { ok: true, file: chart, note: `Checked against: ${sources.trim().split("\n").slice(1).map((l) => l.split(",")[1]?.replace(/"/g, "").trim()).filter(Boolean).join(", ") || "its sources"}` };
}

/** Every queued redraw, one after the other. */
export async function runRedraws(db: Db, env: Env, draw: typeof redrawChart = redrawChart): Promise<string[]> {
  await requeueStale(db);
  const done: string[] = [];
  for (let post = await claimRedraw(db); post; post = await claimRedraw(db)) {
    console.log(`[desk] redrawing « ${post.title} » (${post.id})`);
    const r = await draw(env, post).catch((err: unknown): Redrawn => ({ ok: false, note: err instanceof Error ? err.message : String(err) }));
    const status = await finishRedraw(db, post.id, r);
    done.push(status);
    if (status === "queued") break;
  }
  return done;
}
