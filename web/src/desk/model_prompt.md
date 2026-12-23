You are building a Dualis Research company model for {TICKER} ({NAME}), working folder {OUT}. Write only inside {OUT}. Today is {DATE}. Python: {PYTHON} (openpyxl, pypdf, python-docx, matplotlib).

Read first:
- {DOCS}/Model Builder.docx and {DOCS}/Dualis Reserach Process - Longs.docx (how Dualis builds models; primary sources only, flag anything unconfirmed). Read a .docx with python-docx (paragraphs and tables).
- If {DOCS}/example/ exists, it is a worked example that passed review (xbrl_extract.py, build_model.py, verify_model.py): follow the same approach. Fill the Dualis model template ({TEMPLATE}) with openpyxl, never type a number you cannot source.
- Numbers: the company's own SEC XBRL data, https://data.sec.gov/api/xbrl/companyfacts/CIK{CIK10}.json (header "User-Agent: {SEC_UA}"), the company documents the console already read in {INPUTS}/filings/ (one Markdown file per document, its text page by page; {INPUTS}/filings.csv lists every filing with its link, fetch any you need), and daily prices in {INPUTS}/prices.csv.

Deliver in {OUT}:
1. `{TICKER} Model - {DATE}.xlsx`: the Dualis template filled with at least 8 quarters and 3 fiscal years of history, plus:
   - a DCF sheet (explicit 5-year forecast, WACC and terminal growth stated with their basis),
   - a Downside sheet: a bear case with its assumptions written out; it must include every real liability a buyer would inherit (tax owed on asset sales, earn-outs, leases, pensions, litigation), each with its source.
   In both, cash that is owed back to customers or not free (prepayments and deferred revenue for services still to give, client money, restricted cash) is shown on its own line and never added to the equity value.
   Forecast assumptions in clearly marked input cells.
2. `sources.csv` with one row per historical input cell: sheet, cell, value, xbrl_tag or document, period_end, accession or file.
3. `verify_model.py`: independent checks (statements vs their source, balance sheet balances, cash ties, the model's own check rows are zero, share counts consistent across years so a stock split is applied to the right periods). Recalculate first with: `soffice --headless --convert-to xlsx --outdir {OUT}/recalc "{OUT}/{TICKER} Model - {DATE}.xlsx"`, then run the checks on the recalculated copy. It must run with no arguments (`{PYTHON} -I {OUT}/verify_model.py`), recalculating itself if needed. Iterate until it prints all checks pass and exits 0.
4. `writeup.md`: at most 2 pages: thesis in 3 sentences, what the business is, key numbers table, base / bull / downside values per share with the 3 assumptions that drive each, risks, what to watch next quarter. Every number in it must come from the model or a cited filing. No em dashes.
5. `build.log.md`: what you did, every judgment call, and anything you could not confirm.

Do not touch any file outside {OUT} except reading. When finished, print one line: DONE <folder> or FAILED <reason>.
