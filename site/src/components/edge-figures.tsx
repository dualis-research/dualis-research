import type { CSSProperties } from "react";
import { EdgeReveal } from "./edge-reveal";

/**
 * Three figures for Investment Process, with no words (Kevin 2026-11-18, after Thierry's file of 2026-11-17; the third
 * and the motion, Thierry 2026-11-30). Each plays as it scrolls into view, then every 10 s (`EdgeReveal`); the SVG as written is
 * the final shape, which a visitor asking for reduced motion sees at once. Shapes only, no data, indigo palette.
 * Dispersion: a small dark dense circle grows, then stops; a paler striped ring grows out of it, then a light grey
 * dotted one out of that; the dots show on the outer ring only (ring 2 is opaque over them, its stripes on white). Asymmetry: from nothing, the dense upside above the axis and the pale, shallower downside
 * below it grow together. Research web: a hub, then ring after ring of nodes joining the nodes inside them, then the hollow nodes collapse into the
 * filled ones (`NetworkFigure`).
 */
export function DispersionFigure() {
  return (
    <EdgeReveal>
      <svg className="edge-figure ef-dispersion" viewBox="0 0 540 260" role="img" aria-label="A small dense core with two paler rings growing out of it, each wider and paler than the last">
        <defs>
          <pattern id="ef-stripes" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="7" stroke="var(--brand)" strokeWidth="2.4" strokeOpacity="0.55" />
          </pattern>
          <pattern id="ef-dots" width="9" height="9" patternUnits="userSpaceOnUse">
            <circle cx="4.5" cy="4.5" r="1.4" fill="var(--muted)" fillOpacity="0.55" />
          </pattern>
        </defs>
        <g className="ef-ring ef-ring-3">
          <circle cx="270" cy="130" r="120" fill="var(--rule)" fillOpacity="0.55" />
          <circle cx="270" cy="130" r="120" fill="url(#ef-dots)" />
        </g>
        <g className="ef-ring ef-ring-2">
          <circle cx="270" cy="130" r="76" fill="#fff" />
          <circle cx="270" cy="130" r="76" fill="var(--brand)" fillOpacity="0.2" />
          <circle cx="270" cy="130" r="76" fill="url(#ef-stripes)" />
        </g>
        <circle className="ef-core" cx="270" cy="130" r="34" fill="var(--brand)" />
      </svg>
    </EdgeReveal>
  );
}

export function AsymmetryFigure() {
  return (
    <EdgeReveal>
      <svg className="edge-figure ef-asymmetry" viewBox="0 0 540 260" role="img" aria-label="Returns above the axis grow dense and large over time, losses below it stay pale and shallow">
        <g className="ef-grow">
          <path d="M70 165C230 158 380 110 510 22V165Z" fill="var(--brand)" />
          <path d="M70 165C240 170 390 190 510 222V165Z" fill="var(--brand)" fillOpacity="0.16" />
        </g>
        <path d="M70 14V246M70 165H524" fill="none" stroke="var(--ink)" strokeWidth="1.5" />
      </svg>
    </EdgeReveal>
  );
}

/** Each ring of the web appears this long after the one inside it. */
const RING_STEP = 0.55;
/** Seconds after the play starts when the misunderstood system collapses: the web is built by ~2.2 s and holds until then. */
const COLLAPSE_AT = 3.6;
const delay = (ring: number) => ({ "--d": `${(ring * RING_STEP).toFixed(2)}s` }) as CSSProperties;
const isTrue = (i: number) => WEB_TRUE.includes(i);

/** The filled node a hollow one falls toward as the web collapses: the nearest one. */
export function fallTarget(i: number): number {
  const [, x, y] = WEB_NODES[i];
  let best = WEB_TRUE[0];
  for (const t of WEB_TRUE) {
    const [, tx, ty] = WEB_NODES[t];
    const [, bx, by] = WEB_NODES[best];
    if ((tx - x) ** 2 + (ty - y) ** 2 < (bx - x) ** 2 + (by - y) ** 2) best = t;
  }
  return best;
}

/**
 * The research web (the owner, 2026-12-09): the filled indigo nodes are the true system, the hollow white ones the
 * misunderstood system the market built around it. The web builds ring by ring, holds, then the hollow nodes fall into
 * their nearest filled node and every line touching them fades, leaving the filled nodes joined by their own lines. The
 * SVG as written is that collapsed web (reduced motion); the build and the collapse live in CSS.
 */
export function NetworkFigure() {
  return (
    <EdgeReveal>
      <svg className="edge-figure ef-network" viewBox="0 0 540 260" role="img" aria-label="A web of connected nodes; the hollow nodes around it collapse, leaving the filled nodes joined to each other">
        {WEB_EDGES.map(([a, b]) => {
          const [ra, xa, ya] = WEB_NODES[a];
          const [rb, xb, yb] = WEB_NODES[b];
          const kind = isTrue(a) && isTrue(b) ? "true" : "false";
          const style = { ...delay(Math.max(ra, rb) - 0.6), "--c": `${COLLAPSE_AT}s` } as CSSProperties;
          return <line key={`${a}-${b}`} className={`ef-edge ef-edge-${kind}`} style={style} x1={xa} y1={ya} x2={xb} y2={yb} pathLength={1} />;
        })}
        {WEB_NODES.map(([ring, x, y], i) => {
          if (isTrue(i)) return null;
          const [, tx, ty] = WEB_NODES[fallTarget(i)];
          const fall = { "--dx": `${tx - x}px`, "--dy": `${ty - y}px`, "--c": `${(COLLAPSE_AT + 0.2 + (3 - ring) * 0.08).toFixed(2)}s` } as CSSProperties;
          return (
            <g key={i} className="ef-fall" style={fall}>
              <circle className="ef-node ef-node-false" style={delay(ring)} cx={x} cy={y} r={RADIUS[ring]} />
            </g>
          );
        })}
        {WEB_TRUE.map((i) => {
          const [ring, x, y] = WEB_NODES[i];
          return <circle key={i} className="ef-node" style={delay(ring)} cx={x} cy={y} r={ring === 3 ? 4.6 : RADIUS[ring]} />;
        })}
      </svg>
    </EdgeReveal>
  );
}

const RADIUS = [9, 6.5, 5, 4];

/** The web's nodes: ring (0 = the hub) and position; drawn on ellipses around the hub, outer rings wider. */
export const WEB_NODES: readonly (readonly [ring: number, x: number, y: number])[] = [
  [0, 270, 130],
  [1, 270, 84],
  [1, 344, 116],
  [1, 316, 167],
  [1, 224, 167],
  [1, 196, 116],
  [2, 324, 45],
  [2, 413, 92],
  [2, 418, 161],
  [2, 337, 212],
  [2, 216, 215],
  [2, 127, 168],
  [2, 122, 99],
  [2, 203, 48],
  [3, 302, 13],
  [3, 421, 41],
  [3, 492, 96],
  [3, 493, 163],
  [3, 422, 219],
  [3, 304, 247],
  [3, 174, 237],
  [3, 75, 194],
  [3, 38, 130],
  [3, 74, 67],
  [3, 173, 23],
];
/**
 * The true system: the filled nodes, spread from the hub to the figure's edges, connected among themselves by
 * WEB_EDGES alone (a test checks). Every other node is hollow and collapses.
 */
export const WEB_TRUE: readonly number[] = [0, 2, 4, 7, 9, 11, 12, 16, 19, 21, 24];
/** Pairs of node indexes; the line belongs to the ring of its outer node. */
export const WEB_EDGES: readonly (readonly [number, number])[] = [
  [0, 1],
  [0, 2],
  [0, 3],
  [0, 4],
  [0, 5],
  [1, 6],
  [1, 13],
  [2, 6],
  [2, 7],
  [2, 8],
  [2, 9],
  [3, 7],
  [3, 8],
  [3, 9],
  [4, 10],
  [4, 11],
  [4, 12],
  [4, 19],
  [5, 10],
  [5, 11],
  [5, 12],
  [5, 13],
  [6, 7],
  [6, 14],
  [6, 15],
  [7, 8],
  [7, 9],
  [7, 15],
  [7, 16],
  [7, 17],
  [8, 9],
  [8, 16],
  [8, 17],
  [8, 18],
  [9, 18],
  [9, 19],
  [10, 11],
  [10, 19],
  [10, 20],
  [11, 12],
  [11, 20],
  [11, 21],
  [11, 22],
  [11, 23],
  [12, 13],
  [12, 21],
  [12, 22],
  [12, 23],
  [12, 24],
  [13, 14],
  [13, 24],
  [14, 15],
  [15, 16],
  [16, 17],
  [17, 18],
  [18, 19],
  [20, 21],
  [21, 22],
  [22, 23],
  [23, 24],
];
