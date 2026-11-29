---
name: dualis-charts
description: Draw or redraw any Dualis Research chart (Substack Note, article, report exhibit, website, X post) in the house style, from the underlying numbers. Load before writing any chart or plot code for Dualis, or when Thierry asks to "make this chart Dualis style", "redo the charts of this report", or to change a chart colour.
---

# Dualis charts

One design system for every Dualis chart: `design/tokens.json` in the public repo dualis-research/dualis-research. The site,
the console and this skill all read it, so a chart drawn here matches the website and every other report.

## The one rule: rebuild from the data
A chart is redrawn from its NUMBERS, never traced from a picture. Before drawing:
1. Find the data: a CSV or Excel file the user attached, a table in the text, or the company's filings / the source the
   original chart cites. Use the exact figures and their period labels.
2. If only an image of a chart is available, do NOT read values off the pixels. Ask for the data file, or for the source
   (filing, Koyfin export, Excel model), and say which numbers are missing.
3. Show the numbers you used in a small table under the chart in your reply, so they can be checked.

## How to draw
Use `dualis_charts.py` (in this skill's folder; matplotlib only, $0). It loads the tokens itself and prints which copy it used.

```python
import sys; sys.path.insert(0, "<this skill folder>")
import dualis_charts as dc
fig, ax = dc.figure("dark")   # "dark" = white data on deep indigo (Substack Notes, X; default), "light" = indigo on white (website and report pages)
dc.bars(ax, ["FY23", "FY24", "FY25", "FY26E"], [455, 498, 541, 590], label="Revenue ($m)")
dc.line(ax, ["FY23", "FY24", "FY25", "FY26E"], [12.4, 13.1, 14.6, 15.8], label="EBITDA margin (%, right)", right=True, fmt="{:.1f}%")
dc.finish(fig, ax, title="Margins are back at the 2019 level", source="Source: Company filings, Dualis Research.", out="chart.png")
```

From a CSV (first column = x axis, one series per other column):
`python dualis_charts.py data.csv --kind bar --right "EBITDA margin" --title "..." --source "..." --out chart.png`
Price paths: `--kind line --benchmark "S&P 500"`.

Style rules (from `chart.rules` in tokens.json, follow them all): legend on top; a value on every bar and on the last
point of each line; an estimate period ends with E (FY26E) and draws lighter; source line under the chart; titles state
the claim; green and red only for long / short data; a chart with more than two series takes the `chart-series` palette (10 colours) in order. Never pass colours by hand: `dc` reads them from the tokens.

A whole report: draw every chart with the same theme, one call per exhibit, number them Exhibit 1, 2, 3 in the text.

## Changing the design system: a pull request, never a local copy
Every change to colours, chart style or any token lands on GitHub main as a pull request the moment Thierry approves it.
A change kept only in the chat, in a local copy or in a tokens.json beside a script does not exist: the site and the next chart never see it.
- Claude Code (Thierry in the Code tab of Claude Desktop, Kevin in Conductor), on `dualis-research/dualis-research`: edit
  `design/tokens.json`, run `node design/build.mjs`, open a PR, merge it once CI is green. The site redeploys by itself.
- A plain Claude Desktop chat (connector only) cannot change it: say so, and tell him to ask the same thing in the Code tab.

## Install in Claude Desktop (Thierry)
Settings > Connectors > Add custom connector: name `Dualis Research`, URL `https://console.dualisresearch.com/mcp`,
Connect, sign in to the Dualis console, Allow. The connector serves this skill and `dualis_charts.py` (tool `read_skill`),
always the version on main; no upload. Then in any chat: attach the data and ask "Chart this in the Dualis style".
