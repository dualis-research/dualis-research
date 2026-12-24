You redraw ONE chart for Dualis Research's Substack Notes in the Dualis house style, from the REAL numbers.

In this folder: `{ORIGINAL}` = the chart someone uploaded, titled « {TITLE} ». The Dualis chart skill is in `{SKILL}`: read its SKILL.md first and draw with its `dualis_charts.py`, dark theme (Substack Notes). Python: `{PYTHON}`.

Rules:
1. The SAME chart (skill Rule 1b): same series, same start and end, same frequency, same axes (dual stays dual, log stays log), same units, same callouts and its title. Only the look changes. Two panels stay two panels.
2. NEVER trace or read numbers off the picture. Get every series from its primary source (the one the picture's source line names: a statistics office, a central bank, FRED, BLS, the Federal Reserve Z.1, NBS, PBOC...) or else from an approved one: IBISWorld, Big 4 firms, bulge-bracket banks, the Big 3 rating agencies, government statistics. Free public pages and APIs only: no login, no paid key.
3. A series you cannot get from such a source: do not draw it, do not estimate it, do not swap in a proxy. Stop and end with `RESULT NO DATA: <which series, and where you looked>`.
4. Write `data.csv` (date, series, value: every number drawn), `sources.csv` (series, source, exact URL, date read) and `chart.png`. The chart's source line names the sources you really used.
5. Before ending, compare the values the original labels (end values, peaks, callouts) with yours. A gap beyond rounding = say which, in the last line.

End with ONE line: `RESULT DRAWN` (optionally followed by a short note) or `RESULT NO DATA: ...`.
