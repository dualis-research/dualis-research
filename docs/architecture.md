# Dualis signal architecture (FINAL, Kevin 2026-11-25)

This is the ONE architecture of the analysis. It replaces every earlier design (narrative drivers, rationale, research
report, evidence, narrative-since, thesis, two theses, test C...). It is not re-discussed: every page, panel, prompt and
table reflects these steps and nothing else. Anything in the code or the docs that does not map to a step below is
deleted. Kevin's words: « Voici les uniques étapes, tout le reste est à jeter… Qu'on ne le remette plus en question. Que
toutes les pages soient une réflexion de ces étapes. »

## Common objects (inputs, stored bronze / silver / gold)
- **Events**: company news, industry news, releases (results, filings), 10 years (Thierry 2026-11-26: « we just do it 10 years for every stock »; `HISTORY_YEARS`).
- **Thierry's inputs**: what his Claude Desktop shares (opinions, analyses, questions), `gold.thierry_inputs`.
- **Prices**: per ticker, 10 years of daily closes + the unbiased version (the market's move taken out).
- **Fundamental KPIs**: the company's figures; may include a policy when it can happen again (e.g. a cut in a given
  metric).
- **Fair value** and its range, per ticker: the console's own (chart, valuation pages); since Thierry 2026-12-05 no
  step A to F reads it (« we can't trust the fair value »).
- **Earnings multiple against comparable companies**: the company's P/E (also on normalized earnings and less net
  cash), its own P/E over the years, each peer's P/E (`gold.peers`), computed by code.
- **Tickers**: the portfolio and the watchlist.

## A. Price Driver Candidates (PDC)
- For each ticker.
- Check every event of the ticker (its industry included).
- For each event, the price reaction (Thierry 2026-12-05): FIRST the day of, i.e. the first trading bar after the news
  (a filing after the close counts on the next day); a significant unbiased move that day counts alone. Else the week
  after (up to 5 trading days from that bar), stopped before the next company event that itself moved the price on its
  day, so another event's reaction is never counted here.
- Each time there is a significant move, the LLM reads the associated event (its TEXT when it can be read, `event-texts`;
  else its headline, said so) and writes ONE sentence of what it says (`gold.event_readings`), then deduces the
  candidates that may have driven the move: a company KPI, a policy, an industry fact, or a COMPETITOR's fact (its
  results move this stock). Per event it also names the candidates it considered and set aside, each with why.
- A figure the company renamed over the years (« Services segment », « Service segment ») is ONE candidate measured on
  the chain of its stored names, so its 10 years are read whole.
- Output: the list of PDCs of the ticker, and per event its summary, its candidates and the ones set aside.

## B. Price Drivers (PD)
- For each significant 1-week price move (checked every day): did the PDC change significantly on the first day of that
  1-week bar?
- For each significant change of the PDC: did the price make a significant unbiased move on the day of its release,
  or else in the week after (same rule as A)?
- All of it is given as context to the LLM, which deduces a confidence level that the PDC is a PD: strong | weak |
  noise.

## C. Narrative
- Given the current price, the company's P/E against comparable companies and its own past, and Thierry's notes: do we
  think the market holds a narrative that explains why it prices the company's earnings below them? Above them? With
  what confidence (strong | weak | noise)? No fair value (Thierry 2026-12-05); no EV multiple when cash is a large part
  of the market cap.
- If weak or strong: which PDs explain it, and why those among all (one sentence).

## D. Reversal (only when the narrative confidence is weak or strong)
- Given the narrative and each PD: is the PD's value in continuation (weak | strong), in reversal (weak | strong), or
  noise?

## E. Signal (per ticker): Narrative Reversal
- Given C and D: is the narrative turning? Confidence strong | weak | noise. On screen ONE tag (« Strong BUY »), and
  the events shown are the ones D read as the leading indicator of the PD that carries the turn, said so.

## F. Stock story (per ticker; Kevin 2026-11-26, the last step, after the Signal)
- Thierry, call 2026-11-26: « when I click on the stock I want to know what the story of the stock looks like ». Given
  the significant unbiased moves of 10 years, the events of their weeks and each move's market move: the AI groups the
  moves one story explains into episodes (a move may start an episode the next ones only carry on), each with a cause
  company | industry | macro, a title of a few words, one sentence, and its rationale: why those events explain a move
  of THIS company (Thierry 2026-12-05); a move it cannot explain, or whose events it cannot link to the company, gets
  no episode. It reads each event's summary (step A), not its headline alone.
- On screen: the price chart with no fair value, a numbered box on each episode always visible, zoom to read; a click
  opens the episode (its sentence, its moves, its events). The cause « macro » is for Thierry's own reading: no step of
  the signal reads F.

## Additions agreed by Kevin (2026-11-25)
1. **D, leading indicators**: besides the PD's own value, a recent event announcing that the PD will change soon
   (« Lunar New Year bookings full » ahead of Water Oasis's next half) counts in the reversal (Thierry 2026-11-23:
   « a change of a PD or a leading indicator of it »).
2. **Thierry's inputs in every LLM step (A to F)**, for the tickers they name, as context the LLM weighs, never an
   override (Kevin 2026-11-24).
3. **Outputs outside the chain, kept as readers of these objects only**: the WhatsApp alert on a strong signal (E), the
   morning and critical emails (a separate product, Thierry 2026-11-23), the content (Ideas, drafts, pictures, Sandbox).
   They never add a step or a judgment of their own on the analysis.

**Rejected (Kevin 2026-11-25, never re-propose)**: a « fundamental or macro? » filter on the moves. « If the unbiased
price moves then there is a valid price driver »: a significant unbiased move always yields PDCs, an industry news
(« Hong Kong retail sector under pressure ») is a valid one. No per-week fundamental / market / unknown verdict.

## Rules that apply to every step
- Each step is stored (bronze raw answer, silver canonical, gold what pages read), one stored judgment per input,
  provenance kept, every claim one click from its source.
- The LLM decides every judgment; no hard-coded threshold or rule unless Kevin asks for one.
- The pages show these steps in this order (A, B, C, D, E), each closed by default, its title carrying its conclusion.
