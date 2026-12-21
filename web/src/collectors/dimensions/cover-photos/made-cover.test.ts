import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { recordMadeCover } from "@/content/made-covers";
import * as content from "@/db/schema/content";
import { judgments } from "@/db/schema/silver";
import type { Db } from "@/db/types";
import type { Complete } from "@/llm/complete";
import { testDb } from "@/test/db";
import { runDimension } from "../../runner";
import type { SourceContext } from "../../types";
import { coverPhotos, siteSized } from ".";
import { candidateCovers, normTitle } from "./match";

const OWN = "dualisresearch.substack.com";
const SPHERE = { url: "https://upload.wikimedia.org/wikipedia/commons/thumb/2/25/Ai_Alem_museum.jpg/2048px-Ai_Alem_museum.jpg", credit: "Photo: Dauren Nabijan, CC0", link: "https://commons.wikimedia.org/wiki/File:Ai_Alem_museum.jpg" };
const TRUCK = { url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Truck.jpg", credit: "Photo: Ewkada, CC BY 4.0", link: "https://commons.wikimedia.org/wiki/File:Truck.jpg" };
const RIVER = "https://upload.wikimedia.org/wikipedia/commons/c/cd/River_skyline.jpg";
const PUBLISHED = new Date("2026-12-08T06:00:00Z");

/** Thierry 2026-12-21: the website shows the photo of the cover he made for the article with the connector's make_cover. */
describe("cover-photos: the cover he made for the article", () => {
  let db: Db;
  let close: () => Promise<void>;
  let asked: string[];
  let searched: string[];
  /** What the matching judge answers ("none" or a cover id); the automatic pick always takes the river. */
  let matchAnswer: (prompt: string) => string;

  const complete: Complete = async ({ prompt }) => {
    asked.push(prompt);
    if (prompt.startsWith("Question: Before publishing")) return { text: JSON.stringify({ verdict: matchAnswer(prompt), probability: 0.9, cited_sentence: null, reason: "Same subject." }), model: "fake" };
    if (prompt.startsWith("Question:")) return { text: JSON.stringify({ verdict: "r1", probability: 0.9, cited_sentence: null, reason: "The city." }), model: "fake" };
    return { text: '{"queries": ["astana skyline"]}', model: "fake" };
  };
  const fetchFake = (async (input: string | URL | Request) => {
    searched.push(String(input));
    return Response.json({ results: [{ id: "r1", title: "River skyline", url: RIVER, width: 4000, height: 2600, creator: "Jane Doe", license: "by", license_version: "4.0", foreign_landing_url: "https://commons.wikimedia.org/wiki/File:River_skyline.jpg" }] });
  }) as typeof fetch;
  const run = () => runDimension(db, coverPhotos, { trigger: "test", ctx: { env: {}, fetch: fetchFake, complete } as SourceContext });
  const post = async (slug: string, title: string, publishedAt = PUBLISHED) => {
    const [p] = await db
      .insert(content.contentPosts)
      .values({ urlKey: `own/${slug}`, url: `https://${OWN}/p/${slug}`, title, publicationHost: OWN, publishedAt, format: "substack-article", topics: [], tickers: [], tickersBySource: {}, sources: ["substack-archive"], bronzeIds: [] })
      .returning();
    return p;
  };
  const gold = async (id: string) => (await db.select().from(content.goldContentLibrary).where(eq(content.goldContentLibrary.id, id)))[0];
  const made = (title: string, photo: typeof SPHERE | null, at: string, shelf = "Industry/Thematic Primer") => recordMadeCover(db, { title, shelf, date: "2026-12-05", photo }, "user_1", new Date(at));

  beforeEach(async () => {
    ({ db, close } = await testDb());
    asked = [];
    searched = [];
    matchAnswer = () => "none";
    await db.insert(content.contentPublications).values({ host: OWN, name: "Analysis Paralysis", kind: "own", sources: ["substack-rss"], bronzeIds: [] });
  });
  afterEach(async () => close());

  it("the same title: his cover's photo at the site's width, no search and no Claude call", async () => {
    await made("Kazakhstan: Cheap Market, Big Build-Out", SPHERE, "2026-12-06T10:00:00Z");
    const p = await post("kazakhstan", "Kazakhstan: cheap market, big build-out");
    expect((await run()).status).toBe("succeeded");
    expect(asked).toEqual([]);
    expect(searched).toEqual([]);
    const g = await gold(p.id);
    expect(g.coverPhotoUrl).toBe("https://upload.wikimedia.org/wikipedia/commons/thumb/2/25/Ai_Alem_museum.jpg/1280px-Ai_Alem_museum.jpg");
    expect(g.coverPhotoCredit).toBe(SPHERE.credit);
    expect(g.coverPhotoLink).toBe(SPHERE.link);
    // Once: the article is no longer a subject.
    await run();
    expect(asked).toEqual([]);
  });

  it("a title changed before publishing (« The Kazakhstan Economy »): Claude says which cover is the article's, once", async () => {
    const sphere = await made("The Kazakhstan Economy", SPHERE, "2026-12-05T10:00:00Z");
    await made("Atech: The Rare Arbitrage", TRUCK, "2026-12-06T10:00:00Z", "Deep Dive");
    matchAnswer = () => sphere;
    const p = await post("kazakhstan", "Kazakhstan: Cheap Market, Big Build-Out");
    expect((await run()).status).toBe("succeeded");
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("Article title: Kazakhstan: Cheap Market, Big Build-Out");
    expect(asked[0]).toContain("« The Kazakhstan Economy », Industry/Thematic Primer, dated 2026-12-05, made 2026-12-05, photo Ai Alem museum.jpg");
    expect(asked[0]).toMatch(/Allowed choices: .*none/);
    expect(searched).toEqual([]);
    expect((await gold(p.id)).coverPhotoCredit).toBe(SPHERE.credit);
    const [j] = await db.select().from(judgments).where(eq(judgments.subjectId, p.id));
    expect(j.questionKey).toMatch(/^made-cover@v1:/);

    // The sphere is this article's: a later article is offered the truck only.
    const next = await post("logistics", "A Rare Arbitrage With a 20% Gap", new Date("2026-12-21T06:00:00Z"));
    expect((await candidateCovers(db, next)).map((c) => c.title)).toEqual(["Atech: The Rare Arbitrage"]);
  });

  it("no confident match: the automatic pick, as before, never a guess", async () => {
    await made("Atech: The Rare Arbitrage", TRUCK, "2026-12-06T10:00:00Z", "Deep Dive");
    const p = await post("kazakhstan", "Kazakhstan: Cheap Market, Big Build-Out");
    expect((await run()).status).toBe("succeeded");
    expect(asked.filter((a) => a.startsWith("Question: Before publishing"))).toHaveLength(1);
    expect(searched).toHaveLength(1);
    const g = await gold(p.id);
    expect(g.coverPhotoUrl).toBe("https://upload.wikimedia.org/wikipedia/commons/thumb/c/cd/River_skyline.jpg/1280px-River_skyline.jpg");
    expect(g.coverPhotoCredit).toBe("Photo: Jane Doe, CC BY 4.0");
  });

  it("offers only covers with a photo made in the months before the article; of one title's tries, the last made", async () => {
    await made("The Kazakhstan Economy", TRUCK, "2026-12-04T10:00:00Z");
    await made("The Kazakhstan Economy", SPHERE, "2026-12-05T10:00:00Z");
    await made("Plain cover", null, "2026-12-05T10:00:00Z");
    await made("An old cover", TRUCK, "2026-06-01T10:00:00Z");
    await made("A later article's cover", TRUCK, "2026-12-20T10:00:00Z");
    const p = await post("kazakhstan", "Kazakhstan: Cheap Market, Big Build-Out");
    const offered = await candidateCovers(db, p);
    expect(offered.map((c) => [c.title, c.photoUrl])).toEqual([["The Kazakhstan Economy", SPHERE.url]]);
    // Made twice = one row.
    await made("The Kazakhstan Economy", SPHERE, "2026-12-06T10:00:00Z");
    expect(await db.select().from(content.madeCovers).where(eq(content.madeCovers.title, "The Kazakhstan Economy"))).toHaveLength(2);
  });

  it("sizes a recorded thumbnail down to the site's width and leaves the rest alone", () => {
    expect(siteSized(TRUCK.url)).toBe(TRUCK.url);
    expect(siteSized("https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/T.jpg/960px-T.jpg")).toBe("https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/T.jpg/960px-T.jpg");
    expect(normTitle("Kazakhstan: Cheap Market, Big Build-Out")).toBe("kazakhstan cheap market big build out");
  });
});
