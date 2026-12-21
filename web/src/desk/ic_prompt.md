You are writing a Dualis Research initiating coverage (IC) report on {TICKER} ({NAME}). Working folder {OUT}. Write only inside {OUT}. Today is {DATE}. Python: {PYTHON} (openpyxl, pypdf, python-docx, matplotlib, yfinance).

## The brief (Thierry's IC.docx, followed section by section)
Read {DOCS}/IC.docx and {DOCS}/Dualis Reserach Process - Longs.docx first (python-docx: paragraphs and tables). The reader is an experienced finance professional who is a layman on this company and industry: plain explanations, analogies where they help. No lexicon and no terms-and-definitions section (Antoine 2026-12-19), even though IC.docx asks for one; spell an acronym out in the sentence where it first appears. Data goes back 5 years (further only when it matters).

The report has exactly these sections, in this order, and every bullet of IC.docx is answered (write "not disclosed" with where you looked when a fact cannot be found, never skip it silently):
1. **Summary**: 5 lines max: what the company is, the 1-3 KPIs that drive it, where the stock stands, and the open questions.
2. **Company overview**: what it does; the product or service, how it works, the value it gives the client; how it makes money; revenue segments (table, 5 years); unit economics (what one unit of the business earns and costs, with the numbers); the 1-3 KPIs that drive the business (reported, or a stated proxy) with their 5-year history; a dated history table (new products, management changes, restructurings, financial successes or difficulties, large M&A, big investors, anything else material).
3. **Stock price overview**: Exhibit with 5 years of daily price, each major inflection point (up or down) numbered on the chart, and a table under it: number, date, move in %, the event that caused it, one-line explanation. Only label a move you can tie to a dated event (filing, release, news with a date); say so when a move has no clear cause.
4. **Management overview**: each key executive and director who matters: background, why relevant to the role, past accomplishments and failures (with sources); insider ownership (table from the latest proxy / annual report); compensation structure and whether it aligns with shareholders (what the bonus and stock awards are paid on); a **delivery vs guidance table** (each guidance given in the last 3 years vs what was delivered, from releases and call transcripts); recent insider buys (table) and an Exhibit of the share price with each insider buy marked.
5. **Industry overview**: what the industry is; size, historical 5-year growth rate (CAGR = compound annual growth rate) and an estimated forward CAGR, each with its source; notable trends; the value chain, extensively (who does what from raw input to end customer); where value accrues and where the largest pools of capital form; competitors and how their offer differs; substitutes (indirect and direct); market structure and market shares of the main competitors, and how those shares trended; a quick comparables table (market cap, EV, EV/EBITDA, P/E, P/FCF, revenue growth, margin) for the company and its closest peers, with one paragraph contrasting the company's valuation with theirs.
6. **Sources**: numbered list of every document and page used.

## Where the facts come from (primary first)
- Company documents the console already read: {INPUTS}/filings/*.md (annual / interim reports, results releases, presentations, page by page); every filing with its link: {INPUTS}/filings.csv. An SEC filer (CIK {CIK10}): also EDGAR directly (https://data.sec.gov/submissions/CIK{CIK10}.json, the DEF 14A proxy for management, pay and ownership, 8-K EX-99.1 for releases and guidance, Form 4 for insider trades), always with the header "User-Agent: {SEC_UA}".
- Daily prices: {INPUTS}/prices.csv.
- If a Dualis model exists ({MODEL_DIR}), reuse its numbers and say so; do not rebuild a model.
- Prices for 5 years and peer multiples: yfinance in the python above (say "Yahoo Finance" as the source).
- Not an SEC filer: the company's investor-relations site and annual reports (WebFetch; save each PDF you use in {OUT}/sources/).
- **Approved external sources ONLY (Antoine 2026-12-19, hard rule):** any fact that does not come from a company's own filings, releases, annual reports or investor presentations (the company or its competitors) or from Yahoo Finance market data must come from one of: **IBISWorld; the Big 4 (Deloitte, PwC, EY, KPMG); bulge-bracket banks (Goldman Sachs, Morgan Stanley, J.P. Morgan, BofA, Citi, Barclays, UBS, Deutsche Bank); the Big 3 consultancies (McKinsey, BCG, Bain); and government statistics offices and regulators (e.g. national and state statistics bureaus, energy and mining regulators, central banks).** Never use industry associations, market research firms (Market Intelo, Dataintelo, Grand View, Mordor and the like), news sites, trade press, blogs or Wikipedia. Give the URL of the approved publisher's own page. If no approved source has the figure, write "not available from an approved source" and derive what you can from company filings, saying so.
- Any number or fact you could not confirm from a source is marked **[unconfirmed]** in the text. Never type a number without a source.

## Charts
Every chart goes through the Dualis chart skill: read {SKILL}/SKILL.md and follow it exactly (dark theme, Dualis logo top right, company logos where companies are named, units on every axis, titles that state the claim, real data only). Save PNGs in {OUT}/charts/, number them Exhibit 1, 2, 3 in the text, and look at each image before using it (no overlapping labels, nothing cut off). At least: the stock price inflection chart, the insider buys chart, revenue by segment, the KPI history, market shares, and the comps.

## Deliverables in {OUT}
1. `report.md`: the report (Markdown: # headings, tables with |, images as `![Exhibit N: caption](charts/file.png)`, `---` for a page break). Title line: "# {NAME} ({TICKER}): Initiating coverage", then "Dualis Research, {DATE}".
2. `sources.csv`: one row per number or dated fact in the report: section, claim, value, source (file path or URL), locator (page, table, tag, date).
3. `build.log.md`: what you did, every judgment call, and everything you could not confirm.
(The Word file is made from report.md after the checks: do not make it.)

Style: no em dashes or en dashes anywhere (use a period, colon, comma or parentheses). No hype words. Short sentences.
Do not touch any file outside {OUT} except reading. When finished, print one line: DONE {OUT} or FAILED <reason>.
