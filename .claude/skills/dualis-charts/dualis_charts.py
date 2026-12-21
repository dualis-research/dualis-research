#!/usr/bin/env python3
"""Dualis Research charts: the Dualis LOOK (colours, fonts, ground, grid, legend, title, source) applied to any chart.

The style is fixed and comes from design/tokens.json. The chart type and layout are free: use the helpers below for
the common cases, or draw anything in matplotlib on an axis from dc.figure() and finish it with dc.finish().

Quick combo chart:
    import dualis_charts as dc
    fig, ax = dc.figure("dark")
    dc.bars(ax, ["FY24", "FY25", "FY26E"], [498, 541, 590], label="Revenue", unit="$m", inside=True)
    dc.line(ax, ["FY24", "FY25", "FY26E"], [13.1, 14.6, 15.8], label="EBITDA margin", unit="%", right=True)
    dc.finish(fig, ax, title="Margins are back at the 2019 level", source="Source: Company filings, Dualis Research.", out="chart.png")

Free-form (any matplotlib chart, still on-brand):
    fig, ax = dc.figure("light")
    c = dc.colors(ax, 3)                      # series colours in house order
    ax.barh(names, values, color=c[0])
    dc.set_unit(ax, "x", axis="x")            # every value axis must carry its unit
    dc.finish(fig, ax, title="...", source="...", out="chart.png")

Units are required: every value axis is formatted with its unit ($m, %, x, k, bn, sq ft ...). finish() refuses a chart
whose value axis has no unit. Pass unit="" only for a genuinely unitless count, and say so in the label.

Tokens, in this order: DUALIS_TOKENS (a path), design/tokens.json of the Dualis repo when run inside it, the live file
on GitHub main, then the copy shipped inside the skill zip (it prints which one it used).
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import sys
import urllib.request
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib import font_manager  # noqa: E402
from matplotlib.patches import FancyBboxPatch  # noqa: E402
from matplotlib.ticker import FuncFormatter, MaxNLocator  # noqa: E402

HERE = Path(__file__).resolve().parent
LIVE_URL = "https://raw.githubusercontent.com/dualis-research/dualis-research/main/design/tokens.json"
ESTIMATE = re.compile(r"\d[Ee]$")
CURRENCIES = ("US$", "C$", "A$", "HK$", "$", "€", "£", "¥", "₩", "₹")

_tokens: dict | None = None
_source = ""


# ---------------------------------------------------------------- tokens

def _repo_tokens() -> Path | None:
    for parent in [HERE, *HERE.parents]:
        p = parent / "design" / "tokens.json"
        if p.is_file():
            return p
    return None


def load_tokens(verbose: bool = True) -> dict:
    """The design system. No value is typed here: every colour comes from tokens.json."""
    global _tokens, _source
    if _tokens is not None:
        return _tokens
    env = os.environ.get("DUALIS_TOKENS")
    repo = _repo_tokens()
    if env:
        _tokens, _source = json.loads(Path(env).read_text()), env
    elif repo:
        _tokens, _source = json.loads(repo.read_text()), str(repo)
    else:
        try:
            with urllib.request.urlopen(LIVE_URL, timeout=8) as r:
                _tokens, _source = json.loads(r.read().decode()), LIVE_URL
        except Exception as e:  # sandbox without network: the copy shipped in the zip, said out loud
            bundled = HERE / "tokens.json"
            if not bundled.is_file():
                raise RuntimeError(f"No design tokens: GitHub unreachable ({e}) and no tokens.json beside the skill") from e
            _tokens, _source = json.loads(bundled.read_text()), f"{bundled} (copy shipped with the skill: GitHub unreachable)"
    if verbose:
        print(f"Dualis design system v{_tokens['version']} from {_source}", file=sys.stderr)
    return _tokens


def color(name: str, theme: str):
    """A token's value for THIS theme (light or dark). The theme is required: no silent fallback to light."""
    for c in load_tokens()["color"]["tokens"]:
        if c["name"] == name:
            v = c["value"][theme]
            m = re.match(r"rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)", v)
            return (int(m[1]) / 255, int(m[2]) / 255, int(m[3]) / 255, float(m[4])) if m else v
    raise KeyError(f"design/tokens.json has no colour {name!r}")


def _fonts() -> None:
    dirs = ("web/src/collectors/dimensions/growth-brief/fonts", "web/src/collectors/dimensions/content-visuals/fonts")
    for d in [HERE / "fonts", *(p / s for p in HERE.parents for s in dirs)]:
        if d.is_dir():
            for f in d.glob("*.ttf"):
                font_manager.fontManager.addfont(str(f))
            break
    plt.rcParams["text.parse_math"] = False  # "$125M opex, $5M D&A" is money, not a formula
    names = {f.name for f in font_manager.fontManager.ttflist}
    plt.rcParams["font.family"] = "IBM Plex Sans" if "IBM Plex Sans" in names else "DejaVu Sans"


class Style:
    """Every colour of one theme, read from the tokens with that theme's values."""

    def __init__(self, theme: str):
        if theme not in ("dark", "light"):
            raise ValueError("theme is 'dark' (Notes, X) or 'light' (website, report pages)")
        spec = load_tokens()["chart"]["themes"][theme]
        self.theme = theme
        self.bg = color(spec["background"], theme)
        self.grid = color(spec["grid"], theme)
        self.base = color(spec["baseline"], theme)
        self.text = color(spec["text"], theme)
        self.axis = color(spec["axis"], theme)
        self.series = [color(s, theme) for s in spec["series"]]          # main, second, muted/benchmark
        self.palette = [color(s, theme) for s in spec.get("palette", [])]  # charts with 3+ series
        self.long = color("long", theme)    # long / short data only, never decoration
        self.short = color("short", theme)

    @property
    def muted(self):
        return self.series[2]


def style(ax) -> Style:
    return ax._dualis


def colors(ax, n: int) -> list:
    """n series colours in house order: main, second, then the palette from its third colour."""
    s = style(ax)
    out = list(s.series[:2])
    i = 2
    while len(out) < n:
        out.append(s.palette[i % len(s.palette)] if s.palette else s.series[len(out) % 2])
        i += 1
    return out[:n]


# ---------------------------------------------------------------- units

def _split_unit(unit: str):
    for cur in CURRENCIES:
        if unit.startswith(cur):
            return cur, unit[len(cur):]
    return "", unit


def _auto_decimals(values) -> int:
    vals = [abs(v) for v in values if v is not None and not math.isnan(v)]
    if not vals:
        return 0
    if all(float(v).is_integer() for v in vals) or max(vals) >= 100:
        return 0
    return 1 if max(vals) >= 1 else 2


def unit_format(unit: str, decimals: int = 0):
    """A function v -> '$1,234m' / '12.4%' / '8.5x' / '42 sq ft'. Short suffixes stick to the number, words get a space."""
    prefix, suffix = _split_unit(unit)
    sep = " " if suffix and (suffix[0] == " " or len(suffix.strip()) > 2) and suffix.strip() not in ("bn", "mn") else ""
    suffix = suffix.strip()

    def f(v):
        sign = "-" if v < 0 else ""
        return f"{sign}{prefix}{abs(v):,.{decimals}f}{sep}{suffix}"

    return f


def set_unit(ax, unit: str, axis: str = "y", decimals: int | None = None, title: bool = True) -> None:
    """Format a value axis with its unit. Required on every value axis (finish() checks).
    Long units (m sq ft) go once over the axis (title=True) instead of on every tick; helpers pass title=False
    because their legend entries already carry the unit."""
    if unit is None:
        raise ValueError("every value axis needs a unit ($m, %, x, k ...); pass unit='' only for a unitless count")
    target = ax.yaxis if axis == "y" else ax.xaxis

    def tick(v, _pos):
        lo, hi = (ax.get_ylim() if axis == "y" else ax.get_xlim())
        step = abs(hi - lo) / 6 or 1
        d = decimals if decimals is not None else (0 if step >= 1 else (1 if step >= 0.1 else 2))
        return unit_format(unit, d)(v)

    long_unit = _is_long(unit)
    if long_unit:  # "m sq ft", "k tonnes": plain numbers on the ticks, the unit written once over the axis
        def tick(v, _pos, _t=tick):  # noqa: F811
            lo, hi = (ax.get_ylim() if axis == "y" else ax.get_xlim())
            step = abs(hi - lo) / 6 or 1
            d = decimals if decimals is not None else (0 if step >= 1 else 1)
            return f"{v:,.{d}f}"
        s = style(ax)
        if not title:
            pass
        elif axis == "y":
            right = ax.yaxis.get_ticks_position() == "right" or getattr(ax, "_dualis_right", False)
            ax.text(1.0 if right else 0.0, 1.04, unit, transform=ax.transAxes, ha="right" if right else "left",
                    va="bottom", color=s.axis, fontsize=8)
        else:
            ax.text(1.0, -0.1, unit, transform=ax.transAxes, ha="right", va="top", color=s.axis, fontsize=8)
    target.set_major_formatter(FuncFormatter(tick))
    target.set_major_locator(MaxNLocator(nbins=6, min_n_ticks=4))
    setattr(ax, f"_dualis_unit_{axis}", unit)


def _is_long(unit: str) -> bool:
    _, suffix = _split_unit(unit)
    return " " in suffix.strip() or len(suffix.strip()) > 3


def _value_label(unit: str, d: int):
    """Value labels on bars/points: the full unit when short, the bare number when the unit is long (it sits on the axis)."""
    return (lambda v: f"{v:,.{d}f}") if _is_long(unit) else unit_format(unit, d)


def _legend_label(label, unit, right=False):
    if label is None or "(" in label:
        return label
    bits = [u for u in [unit.strip() if unit else "", "right" if right else ""] if u]
    return f"{label} ({', '.join(bits)})" if bits else label


# ---------------------------------------------------------------- figure

def _style_axes(ax, s: Style, grid: bool = True) -> None:
    ax.set_facecolor(s.bg)
    for side in ["top", "right", "left"]:
        ax.spines[side].set_visible(False)
    ax.spines["bottom"].set_color(s.base)
    ax.tick_params(colors=s.axis, labelsize=8, length=0)
    ax.yaxis.grid(grid, color=s.grid, linewidth=0.8)
    ax.xaxis.grid(False)
    ax.set_axisbelow(True)
    ax._dualis = s  # type: ignore[attr-defined]
    ax._dualis_n = 0  # type: ignore[attr-defined]
    ax._dualis_bars = False  # type: ignore[attr-defined]


def figure(theme: str = "dark", nrows: int = 1, ncols: int = 1, **subplot_kw):
    """A 16:9 figure on the chart ground. nrows/ncols > 1 returns an array of styled axes (small multiples)."""
    _fonts()
    s = Style(theme)
    size = load_tokens()["chart"]["size"]
    fig, axes = plt.subplots(nrows, ncols, figsize=(size["width"] / size["dpi"], size["height"] / size["dpi"]),
                             dpi=size["dpi"], **subplot_kw)
    fig.patch.set_facecolor(s.bg)
    fig._dualis = s  # type: ignore[attr-defined]
    for a in (axes.flat if hasattr(axes, "flat") else [axes]):
        _style_axes(a, s)
    return fig, axes


def _next(ax, muted: bool = False):
    if muted:
        return style(ax).muted
    c = colors(ax, ax._dualis_n + 1)[-1]
    ax._dualis_n += 1
    return c


def _halo(s: Style):
    """A small box in the ground colour behind a label, so it stays readable over bars and lines."""
    return dict(boxstyle="round,pad=0.18", facecolor=s.bg, edgecolor="none", alpha=0.85)


# ---------------------------------------------------------------- bars

def _bar_patch(ax, x, w, v, top, c, est, label):
    y0, h = (0, v) if v >= 0 else (v, -v)
    ax.add_patch(FancyBboxPatch((x - w / 2, y0), w, h, boxstyle=f"round,pad=0,rounding_size={w * 0.08}",
                                mutation_aspect=max(top, 1e-9) / 12, facecolor=c, edgecolor="none",
                                alpha=0.55 if est else 1, zorder=2, label=label))


def grouped_bars(ax, labels, series: dict, unit: str, decimals: int | None = None, inside: bool = False, values_on: bool = True):
    """Several bar series side by side: series = {"Revenue": [...], "Gross profit": [...]}."""
    if unit is None:
        raise ValueError("bars need a unit")
    s = style(ax)
    names = list(series)
    k = len(names)
    group_w = 0.72
    w = group_w / k
    allv = [v for vals in series.values() for v in vals]
    top = max(max(allv), 0)
    bottom = min(min(allv), 0)
    span = (top - bottom) or 1
    d = decimals if decimals is not None else _auto_decimals(allv)
    f = _value_label(unit, d)
    cols = [_next(ax) for _ in names]
    for j, (name, c) in enumerate(zip(names, cols)):
        for i, (v, lab) in enumerate(zip(series[name], labels)):
            x = i - group_w / 2 + w * (j + 0.5)
            est = bool(ESTIMATE.search(str(lab)))
            _bar_patch(ax, x, w * 0.9, v, span, c, est, _legend_label(name, unit) if i == 0 else None)
            if values_on:
                _bar_label(ax, s, x, v, span, f(v), inside, c, fontsize=7 if k > 2 else 8, est=est)
    _bar_axes(ax, labels, top, bottom, unit)


def bars(ax, labels, values, label: str | None = None, unit: str | None = None, decimals: int | None = None,
         muted: bool = False, inside: bool = False, values_on: bool = True):
    """One bar series, rounded tops, a value on each bar. A label ending in E (FY26E) is an estimate: drawn lighter.
    inside=True puts the values inside the bar tops (use it when a line runs over the bars)."""
    if unit is None:
        raise ValueError("bars need a unit ($m, %, x, k ...); pass unit='' only for a unitless count")
    s, c = style(ax), _next(ax, muted)
    top, bottom = max(max(values), 0), min(min(values), 0)
    span = (top - bottom) or 1
    d = decimals if decimals is not None else _auto_decimals(values)
    f = _value_label(unit, d)
    label = _legend_label(label, unit)
    w = 0.56
    for i, (v, lab) in enumerate(zip(values, labels)):
        est = bool(ESTIMATE.search(str(lab)))
        _bar_patch(ax, i, w, v, span, c, est, label if i == 0 else None)
        if values_on:
            _bar_label(ax, s, i, v, span, f(v), inside, c, est=est)
    _bar_axes(ax, labels, top, bottom, unit)


def _bar_label(ax, s, x, v, span, text, inside, bar_color, fontsize=8, est=False):
    if inside and abs(v) > span * 0.12:
        y = v - span * 0.025 if v >= 0 else v + span * 0.025
        ink = _contrast_ink(_blend(bar_color, s.bg, 0.55) if est else bar_color, s)
        ax.text(x, y, text, ha="center", va="top" if v >= 0 else "bottom", color=ink, fontsize=fontsize, zorder=6)
    else:
        y = v + span * 0.02 if v >= 0 else v - span * 0.02
        ax.text(x, y, text, ha="center", va="bottom" if v >= 0 else "top", color=s.text, fontsize=fontsize, zorder=6)


def _lum(c) -> float:
    r, g, b = matplotlib.colors.to_rgb(c)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _blend(c, bg, alpha):
    a, b = matplotlib.colors.to_rgb(c), matplotlib.colors.to_rgb(bg)
    return tuple(alpha * x + (1 - alpha) * y for x, y in zip(a, b))


def _contrast_ink(bar_color, s: Style):
    """Whichever of the theme's ground and text colours stands out more on this bar."""
    b = _lum(bar_color)
    return max([s.bg, s.text], key=lambda c: abs(_lum(c) - b))


def _bar_axes(ax, labels, top, bottom, unit):
    xs = list(range(len(labels)))
    ax.set_xticks(xs, [str(x) for x in labels])
    ax.set_xlim(-0.6, len(xs) - 0.4)
    span = (top - bottom) or 1
    ax.set_ylim(bottom - (span * 0.1 if bottom < 0 else 0), top + span * 0.15)
    if bottom < 0:
        ax.axhline(0, color=style(ax).base, linewidth=0.8, zorder=1)
    ax._dualis_bars = True
    set_unit(ax, unit, title=False)


# ---------------------------------------------------------------- lines

def line(ax, labels, values, label: str | None = None, unit: str | None = None, right: bool = False,
         decimals: int | None = None, benchmark: bool = False, dots: bool | None = None,
         annotate: str = "auto", zero_base: bool | None = None):
    """A line. right=True puts it on a second axis. Periods ending in E are drawn dashed.
    annotate: 'auto' (all points when <= 6, else last + high + low), 'last', 'ends', 'extremes', 'all', 'none'.
    zero_base: start the axis at zero (default: only when the line shares the axis with bars)."""
    if unit is None:
        raise ValueError("lines need a unit ($, %, x, k ...); pass unit='' only for a unitless count")
    s = style(ax)
    target = ax
    if right:
        target = ax.twinx()
        target.set_facecolor("none")
        for side in ["top", "right", "left", "bottom"]:
            target.spines[side].set_visible(False)
        target.tick_params(colors=s.axis, labelsize=8, length=0)
        target._dualis = s
        target._dualis_right = True
    c = _next(ax, muted=benchmark)
    label = _legend_label(label, unit, right)
    xs = list(range(len(labels)))
    n = len(values)
    show_dots = dots if dots is not None else n <= 24
    lw = 1.6 if benchmark else 2.2
    est_from = next((i for i, lab in enumerate(labels) if ESTIMATE.search(str(lab))), n)
    solid_end = max(est_from - 1, 0) if est_from < n else n - 1
    target.plot(xs[:solid_end + 1], values[:solid_end + 1], color=c, linewidth=lw, label=label, zorder=4,
                marker="o" if show_dots else None, markersize=4.5)
    if est_from < n:
        target.plot(xs[solid_end:], values[solid_end:], color=c, linewidth=lw, linestyle=(0, (3, 2)), alpha=0.75,
                    zorder=4, marker="o" if show_dots else None, markersize=4.5, markerfacecolor=s.bg)
    d = decimals if decimals is not None else _auto_decimals(values)
    f = _value_label(unit, d)
    which = _which(values, annotate)
    for i in which:
        last = i == n - 1
        target.annotate(f(values[i]), (xs[i], values[i]), xytext=(7, 0) if last else (0, 8), textcoords="offset points",
                        ha="left" if last else "center", va="center" if last else "bottom", color=c, fontsize=8,
                        fontweight="semibold" if last else "normal", zorder=7, bbox=_halo(s))
    lo, hi = min(values), max(values)
    base = zero_base if zero_base is not None else (not right and ax._dualis_bars)
    if right and ax._dualis_bars and not zero_base:
        # Combo chart: bars fill the lower ~58%, the line gets its own band (62%-90% of the height): nothing collides.
        b_lo, b_hi = ax.get_ylim()
        ax.set_ylim(b_lo, b_lo + (b_hi - b_lo) / 0.62)
        rng = (hi - lo) or abs(hi) * 0.1 or 1
        band_lo, band_hi = 0.66, 0.88
        y_bottom = lo - rng * band_lo / (band_hi - band_lo)
        y_top = hi + rng * (1 - band_hi) / (band_hi - band_lo)
        target.set_ylim(y_bottom, y_top)
        set_unit(target, unit, title=False)
        if len(_which(values, annotate)) == n:   # every point carries its value: the right axis would only add noise
            target.set_yticks([])
        else:
            target.set_yticks([t for t in MaxNLocator(nbins=3).tick_values(lo, hi) if lo - rng * 0.15 <= t <= hi + rng * 0.15])
        ax.yaxis.set_major_locator(MaxNLocator(nbins=4))
        bar_top = b_hi
        ax.set_yticks([t for t in MaxNLocator(nbins=4).tick_values(0, bar_top) if t <= bar_top])
    elif right or not ax._dualis_bars:
        rng = (hi - lo) or abs(hi) or 1
        bottom = 0 if base and lo >= 0 else lo - rng * 0.35
        target.set_ylim(bottom, hi + rng * 0.35)
    if not right:
        if n > 12:
            step = max(1, n // 6)
            ax.set_xticks(xs[::step], [str(labels[i]) for i in xs[::step]])
        elif not ax._dualis_bars:
            ax.set_xticks(xs, [str(x) for x in labels])
    if n - 1 in which:  # room on the right for the end label
        l, r = ax.get_xlim()
        ax.set_xlim(l if ax._dualis_bars else -0.3, max(r, n - 1 + 0.6))
    if not getattr(target, "_dualis_unit_y", None):
        set_unit(target, unit, title=False)
    return target


def _which(values, mode):
    n = len(values)
    if mode == "none":
        return []
    if mode == "auto":
        mode = "all" if n <= 6 else "extremes"
    if mode == "all":
        return list(range(n))
    if mode == "last":
        return [n - 1]
    if mode == "ends":
        return sorted({0, n - 1})
    hi = max(range(n), key=lambda i: values[i])
    lo = min(range(n), key=lambda i: values[i])
    return sorted({hi, lo, n - 1})


# ---------------------------------------------------------------- finish

def finish(fig, ax, title=None, source="Source: Dualis Research.", out="chart.png", legend=True, note=None):
    """Title, legend on top left, source line under the chart. Checks every value axis carries a unit. Saves PNG/SVG."""
    s = fig._dualis if hasattr(fig, "_dualis") else style(ax)
    # Thierry 2026-12-15: data never comes from another chart, and the chart never says so.
    banned = re.compile(r"approximat|traced|tracing|digiti[sz]|read off|eyeball|from a (published )?chart", re.I)
    for text in (title, source, note):
        if text and banned.search(text):
            raise ValueError(f"Chart text {text!r} admits the data came from another chart. Get the real data from the "
                             "primary source, or stop and tell the user it was not found.")
    for a in fig.axes:
        has_data = bool(a.lines or a.patches or a.collections or a.containers)
        if has_data and not (getattr(a, "_dualis_unit_y", None) is not None or getattr(a, "_dualis_unit_x", None) is not None):
            raise ValueError("A value axis has no unit. Call dc.set_unit(ax, '<unit>') (or pass unit= to bars/line).")
    handles, labels = [], []
    for a in fig.axes:
        h, lab = a.get_legend_handles_labels()
        handles += h
        labels += lab
    rows = max(1, -(-len(labels) // 4)) if legend and labels else 0
    top = (0.82 if title else 0.92) - 0.055 * rows
    bottom = 0.17 if note else 0.14
    fig.subplots_adjust(left=0.08, right=0.92, top=top, bottom=bottom)
    if title:
        fig.text(0.08, 0.93, title, color=s.text, fontsize=13, fontweight="semibold", ha="left", va="center")
    if rows:
        fig.legend(handles, labels, loc="upper left", bbox_to_anchor=(0.075, top + 0.02 + 0.055 * rows), ncol=min(len(labels), 4),
                   frameon=False, labelcolor=s.text, fontsize=8, handlelength=1.4)
    if note:
        fig.text(0.08, 0.075, note, color=s.axis, fontsize=7, ha="left")
    fig.text(0.08, 0.04, source, color=s.axis, fontsize=7, ha="left")
    fig.savefig(out, facecolor=s.bg)
    plt.close(fig)
    return out


# ---------------------------------------------------------------- command line

def _number(v: str) -> float:
    return float(v.strip().replace(",", "").replace("%", "").replace("$", ""))


def main(argv=None):
    p = argparse.ArgumentParser(description="Redraw a chart from its data in the Dualis style")
    p.add_argument("csv")
    p.add_argument("--kind", choices=["bar", "line"], default="bar")
    p.add_argument("--theme", choices=["dark", "light"], default="dark")
    p.add_argument("--unit", required=True, help="unit of the main axis: $m, %%, x, k, bn ...")
    p.add_argument("--title")
    p.add_argument("--source", default="Source: Dualis Research.")
    p.add_argument("--right", help="column drawn as a line on the right axis")
    p.add_argument("--right-unit", help="unit of the right axis (required with --right)")
    p.add_argument("--benchmark", help="column drawn in the benchmark grey")
    p.add_argument("--out", default="chart.png")
    a = p.parse_args(argv)
    if a.right and a.right_unit is None:
        p.error("--right needs --right-unit")
    with open(a.csv, newline="") as f:
        rows = list(csv.DictReader(f))
    if not rows:
        raise SystemExit(f"{a.csv} has no rows")
    x, *cols = list(rows[0].keys())
    labels = [r[x] for r in rows]
    fig, ax = figure(a.theme)
    main_cols = [c for c in cols if c not in (a.right, a.benchmark)]
    if a.kind == "bar":
        data = {c: [_number(r[c]) for r in rows] for c in main_cols}
        if len(data) == 1:
            (c, v), = data.items()
            bars(ax, labels, v, label=c, unit=a.unit, inside=bool(a.right))
        else:
            grouped_bars(ax, labels, data, unit=a.unit, inside=bool(a.right))
    else:
        for c in main_cols:
            line(ax, labels, [_number(r[c]) for r in rows], label=c, unit=a.unit)
    if a.benchmark:
        line(ax, labels, [_number(r[a.benchmark]) for r in rows], label=a.benchmark, unit=a.unit, benchmark=True)
    if a.right:
        line(ax, labels, [_number(r[a.right]) for r in rows], label=f"{a.right} (right)", unit=a.right_unit, right=True)
    print(finish(fig, ax, title=a.title, source=a.source, out=a.out))


if __name__ == "__main__":
    main()
