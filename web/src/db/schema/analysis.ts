import { doublePrecision, index, integer, jsonb, real, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { gold } from "./gold";
import { silver } from "./silver";

/**
 * The analysis of a ticker: steps A to E of docs/architecture.md (Kevin 2026-11-25), nothing else. Common objects
 * (`driver_events`, `price_moves`, `fair_values`) -> A Price Driver Candidates and B Price Drivers (`kpi_drivers`) ->
 * C Narrative (`narratives`: side, confidence, one belief per Price Driver that explains it) -> D Reversal
 * (`kpi_drivers.reversal`) -> E Signal (`signals`). Tables of older designs stay below as unread history.
 */

/** Driver Category: Thierry's own Substack sections, a fixed catalogue. */
export const DRIVER_CATEGORIES = [
  "Industry & cycle",
  "Business economics",
  "Consensus expectations",
  "Balance sheet & capital",
  "Management & insiders",
  "Corporate events",
  "Macro & policy",
] as const;
export type DriverCategory = (typeof DRIVER_CATEGORIES)[number];

/**
 * What a news item does to a Narrative Driver, what a driver's news add up to, and where the whole narrative stands
 * (Kevin 2026-11-06). reversal = the reason the market holds turns against it (shown "Inflection" when the price sits
 * below fair value, "Crack" above); continuation = it strengthens the reason; noise = it does not touch it;
 * too-old = a news item from before the market adopted its current story (`narrative-since`): never judged, never a signal.
 */
export type EvidenceEffect = "reversal" | "continuation" | "noise" | "too-old";
export type Strength = "strong" | "weak" | "noise";
/** The five tags, strongest reversal first: `<effect>:<strength>` or `noise`. */
export const NARRATIVE_TAGS = ["reversal:strong", "reversal:weak", "noise", "continuation:weak", "continuation:strong"] as const;
export type NarrativeTag = (typeof NARRATIVE_TAGS)[number];
export function parseTag(tag: string): { effect: EvidenceEffect; strength: Strength } {
  if (tag === "noise") return { effect: "noise", strength: "noise" };
  const [effect, strength] = tag.split(":");
  if (!NARRATIVE_TAGS.includes(tag as NarrativeTag)) throw new Error(`"${tag}" is not one of ${NARRATIVE_TAGS.join(", ")}`);
  return { effect: effect as EvidenceEffect, strength: strength as Strength };
}
/** One news item judged against one driver. */
export type EvidenceVerdict = { driverId: string; side?: ThesisSide; rank: number; effect: EvidenceEffect; strength: Strength; probability: number; why: string | null; citedSentence: string | null; judgmentId: string; pricedIn?: PricedIn | null };
export type SignalKind = "BUY" | "SELL" | "none";
/** How much of a news item's (or a driver's) turn the price has already moved, as the judge reads it. */
export type PricedIn = "none" | "partly" | "fully";
export const PRICED_IN: readonly PricedIn[] = ["none", "partly", "fully"];

/**
 * The side of a ticker's ONE narrative (Kevin 2026-11-24): `long` = the PESSIMISTIC story the market holds (the price
 * sits below what the business is worth; a Price Driver turning against it is an inflection, a BUY); `short` = the
 * OPTIMISTIC story (a turn against it is a crack, a SELL). The analysis LLM decides it, reading the price, the fair
 * value (base, low, high) and its history: never a coded rule on where the price sits.
 */
export type ThesisSide = "long" | "short";
export const THESIS_SIDES: readonly ThesisSide[] = ["long", "short"];

/** Chart spec the model picks: series keys from the catalogue of stored series (`analysis/series.ts`). */
export type ExhibitSpec = { title: string; chart: "bar" | "line"; series: string[]; takeaway: string };
/** One point of an exhibit, read from gold: period + one value per series key (null = not published for that period). */
export type ExhibitPoint = { period: string; values: Record<string, number | null> };
export type ExhibitSeries = { key: string; label: string; unit: "currency" | "ratio" | "multiple" | "per-share" | "count"; currency: string | null; sources: string[] };

/** Every analysis Claude wrote (append-only, one per ticker x input hash). The latest per ticker is current. */
export const analyses = silver.table(
  "analyses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    symbol: text("symbol").notNull(),
    /** The side the analysis chose for its narrative. Rows before analysis@v10 (two theses in parallel, a coded side) are history: never read. */
    side: text("side").$type<ThesisSide>(),
    /** Hash of everything the analysis read: same inputs, never asked twice. */
    inputHash: text("input_hash").notNull(),
    /** Parsed answer: fair value, narrative, drivers with exhibit specs, report. */
    analysis: jsonb("analysis").$type<AnalysisAnswer>().notNull(),
    report: text("report").notNull(),
    /** Narrative Rationale (analysis@v2+): why the market holds the story, each claim citing its sources. */
    rationale: jsonb("rationale").$type<RationaleAnswer>(),
    model: text("model").notNull(),
    bronzeId: uuid("bronze_id").notNull(),
    /** Quote the analysis was written against. */
    quote: doublePrecision("quote"),
    quoteDate: text("quote_date"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("analyses_symbol").on(t.symbol, t.createdAt)],
);

/** A rationale source: an Exhibit (by number), an Evidence item (headline), a reported figure (series key + period), the price path (month). */
export type RationaleSource = { type: "exhibit" | "evidence" | "figure" | "price"; ref: string; label: string };
export type RationaleClaim = { text: string; drivers: number[]; sources: RationaleSource[] };
export type RationaleAnswer = { summary: string; claims: RationaleClaim[]; exhibits: ExhibitSpec[] };

export type AnalysisAnswer = {
  /** Up to analysis@v4 the analysis wrote the fair value; since v5 the `valuation` dimension does (the pyramid). */
  fairValue?: { value: number; currency: string; method: string; label?: string | null; inputs: { label: string; value: number; period: string }[] };
  /** analysis@v10+: the side of the story, decided by the model, and why in one sentence. Absent on older rows (never read). */
  side?: ThesisSide;
  sideWhy?: string | null;
  /** analysis@v12+ (step C): how confident the model is that the market holds this narrative. Absent on older rows (not read yet). */
  confidence?: Strength;
  narrative: string;
  narrativeDetail?: string | null;
  /** analysis@v13+: why these Price Drivers, among all, carry the story (one sentence). */
  driversWhy?: string | null;
  /**
   * analysis@v11+ (Kevin 2026-11-24, one chain): for EACH trusted Price Driver (`kpiDriverId` = its `gold.kpi_drivers`
   * id), ONE sentence of what the market believes about it; stored on the Price Driver (`market_belief`).
   */
  beliefs?: { kpiDriverId: string; belief: string }[];
  /** HISTORY (analysis@v10 and before): Narrative Drivers with invented titles, categories and exhibits. A v10 row reads as beliefs from its summary until rewritten. */
  drivers?: { kpiDriverId?: string | null; category: DriverCategory; title: string; summary?: string | null; text: string; exhibits: ExhibitSpec[]; moveIds?: string[] }[];
};

const rebuiltAt = timestamp("rebuilt_at", { withTimezone: true }).notNull().defaultNow();

/** Fair Value per ticker: Thierry's number when he typed one, else Claude's, with its one-line method. */
/**
 * A figure computed in the reporting currency and shown in the quote currency (a dual-listed company: CAD statements,
 * USD listing). The figure in its own currency, the rate (quote currency per 1 reporting currency), its date and source.
 */
export type FxConversion = { from: string; to: string; rate: number; date: string; source: string; value: number; low: number | null; high: number | null };

export const fairValues = gold.table("fair_values", {
  symbol: text("symbol").primaryKey(),
  value: doublePrecision("value").notNull(),
  currency: text("currency"),
  /** Range of the Valuation Report (weighted low / high of the methods); null when Thierry's number wins. */
  low: doublePrecision("low"),
  high: doublePrecision("high"),
  /** One line: the weighted methods ("EV/EBITDA 40%, DCF 35%, P/E 25%"), or Thierry's basis. */
  method: text("method"),
  /** The method in a few words, no arithmetic ("5.9x EV/EBITDA, 4-year median"); `method` = the full calculation (item panel). */
  label: text("label"),
  /** "thierry" (his console edit) or "claude". */
  author: text("author").$type<"thierry" | "claude">().notNull(),
  /** Claude's own figure, kept when Thierry's wins. */
  claudeValue: doublePrecision("claude_value"),
  claudeMethod: text("claude_method"),
  /** The figures Claude's method used, as given to it from gold. */
  inputs: jsonb("inputs").$type<{ label: string; value: number; period: string }[]>().notNull(),
  /** = silver.analyses.id of Claude's version. */
  version: uuid("version"),
  asOf: timestamp("as_of", { withTimezone: true }),
  /** Set when the valuation's currency differs from the quote's: value / low / high above are converted (EV-FX-1110). */
  conversion: jsonb("conversion").$type<FxConversion>(),
  rebuiltAt,
});
export type GoldFairValue = typeof fairValues.$inferSelect;

/** Narrative: why the price sits where it does vs the fair value, so far. One paragraph. */
export const narratives = gold.table("narratives", {
  /** `<symbol>:<side>`: ONE narrative per ticker, its side decided by the analysis. */
  id: text("id").primaryKey(),
  symbol: text("symbol").notNull(),
  side: text("side").$type<ThesisSide>().notNull(),
  /** Why the model reads the story as pessimistic (long) or optimistic (short), in one sentence. */
  sideWhy: text("side_why"),
  /** Step C's confidence that the market holds this narrative: strong | weak | noise (null = written before step C read it). Steps D and E run only on weak or strong. */
  confidence: text("confidence").$type<Strength>(),
  /** ONE plain sentence (Kevin: « phrase simple: sujet verbe complément »). */
  text: text("text").notNull(),
  /** The longer why (3-5 sentences, figures), for the item panel. */
  detail: text("detail"),
  /** Why these Price Drivers, among all, carry the story (one sentence; null on a narrative written before analysis@v13). */
  driversWhy: text("drivers_why"),
  /** Hash of the narrative and its drivers' words: a rewrite with the same words keeps every judgment built on it. */
  version: text("version").notNull(),
  asOf: timestamp("as_of", { withTimezone: true }).notNull(),
  rebuiltAt,
});
export type GoldNarrative = typeof narratives.$inferSelect;

/**
 * HISTORY, unread since 2026-11-24 (one chain: the narrative states one belief per Price Driver on `gold.kpi_drivers.market_belief`, each news item is read once by the Reversal); the table stays as written, nothing writes it. Was: Narrative Rationale (Kevin 2026-11-05: « une AI qui donne le rationnel derrière cette narrative »): why the market holds
 * the story, built on the evidence (price path, 5 years of reported numbers, consensus, the news that shaped it). Each
 * claim names the drivers it rests on and cites its sources; its own exhibits sit in gold.exhibits with driver id
 * `<symbol>:rationale`.
 */
export const narrativeRationales = gold.table("narrative_rationales", {
  /** `<symbol>:<side>`. */
  id: text("id").primaryKey(),
  symbol: text("symbol").notNull(),
  side: text("side").$type<ThesisSide>().notNull(),
  /** One or two sentences: the rationale in short. */
  summary: text("summary").notNull(),
  claims: jsonb("claims").$type<RationaleClaim[]>().notNull(),
  exhibitIds: text("exhibit_ids").array().notNull(),
  version: text("version").notNull(),
  asOf: timestamp("as_of", { withTimezone: true }).notNull(),
  rebuiltAt,
});
export type GoldNarrativeRationale = typeof narrativeRationales.$inferSelect;

/**
 * HISTORY, unread since 2026-11-24 (one chain: the narrative states one belief per Price Driver on `gold.kpi_drivers.market_belief`, each news item is read once by the Reversal); the table stays as written, nothing writes it. Was: Narrative Driver (Kevin 2026-11-24): what the market believes about ONE trusted Price Driver (`kpiDriverId`), i.e. why
 * it holds the narrative on it. One per trusted Price Driver, never a reason the analysis invents; each in ONE Driver
 * Category the analysis assigns. id = `<symbol>:<side>:<rank>`.
 */
export const narrativeDrivers = gold.table(
  "narrative_drivers",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    side: text("side").$type<ThesisSide>().notNull(),
    rank: integer("rank").notNull(),
    category: text("category").$type<DriverCategory>().notNull(),
    title: text("title").notNull(),
    /** ONE plain sentence shown under the title; `text` = the full description (item panel). */
    summary: text("summary"),
    text: text("text").notNull(),
    /** The Price Driver it is about (`gold.kpi_drivers.id`); null only on rows written before analysis@v10. */
    kpiDriverId: text("kpi_driver_id"),
    /** The unusual weeks (`gold.price_moves` ids) its Price Driver explains (test B): what made it a driver. */
    moveIds: text("move_ids").array().notNull().default([]),
    version: text("version").notNull(),
    rebuiltAt,
  },
  (t) => [index("gold_narrative_drivers_symbol").on(t.symbol)],
);
export type GoldNarrativeDriver = typeof narrativeDrivers.$inferSelect;

/** HISTORY, unread since 2026-11-24 (one chain: the narrative states one belief per Price Driver on `gold.kpi_drivers.market_belief`, each news item is read once by the Reversal); the table stays as written, nothing writes it. Was: Exhibit, a chart bound to stored series, its data read from gold at rebuild. id = `<driver id>:<rank>`. */
export const exhibits = gold.table(
  "exhibits",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    driverId: text("driver_id").notNull(),
    rank: integer("rank").notNull(),
    /** Report numbering: EXHIBIT 1, 2... across the ticker. */
    number: integer("number").notNull(),
    title: text("title").notNull(),
    chart: text("chart").$type<"bar" | "line">().notNull(),
    series: jsonb("series").$type<ExhibitSeries[]>().notNull(),
    points: jsonb("points").$type<ExhibitPoint[]>().notNull(),
    takeaway: text("takeaway").notNull(),
    sources: text("sources").array().notNull(),
    rebuiltAt,
  },
  (t) => [index("gold_exhibits_symbol").on(t.symbol)],
);
export type GoldExhibit = typeof exhibits.$inferSelect;

/**
 * HISTORY, unread since 2026-11-24 (one chain: the narrative states one belief per Price Driver on `gold.kpi_drivers.market_belief`, each news item is read once by the Reversal); the table stays as written, nothing writes it. Was: Evidence, every news item and filing of the last 12 months, judged against EACH Narrative Driver (`verdicts`).
 * driver_id / effect / strength / why = its strongest verdict (what ranks the item). id = `<symbol>|<news|filing>:<item id>`.
 */
export const evidence = gold.table(
  "evidence",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    /** The driver of the strongest verdict; null when the item is noise for every driver. */
    driverId: text("driver_id"),
    effect: text("effect").$type<EvidenceEffect>().notNull(),
    strength: text("strength").$type<Strength>().notNull(),
    probability: real("probability").notNull(),
    why: text("why"),
    citedSentence: text("cited_sentence"),
    exhibitId: text("exhibit_id"),
    kind: text("kind").$type<"news" | "filing">().notNull(),
    headline: text("headline").notNull(),
    url: text("url"),
    publisher: text("publisher"),
    eventDay: text("event_day").notNull(),
    eventAt: timestamp("event_at", { withTimezone: true }).notNull(),
    /** The article or filing behind it (one of the two). */
    newsItemIds: uuid("news_item_ids").array().notNull().default([]),
    filingIds: uuid("filing_ids").array().notNull().default([]),
    sources: text("sources").array().notNull().default([]),
    judgmentId: uuid("judgment_id").notNull(),
    /** One verdict per driver, in rank order. */
    verdicts: jsonb("verdicts").$type<EvidenceVerdict[]>().notNull(),
    rebuiltAt,
  },
  (t) => [index("gold_evidence_symbol").on(t.symbol, t.eventAt)],
);
export type GoldEvidence = typeof evidence.$inferSelect;

/**
 * HISTORY, unread since 2026-11-24 (the `narrative-state` dimension is deleted: each Price Driver's reversal lives in
 * `gold.kpi_drivers.reversal`, the signal reads it). The table stays as written; nothing reads or writes it.
 */
export const narrativeStates = gold.table(
  "narrative_states",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    side: text("side").$type<ThesisSide>().notNull(),
    level: text("level").$type<"driver" | "thesis">().notNull(),
    driverId: text("driver_id"),
    effect: text("effect").$type<EvidenceEffect>().notNull(),
    strength: text("strength").$type<Strength>().notNull(),
    why: text("why"),
    probability: real("probability").notNull(),
    /** The Evidence the verdict rests on (driver: its non-noise news; ticker: the reversals behind it). */
    evidenceIds: text("evidence_ids").array().notNull(),
    /** Driver level: the current state in 4-5 words with its number (« YTD margin 30% vs 2023 »), as the judge writes it. */
    headline: text("headline"),
    /** The day the current state started (the first news of the turn), as the judge reads it. */
    since: text("since"),
    /** How much of that turn the price has already moved. */
    pricedIn: text("priced_in").$type<PricedIn>(),
    /** Thesis level only: the signal this thesis gives NOW (strong / weak) or none, decided by the judge. */
    signal: text("signal").$type<Strength>(),
    /** Driver level (driver-state@v5): does the change last (Structural) or not (Temporary); n-a when nothing turns. */
    durability: text("durability").$type<Durability>(),
    /** Driver level: the figure that changed, from -> to, and the judge's word on its size. */
    magnitude: jsonb("magnitude").$type<Magnitude>(),
    /** Driver level: ONE short sentence for the top of the driver panel: the business cause, whether it lasts, how big. */
    reason: text("reason"),
    /** Driver level: the full why, management's words quoted; each quote in `citations`. */
    explanation: text("explanation"),
    /** Driver level: the document pages the explanation quotes, each quote checked as printed on its page. */
    citations: jsonb("citations").$type<DocCitation[]>().notNull().default([]),
    /** null for a thesis with no driver the market trades on: no call was made (driver-confidence). */
    judgmentId: uuid("judgment_id"),
    /** When the judge made this verdict (never the time of the run that re-read it). */
    asOf: timestamp("as_of", { withTimezone: true }).notNull(),
    rebuiltAt,
  },
  (t) => [index("gold_narrative_states_symbol").on(t.symbol)],
);
export type GoldNarrativeState = typeof narrativeStates.$inferSelect;

/**
 * Thierry 2026-11-17: an inflection is a change in the business that LASTS as the market projects it (Structural); a
 * one-off contract, a commodity input, demand pulled forward or over-earning is Temporary (weak at most).
 */
export const DURABILITIES = ["structural", "temporary", "n-a"] as const;
export type Durability = (typeof DURABILITIES)[number];
/**
 * How big the change is: the figure, from -> to, the change, and whether it is big enough to move the stock. `series` =
 * the stored series it was read on, always one of its driver's own (PR-E, driver-state@v7); absent on older readings.
 */
export type Magnitude = { figure: string; series?: string | null; from: string | null; to: string | null; change: string | null; size: "material" | "small" };
/** A sentence quoted from a stored company document page (`gold.documents`, `gold.document_pages`). */
export type DocCitation = { documentId: string; page: number; quote: string; title?: string | null; filedAt?: string | null };

/** The narrative's reading kept on the ticker's signal (one entry): its side, and whether a Price Driver turns against it. */
export type ThesisReading = { side: ThesisSide; signal: Strength; effect: EvidenceEffect; strength: Strength; why: string | null; since: string | null };

/**
 * Signal per ticker = step E's output (one stored LLM judgment, `silver.judgments` kind `signal`): given the narrative
 * (C) and each Price Driver's reading (D), is the narrative turning? `strength` strong | weak | noise; a pessimistic
 * narrative turning gives a BUY, an optimistic one a SELL; noise = no signal. `why` = E's sentence.
 */
export const signals = gold.table("signals", {
  symbol: text("symbol").primaryKey(),
  signal: text("signal").$type<SignalKind>().notNull(),
  strength: text("strength").$type<Strength>().notNull(),
  /** The thesis the signal comes from (null = no signal). */
  side: text("side").$type<ThesisSide>(),
  /** Why, in the judge's words (the signalling thesis; or why none surfaces). */
  why: text("why"),
  /** Every current thesis' reading: one outside the fair value range, two inside. */
  theses: jsonb("theses").$type<ThesisReading[]>().notNull().default([]),
  fairValue: doublePrecision("fair_value"),
  fairValueMethod: text("fair_value_method"),
  /** Short method label ("5.9x EV/EBITDA, 4-year median"); the method above is the full calculation. */
  fairValueLabel: text("fair_value_label"),
  currency: text("currency"),
  quote: doublePrecision("quote"),
  quoteDate: text("quote_date"),
  /** quote / fair value - 1 (negative = below fair value). */
  gapPct: doublePrecision("gap_pct"),
  /** The events behind the signal (`gold.driver_events` ids): those its reversal cites as a leading indicator, newest first (old rows: Evidence ids, same `<symbol>|<kind>:<id>` grammar). */
  evidenceIds: text("evidence_ids").array().notNull(),
  /** Since when the ticker has this signal and strength. */
  since: timestamp("since", { withTimezone: true }).notNull(),
  rebuiltAt,
});
export type GoldSignal = typeof signals.$inferSelect;

/** Every Signal state ever computed per ticker (append on change only): the history Signal Changes come from. */
export const signalStates = silver.table(
  "signal_states",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    symbol: text("symbol").notNull(),
    signal: text("signal").$type<SignalKind>().notNull(),
    strength: text("strength").$type<Strength>().notNull(),
    evidenceIds: text("evidence_ids").array().notNull(),
    gapPct: doublePrecision("gap_pct"),
    at: timestamp("at", { withTimezone: true }).notNull(),
    /** First state of a ticker = baseline: never a Signal Change. */
    baseline: integer("baseline").notNull().default(0),
    /** Update Note (Claude, once per change); null on the baseline. */
    updateNote: text("update_note"),
    model: text("model"),
    /** Prompt version of the note (`NOTE_VERSION`): an older one is written again once. */
    noteVersion: text("note_version"),
  },
  (t) => [index("signal_states_symbol").on(t.symbol, t.at)],
);

/** Signal Change: a ticker's signal or strength changed after its baseline, with its Update Note. */
export const signalChanges = gold.table(
  "signal_changes",
  {
    /** = silver.signal_states.id of the new state. */
    id: uuid("id").primaryKey(),
    symbol: text("symbol").notNull(),
    fromSignal: text("from_signal").$type<SignalKind>().notNull(),
    toSignal: text("to_signal").$type<SignalKind>().notNull(),
    fromStrength: text("from_strength").$type<Strength>().notNull(),
    toStrength: text("to_strength").$type<Strength>().notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    updateNote: text("update_note"),
    evidenceIds: text("evidence_ids").array().notNull(),
    rebuiltAt,
  },
  (t) => [index("gold_signal_changes_at").on(t.at), index("gold_signal_changes_symbol").on(t.symbol, t.at)],
);
export type GoldSignalChange = typeof signalChanges.$inferSelect;

/**
 * Live test, signal events (Kevin 2026-11-09): every reading of a ticker's signal at its exact time, the first one
 * included (signal_changes skips that baseline), so the page shows when we said weak / strong inflection or crack, when
 * we changed it and when we removed it. = silver.signal_states, rebuilt by `signals`.
 */
export const signalEvents = gold.table(
  "signal_events",
  {
    /** = silver.signal_states.id. */
    id: uuid("id").primaryKey(),
    symbol: text("symbol").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    signal: text("signal").$type<SignalKind>().notNull(),
    strength: text("strength").$type<Strength>().notNull(),
    /** The reading before (null on the first one). */
    fromSignal: text("from_signal").$type<SignalKind>(),
    fromStrength: text("from_strength").$type<Strength>(),
    updateNote: text("update_note"),
    rebuiltAt,
  },
  (t) => [index("gold_signal_events_at").on(t.at)],
);
export type GoldSignalEvent = typeof signalEvents.$inferSelect;

/**
 * Live test, positions: one per signal reading that is a BUY (long) or a SELL (short); the next reading of the ticker
 * closes it, whatever it is (none, the other side, or the same side at another strength: weak -> strong closes the weak
 * position and opens a strong one, Kevin 2026-11-09). Entry and exit at the last close the ticker's market had printed
 * at the signal time; an open position is marked to the latest close. No trading costs. Rebuilt by `signals`.
 */
export const livePositions = gold.table(
  "live_positions",
  {
    /** = silver.signal_states.id of the reading that opened it. */
    id: uuid("id").primaryKey(),
    symbol: text("symbol").notNull(),
    side: text("side").$type<"long" | "short">().notNull(),
    strength: text("strength").$type<"strong" | "weak">().notNull(),
    openedAt: timestamp("opened_at", { withTimezone: true }).notNull(),
    /** Null while open. */
    closedAt: timestamp("closed_at", { withTimezone: true }),
    /** Null when no price was stored before the signal. `*_date` = the trading day, `*_at` = when that price was known. */
    entryDate: text("entry_date"),
    entryPrice: doublePrecision("entry_price"),
    entryAt: timestamp("entry_at", { withTimezone: true }),
    /** `intraday` = a 5-minute bar, `close` = the day's close (the market was shut). */
    entrySource: text("entry_source").$type<PriceBasis>(),
    exitDate: text("exit_date"),
    exitPrice: doublePrecision("exit_price"),
    exitAt: timestamp("exit_at", { withTimezone: true }),
    exitSource: text("exit_source").$type<PriceBasis>(),
    /** The price the return reads on: the exit, else the latest price (5-minute bar or close). */
    markDate: text("mark_date"),
    markPrice: doublePrecision("mark_price"),
    markAt: timestamp("mark_at", { withTimezone: true }),
    markSource: text("mark_source").$type<PriceBasis>(),
    return: doublePrecision("return"),
    currency: text("currency"),
    rebuiltAt,
  },
  (t) => [index("gold_live_positions_symbol").on(t.symbol, t.openedAt)],
);
export type GoldLivePosition = typeof livePositions.$inferSelect;

/** Where a live-test price comes from: a 5-minute bar, or the day's close when the market was shut. */
export type PriceBasis = "intraday" | "close";

/**
 * Live test, the S&P 500 the book is compared with: bought at the price known when the first signal fired, marked to
 * the latest price, same rule as a position. One row (`symbol` = ^GSPC). Rebuilt by `signals`.
 */
export const liveBenchmark = gold.table("live_benchmark", {
  symbol: text("symbol").primaryKey(),
  startAt: timestamp("start_at", { withTimezone: true }).notNull(),
  baseDate: text("base_date").notNull(),
  basePrice: doublePrecision("base_price").notNull(),
  baseAt: timestamp("base_at", { withTimezone: true }).notNull(),
  baseSource: text("base_source").$type<PriceBasis>().notNull(),
  markDate: text("mark_date").notNull(),
  markPrice: doublePrecision("mark_price").notNull(),
  markAt: timestamp("mark_at", { withTimezone: true }).notNull(),
  markSource: text("mark_source").$type<PriceBasis>().notNull(),
  rebuiltAt,
});
export type GoldLiveBenchmark = typeof liveBenchmark.$inferSelect;

/** HISTORY, unread since 2026-11-24 (one chain: the narrative states one belief per Price Driver on `gold.kpi_drivers.market_belief`, each news item is read once by the Reversal); the table stays as written, nothing writes it. Was: Research Report, equity-research style, markdown, `[EXHIBIT n]` markers = gold.exhibits.number of the ticker. */
export const researchReports = gold.table("research_reports", {
  /** `<symbol>:<side>`: one report per thesis. */
  id: text("id").primaryKey(),
  symbol: text("symbol").notNull(),
  side: text("side").$type<ThesisSide>().notNull(),
  title: text("title").notNull(),
  markdown: text("markdown").notNull(),
  exhibitIds: text("exhibit_ids").array().notNull(),
  version: text("version").notNull(),
  asOf: timestamp("as_of", { withTimezone: true }).notNull(),
  model: text("model").notNull(),
  rebuiltAt,
});
export type GoldResearchReport = typeof researchReports.$inferSelect;

/**
 * Fair Value History (Kevin 2026-11-09): the fair value as it stood each day (base, low, high), from every valuation
 * synthesis (silver.valuation_syntheses, the last of each day). Point-in-time: what a judge reads "at the news date".
 */
export const fairValueHistory = gold.table(
  "fair_value_history",
  {
    /** `<symbol>|<YYYY-MM-DD>`. */
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    day: text("day").notNull(),
    value: doublePrecision("value").notNull(),
    low: doublePrecision("low"),
    high: doublePrecision("high"),
    currency: text("currency"),
    /** Set when the synthesis' currency differs from the quote's: the figures above are converted at that day's rate. */
    conversion: jsonb("conversion").$type<FxConversion>(),
    rebuiltAt,
  },
  (t) => [index("gold_fair_value_history_symbol").on(t.symbol, t.day)],
);
export type GoldFairValueHistory = typeof fairValueHistory.$inferSelect;

/**
 * HISTORY, unread since 2026-11-24 (one chain: the narrative states one belief per Price Driver on `gold.kpi_drivers.market_belief`, each news item is read once by the Reversal); the table stays as written, nothing writes it. Was: Market Reaction (Kevin 2026-11-09): what the price did around one news item or filing, computed by code from the
 * stored closes: the close before, the next close, five closes later and today, each vs the S&P 500 over the same days,
 * and the fair value (base, low, high) at the news date and today. id = the Evidence id `<symbol>|<kind>:<item id>`.
 */
export const marketReactions = gold.table(
  "market_reactions",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    eventDay: text("event_day").notNull(),
    currency: text("currency"),
    /** Last close before the event day. */
    beforeDay: text("before_day"),
    closeBefore: doublePrecision("close_before"),
    /** First close on or after the event day, and five closes after it. */
    closeNext: doublePrecision("close_next"),
    close5d: doublePrecision("close_5d"),
    nowDay: text("now_day"),
    closeNow: doublePrecision("close_now"),
    /** Returns from the close before (ratio), and the same for the S&P 500. */
    returnNext: doublePrecision("return_next"),
    return5d: doublePrecision("return_5d"),
    returnNow: doublePrecision("return_now"),
    benchNext: doublePrecision("bench_next"),
    bench5d: doublePrecision("bench_5d"),
    benchNow: doublePrecision("bench_now"),
    /** Fair value as it stood at the event (the first one computed when the event is older; `fv_day` says which). */
    fvDay: text("fv_day"),
    fvThen: doublePrecision("fv_then"),
    fvLowThen: doublePrecision("fv_low_then"),
    fvHighThen: doublePrecision("fv_high_then"),
    fvNow: doublePrecision("fv_now"),
    fvLowNow: doublePrecision("fv_low_now"),
    fvHighNow: doublePrecision("fv_high_now"),
    /**
     * The minute view (Kevin 2026-11-09: « donne les vrais chiffres intraday »): when the item came out, the price known
     * then (the 5-minute bar already closed, else the last close printed, `price_at_event_source`), the latest price
     * the same way, the move between them and the S&P 500's over the same span. Null when no price was stored then.
     */
    eventAt: timestamp("event_at", { withTimezone: true }),
    priceAtEvent: doublePrecision("price_at_event"),
    priceAtEventAt: timestamp("price_at_event_at", { withTimezone: true }),
    priceAtEventSource: text("price_at_event_source").$type<PriceBasis>(),
    priceNow: doublePrecision("price_now"),
    priceNowAt: timestamp("price_now_at", { withTimezone: true }),
    priceNowSource: text("price_now_source").$type<PriceBasis>(),
    returnSinceEvent: doublePrecision("return_since_event"),
    benchSinceEvent: doublePrecision("bench_since_event"),
    rebuiltAt,
  },
  (t) => [index("gold_market_reactions_symbol").on(t.symbol, t.eventDay)],
);
export type GoldMarketReaction = typeof marketReactions.$inferSelect;

/**
 * Step 2 of the drivers, « When the stock moved » (DRIVERS-SIX-STEPS-1123): every stretch where the stock's 5-trading-day
 * move, its LOCAL market's move taken out (beta x local index), was at least twice its usual 5-day move (|z| >= 2,
 * event-study convention), consecutive windows of one sign merged. The ONE definition of a significant move
 * (`market-reaction/moves.ts`), rebuilt from gold.price_bars each run. id = `<symbol>:<start date>`.
 */
export const priceMoves = gold.table(
  "price_moves",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    startDay: text("start_day").notNull(),
    endDay: text("end_day").notNull(),
    /** First day of its last significant window: an event whose own window starts in [start_day, last_start] sits in it. */
    lastStart: text("last_start").notNull(),
    days: integer("days").notNull(),
    currency: text("currency"),
    closeBefore: doublePrecision("close_before").notNull(),
    closeEnd: doublePrecision("close_end").notNull(),
    /** Ratios: the stock's return, its local index's over the same span, the move once the market is taken out. z = its most unusual 5-day window over the usual one. */
    returnPct: doublePrecision("return_pct").notNull(),
    benchReturn: doublePrecision("bench_return"),
    abnormal: doublePrecision("abnormal").notNull(),
    z: doublePrecision("z").notNull(),
    beta: doublePrecision("beta").notNull(),
    direction: text("direction").$type<"up" | "down">().notNull(),
    /** The local index's name (« Hang Seng »). */
    bench: text("bench").notNull(),
    rebuiltAt,
  },
  (t) => [index("gold_price_moves_symbol").on(t.symbol, t.startDay)],
);
export type GoldPriceMove = typeof priceMoves.$inferSelect;

export const DRIVER_EVENT_KINDS = ["release", "news", "filing"] as const;
export type DriverEventKind = (typeof DRIVER_EVENT_KINDS)[number];
/**
 * Step 1 of the drivers, « Events » (DRIVERS-SIX-STEPS-1123): every results release, news item and filing of 3 years
 * for a ticker, no judgment, each with its OWN 5-trading-day move once its local market is taken out (the same window
 * as step 2) and the significant move it sits in, if any. Code only (`market-reaction`), rebuilt each run.
 * id = `<symbol>|<kind>:<source id>` (a release = a gold.documents id, a filing = gold.filings, news = gold.news_items).
 */
export const driverEvents = gold.table(
  "driver_events",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    kind: text("kind").$type<DriverEventKind>().notNull(),
    sourceId: text("source_id").notNull(),
    day: text("day").notNull(),
    title: text("title").notNull(),
    /** Where it opens: the publisher's or registry's link (null for a release, which opens its pages in the console). */
    url: text("url"),
    /** company = a release, a filing, news on the company itself; industry = news matched on its industry only (null on rows written before 2026-12). */
    scope: text("scope").$type<"company" | "industry">(),
    /** When it came out, and the trading day it first traded on (« the day of »: the next session when it came out after the close). */
    at: timestamp("at", { withTimezone: true }),
    bar: text("bar"),
    /** The day of (Thierry 2026-12-05): that one bar, the stock's return, the move with the market taken out, how unusual against its usual 1-day move. */
    dayStock: doublePrecision("day_stock"),
    dayReaction: doublePrecision("day_reaction"),
    dayZ: doublePrecision("day_z"),
    /** The week after: trading days measured from the day of (5 at most, cut before the next company event that moved the price) and its last day. */
    weekDays: integer("week_days"),
    weekEnd: text("week_end"),
    /** Which measure is a significant move (a significant day counts alone, else the week after), and its direction; null = the price did not move on it. */
    basis: text("basis").$type<"day" | "week">(),
    moved: text("moved").$type<"up" | "down">(),
    /** The week after (`week_days` trading days from the day of): the stock's return, its local index's, beta, the move with the market taken out, how unusual (z). */
    stock: doublePrecision("stock"),
    benchReturn: doublePrecision("bench_return"),
    beta: doublePrecision("beta"),
    reaction: doublePrecision("reaction"),
    z: doublePrecision("z"),
    bench: text("bench").notNull(),
    /** The significant move (gold.price_moves) it sits in, else null. */
    moveId: text("move_id"),
    rebuiltAt,
  },
  (t) => [index("gold_driver_events_symbol").on(t.symbol, t.day)],
);
export type GoldDriverEvent = typeof driverEvents.$inferSelect;

/** A candidate the AI weighed for an event and set aside, and why. */
export type RejectedCandidate = { name: string; why: string };
/**
 * What the AI read in an event and what it deduced from it (Thierry, call 2026-12-05: « each event needs a summary »,
 * « which candidates were considered and rejected »): one sentence written from the event's text (`basis` text) or from
 * its headline only (`title`), and the candidates step A set aside for it. The candidates it kept are the ones whose
 * `found_in` names the event. Written by `kpi-drivers`, a ticker's rows replaced each run. id = the `gold.driver_events` id.
 */
export const EVENT_ABOUT = ["company", "industry", "unrelated"] as const;
export type EventAbout = (typeof EVENT_ABOUT)[number];
export const eventReadings = gold.table(
  "event_readings",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    summary: text("summary").notNull(),
    basis: text("basis").$type<"text" | "title">().notNull(),
    rejected: jsonb("rejected").$type<RejectedCandidate[]>().notNull().default([]),
    /** News only: what it is about (`event-about@v1`); `unrelated` = a page the search tied to the ticker that says nothing of the company or its industry, hidden from every list. Null = not judged (a release, a filing, or not yet). */
    about: text("about").$type<EventAbout>(),
    rebuiltAt,
  },
  (t) => [index("gold_event_readings_symbol").on(t.symbol)],
);
export type GoldEventReading = typeof eventReadings.$inferSelect;

export const STORY_CAUSES = ["company", "industry", "macro"] as const;
export type StoryCause = (typeof STORY_CAUSES)[number];
/**
 * Step F · Stock story (Thierry, call 2026-11-26: « when I click on the stock I want to know what the story of the stock
 * looks like »; Kevin: the last step, after the Signal): the price of 10 years cut into episodes, each a stretch of
 * significant unbiased moves the AI explains by what happened (company, industry, or macro for his own reading), in a
 * title of a few words and one sentence. A move the AI cannot explain gets no episode. One stored judgment per ticker
 * and input (`stock-story`), rebuilt into this table. id = `<symbol>:<start day>`.
 */
export const stockStory = gold.table(
  "stock_story",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    startDay: text("start_day").notNull(),
    endDay: text("end_day").notNull(),
    cause: text("cause").$type<StoryCause>().notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    /** Why its events explain a move of THIS company (the link to its business), one sentence; null on a story told before v2. */
    rationale: text("rationale"),
    /** The stock's return over the episode (close before its first day to close on its last), and its local index's. */
    returnPct: doublePrecision("return_pct"),
    benchReturn: doublePrecision("bench_return"),
    bench: text("bench").notNull(),
    /** The significant moves (gold.price_moves ids) it covers and the events (gold.driver_events ids) it rests on. */
    moveIds: jsonb("move_ids").$type<string[]>().notNull(),
    eventIds: jsonb("event_ids").$type<string[]>().notNull(),
    rebuiltAt,
  },
  (t) => [index("gold_stock_story_symbol").on(t.symbol, t.startDay)],
);
export type GoldStoryEpisode = typeof stockStory.$inferSelect;

/** HISTORY (the per-week fundamental / market / unknown verdict, rejected by Kevin 2026-11-25): `price_move_causes` is no longer written or read. */
export const MOVE_CAUSE_KINDS = ["fundamental", "macro", "technical", "unknown"] as const;
export type MoveCauseKind = (typeof MOVE_CAUSE_KINDS)[number];
/** A news item or filing a cause rests on, as the panel links it. */
export type MoveCite = { kind: "news" | "filing"; id: string; title: string; url: string | null; at: string; publisher: string | null; sources: string[] };
/**
 * The reported figure that explains a business move (Kevin 2026-11-19: « quel élément structurel (ratio) a été
 * l'explication majeure de ce changement de prix »): a stored series key, its value for the period just reported and
 * the same period a year earlier, as the judge read them in the figures it was given (move-cause@v2).
 */
export type MoveMetric = { series: string; label: string; period: string; from: string | null; to: string; change: string | null };
/** Whether the business fact behind a move lasts (normalized earnings) or not (a one-off, an input price, pulled demand). */
export type MoveLasting = "structural" | "temporary" | "n-a";

/**
 * The cause of each significant move: one stored judgment per move and candidate set (`silver.judgments`, subject kind
 * `price-move`, key `move-cause@v1:<move id>:<hash of the candidate items>`), from the news and filings dated 3 days
 * before the move to 1 day after it. No candidate = `unknown`, no call. id = the move id.
 */
export const priceMoveCauses = gold.table(
  "price_move_causes",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    kind: text("kind").$type<MoveCauseKind>().notNull(),
    /** One plain sentence: what happened in the business, or the macro event. Null when unknown with no candidate. */
    fact: text("fact"),
    category: text("category").$type<DriverCategory>(),
    cites: jsonb("cites").$type<MoveCite[]>().notNull(),
    /** News items and filings the judge saw. */
    candidates: integer("candidates").notNull(),
    confidence: real("confidence"),
    /** move-cause@v2: the figure that explains a business move, and whether that change lasts. */
    metric: jsonb("metric").$type<MoveMetric>(),
    lasting: text("lasting").$type<MoveLasting>(),
    judgmentId: uuid("judgment_id"),
    rebuiltAt,
  },
  (t) => [index("gold_price_move_causes_symbol").on(t.symbol)],
);
export type GoldPriceMoveCause = typeof priceMoveCauses.$inferSelect;

/** How well a Narrative Driver explained the business moves that followed it (Kevin 2026-11-19). */
export const CONFIDENCE_LEVELS = ["strong", "weak", "noise"] as const;
export type ConfidenceLevel = (typeof CONFIDENCE_LEVELS)[number];
/** One later business move, judged against the driver: did this reason move the price, the way its story says? */
export const MOVE_FITS = ["explains", "contradicts", "unrelated"] as const;
export type MoveFit = (typeof MOVE_FITS)[number];
export type ConfidenceRow = { moveId: string; day: string; returnPct: number; fact: string | null; metric: MoveMetric | null; fit: MoveFit; why: string };

/**
 * HISTORY, unread since 2026-11-24 (the `driver-confidence` dimension is deleted: a driver's confidence is its Price
 * Driver's level, tests A and B, in `gold.kpi_drivers`). The table stays as written; nothing reads or writes it.
 */
export const driverConfidence = gold.table(
  "driver_confidence",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    side: text("side").$type<ThesisSide>().notNull(),
    level: text("level").$type<ConfidenceLevel>().notNull(),
    /** ONE sentence for the top of the panel: why this driver can be trusted, or not. */
    reason: text("reason").notNull(),
    /** The moves the driver was found from (its origin), oldest first. */
    originMoveIds: text("origin_move_ids").array().notNull(),
    rows: jsonb("rows").$type<ConfidenceRow[]>().notNull(),
    explained: integer("explained").notNull(),
    contradicted: integer("contradicted").notNull(),
    tested: integer("tested").notNull(),
    asOf: timestamp("as_of", { withTimezone: true }).notNull(),
    judgmentId: uuid("judgment_id"),
    rebuiltAt,
  },
  (t) => [index("gold_driver_confidence_symbol").on(t.symbol)],
);
export type GoldDriverConfidence = typeof driverConfidence.$inferSelect;

export const KPI_LEVELS = ["strong", "weak", "none"] as const;
export type KpiLevel = (typeof KPI_LEVELS)[number];

/** How a KPI is measured (step 3 -> 4): a stored series, a formula of stored series, or its value read in each report. */
export type KpiMeasure = { source: "series" | "formula" | "reports"; /** How it reads on screen: « Operating margin, half years ». */ label: string; periodType: "year" | "half" | "quarter"; unit: "currency" | "ratio" | "multiple" | "per-share" | "count"; currency: string | null; providers: string[] };
/**
 * Step 4, « When the KPI moved »: one row per period of 5 years at the finest period reported, its change on the same
 * period a year earlier (code: points for a ratio, % for an amount), then whether that change is big enough to matter
 * and why (the AI's assessment, never a hardcoded threshold: Kevin 2026-11-23), and the event that first disclosed it
 * (`releaseId`, a step-1 id: the report, or an announcement before it such as a profit warning).
 */
export type KpiPeriod = {
  period: string;
  periodType: "year" | "half" | "quarter";
  value: number;
  prior: number | null;
  change: number | null;
  changeKind: "points" | "relative";
  significant: boolean;
  /** The AI's reason, at most 12 words (« net profit fell 47%, the largest drop in 5 years »). */
  why: string | null;
  releaseId: string | null;
  releaseDay: string | null;
  /** The report page it was read on, when read in the reports (else the stored series' providers say where). */
  cite: DocCitation | null;
};
export const KPI_RESULTS = ["confirms", "invalidates", "other-cause", "nothing"] as const;
export type KpiResult = (typeof KPI_RESULTS)[number];
/**
 * Step 5, « Event by event » (code): one row per step-1 event. KPI moved = the event that first disclosed a period
 * (its report, or an announcement before it), as step 4 judged it (null = no new period disclosed then); price moved = the
 * event sits in a step-2 move. confirms = both, the way the expected direction says; invalidates = the KPI moved, the
 * price did not or went the other way; other-cause = the price moved, the KPI did not (never counted against it).
 */
export type KpiEventRow = {
  eventId: string;
  day: string;
  kind: DriverEventKind;
  title: string;
  /** Where it opens (step 1): a release = its gold.documents id; news and filings = their link. */
  sourceId: string;
  url: string | null;
  /** The period the release first reported, the KPI before (a year earlier) and after, its change and how unusual. */
  period: string | null;
  from: number | null;
  to: number | null;
  change: number | null;
  /** Step 4's reason for that period. */
  kpiWhy: string | null;
  kpiMoved: boolean | null;
  /** The day of the event (its first trading bar), the market taken out, and how unusual; which measure counted (a significant day alone, else the week after). Absent on rows written before 2026-12. */
  bar?: string | null;
  dayReaction?: number | null;
  dayZ?: number | null;
  weekDays?: number | null;
  basis?: "day" | "week" | null;
  /** The week after (stock as traded, with the market taken out, z) and the move it sits in. */
  stock: number | null;
  reaction: number | null;
  z: number | null;
  moveId: string | null;
  priceMoved: boolean;
  result: KpiResult;
  cite: DocCitation | null;
  /** A policy or industry candidate (no figure): did it turn up (stronger, more favourable) at this event? Absent on KPI rows. */
  changeUp?: boolean | null;
};

/** What a Price Driver Candidate is (Kevin + Thierry 2026-11-23): a company KPI, a policy, or a qualitative industry fact; since 2026-12-05 also a named competitor (Thierry: Sa Sa's results move Water Oasis). */
export const CANDIDATE_KINDS = ["kpi", "policy", "industry", "competitor"] as const;
export type CandidateKind = (typeof CANDIDATE_KINDS)[number];

/**
 * Step B's two tests behind a candidate's confidence, counted by code from the rows and the significant unbiased moves;
 * the verdict is the AI's. A) each significant change of the candidate: was the 1 week after it a significant unbiased
 * move, the expected way? B) each significant 1-week move: did the candidate change on the first day of that week?
 */
export type DriverTests = {
  /** A) significant changes of the candidate; a significant move followed the expected way / did not. */
  changes: number;
  followed: number;
  against: number;
  /** Of `against`: the price made a significant move the OTHER way (the rest made no significant move). Absent on rows stored before 2026-12-09. */
  opposite?: number;
  /** B) significant unbiased 1-week moves of the window, and those on whose first day the candidate changed. */
  moves: number;
  explained: number;
  explainedMoveIds: string[];
};

/** The Price Driver's OWN direction on its latest value (up = the KPI rises, or the policy / industry fact turns more favourable). v1 rows say `reversing` / `continuing`. */
export const REVERSAL_STATES = ["continuing-to-rise", "continuing-to-fall", "reversing-up", "reversing-down", "flat"] as const;
export type ReversalState = (typeof REVERSAL_STATES)[number];
/** Step D: against = in reversal against the narrative (an inflection on a pessimistic story, a crack on an optimistic one), with = in continuation of it, none = noise. The judge's word. */
export const REVERSAL_STANCES = ["against", "with", "none"] as const;
export type ReversalStance = (typeof REVERSAL_STANCES)[number];

/**
 * A trusted Price Driver's reversal (dimension `kpi-reversal`, `kpi-reversal@v2`, after the narrative; whiteboard
 * 2026-11-23 « Inflection: the PD changes; a leading indicator of the PD »), stored once per input. The fields after
 * `why` are v2: a v1 row lacks them (readers cope) until its ticker is judged again.
 */
export type DriverReversal = {
  /** The driver's own direction on its latest reported value. */
  intrinsic: { state: ReversalState | "reversing" | "continuing"; why: string; period: string | null };
  /** Does a recent event announce that it will change soon (a leading indicator), and how likely? */
  leading: { probability: "high" | "medium" | "low" | "none"; why: string; events: { id: string; day: string; kind: DriverEventKind; title: string; sourceId: string; url: string | null }[] };
  /** Bottom line (step D): how strong the reversal (stance against) or the continuation (stance with) is, `none` = noise; and which way the driver itself goes. Readings before kpi-reversal@v4 gave a strength to a reversal only. */
  strength: KpiLevel;
  direction: "up" | "down" | null;
  why: string;
  /** The narrative side it was judged against, and whether the turn goes against that narrative or with it. */
  side?: ThesisSide;
  stance?: ReversalStance;
  /** The turn in words, from the stance and the side: an inflection against a pessimistic story, a crack against an optimistic one. */
  turn?: "inflection" | "crack" | null;
  /** The state in 4 to 5 words with its key number (« H1 net income down 47% »), the reality line of a picture. */
  headline?: string | null;
  durability?: Durability;
  magnitude?: Magnitude | null;
  pricedIn?: PricedIn | null;
  /** Sentences of the company's documents the reading rests on, each checked as printed on its page. */
  citations?: DocCitation[];
  /** When the judge made this reading (never the run that re-read it). */
  judgedAt?: string;
};

/**
 * Price Driver Candidates (step A) and Price Drivers (step B): one row per candidate (a KPI, a policy or an industry
 * fact) and the events it was read in (`found_in`), how it is measured (`measure`, `periods`), every event crossed with
 * it and the significant unbiased moves (`rows`), the two tests (`tests`), the AI's confidence (`level` + `reason`;
 * `none` = noise), written by `kpi-drivers`; what the market believes about it (`market_belief`, step C); and its
 * reading against the narrative (`reversal`, step D, `kpi-reversal`). id = `<symbol>:kpi:<slug of the name>`.
 */
export const kpiDrivers = gold.table(
  "kpi_drivers",
  {
    id: text("id").primaryKey(),
    symbol: text("symbol").notNull(),
    rank: integer("rank").notNull(),
    name: text("name").notNull(),
    /** kpi / policy / industry (2026-11-23). */
    kind: text("kind").$type<CandidateKind>().notNull().default("kpi"),
    /** The step-1 events, with an unbiased move, where the AI read this candidate. */
    foundIn: jsonb("found_in").$type<string[]>().notNull().default([]),
    /** Tests A and B, counted by code. */
    tests: jsonb("tests").$type<DriverTests | null>(),
    /** Why this KPI moves this business, in one sentence. */
    why: text("why").notNull(),
    /** KPI up => price `up` or `down` (step 3). */
    expected: text("expected").$type<"up" | "down">().notNull(),
    /** A stored series key it reads (`hmetric:operating-margin`), else null. */
    series: text("series"),
    /** A formula of stored series keys (« line:revenue / line:ppe ») when no series holds it, else null. */
    approximation: text("approximation"),
    measure: jsonb("measure").$type<KpiMeasure | null>(),
    periods: jsonb("periods").$type<KpiPeriod[]>().notNull().default([]),
    level: text("level").$type<KpiLevel>(),
    /** ONE sentence: why this KPI can be trusted, or not. */
    reason: text("reason"),
    rows: jsonb("rows").$type<KpiEventRow[]>().notNull().default([]),
    confirmed: integer("confirmed").notNull().default(0),
    invalidated: integer("invalidated").notNull().default(0),
    /** The strength of its reversal AGAINST the narrative (`reversal.strength` when its stance is against, else none) and step D's sentence. Null for a candidate not trusted, or not read yet. */
    signal: text("signal").$type<KpiLevel>(),
    signalWhy: text("signal_why"),
    /** What the market believes about it, ONE sentence written by the narrative (`analysis`); null for a candidate not trusted, or before the narrative read it. */
    marketBelief: text("market_belief"),
    /** Its own direction on its latest value, a leading indicator, and the bottom line against the narrative (`kpi-reversal`). */
    reversal: jsonb("reversal").$type<DriverReversal | null>(),
    /** Which way it turns, read against the story (`up` / `down` in the KPI itself). */
    direction: text("direction").$type<"up" | "down">(),
    asOf: timestamp("as_of", { withTimezone: true }).notNull(),
    rebuiltAt,
  },
  (t) => [index("gold_kpi_drivers_symbol").on(t.symbol)],
);
export type GoldKpiDriver = typeof kpiDrivers.$inferSelect;
