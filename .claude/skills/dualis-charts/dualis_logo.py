"""Stamp the Dualis mark top right, on the title row, of a rendered chart PNG (outside the plot, never a watermark).
Placement agreed with Antoine 2026-12-11 (Miraial chart reference): ~5% of width, right edge ~4.5% in, ~2.5% from top.

Usage: from dualis_logo import stamp; stamp("chart.png")   or   python dualis_logo.py a.png b.png
Mark: dualis-mark-white.svg (dark charts) or dualis-mark.svg (light), from design/assets/Logos of this repo.
"""
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image

BRAND = next(p / "design/assets/Logos" for p in Path(__file__).resolve().parents if (p / "design/assets/Logos").is_dir())


def stamp(png, theme="dark", size_frac=0.05, right_frac=0.045, top_frac=0.025):
    png = Path(png)
    img = Image.open(png).convert("RGBA")
    w, h = img.size
    px = round(w * size_frac)
    svg = BRAND / ("dualis-mark-white.svg" if theme == "dark" else "dualis-mark.svg")
    with tempfile.NamedTemporaryFile(suffix=".png") as tmp:
        subprocess.run(["rsvg-convert", "-w", str(px), "-h", str(px), str(svg), "-o", tmp.name], check=True)
        mark = Image.open(tmp.name).convert("RGBA")
    x = w - round(w * right_frac) - mark.width
    y = round(h * top_frac)
    bg = img.getpixel((0, 0))
    pad = round(px * 0.25)  # clear space around the mark
    box = img.crop((x - pad, y, x + mark.width, y + mark.height)).getdata()
    if any(max(abs(a - b) for a, b in zip(c[:3], bg[:3])) > 40 for c in box):
        raise ValueError(f"{png.name}: logo would overlap the title; shorten the title")
    img.alpha_composite(mark, (x, y))
    img.convert("RGB").save(png)
    return png


if __name__ == "__main__":
    for p in sys.argv[1:]:
        print(stamp(p))
