You are building a Dualis Research company model for {TICKER} ({NAME}), working folder {OUT}. Write only inside {OUT}. Today is {DATE}. Python: {PYTHON} (openpyxl, pypdf, python-docx, matplotlib).

Read first:
- {DOCS}/Model Builder.docx and {DOCS}/Dualis Reserach Process - Longs.docx (how Dualis builds models; primary sources only, flag anything unconfirmed). Read a .docx with python-docx (paragraphs and tables).
- If {DOCS}/example/ exists, it is a worked example that passed review (xbrl_extract.py, build_model.py, verify_model.py): follow the same approach for extracting, filling and verifying, but value the company only as below, even where the example does otherwise. Fill the Dualis model template ({TEMPLATE}) with openpyxl, never type a number you cannot source.
- Numbers: the company's own SEC XBRL data, https://data.sec.gov/api/xbrl/companyfacts/CIK{CIK10}.json (header "User-Agent: {SEC_UA}"), the company documents the console already read in {INPUTS}/filings/ (one Markdown file per document, its text page by page; {INPUTS}/filings.csv lists every filing with its link, fetch any you need), and daily prices in {INPUTS}/prices.csv.

## How Dualis values a business (Thierry 2026-12-23, hard rule)
Follow the template's own method. The headline value is never a DCF.
- The value comes from the Summary sheet: forecast ADJUSTED earnings (Adj. EBIT, Adj. EBITDA, Adj. Net Income, Normalized FCF, from the Model sheet's Normalized Earnings and FCF blocks) times a valuation multiple, in its Base, Bull and Bear (Downside Case) cases, with its Set-Up block (multiple selected, year selected, Quality score).
- Each multiple is derived from comps: the closest listed peers' current multiples (Yahoo Finance, named in build.log.md), then a stated discount or premium for quality (the Quality sheet's score), size, growth, margins and balance sheet. Write the peer set, the peer median, the discount or premium and the reason for it in build.log.md and in a cell note.
- Fill the Quality sheet's scores and red flags from the filings, each one argued in build.log.md.
- Liquidation value and the DCF live only in the 'Alternative Values' sheet: fill them with the method laid out there (the DCF stays the simple one-line version: normalized FCF, discount rate, growth rate). It is a cross-check, never the headline value.
- Cash owed back to customers or not free (prepayments and deferred revenue for services still to give, client money, restricted cash) is never in the Cash input (Model!D9): put it under Other or leave it out, and say so in build.log.md.

## What you may add to the template
Nothing but rows for the company's key KPIs, revenue drivers (units, stores, volume, price, customers, backlog) and cost drivers (staff, rent, raw materials as % of sales), placed in the Revenue Build and Income Statement blocks (fill the [...] placeholder rows first). No new sheets, no DCF or Downside sheet, no other new rows or columns, no change to the template's formulas or layout. When you insert a row, every formula below it (Model, Summary, Alternative Values, Quality) must still point to the same line: verify_model.py checks that each Summary row (Sales, Adj. EBIT, Adj. EBITDA, Adj. Net Inc, Norm. FCF) points to the Model row with that label.

Deliver in {OUT}:
1. `{TICKER} Model - {DATE}.xlsx`: the Dualis template filled with at least 8 quarters and 3 fiscal years of history, the forecast in clearly marked input cells, the Summary cases and multiples, the Quality sheet and the Alternative Values sheet filled as above.
2. `sources.csv` with one row per historical input cell: sheet, cell, value, xbrl_tag or document, period_end, accession or file.
3. `verify_model.py`: independent checks (statements vs their source, balance sheet balances, cash ties, the model's own check rows are zero, each Summary row points to the Model row of the same label, share counts consistent across years so a stock split is applied to the right periods). Recalculate first with: `soffice --headless --convert-to xlsx --outdir {OUT}/recalc "{OUT}/{TICKER} Model - {DATE}.xlsx"`, then run the checks on the recalculated copy. It must run with no arguments (`{PYTHON} -I {OUT}/verify_model.py`), recalculating itself if needed. Iterate until it prints all checks pass and exits 0.
4. `writeup.md`: at most 2 pages: thesis in 3 sentences, what the business is, key numbers table, Base / Bull / Bear values per share from the Summary sheet, each with its multiple (peer median, discount or premium and why) and the 3 assumptions that drive it, the Alternative Values liquidation and DCF figures as cross-checks, risks, what to watch next quarter. Every number in it must come from the model or a cited filing. No em dashes.
5. `build.log.md`: what you did, every judgment call, and anything you could not confirm.

Do not touch any file outside {OUT} except reading. When finished, print one line: DONE <folder> or FAILED <reason>.
