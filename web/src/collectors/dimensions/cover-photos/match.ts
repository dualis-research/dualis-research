import { createHash } from "node:crypto";
import { and, eq, gte, isNotNull, like, lte, ne } from "drizzle-orm";
import * as content from "@/db/schema/content";
import { facts } from "@/db/schema/silver";
import type { Db } from "@/db/types";
import type { Complete } from "@/llm/complete";
import { judge } from "@/llm/judge";
import { categoriesByPost, SHELVES } from "../content-posts/category";
import { COVER_DIMENSION } from "../content-posts/cover";

/**
 * Which cover made with the connector (`silver.made_covers`) belongs to a new article (Thierry 2026-12-21). His titles
 * change between making the cover and publishing (« The Kazakhstan Economy » became « Kazakhstan: Cheap Market, Big
 * Build-Out »), so: the same title = that cover, with no call; else Claude reads the article beside the covers made in
 * the months before it and says which one is its cover, or none (ONE stored judgment per article and set of covers).
 * None, or no cover to offer = the automatic pick, as before: never a guess. A cover already given to another article
 * is not offered again; of several covers under one title (he tried a few photos) the last made is the one.
 */
export const MADE_SOURCE = "made-cover";
export const MATCH_KEY = "made-cover@v1";
export const MADE_KEY_PREFIX = "made:";
/** Covers made up to this long before the article came out (and a week after: a cover redone once published). */
export const MATCH_WINDOW_DAYS = 120;
const DAY = 86_400_000;
const NONE = "none";

export type CoverMatch = { cover: content.MadeCover | null; how: "title" | "judged" | null; offered: string[] };

export const normTitle = (t: string): string => t.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const QUESTION = [
  "Before publishing this article, its author may have made its cover image under a working title.",
  "Which of the listed covers was made for THIS article?",
  "The title often changes between making the cover and publishing (a cover made as « The Kazakhstan Economy » was published as « Kazakhstan: Cheap Market, Big Build-Out »), so go by the subject: the same company, country, industry or theme, with a shelf, a date and a photo that fit.",
  `Answer ${NONE} unless one cover is clearly this article's: a cover made for another article, or any real doubt, is ${NONE}.`,
].join(" ");

/** The covers that may be this article's: with a photo, made around its publication, not another article's, newest first. */
export async function candidateCovers(db: Db, post: content.SilverContentPost, now = new Date()): Promise<content.MadeCover[]> {
  const at = (post.publishedAt ?? now).getTime();
  const made = await db
    .select()
    .from(content.madeCovers)
    .where(and(isNotNull(content.madeCovers.photoUrl), gte(content.madeCovers.lastMadeAt, new Date(at - MATCH_WINDOW_DAYS * DAY)), lte(content.madeCovers.lastMadeAt, new Date(at + 7 * DAY))));
  if (made.length === 0) return [];
  const taken = new Set(
    (
      await db
        .select({ valueKey: facts.valueKey })
        .from(facts)
        .where(and(eq(facts.dimension, COVER_DIMENSION), eq(facts.field, "photo"), like(facts.valueKey, `${MADE_KEY_PREFIX}%`), ne(facts.subject, post.id)))
    ).map((f) => f.valueKey.slice(MADE_KEY_PREFIX.length)),
  );
  made.sort((a, b) => b.lastMadeAt.getTime() - a.lastMadeAt.getTime());
  const byTitle = new Map<string, content.MadeCover>();
  for (const c of made) if (!taken.has(c.id) && !byTitle.has(normTitle(c.title))) byTitle.set(normTitle(c.title), c);
  return [...byTitle.values()];
}

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? "unknown";
const fileOf = (link: string | null) => decodeURIComponent((link ?? "").split("/").pop() ?? "").replace(/^File:/, "").replace(/_/g, " ");

export async function matchMadeCover(db: Db, post: content.SilverContentPost, complete: Complete | undefined): Promise<CoverMatch> {
  const covers = await candidateCovers(db, post);
  const offered = covers.map((c) => c.id);
  if (covers.length === 0) return { cover: null, how: null, offered };
  const same = covers.find((c) => normTitle(c.title) === normTitle(post.title));
  if (same) return { cover: same, how: "title", offered };
  if (!complete) throw new Error("cover-photos: a made cover needs matching and no LLM is set (ctx.complete)");
  const category = (await categoriesByPost(db)).get(post.id);
  const verdict = await judge(
    db,
    {
      subjectKind: "content-post",
      subjectId: post.id,
      questionKey: `${MATCH_KEY}:${createHash("sha256").update([...offered].sort().join(",")).digest("hex").slice(0, 16)}`,
      question: QUESTION,
      input: [
        `Article title: ${post.title}`,
        post.subtitle ? `Subtitle: ${post.subtitle}` : null,
        category ? `Shelf: ${SHELVES[category]}` : null,
        `Published: ${day(post.publishedAt)}`,
        post.tickers.length ? `Tickers: ${post.tickers.join(", ")}` : null,
        post.excerpt ? `Opening text: ${post.excerpt}` : null,
        "",
        "Covers made (id: working title, shelf, date printed on it, day made, photo file):",
        ...covers.map((c) => `${c.id}: « ${c.title} », ${c.shelf}, dated ${c.date}, made ${day(c.lastMadeAt)}, photo ${fileOf(c.photoLink)}`),
      ]
        .filter((l) => l !== null)
        .join("\n"),
      choices: [...offered, NONE],
    },
    complete,
  );
  const cover = covers.find((c) => c.id === verdict.verdict) ?? null;
  return { cover, how: cover ? "judged" : null, offered };
}
