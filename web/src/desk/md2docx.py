"""Turn a Dualis report written in Markdown into a Word file in the Dualis look.

Usage: python -I md2docx.py report.md "Out.docx"   (the desk runner, src/desk/build.ts, runs it on the final report)
Handles: # ## ### headings, paragraphs, **bold**, *italic*, - bullets, 1. numbered, | tables |,
![caption](relative/path.png) images (path relative to the .md), --- page breaks.
"""
import re, sys
from pathlib import Path
from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.enum.text import WD_BREAK
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor, Inches

INK, BRAND, MUTED = RGBColor(0x17, 0x14, 0x2E), RGBColor(0x2B, 0x24, 0x63), RGBColor(0x5E, 0x5A, 0x73)
BODY, HEAD = "IBM Plex Sans", "Newsreader"


def runs(par, text):
    # **bold**, *italic*, `code` -> runs
    for part in re.split(r"(\*\*[^*]+\*\*|\*[^*\s][^*]*\*|`[^`]+`)", text):
        if not part:
            continue
        if part.startswith("**"):
            r = par.add_run(part[2:-2]); r.bold = True
        elif part.startswith("`"):
            r = par.add_run(part[1:-1]); r.font.name = "Menlo"
        elif part.startswith("*") and part.endswith("*") and len(part) > 2:
            r = par.add_run(part[1:-1]); r.italic = True
        else:
            par.add_run(part)


def shade(cell, hex_fill):
    tc = cell._tc.get_or_add_tcPr()
    s = OxmlElement("w:shd"); s.set(qn("w:val"), "clear"); s.set(qn("w:color"), "auto"); s.set(qn("w:fill"), hex_fill)
    tc.append(s)


def table(doc, rows):
    cells = [[c.strip() for c in r.strip().strip("|").split("|")] for r in rows]
    cells = [r for r in cells if not all(re.fullmatch(r":?-{2,}:?", c) for c in r)]  # drop |---| row
    n = max(len(r) for r in cells)
    t = doc.add_table(rows=len(cells), cols=n)
    t.style = "Table Grid"; t.alignment = WD_TABLE_ALIGNMENT.CENTER
    for i, r in enumerate(cells):
        for j in range(n):
            c = t.cell(i, j); c.text = ""
            p = c.paragraphs[0]; runs(p, r[j] if j < len(r) else "")
            for run in p.runs:
                run.font.size = Pt(8.5)
                if i == 0:
                    run.bold = True; run.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)
            if i == 0:
                shade(c, "2B2463")
    doc.add_paragraph()


def convert(md_path, out):
    md = Path(md_path); base = md.parent
    doc = Document()
    st = doc.styles["Normal"]; st.font.name = BODY; st.font.size = Pt(10.5); st.font.color.rgb = INK
    st.element.rPr.rFonts.set(qn("w:eastAsia"), BODY)
    for lvl, size in ((1, 20), (2, 15), (3, 12)):
        h = doc.styles[f"Heading {lvl}"]; h.font.name = HEAD; h.font.size = Pt(size); h.font.color.rgb = BRAND
    for s in doc.sections:
        s.left_margin = s.right_margin = Inches(0.9)
    lines = md.read_text().splitlines()
    i, para = 0, []

    def flush():
        if para:
            runs(doc.add_paragraph(), " ".join(x.strip() for x in para)); para.clear()

    while i < len(lines):
        ln = lines[i]
        m_img = re.match(r"!\[(.*?)\]\((.+?)\)", ln.strip())
        if not ln.strip():
            flush()
        elif ln.startswith("#"):
            flush(); lvl = min(len(ln) - len(ln.lstrip("#")), 3)
            doc.add_heading(ln.lstrip("#").strip(), level=lvl)
        elif ln.strip() == "---":
            flush(); doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
        elif m_img:
            flush(); p = base / m_img.group(2)
            if p.exists():
                doc.add_picture(str(p), width=Inches(6.4))
            else:
                doc.add_paragraph(f"[missing image: {m_img.group(2)}]")
            if m_img.group(1):
                c = doc.add_paragraph(); runs(c, m_img.group(1))
                for r in c.runs:
                    r.font.size = Pt(8.5); r.font.color.rgb = MUTED
        elif ln.lstrip().startswith("|"):
            flush(); rows = []
            while i < len(lines) and lines[i].lstrip().startswith("|"):
                rows.append(lines[i]); i += 1
            table(doc, rows); continue
        elif re.match(r"\s*[-*] ", ln):
            flush(); indent = len(ln) - len(ln.lstrip())
            runs(doc.add_paragraph(style="List Bullet 2" if indent >= 2 else "List Bullet"), re.sub(r"^\s*[-*] ", "", ln))
        elif re.match(r"\s*\d+[.)] ", ln):
            flush(); runs(doc.add_paragraph(style="List Number"), re.sub(r"^\s*\d+[.)] ", "", ln))
        else:
            para.append(ln)
        i += 1
    flush()
    doc.save(out)
    print(f"wrote {out}")


if __name__ == "__main__":
    convert(sys.argv[1], sys.argv[2])
