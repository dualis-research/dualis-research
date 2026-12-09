import type { Metadata } from "next";
import { CtaBand } from "@/components/blocks";
import { CardCarousel } from "@/components/card-carousel";
import { Icon, type Card, type CardIcon } from "@/components/cards";
import { AsymmetryFigure, DispersionFigure, NetworkFigure } from "@/components/edge-figures";

export const metadata: Metadata = { title: "Investment Process" };

/**
 * Investment Process (« Company » until Kevin 2026-11-18, `/company` redirects) (Kevin 2026-11-06: « level up le professionalism, copie ce qui se fait de mieux chez les concurrents »):
 * Altas's photo hero and statement with three columns; what we look for as a card carousel, Inflections then three smaller setups (Thierry 2026-11-30) and three figures, each drawn as it scrolls into view (Thierry 2026-11-30); the « play winnable games » line.
 * Thierry 2026-11-06: no price vs value figure. Thierry 2026-11-09: no track record and no list of calls here (two
 * calls « makes it look like I've only got two things », the research portal holds them), and the line is unsigned
 * (« I haven't accomplished enough yet to start quoting myself »).
 */
/** Three pillars, each a subtitle and its line (Thierry 2026-11-30, his words). */
const PILLARS = [
  { key: "Edge first", body: "We operate as generalists, but we always look for markets and assets where we believe we have an edge." },
  { key: "Global Coverage", body: "We invest and trade assets globally, and conduct primary research anywhere from developed markets to frontier markets." },
  { key: "On the record", body: "We publish each call and our portfolio's track record; our incentives are directly aligned with our clients." },
] as const;

/**
 * What we look for, in Thierry's words (file of 2026-11-17): four cards flipped through as a carousel, then Inflections full
 * width and three smaller setups under « Primary Setups », then dispersion, asymmetry and the research web, each beside a figure with no words
 * (Kevin 2026-11-18; the third, Thierry 2026-11-30). The site never names where he lives.
 */
const LOOK_FOR: readonly Card[] = [
  {
    suit: "spade",
    icon: "small-caps",
    title: "Small caps",
    line: "Given the barriers to larger pools of capital, fewer institutional investors participate in small/micro-cap opportunities. The smaller number of sophisticated investors leads to an increased probability of mispricings.",
  },
  {
    suit: "heart",
    icon: "cycle",
    title: "Cyclical stocks",
    line: "Investors tend to extrapolate current earnings, so cyclicals look cheapest at the peak and most expensive at the trough. Many investors who are uncomfortable with top-down work avoid the space altogether, which leaves opportunities on both sides of the cycle.",
  },
  {
    suit: "club",
    icon: "globe",
    title: "Under-covered geographies",
    line: "Language barriers, local disclosure norms and thin sell-side or foreign coverage keep most global capital out of many non-western markets. Policy catalysts, such as governance reforms, can force re-ratings that domestic investors are slow to anticipate.",
  },
  {
    suit: "diamond",
    icon: "themes",
    title: "nth-order thematic effects",
    heading: (
      <>
        n<sup>th</sup>-order thematic effects
      </>
    ),
    line: "Crowded narratives are priced at the megacap level, but their second- and third-order effects across the value chain often aren’t priced as efficiently. Lesser-known themes in under-appreciated markets also tend to go unnoticed until the fundamentals begin to attract incremental buyers.",
  },
];

/** Inflections, the core setup, full width; under it three smaller setups (Thierry 2026-11-30, his words). */
const CORE_SETUP = {
  title: "Inflections",
  icon: "inflection",
  lead: "The core setup we look for.",
  body: [
    "Consensus often extrapolates a recent trend linearly, which can lead to turning points where the fundamentals get mispriced. Businesses priced for secular decline can re-rate sharply on structural improvement. Stocks priced on an aggressive growth story can de-rate sharply if growth slows.",
    "Operating inflections, technological inflections, and policy driven inflections can all drive incremental buyers/sellers as narratives evolve. At the tails, narratives and fundamentals reinforce each other, so outcomes are often more lopsided than consensus models assume, which can lead to higher alpha generation.",
  ],
} as const;

const SETUPS: readonly { title: string; icon: CardIcon; body: string }[] = [
  {
    title: "Value unlocks",
    icon: "unlock",
    body: "Companies with excess cash, non-core assets or a discount to the sum of their parts. A buyback, dividend, spin-off or sale can return that value to shareholders and close the gap.",
  },
  {
    title: "Low-beta quality",
    icon: "lever",
    body: "Steady, boring businesses can sometimes trade at a discount, especially in small caps where investors chase quicker returns. Adding moderate leverage to a durable, low-beta asset can beat the market with lower volatility.",
  },
  {
    title: "Special situations",
    icon: "target",
    body: "Spin-offs, restructurings, mergers and index changes. Forced sellers and complex structures can set prices on mechanics, not fundamentals.",
  },
];

export default function InvestmentProcess() {
  return (
    <>
      <section className="photo-hero">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/img/company-hero.jpg" alt="" aria-hidden="true" />
        <div className="photo-hero-veil" />
        <div className="wrap photo-hero-inner">
          <p className="band-label">Investment Process</p>
          <h1>Independent equity research</h1>
          <p>Constantly on the lookout for asymmetric opportunities where we feel we have the most edge.</p>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <p className="statement">We look for gaps in expectations and fundamentals, where the rate of change in fundamentals is mispriced.</p>
          <div className="pillars">
            {PILLARS.map((p) => (
              <p key={p.key}>
                <strong>{p.key}</strong> {p.body}
              </p>
            ))}
          </div>
        </div>
      </section>

      <section className="section deep tables">
        <div className="wrap">
          <div className="tables-head">
            <div>
              <h2 className="h-bold">What we look for</h2>
              <p className="tables-intro">
                We look for markets where we believe we have edge. Our small scale and willingness to hunt where institutions won’t provide us opportunities. We play at
                tables where competition is sparse.
              </p>
            </div>
          </div>
          <CardCarousel cards={LOOK_FOR} />
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <h2 className="h-bold">Primary Setups</h2>
          <article className="setup-core">
            <h3>
              <Icon name={CORE_SETUP.icon} className="setup-icon" />
              {CORE_SETUP.title}
            </h3>
            <p>
              <strong>{CORE_SETUP.lead}</strong> {CORE_SETUP.body[0]}
            </p>
            <p>{CORE_SETUP.body[1]}</p>
          </article>
          <div className="setups">
            {SETUPS.map((s) => (
              <article key={s.title}>
                <h3>
                  <Icon name={s.icon} className="setup-icon" />
                  {s.title}
                </h3>
                <p>{s.body}</p>
              </article>
            ))}
          </div>
          <div className="edge-panel">
            <p>We look for opportunities with a low dispersion of outcomes. The wider the range of possible outcomes, the more difficult it is to size a probability adjusted bet.</p>
            <DispersionFigure />
            <p>We look for asymmetric bets where the upside is skewed in our favor relative to the potential downside of our trades.</p>
            <AsymmetryFigure />
            <p>Our research focuses on understanding how businesses and systems are misunderstood by the market. When incremental information is released that refutes this misunderstanding, the existing paradigm collapses and the asset is repriced according to a new understanding.</p>
            <NetworkFigure />
          </div>
        </div>
      </section>

      <section className="section">
        <figure className="wrap founder-quote">
          <blockquote>We seek to play winnable games. The best odds sit at the least competitive tables.</blockquote>
        </figure>
      </section>

      <CtaBand title="Read the research" body="Every report, newest first, with the record behind each call." href="/research" cta="Open the research" />
    </>
  );
}
