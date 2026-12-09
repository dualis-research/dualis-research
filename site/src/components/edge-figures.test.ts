import { describe, expect, it } from "vitest";
import { WEB_EDGES, WEB_NODES, WEB_TRUE, fallTarget } from "./edge-figures";

describe("research web", () => {
  it("keeps the filled nodes connected by their own lines after the collapse", () => {
    const seen = new Set([WEB_TRUE[0]]);
    const queue = [WEB_TRUE[0]];
    while (queue.length) {
      const n = queue.shift()!;
      for (const [a, b] of WEB_EDGES) {
        const m = a === n ? b : b === n ? a : -1;
        if (m >= 0 && WEB_TRUE.includes(m) && !seen.has(m)) {
          seen.add(m);
          queue.push(m);
        }
      }
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([...WEB_TRUE].sort((a, b) => a - b));
  });

  it("spreads the filled nodes out to the figure's edges, with hollow nodes around them", () => {
    const outer = WEB_TRUE.filter((i) => WEB_NODES[i][0] === 3);
    expect(outer.length).toBeGreaterThanOrEqual(3);
    const xs = WEB_TRUE.map((i) => WEB_NODES[i][1]);
    expect(Math.min(...xs)).toBeLessThan(100);
    expect(Math.max(...xs)).toBeGreaterThan(440);
    for (const i of outer) expect(WEB_EDGES.some(([a, b]) => (a === i || b === i) && !WEB_TRUE.includes(a === i ? b : a))).toBe(true);
  });

  it("drops every hollow node into a filled one", () => {
    for (let i = 0; i < WEB_NODES.length; i++) if (!WEB_TRUE.includes(i)) expect(WEB_TRUE).toContain(fallTarget(i));
  });
});
