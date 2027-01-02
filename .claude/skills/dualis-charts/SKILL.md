---
name: dualis-charts
description: Draw or redraw any Dualis Research chart (Substack Note, article, report exhibit, website, X post) in the house style, from the underlying numbers. Load before writing any chart or plot code for Dualis, or when Thierry asks to "make this chart Dualis style", "redo the charts of this report", or to change a chart colour.
---

# Dualis charts

One design system for every Dualis chart: `design/tokens.json` in the public repo dualis-research/dualis-research. The site,
the console and this skill all read it, so a chart drawn here matches the website and every other report.

**The split: the LOOK is fixed, the DESIGN is yours.**
- Fixed (always from the tokens, never by hand): colours, fonts, background, gridlines, title / legend / source
  placement, size, estimate styling. `dualis_charts.py` applies all of it.
- Free (your judgement, per chart): chart type, layout, which series go where, axis ranges, how many labels, whether
  to split into small multiples. Pick whatever makes the point of the chart clearest.

## Rule 1: rebuild from the real data, never from another chart (HARD, Thierry 2026-12-15)
Every number on a Dualis chart comes from a primary data source (the publisher's release or database: NAR, FRED,
BLS, Freddie Mac, company filings, an attached CSV/Excel, Koyfin export). NEVER from another chart: no tracing,
digitizing, reading values off pixels, "approximate" series, or filling gaps by eye. Thierry: a chart labelled
"approximate: traced from a published chart" makes the research look sloppy.
1. Find the data: the attached file, a table in the text, or the source the original chart cites (fetch it from the
   publisher or FRED/OpenBB). Use the exact figures and their period labels.
2. If the data is not found (paywalled, not public, only an image exists): STOP and flag it to the user. Say which
   series and which period are missing and where they could come from (e.g. "NAR existing-home sales monthly history is
   members-only; FRED EXHOSLUSA only has the last 13 months"). Do not draw a stand-in. A shorter chart from real data
   is fine only if the user agrees.
3. Never write it either: no "approximate", "traced", "digitized", "estimated from a chart" or "read off a chart" in
   the title, note, source line or post. `finish()` refuses such text, so the fix is real data, not rewording.
4. Show the numbers you used in a small table under the chart in your reply, with where each came from, so they can
   be checked.

## Rule 1b: "recreate this chart" = the SAME chart (Antoine 2026-12-14)
When the user sends a chart to recreate, copy its design and change only the look (Dualis colours, font, logo):
same series, same period (start AND end date), same axes (dual axes stay dual, log stays log, same ranges),
same scale/units (raw ratio stays raw, no rebasing), same shading and callouts, and the original title (minus
dashes). Do not extend it to today, merge axes, rebase, add your own annotations or rewrite the title as a new claim.
If data forces a difference (shorter history, proxy series), keep everything else identical and say so in the note.
A redesign or an update to today only when asked.

## Rule 2: units, always
Every value axis and every value label carries its unit ($m, %, x, k, bn, bps, m sq ft ...). The helpers take a
required `unit=`; for free-form charts call `dc.set_unit(ax, unit, axis="y" or "x")`. `finish()` refuses a chart whose
value axis has no unit. Legend entries get the unit appended automatically ("Revenue ($m)"). Use `unit=""` only for a
genuinely unitless count and say what is counted in the label.

## How to draw
`dualis_charts.py` is in this skill's folder (matplotlib only). It loads the tokens itself and prints which copy it used.

```python
import sys; sys.path.insert(0, "<this skill folder>")
import dualis_charts as dc
fig, ax = dc.figure("dark")   # ALWAYS dark (Dualis dark blue), never "light" (Antoine 2026-12-14)
```

Helpers for the common shapes:
- `dc.bars(ax, labels, values, label=, unit=, inside=False)`: one bar series, value on each bar. `inside=True` puts
  values inside the bar tops (cleaner when a line is drawn too).
- `dc.grouped_bars(ax, labels, {"Revenue": [...], "Gross profit": [...]}, unit=)`: series side by side.
- `dc.line(ax, labels, values, label=, unit=, right=False, annotate="auto")`: a line. `right=True` puts it on a second
  axis; with bars on the chart it gets its own band above them, so labels never collide. `annotate`: "auto" (every
  point when <= 6, else high, low and last), "all", "last", "ends", "extremes", "none". Line axes do not start at zero
  unless `zero_base=True`; bars always start at zero.
- `dc.finish(fig, ax, title=, source=, note=None, out="chart.png")`: title, legend on top, optional note line, source
  line, save (PNG, or SVG by extension).

Anything else (horizontal bars, stacked bars, waterfalls, scatter, small multiples via `dc.figure(theme, nrows, ncols)`,
area charts): draw it in plain matplotlib on the axis from `dc.figure()`, take colours from `dc.colors(ax, n)` (house
order) or `dc.style(ax)` (`.text`, `.axis`, `.grid`, `.muted`, `.long`, `.short`), call `dc.set_unit`, then
`dc.finish`. That keeps it on-brand whatever the shape.

Segments over years (revenue by segment or service line): connected stacked bars, never plain stacked bars (Antoine
2026-12-30). After each segment's `ax.bar`, join its top and bottom to the same segment in the next bar with
`ax.fill_between([x[i] + w/2, x[i+1] - w/2], [bottom_i, bottom_next], [top_i, top_next], color=c, alpha=0.3, lw=0, zorder=1)`.
Delivery against guidance: an earnings-style dot chart, never paired bars (Antoine 2026-12-30). One column per guidance,
hollow dot = guided (`facecolors="none", edgecolors=s.muted`), filled dot = delivered in `s.long` (met or beat) or
`s.short` (missed), a thin `s.grid` line between them, amounts and % targets in two stacked rows (`dc.figure(theme, 2, 1)`).

Example combo:
```python
L = ["FY23", "FY24", "FY25", "FY26E"]
dc.bars(ax, L, [455, 498, 541, 590], label="Revenue", unit="$m", inside=True)
dc.line(ax, L, [12.4, 13.1, 14.6, 15.8], label="EBITDA margin", unit="%", right=True)
dc.finish(fig, ax, title="Margins are back at the 2019 level", source="Source: Company filings, Dualis Research.", out="chart.png")
```

From a CSV (first column = x axis): `python dualis_charts.py data.csv --unit '$m' --right "EBITDA margin" --right-unit % --title "..." --source "..." --out chart.png`

## Theme: dark blue only (Antoine 2026-12-14)
Every Dualis chart uses `dc.figure("dark")` (the dark-blue ground). Never render a light version, and never a
light/dark pair. Stamp the logo with `theme="dark"`.

## Logos (every chart, Antoine 2026-12-11 and 2026-12-14)
1. **Dualis logo, always:** after `dc.finish(...)`, stamp the mark top right on the title row:
   `sys.path.insert(0, "<this skill folder>"); from dualis_logo import stamp; stamp(out, theme=theme)` (the mark comes from
   `design/assets/Logos/` of this repo; needs `rsvg-convert`). In a plain Claude Desktop chat (no repo checkout) the
   connector does not ship the mark: say the logo is still to be stamped.
   White mark on dark, indigo on light. It raises if the title runs under it: shorten the title. Never bottom right,
   never over the data.
2. **Company/bank logos, whenever a chart names companies:** put each one's logo next to its name (bar row label,
   line-end label, legend). Keep them in a `logos/` folder beside the charts
   (`<TICKER>.png`); reuse what is there, else fetch `https://www.google.com/s2/favicons?domain=<site>&sz=128` and re-save it as a real
   RGBA PNG with PIL (some come back as ICO/JPEG). Draw with `OffsetImage(img, zoom=9 / img.shape[0])` in an
   `AnnotationBbox`.

## Style rules (from `chart.rules` in tokens.json)
- Titles state the claim ("Margins are back at the 2019 level"), never the topic.
- An estimate period ends with E (FY26E): bars draw lighter, lines draw dashed. Never drop the E.
- Green and red (`.long`, `.short`) only for long / short data, never decoration.
- Benchmarks in the muted colour (`benchmark=True`).
- To highlight one item (the company vs peers, "needed" vs history): the subject in the MAIN colour, everything
  else in `.muted`. The second colour means a second data series only, never emphasis. Reference lines (today's
  price, a target) in `.text` or `.axis`, dashed.
- Never pass hex colours by hand: take them from `dc`.
- Check the result by looking at the image before sending: no overlapping labels, nothing cut off, units visible.
- A whole report: one theme for every chart, one call per exhibit, numbered Exhibit 1, 2, 3 in the text.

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
