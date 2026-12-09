import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Every source file of the site (pages, components, styles, model). */
function sources(dir = join(__dirname, "..")): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "fonts" ? [] : sources(path);
    return /\.(tsx?|css)$/.test(name) && !name.endsWith(".test.ts") ? [path] : [];
  });
}

describe("site copy and colours", () => {
  const files = sources().map((path) => ({ path, text: readFileSync(path, "utf8") }));

  // Kevin 2026-11-06: Thierry is the founder and lead analyst of Dualis Research, never a fund manager; the
  // portfolio size is not an identity ("2-4 names", "concentrated" hidden for now).
  it.each([/Duality/i, /fund manager/i, /concentrated/i, /two to four/i, /2 - 4/, /own capital/i, /Astana/, /Kazakh/])("never says %s", (banned) => {
    expect(files.filter((f) => banned.test(f.text)).map((f) => f.path)).toEqual([]);
  });

  // Kevin 2026-11-06: "Written for investors, never for the companies we cover" = AI-slop structure. No "X, never Y"
  // in any copy string (comments aside).
  it("never writes the contrast template \"X, never Y\"", () => {
    const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(files.filter((f) => /"[^"\n]*, never [^"\n]*"|>[^<\n]*, never [^<\n]*</.test(strip(f.text))).map((f) => f.path)).toEqual([]);
  });

  // Thierry 2026-11-06: "Every position starts as a published report. I don't know if that's going to be true. Some
  // positions I just have are notes... Some positions come from a friend." No line ties a position to a report.
  it.each(["Every position starts as a published report", "buys what he writes up", "traces back to a report", "behind each position"])(
    "never ties a position to a report: %s",
    (line) => {
      expect(files.filter((f) => f.text.includes(line)).map((f) => f.path)).toEqual([]);
    },
  );

  // Thierry 2026-11-09: « remove my name from the website almost entirely… keep it in one place, the about page ».
  // The legal pages name him as the publisher (Kevin 2026-11-11).
  it("names Thierry on About and the legal pages only", () => {
    const allowed = [join("app", "team", "page.tsx"), join("app", "disclaimer", "page.tsx"), join("lib", "legal.ts")];
    const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");
    const named = files.filter((f) => !allowed.some((a) => f.path.endsWith(a)) && /Thierry|Matin/.test(strip(f.text)));
    expect(named.map((f) => f.path)).toEqual([]);
  });

  // Thierry 2026-11-09: no Portfolio page, no track record or list of calls on Company.
  it("has no Portfolio page or link, and Company shows no calls", () => {
    expect(files.filter((f) => f.text.includes('"/portfolio"')).map((f) => f.path)).toEqual([]);
    const company = files.find((f) => f.path.endsWith(join("app", "investment-process", "page.tsx")));
    expect(company?.text).not.toMatch(/CallsBoard|Track record|Every published call/);
  });

  // Kevin 2026-11-11: playing cards are the site's thread, static like everything else. Thierry 2026-11-12: no small
  // card icon before the poker lines. Thierry 2026-11-17: no hand of cards on Research (four kinds of research instead),
  // Company's cards are a carousel with a suit in the corners and no Dualis logo, and Home, Research and Company carry
  // no poker line.
  it("shows the cards as Thierry asked, only the carousel turning", () => {
    const text = (end: string) => files.find((f) => f.path.endsWith(end))?.text ?? "";
    expect(text(join("app", "research", "page.tsx"))).toContain("<Formats ");
    expect(text(join("app", "investment-process", "page.tsx"))).toContain("<CardCarousel ");
    expect(files.filter((f) => /CardGlyph|card-glyph|<Hand |GAMES/.test(f.text)).map((f) => f.path)).toEqual([]);
    expect(text(join("components", "cards.tsx"))).not.toMatch(/mark\.svg|seal\.svg|<img/);
    expect(files.filter((f) => /WINNABLE\.(home|company|research)|thread="research"/.test(f.text)).map((f) => f.path)).toEqual([]);
    expect(files.filter((f) => /Play winnable games\.<|Pick the table before|hand behind the call/i.test(f.text)).map((f) => f.path)).toEqual([]);
    const css = text(join("app", "globals.css"));
    // The cards themselves never move; the carousel alone turns them from one place to the next (Kevin 2026-11-18),
    // and stands still for a visitor who asks for reduced motion.
    const cardRules = css.match(/\.(pcard|pc-[a-z]+)[^{]*\{[^}]*\}/g) ?? [];
    expect(cardRules.length).toBeGreaterThan(5);
    expect(cardRules.filter((r) => /transition|animation/.test(r))).toEqual([]);
    expect(css).toMatch(/\.carousel-card \{[^}]*transition:/);
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\.carousel-card \{\s*transition: none;/);
  });

  // Thierry 2026-11-17: his lines for Home, Company's hero and the footer.
  it("carries Thierry's lines of 2026-11-17", () => {
    const text = (end: string) => files.find((f) => f.path.endsWith(end))?.text ?? "";
    expect(text(join("app", "page.tsx"))).toContain("Long and short ideas in under-covered global equities.");
    expect(text(join("app", "investment-process", "page.tsx"))).toContain("Constantly on the lookout for asymmetric opportunities where we feel we have the most edge.");
    expect(text(join("components", "chrome.tsx"))).toContain("Independent equity research focused on finding asymmetric inflections in under-covered markets.");
  });

  // Kevin 2026-11-18: the page is « Investment Process » (/company redirects), its two figures carry no words, the
  // track record reads the chart's own +56%, one width for the bar and the pages, the poster is the video's first frame.
  it("carries Kevin's round of 2026-11-18", () => {
    const text = (end: string) => files.find((f) => f.path.endsWith(end))?.text ?? "";
    expect(text(join("components", "chrome.tsx")).match(/href: "\/investment-process", label: "Investment Process"/g)).toHaveLength(2);
    expect(files.filter((f) => f.text.includes('"/company"')).map((f) => f.path)).toEqual([]);
    const page = text(join("app", "investment-process", "page.tsx"));
    expect(page).toContain("Primary Setups");
    expect(page).toContain("We seek to play winnable games. The best odds sit at the least competitive tables.");
    expect(text(join("components", "edge-figures.tsx"))).not.toContain("<text");
    expect(text(join("app", "research", "page.tsx"))).toContain("The research we publish");
    expect(text(join("lib", "model.ts"))).toMatch(/ytdPct: 56,[\s\S]*benchmarkPct: 14,/);
    const css = text(join("app", "globals.css"));
    expect(css).toMatch(/--wrap: 1340px;/);
    expect(css).not.toMatch(/max-width: 1340px/);
    expect(text(join("app", "page.tsx"))).toContain('poster="/video/hero-first-frame.jpg"');
  });

  // Thierry 2026-11-30: his lines for Investment Process and Team; the three edge figures play once as they scroll into
  // view and stand in their final shape under reduced motion.
  it("carries Thierry's round of 2026-11-30", () => {
    const text = (end: string) => files.find((f) => f.path.endsWith(end))?.text ?? "";
    const page = text(join("app", "investment-process", "page.tsx"));
    expect(page).toContain("We look for gaps in expectations and fundamentals, where the rate of change in fundamentals is mispriced.");
    for (const key of ["Edge first", "Global Coverage", "On the record"]) expect(page).toContain(`key: "${key}"`);
    expect(page).not.toMatch(/drifted far|markets-line|Under-covered themes|Overlooked quality/);
    expect(page).toContain("n<sup>th</sup>-order thematic effects");
    expect(page).toContain("<NetworkFigure />");
    const team = text(join("app", "team", "page.tsx"));
    expect(team).toContain("3<sup>rd</sup> person.");
    expect(team).not.toMatch(/Career|poker room/);
    expect(text(join("lib", "winnable.ts"))).toContain('team: "Analysts with diverse institutional backgrounds"');
    const figures = text(join("components", "edge-figures.tsx"));
    expect(figures.match(/<EdgeReveal>/g)).toHaveLength(3);
    const css = text(join("app", "globals.css"));
    const motion = css.slice(css.indexOf("@media (prefers-reduced-motion: no-preference) {\n  /* Waiting to be seen"));
    expect(motion.length).toBeGreaterThan(0);
    expect(css.replace(motion, "")).not.toMatch(/\[data-reveal="(idle|in)"\]/);
  });

  // The owner 2026-12-09: the third edge line in his words, and the research web collapses to its true system.
  it("carries the research web's collapse of 2026-12-09", () => {
    const text = (end: string) => files.find((f) => f.path.endsWith(end))?.text ?? "";
    const page = text(join("app", "investment-process", "page.tsx"));
    expect(page).toContain(
      "<p>Our research focuses on understanding how businesses and systems are misunderstood by the market. When incremental information is released that refutes this misunderstanding, the existing paradigm collapses and the asset is repriced according to a new understanding.</p>",
    );
    expect(page).not.toMatch(/key drivers of businesses|proprietary tools/);
    // The Inflections panel's two paragraphs, his words of the same day.
    expect(page).toContain('lead: "The core setup we look for."');
    expect(page).toContain('"Consensus often extrapolates a recent trend linearly, which can lead to turning points where the fundamentals get mispriced. Businesses priced for secular decline can re-rate sharply on structural improvement. Stocks priced on an aggressive growth story can de-rate sharply if growth slows."');
    expect(page).toContain('"Operating inflections, technological inflections, and policy driven inflections can all drive incremental buyers/sellers as narratives evolve. At the tails, narratives and fundamentals reinforce each other, so outcomes are often more lopsided than consensus models assume, which can lead to higher alpha generation."');
    expect(page).not.toMatch(/permanent decline|de-rate hard/);
    const css = text(join("app", "globals.css"));
    for (const k of ["ef-fade", "ef-fall", "ef-firm"]) expect(css).toContain(`@keyframes ${k}`);
    expect(css).toMatch(/\.ef-fall \{[^}]*opacity: 0;/);
    expect(css).toMatch(/\.ef-edge-false \{\s*opacity: 0;/);
  });

  // The owner 2026-12-09: two smaller setups under Inflections, half the width each; Special situations in his words.
  it("carries the two smaller setups of 2026-12-09", () => {
    const text = (end: string) => files.find((f) => f.path.endsWith(end))?.text ?? "";
    const page = text(join("app", "investment-process", "page.tsx"));
    expect(page).not.toMatch(/Value unlocks|icon: "unlock"/);
    const setups = page.slice(page.indexOf("const SETUPS"), page.indexOf("export default"));
    expect(setups.match(/title: "/g)).toHaveLength(2);
    expect(page).toContain('title: "Low-beta quality"');
    expect(page).toContain(
      'body: "Spin-offs, restructurings, mergers and index changes. Forced sellers and complex structures can set prices on mechanics, which provides opportunities for assets to reprice on fundamentals."',
    );
    expect(text(join("components", "cards.tsx"))).not.toContain('"unlock"');
    expect(text(join("app", "globals.css"))).toMatch(/\.setups \{[^}]*grid-template-columns: repeat\(2, 1fr\);/);
  });

  // Thierry 2026-11-30: on a phone or tablet the carousel's hidden side cards stay in place, never pushed aside where
  // they made the page wider than the screen.
  it("keeps the carousel's hidden cards inside a small screen", () => {
    const css = files.find((f) => f.path.endsWith(join("app", "globals.css")))?.text ?? "";
    const small = css.slice(css.indexOf("@media (max-width: 1180px) {"));
    const rule = small.match(/\.carousel-card\[data-place="prev"\] \{([^}]*)\}/)?.[1] ?? "";
    expect(rule).toMatch(/transform: scale\(0\.72\);/);
    expect(rule).not.toContain("translateX");
  });

  // Thierry 2026-11-30, second round: Research loses its rows of the newest three and the disclaimer under the portal
  // (the footer links the Disclaimer page), the cover strip is « Latest research »; the carousel swipes; the edge
  // figures replay every 10 s; Team and Contact carry his lines.
  it("carries Thierry's second round of 2026-11-30", () => {
    const text = (end: string) => files.find((f) => f.path.endsWith(end))?.text ?? "";
    const research = text(join("app", "research", "page.tsx"));
    expect(research).toContain("<h2>Latest research</h2>");
    expect(research).not.toMatch(/LatestResearch|Every report|All reports|DISCLAIMER/);
    expect(text(join("components", "chrome.tsx"))).toContain('{ href: "/disclaimer", label: "Disclaimer" }');
    expect(text(join("components", "card-carousel.tsx"))).toMatch(/onTouchStart[\s\S]*onTouchEnd/);
    expect(text(join("components", "edge-reveal.tsx"))).toMatch(/REPLAY_MS = 10_000/);
    expect(text(join("components", "edge-reveal.tsx"))).toContain('matchMedia("(prefers-reduced-motion: reduce)")');
    expect(text(join("app", "team", "page.tsx"))).toContain("Dualis Research is supported by a team of junior analysts and technologists.");
    expect(text(join("lib", "winnable.ts"))).toContain(`contact: "We'll get back to you as soon as possible."`);
  });

  // Kevin 2026-11-06: dark professional indigo, no light purple anywhere.
  it.each(["#eceaf5", "#f5f4f9", "#b9b2ea", "#8c82d8", "#e3e1ec"])("never paints the light purple %s", (hex) => {
    expect(files.filter((f) => f.text.toLowerCase().includes(hex)).map((f) => f.path)).toEqual([]);
  });

  // Kevin 2026-11-06: the inner pages stop copying Aurelion Research's blocks and lines.
  it.each(["What we publish", "Our investment framework", "every step is communicated", "See the research at work", "Global distribution", "Strategy snapshot", "Independent.", "From overlooked companies"])(
    "drops the Aurelion block %s",
    (line) => {
      expect(files.filter((f) => f.text.includes(line)).map((f) => f.path)).toEqual([]);
    },
  );
});
