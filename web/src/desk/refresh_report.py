"""Brings the figures of a Word report up to new results, touching nothing but the paragraphs and pictures listed.

  refresh_report.py --text REPORT.docx DIR            (every paragraph and table cell numbered in DIR/report.txt, pictures in DIR/images)
  refresh_report.py REPORT.docx EDITS.json OUT.docx --date YYYY-MM-DD --period "Q3 2026"

EDITS.json = {"paragraphs": [{"n", "old", "new", "source"}], "images": [{"n", "file", "source"}]}.
A line under the title says when and after which results; a table at the end lists each change. A next refresh replaces both.
Prints one JSON line {"ok", "errors", "changed"}; exit 1 when it refused, and then OUT is not written.
"""
import argparse
import copy
import json
import re
import sys
from pathlib import Path

from docx import Document
from docx.oxml.ns import qn
from docx.shared import Pt
from docx.text.paragraph import Paragraph

STAMP = "Figures updated "
LOG = "Changes in this update"


def paragraphs(doc):
    return [Paragraph(p, doc) for p in doc.element.body.iter(qn("w:p"))]


def pictures(doc):
    return [b for b in doc.element.body.iter(qn("a:blip")) if b.get(qn("r:embed"))]


def drop_log(doc):
    """The list of the last refresh goes: from its heading to the end."""
    body = doc.element.body
    start = next((p._p for p in paragraphs(doc) if p.text.strip() == LOG and p._p.getparent() is body), None)
    if start is None:
        return
    for el in list(body)[list(body).index(start):]:
        if el.tag != qn("w:sectPr"):
            body.remove(el)


def to_text(path, out):
    doc = Document(path)
    drop_log(doc)
    out = Path(out)
    (out / "images").mkdir(parents=True, exist_ok=True)
    pics = pictures(doc)
    lines = []
    for i, p in enumerate(paragraphs(doc), 1):
        cell = " (table)" if any(a.tag == qn("w:tc") for a in p._p.iterancestors()) else ""
        if p.text.strip():
            lines.append(f"[{i}]{cell} {p.text}")
        for b in p._p.iter(qn("a:blip")):
            n = next((k for k, x in enumerate(pics, 1) if x is b), None)
            if n is None:
                continue
            part = doc.part.related_parts[b.get(qn("r:embed"))]
            name = f"{n}{Path(str(part.partname)).suffix}"
            (out / "images" / name).write_bytes(part.blob)
            lines.append(f"[image {n}] images/{name}")
    (out / "report.txt").write_text("\n".join(lines), "utf8")


def rewrite(p, text):
    runs = [r for r in p._p.iter(qn("w:r"))]
    base = copy.deepcopy(runs[0].rPr) if runs and runs[0].rPr is not None else None
    bold = lambda r: r.rPr is not None and r.rPr.find(qn("w:b")) is not None
    if base is not None and not all(bold(r) for r in runs):
        for b in base.findall(qn("w:b")):
            base.remove(b)
    for el in list(p._p):
        if el.tag != qn("w:pPr"):
            p._p.remove(el)
    for part in re.split(r"(\*\*[^*]+\*\*)", text):
        if not part:
            continue
        strong = part.startswith("**") and part.endswith("**") and len(part) > 4
        r = p.add_run(part[2:-2] if strong else part)
        if base is not None:
            r._r.insert(0, copy.deepcopy(base))
        if strong:
            r.bold = True


def swap(doc, blip, file):
    rid, image = doc.part.get_or_add_image(str(file))
    blip.set(qn("r:embed"), rid)
    holder = next(a for a in blip.iterancestors() if a.tag in (qn("wp:inline"), qn("wp:anchor")))
    size = holder.find(qn("wp:extent"))
    # same width on the page, the new picture's own proportions
    height = str(int(int(size.get("cx")) * image.px_height / image.px_width))
    size.set("cy", height)
    for ext in holder.iter(qn("a:ext")):
        if ext.get("cx"):
            ext.set("cx", size.get("cx"))
            ext.set("cy", height)


def refresh(report, edits, out, date, period):
    doc = Document(report)
    drop_log(doc)
    paras, pics = paragraphs(doc), pictures(doc)
    texts, images, errors, seen = edits.get("paragraphs") or [], edits.get("images") or [], [], set()
    if not texts and not images:
        errors.append("no change listed")
    for e in texts:
        n = e.get("n")
        if not isinstance(n, int) or not 1 <= n <= len(paras):
            errors.append(f"paragraph {n}: no such number")
            continue
        p = paras[n - 1]
        if n in seen:
            errors.append(f"paragraph {n}: listed twice")
        seen.add(n)
        if p.text.strip() != str(e.get("old") or "").strip():
            errors.append(f"paragraph {n}: « old » is not its text")
        if not str(e.get("new") or "").strip():
            errors.append(f"paragraph {n}: a paragraph is never emptied")
        if any(True for _ in p._p.iter(qn("w:drawing"))):
            errors.append(f"paragraph {n}: holds a picture")
        if not str(e.get("source") or "").strip():
            errors.append(f"paragraph {n}: no source")
    done = set()
    for e in images:
        n, file = e.get("n"), Path(str(e.get("file") or ""))
        if not isinstance(n, int) or not 1 <= n <= len(pics) or n in done:
            errors.append(f"image {n}: no such number, or listed twice")
        done.add(n)
        if file.suffix.lower() != ".png" or not file.is_file():
            errors.append(f"image {n}: {file} is not a PNG file")
        if not str(e.get("source") or "").strip():
            errors.append(f"image {n}: no source")
    if errors:
        return {"ok": False, "errors": errors, "changed": 0}

    for e in texts:
        rewrite(paras[e["n"] - 1], e["new"].strip())
    for e in images:
        swap(doc, pics[e["n"] - 1], e["file"])

    stamp = f"{STAMP}{date}, after the {period} results"
    old = next((p for p in paras if p.text.startswith(STAMP)), None)
    if old is not None:
        rewrite(old, stamp)
    else:
        top = [p for p in doc.paragraphs if p.text.strip()][:2]
        after = top[-1] if top else doc.add_paragraph()
        new = copy.deepcopy(after._p)
        after._p.addnext(new)
        line = Paragraph(new, after._parent)
        rewrite(line, stamp)
        # The byline's look, never the title's or a heading's.
        if line.style.name.startswith(("Heading", "Title")):
            line.style = doc.styles["Normal"]

    head = doc.add_paragraph(LOG)
    head.runs[0].bold = True
    head.paragraph_format.page_break_before = True
    rows = [("Before", "Now", "Source")] + [(e["old"], re.sub(r"\*\*", "", e["new"]), e["source"]) for e in texts] + [(f"Exhibit picture {e['n']}", "Redrawn", e["source"]) for e in images]
    table = doc.add_table(rows=len(rows), cols=3)
    if "Table Grid" in [s.name for s in doc.styles]:
        table.style = "Table Grid"
    for i, row in enumerate(rows):
        for j, v in enumerate(row):
            run = table.cell(i, j).paragraphs[0].add_run(str(v))
            run.font.size = Pt(8)
            run.bold = i == 0
    doc.save(out)
    Document(out)
    return {"ok": True, "errors": [], "changed": len(texts) + len(images)}


def main():
    if sys.argv[1:2] == ["--text"]:
        return to_text(sys.argv[2], sys.argv[3])
    a = argparse.ArgumentParser()
    for x in ("report", "edits", "out"):
        a.add_argument(x)
    a.add_argument("--date", required=True)
    a.add_argument("--period", required=True)
    o = a.parse_args()
    result = refresh(o.report, json.loads(Path(o.edits).read_text("utf8")), o.out, o.date, o.period)
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result["ok"] else 1)


if __name__ == "__main__":
    main()
