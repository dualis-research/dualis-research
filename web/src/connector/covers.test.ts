import { beforeAll, describe, expect, it } from "vitest";
import { callCoverTool, coverLink } from "./cover-tools";
import { sql } from "drizzle-orm";
import * as content from "@/db/schema/content";
import { fetches } from "@/db/schema/bronze";
import { testDb } from "@/test/db";
import { COVER_FORMATS, listReports, parseHandCovers, coverDate, coverParts, coverSvg, creditToBurn, parseCommons, partBox, pickReport, safeBand, sizeOf, type Report } from "./covers";
import { connectorHelpPage } from "./help-page";
import { unseal } from "./oauth";
import { GET as coverRoute } from "../app/covers/[file]/route";
import { GET as mcpGet } from "../app/mcp/route";

/** Width and height from a PNG's header. */
const pngSize = (b: Buffer) => ({ width: b.readUInt32BE(16), height: b.readUInt32BE(20) });

beforeAll(() => {
  process.env.MCP_OAUTH_KEY = "test-key-not-a-secret";
});

const report = (id: string, title: string): Report => ({ id, title, url: "u", publishedAt: "2026-10-09T00:00:00Z", shelf: "Deep Dive", photo: null });
/** make_cover records the cover: tests that only look at the picture record nowhere. */
const nowhere = { userId: "user_1", write: async () => undefined as never };
const noFetch = (() => {
  throw new Error("no network in this test");
}) as unknown as typeof fetch;

describe("report covers", () => {
  it("draws the site's cover: shelf, serif title, date, mark and brand, photo behind the veil", () => {
    const svg = coverSvg({ title: "Quantum (QMCO): The Tape Runs Out", shelf: "Deep Dive", date: "Oct 9, 2026", photo: null }, { width: 1456, height: 1048 }, "data:image/jpeg;base64,AA==");
    expect(svg).toContain('width="1456" height="1048"');
    expect(svg).toContain("Deep Dive");
    expect(svg).toContain("Oct 9, 2026");
    expect(svg).toContain("Dualis Research");
    expect(svg).toContain("Newsreader");
    expect(svg).toMatch(/<image href="data:image\/jpeg;base64,AA=="/);
  });

  it("sizes: Substack by default, named formats, or width and height", () => {
    expect(sizeOf({})).toEqual({ width: 1456, height: 1048 });
    expect(sizeOf({ format: "x" })).toEqual({ width: 1600, height: 900 });
    expect(sizeOf({ width: 1000, height: 500 })).toEqual({ width: 1000, height: 500 });
    expect(() => sizeOf({ width: 1000 })).toThrow(/both given/);
    expect(() => sizeOf({ format: "poster" })).toThrow(/substack/);
  });

  it("substack-safe: a long title, the date, logo and burned credit all stay inside the band a 1.91:1 crop keeps", () => {
    const size = sizeOf({ format: "substack-safe" });
    expect(size).toEqual({ width: 1500, height: 1000, layout: "safe" });
    const band = safeBand(size);
    expect(band.top).toBeGreaterThanOrEqual(107.5);
    expect(band.top).toBeLessThanOrEqual(120);
    expect(band.bottom).toBeGreaterThanOrEqual(880);
    expect(band.bottom).toBeLessThanOrEqual(892.5);
    const title =
      "The Debasement Trade, Part 3: Why Under-Covered Hong Kong Consumer Services Small Caps Could Re-Rate Once the Lunar New Year Bookings Confirm the Second-Half Inflection in Margins";
    const spec = {
      title,
      shelf: "Industry/Thematic Primer",
      date: "Dec 5, 2026",
      photo: { url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/X.jpg", credit: "Photo: Purdue University Engineering Photography, CC BY-SA 4.0", link: "l" },
      burnCredit: true,
    };
    const parts = coverParts(spec, size);
    expect(parts.map((p) => p.name)).toEqual(["shelf", "title", "date", "mark", "brand", "credit"]);
    const margin = 0.04 * size.width;
    for (const part of parts) {
      const box = partBox(part, size)!;
      expect(box, part.name).not.toBeNull();
      expect(box.y, `${part.name} top`).toBeGreaterThanOrEqual(band.top);
      expect(box.y + box.height, `${part.name} bottom`).toBeLessThanOrEqual(band.bottom);
      expect(box.x, `${part.name} left`).toBeGreaterThanOrEqual(margin);
      expect(box.x + box.width, `${part.name} right`).toBeLessThanOrEqual(size.width - margin);
    }
    // The whole title is printed (scaled down, never cut), and no text overlaps another.
    const titleSvg = parts.find((p) => p.name === "title")!.svg;
    expect(titleSvg).not.toContain("…");
    expect(titleSvg).toContain("Margins");
    const boxes = parts.map((p) => partBox(p, size)!);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const [a, b] = [boxes[i], boxes[j]];
        const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
        expect(overlap, `${parts[i].name} / ${parts[j].name}`).toBe(false);
      }
    // A short title keeps the usual size.
    const short = coverParts({ ...spec, title: "Miraial: The Cycle Turns" }, size).find((p) => p.name === "title")!.svg;
    expect(short).toContain(`font-size="${Math.max(13, 8.6 * 8.5)}"`);
  });

  it("burns the credit only when asked and never for CC0 or public-domain photos; other formats unchanged", () => {
    const photo = (credit: string) => ({ url: "u", credit, link: "l" });
    expect(creditToBurn(photo("Photo: Wikimedia Commons, CC0"))).toBeNull();
    expect(creditToBurn(photo("Photo: NASA, Public domain"))).toBeNull();
    expect(creditToBurn(photo("Photo: Jane Doe, CC BY 4.0"))).toBe("Photo: Jane Doe, CC BY 4.0");
    const base = { title: "T", shelf: "Update", date: null, photo: photo("Photo: Jane Doe, CC BY 4.0") };
    expect(coverParts(base, COVER_FORMATS.substack).some((p) => p.name === "credit")).toBe(false);
    expect(coverParts({ ...base, burnCredit: true }, COVER_FORMATS.substack).some((p) => p.name === "credit")).toBe(true);
    expect(coverParts({ ...base, burnCredit: true, photo: photo("Photo: X, CC0") }, COVER_FORMATS.substack).some((p) => p.name === "credit")).toBe(false);
    expect(COVER_FORMATS.substack).toEqual({ width: 1456, height: 1048 });
  });

  it("finds a report by id or title words, and says when the words are ambiguous", () => {
    const all = [report("a1", "Quantum (QMCO): The Tape Runs Out"), report("b2", "The Debasement Trade – Part 1"), report("c3", "The Debasement Trade – Part 2")];
    expect(pickReport(all, "tape runs").id).toBe("a1");
    expect(pickReport(all, "c3").id).toBe("c3");
    expect(() => pickReport(all, "debasement")).toThrow(/2 reports match/);
    expect(() => pickReport(all, "nvidia")).toThrow(/list_report_covers/);
    expect(coverDate("2026-11-21")).toBe("Nov 21, 2026");
  });

  it("makes a new cover: a chat preview and a sealed full-size link the route renders with no sign-in", async () => {
    const r = await callCoverTool("make_cover", { title: "Miraial: The Wafer Box Cycle Turns", shelf: "Update", date: "2026-11-21" }, { fetch: noFetch, ...nowhere });
    const [image, text] = r!.content as [{ type: "image"; data: string }, { type: "text"; text: string }];
    expect(image.type).toBe("image");
    expect(pngSize(Buffer.from(image.data, "base64")).width).toBe(640);
    const link = /https:\/\/\S+\.png\?name=\S+/.exec(text.text)![0];
    expect(link).toMatch(/\/covers\/.+\.png\?name=miraial-the-wafer-box-cycle-turns-1456x1048\.png$/);

    const file = new URL(link).pathname.split("/").pop()!;
    const res = await coverRoute(new Request(link), { params: Promise.resolve({ file }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(pngSize(Buffer.from(await res.arrayBuffer()))).toEqual({ width: 1456, height: 1048 });
  });

  it("refuses a photo that is not a Commons file, and a forged or expired link", async () => {
    await expect(callCoverTool("make_cover", { title: "X", photo_url: "https://example.com/ai.png" }, { fetch: noFetch, ...nowhere })).rejects.toThrow(/find_cover_photos/);
    const bad = await coverRoute(new Request("https://c/covers/abc.png"), { params: Promise.resolve({ file: "abc.png" }) });
    expect(bad.status).toBe(404);
    const link = coverLink({ title: "T", shelf: "Other", date: null, photo: null }, { width: 400, height: 300 });
    expect(unseal(new URL(link).pathname.split("/").pop()!.replace(/\.png$/, ""), "access")).toBeNull();
  });
});

describe("the website and the connector show one photo (the owner 2026-12-21)", () => {
  const PHOTO = "https://upload.wikimedia.org/wikipedia/commons/a/ab/Truck.jpg";
  const jpeg = (async () => new Response(Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=", "base64"), { headers: { "content-type": "image/jpeg" } })) as unknown as typeof fetch;

  it("make_cover records the call: title, shelf, date, photo, credit, link, who, in bronze and silver", async () => {
    const { db, close } = await testDb();
    try {
      const args = { title: "The Kazakhstan Economy", shelf: "Industry/Thematic Primer", date: "2026-12-05", photo_url: PHOTO, photo_credit: "Photo: Ewkada, CC BY 4.0", photo_link: "https://commons.wikimedia.org/wiki/File:Truck.jpg", format: "substack-safe", burn_credit: true };
      const deps = { fetch: jpeg, userId: "user_thierry", write: <T,>(fn: (d: typeof db) => Promise<T>) => fn(db) };
      const r = await callCoverTool("make_cover", args, deps);
      expect(r!.content.at(-1)).toMatchObject({ type: "text", text: expect.stringMatching(/Recorded/) });
      await callCoverTool("make_cover", args, deps);
      const rows = await db.select().from(content.madeCovers);
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ title: "The Kazakhstan Economy", shelf: "Industry/Thematic Primer", date: "2026-12-05", photoUrl: PHOTO, photoCredit: "Photo: Ewkada, CC BY 4.0", photoLink: "https://commons.wikimedia.org/wiki/File:Truck.jpg", userId: "user_thierry" });
      expect(rows[0].bronzeIds).toHaveLength(2);
      const bronze = await db.select().from(fetches);
      expect(bronze.map((b) => [b.dimension, b.source])).toEqual([["made-covers", "claude-desktop"], ["made-covers", "claude-desktop"]]);
      expect(bronze[0].request).toMatchObject({ title: "The Kazakhstan Economy", picture: { width: 1500, height: 1000, burnCredit: true } });
      // No signed-in user = nothing made in silence.
      await expect(callCoverTool("make_cover", args, { fetch: jpeg })).rejects.toThrow(/signed-in user/);
    } finally {
      await close();
    }
  });

  it("a report's cover takes the photo set by hand for the site (covers.json) over the collector's, in the list and the picture", async () => {
    const { db, close } = await testDb();
    try {
      await db.execute(sql`insert into gold.content_library (id, url, publication_host, publication_name, publication_kind, format, title, topics, tickers, sources, research_category, cover_photo_url, cover_photo_credit, cover_photo_link)
        values ('2410d5eb-4f53-47a5-8b80-ab2e390b77cc', 'https://dualisresearch.substack.com/p/kz', 'dualisresearch.substack.com', 'Analysis Paralysis', 'own', 'substack-article', 'Kazakhstan: Cheap Market, Big Build-Out', '{}', '{}', '{}', 'primer',
          'https://upload.wikimedia.org/wikipedia/commons/c/cd/River_skyline.jpg', 'Photo: Jane Doe, CC BY 4.0', 'https://commons.wikimedia.org/wiki/File:River_skyline.jpg')`);
      const hand = parseHandCovers(JSON.stringify({ "2410d5eb-4f53-47a5-8b80-ab2e390b77cc": { report: "Kazakhstan", url: "https://upload.wikimedia.org/wikipedia/commons/thumb/2/25/Ai_Alem_museum.jpg/1920px-Ai_Alem_museum.jpg", credit: "Photo: Dauren Nabijan, CC0", link: "https://commons.wikimedia.org/wiki/File:Ai_Alem_museum.jpg" } }));
      expect((await listReports(db))[0].photo!.credit).toBe("Photo: Jane Doe, CC BY 4.0");
      expect((await listReports(db, hand))[0].photo).toEqual({ url: "https://upload.wikimedia.org/wikipedia/commons/thumb/2/25/Ai_Alem_museum.jpg/1920px-Ai_Alem_museum.jpg", credit: "Photo: Dauren Nabijan, CC0", link: "https://commons.wikimedia.org/wiki/File:Ai_Alem_museum.jpg" });
      const asked: string[] = [];
      const photoFetch = (async (u: string) => (asked.push(String(u)), jpeg(u))) as unknown as typeof fetch;
      const list = await callCoverTool("list_report_covers", {}, { db, hand: async () => hand });
      expect((list!.content[0] as { text: string }).text).toContain("Photo: Dauren Nabijan, CC0 https://commons.wikimedia.org/wiki/File:Ai_Alem_museum.jpg");
      const cover = await callCoverTool("get_report_cover", { report: "kazakhstan" }, { db, fetch: photoFetch, hand: async () => hand });
      expect(asked).toEqual(["https://upload.wikimedia.org/wikipedia/commons/thumb/2/25/Ai_Alem_museum.jpg/1920px-Ai_Alem_museum.jpg"]);
      expect((cover!.content[1] as { text: string }).text).toContain("Photo: Dauren Nabijan, CC0");
      expect(() => parseHandCovers('{"x": {"url": "https://example.com/a.png", "credit": "c", "link": "l"}}')).toThrow(/Commons url/);
    } finally {
      await close();
    }
  });

  it("the site's own list is the file the connector reads", async () => {
    const { readFileSync } = await import("node:fs");
    const hand = parseHandCovers(readFileSync(new URL("../../../site/src/lib/covers.json", import.meta.url), "utf8"));
    expect(hand["2410d5eb-4f53-47a5-8b80-ab2e390b77cc"].credit).toBe("Photo: Dauren Nabijan, CC0");
  });
});

describe("photo search for a new cover", () => {
  it("keeps Commons photos 1000 px wide or more, credits author and licence, links the file page", () => {
    const info = (url: string, width: number, mime = "image/jpeg") => ({
      url: `${url}?utm_source=commons`,
      width,
      height: 900,
      mime,
      descriptionurl: "https://commons.wikimedia.org/wiki/File:Wafer.jpg",
      extmetadata: { LicenseShortName: { value: "CC BY 4.0" }, Artist: { value: '<a href="x">Purdue Engineering</a>' }, ObjectName: { value: "A wafer" } },
    });
    const found = parseCommons({
      query: {
        pages: {
          "2": { index: 2, title: "File:Small.jpg", imageinfo: [info("https://upload.wikimedia.org/wikipedia/commons/a/ab/Small.jpg", 600)] },
          "1": { index: 1, title: "File:Wafer.jpg", imageinfo: [info("https://upload.wikimedia.org/wikipedia/commons/b/b8/Wafer.jpg", 3000)] },
          "3": { index: 3, title: "File:Logo.svg", imageinfo: [info("https://upload.wikimedia.org/wikipedia/commons/c/cd/Logo.svg", 3000, "image/svg+xml")] },
        },
      },
    });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ title: "A wafer", credit: "Photo: Purdue Engineering, CC BY 4.0", link: "https://commons.wikimedia.org/wiki/File:Wafer.jpg" });
    expect(found[0].photo_url).toBe("https://upload.wikimedia.org/wikipedia/commons/thumb/b/b8/Wafer.jpg/2048px-Wafer.jpg");
  });
});

describe("connector address opened in a browser", () => {
  it("shows how to add it in Claude Desktop; Claude itself still gets the OAuth challenge", async () => {
    const page = await mcpGet(new Request("https://c/mcp", { headers: { accept: "text/html,application/xhtml+xml" } }));
    expect(page.status).toBe(200);
    expect(await page.text()).toMatch(/Add custom connector/);
    const claude = await mcpGet(new Request("https://c/mcp", { headers: { accept: "text/event-stream" } }));
    expect(claude.status).toBe(401);
    expect(claude.headers.get("www-authenticate")).toMatch(/resource_metadata/);
    expect((await connectorHelpPage().text()).includes("/mcp")).toBe(true);
  });
});
