"""Puts new results into a copy of an Excel model, touching nothing but the cells listed (Thierry's edits stay his).

  apply_update.py ORIGINAL CHANGES.json OUT --date YYYY-MM-DD
  apply_update.py --values ORIGINAL OUT        (the model with every value filled in, to read it; not a file to keep)

The workbook is never loaded and saved again by a library (openpyxl drops formatting, charts and links): only the XML of
the listed cells changes, every other part of the file is copied byte for byte, and formulas get their recalculated
values from LibreOffice (FactSet and other add-in cells keep their last value). A sheet "Dualis update <date>" lists each change: cell, old, new, source, why.
CHANGES.json = {"changes": [{"sheet", "cell", "value" | "formula", "source", "why", "style_from"?}]}.
Prints one JSON line {"ok", "errors", "changed", "new_errors"}; exit 1 when it refused, and then OUT is not written.
"""

import argparse
import datetime as dt
import io
import json
import posixpath
import re
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

import openpyxl
from lxml import etree
from openpyxl.utils import column_index_from_string, get_column_letter
from openpyxl.utils.datetime import to_excel

M = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
P = "http://schemas.openxmlformats.org/package/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
q = lambda t: f"{{{M}}}{t}"
CELL = re.compile(r"^([A-Z]{1,3})([1-9]\d*)$")
# Functions only Excel with its add-in (FactSet, Capital IQ, Bloomberg, Koyfin) or another workbook can answer.
ADDIN = re.compile(r"\b(FDS\w*|CIQ\w*|BDP|BDH|BDS|KF\w*)\s*\(|_xll|\[\d+\]|\[[^\]]+\.xls", re.I)
PARSER = etree.XMLParser(resolve_entities=False, no_network=True, huge_tree=True)


class Refused(Exception):
    pass


def xml(data):
    return etree.fromstring(data, PARSER)


def dump(root):
    return etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)


def rels(files, part):
    path = posixpath.join(posixpath.dirname(part), "_rels", posixpath.basename(part) + ".rels")
    return path, xml(files[path])


def target(part, t):
    return t.lstrip("/") if t.startswith("/") else posixpath.normpath(posixpath.join(posixpath.dirname(part), t))


def recalc(path, out_dir):
    """The workbook recalculated by LibreOffice, its values read back."""
    subprocess.run(
        ["soffice", "--headless", f"-env:UserInstallation=file://{out_dir}/profile", "--convert-to", "xlsx", "--outdir", str(out_dir), str(path)],
        check=True, capture_output=True, timeout=600,
    )
    return openpyxl.load_workbook(Path(out_dir) / (Path(path).stem + ".xlsx"), data_only=True)


def addin_cells(root):
    """The formula cells LibreOffice cannot answer; a group sharing one formula counts by its first cell."""
    fs = [(c, c.find(q("f"))) for c in root.iter(q("c")) if c.find(q("f")) is not None]
    shared = {f.get("si") for _, f in fs if f.get("t") == "shared" and f.text and ADDIN.search(f.text)}
    return [c for c, f in fs if (f.text and ADDIN.search(f.text)) or (f.get("t") == "shared" and f.get("si") in shared)]


XLOOKUP = re.compile(r"(?:_xlfn\.)?XLOOKUP\(", re.I)


def without_xlookup(f):
    """XLOOKUP as INDEX / MATCH, the same answer: the server's LibreOffice does not know it and gave #NAME?."""
    at = 0
    while m := XLOOKUP.search(f, at):
        args, depth, quote, start, end = [], 0, None, m.end(), None
        for i in range(m.end(), len(f)):
            ch = f[i]
            if quote:
                quote = None if ch == quote else quote
            elif ch in "\"'":
                quote = ch
            elif ch in "({":
                depth += 1
            elif ch in ")}" and depth:
                depth -= 1
            elif ch in ",)" and not depth:
                args.append(f[start:i])
                start = i + 1
                if ch == ")":
                    end = i + 1
                    break
        if end is None or len(args) not in (3, 4) or not all(a.strip() for a in args):
            at = m.end()  # another way to match: left as it is
            continue
        new = f"INDEX({args[2]},MATCH({args[0]},{args[1]},0))"
        if len(args) == 4:
            new = f"_xlfn.IFNA({new},{args[3]})"
        f, at = f[:m.start()] + new + f[end:], m.start()
    return f


def for_calc(files, parts):
    """A copy to recalculate: add-in cells hold their last value as a constant, every other formula loses its stored
    value (LibreOffice trusts stored values of an Excel file, and would hand back the old results)."""
    copy = dict(files)
    for part in set(parts):
        root = xml(files[part])
        if root.tag != q("worksheet"):
            continue
        for c in addin_cells(root):
            c.remove(c.find(q("f")))
        for c in root.iter(q("c")):
            if (f := c.find(q("f"))) is not None:
                if f.text:
                    f.text = without_xlookup(f.text)
                v = c.find(q("v"))
                if v is not None:
                    c.remove(v)
                c.attrib.pop("t", None)
        copy[part] = dump(root)
    return copy


def write(path, files, order=()):
    names = [n for n in order if n in files]
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name in names + [f for f in files if f not in set(names)]:
            z.writestr(name, files[name])


def opened(original):
    raw = Path(original).read_bytes()
    if not zipfile.is_zipfile(io.BytesIO(raw)):
        raise Refused("the model is not an .xlsx / .xlsm file (password protected, or an old .xls?)")
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        order = z.namelist()
        files = {n: z.read(n) for n in order}
    _, root_rels = rels(files, "")
    wb_part = next(target("", r.get("Target")) for r in root_rels if r.get("Type").endswith("/officeDocument"))
    wb = xml(files[wb_part])
    if wb.tag != q("workbook"):
        raise Refused("strict Open XML workbook: save it once in Excel as a normal .xlsx")
    rel_path, wb_rels = rels(files, wb_part)
    by_id = {r.get("Id"): r for r in wb_rels}
    parts = {s.get("name"): target(wb_part, by_id[s.get(f"{{{R}}}id")].get("Target")) for s in wb.find(q("sheets"))}
    return raw, order, files, wb_part, wb, rel_path, wb_rels, by_id, parts


def stored(c):
    """A formula cell whose value the file holds; an empty text is one, an empty number is not."""
    v = c.find(q("v"))
    return v is not None and (bool(v.text) or c.get("t") == "str")


def values(original, out):
    """What Excel last showed is the truth: LibreOffice only fills the formulas the file holds no value for."""
    _, order, files, *_, parts = opened(original)
    roots = {n: xml(files[p]) for n, p in parts.items()}
    blank = {n: [c for c in r.iter(q("c")) if c.find(q("f")) is not None and not stored(c)] for n, r in roots.items() if r.tag == q("worksheet")}
    if any(blank.values()):
        with tempfile.TemporaryDirectory() as t:
            src = Path(t) / f"values{Path(original).suffix}"
            write(src, for_calc(files, parts.values()), order)
            (Path(t) / "o").mkdir()
            book = recalc(src, Path(t) / "o")
        for name, cells in blank.items():
            for c in cells:
                set_cache(c, book[name][c.get("r")].value, book.epoch)
            files[parts[name]] = dump(roots[name])
    write(out, files, order)


def is_error(v):
    return isinstance(v, str) and re.match(r"^#(REF!|DIV/0!|VALUE!|NAME\?|N/A|NUM!|NULL!)", v) is not None


class Sheet:
    def __init__(self, data):
        self.root = xml(data)
        if self.root.tag != q("worksheet"):
            raise Refused("not a standard worksheet (chart sheet or strict Open XML)")
        self.data = self.root.find(q("sheetData"))
        self.rows = {int(r.get("r")): r for r in self.data if r.get("r")}
        self.cells = {c.get("r"): c for r in self.data for c in r if c.get("r")}
        if any(not r.get("r") for r in self.data) or any(not c.get("r") for r in self.data for c in r):
            raise Refused("cells without an address: open and save the file once in Excel")

    def cell(self, ref):
        if ref in self.cells:
            return self.cells[ref]
        col, row = CELL.match(ref).groups()
        row = int(row)
        if row not in self.rows:
            el = etree.Element(q("row"), r=str(row))
            after = [n for n in self.rows if n < row]
            self.data.insert(self.data.index(self.rows[max(after)]) + 1 if after else 0, el)
            self.rows[row] = el
        parent = self.rows[row]
        parent.attrib.pop("spans", None)
        c = etree.Element(q("c"), r=ref)
        n = column_index_from_string(col)
        at = sum(1 for x in parent if column_index_from_string(CELL.match(x.get("r")).group(1)) < n)
        parent.insert(at, c)
        self.cells[ref] = c
        return c


def clear(c):
    for ch in list(c):
        if ch.tag in (q("f"), q("v"), q("is")):
            c.remove(ch)
    c.attrib.pop("t", None)
    for a in ("cm", "vm"):
        c.attrib.pop(a, None)


def put_text(c, text):
    c.set("t", "inlineStr")
    t = etree.SubElement(etree.SubElement(c, q("is")), q("t"))
    t.text = text
    t.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")


def put(c, change):
    clear(c)
    if "formula" in change:
        etree.SubElement(c, q("f")).text = change["formula"].lstrip("=")
    elif isinstance(change["value"], str):
        put_text(c, change["value"])
    else:
        etree.SubElement(c, q("v")).text = repr(change["value"])


def unshare(sheet, formulas, refs):
    """A shared formula lives in its first cell: before that cell changes, every cell of the group gets its own copy."""
    groups = {sheet.cells[r].find(q("f")).get("si") for r in refs if r in sheet.cells and sheet.cells[r].find(q("f")) is not None and sheet.cells[r].find(q("f")).get("t") == "shared"}
    for ref, c in sheet.cells.items():
        f = c.find(q("f"))
        if f is not None and f.get("t") == "shared" and f.get("si") in groups:
            f.text = str(formulas[ref].value).lstrip("=")
            for a in ("t", "si", "ref"):
                f.attrib.pop(a, None)


def array_ranges(sheet):
    return [f.get("ref") for f in sheet.root.iter(q("f")) if f.get("t") in ("array", "dataTable") and f.get("ref")]


def inside(ref, rng):
    a, _, b = rng.partition(":")
    (c1, r1), (c2, r2), (c, r) = (CELL.match(x).groups() for x in (a, b or a, ref))
    ci = column_index_from_string
    return ci(c1) <= ci(c) <= ci(c2) and int(r1) <= int(r) <= int(r2)


def check(changes, sheets, book):
    errors, seen = [], set()
    if not isinstance(changes, list) or not changes:
        return ["no change listed"]
    for i, ch in enumerate(changes):
        where = f"{ch.get('sheet')}!{ch.get('cell')}" if isinstance(ch, dict) else f"change {i}"
        if not isinstance(ch, dict) or ch.get("sheet") not in sheets:
            errors.append(f"{where}: no such sheet")
            continue
        ref = ch.get("cell")
        if not isinstance(ref, str) or not CELL.match(ref):
            errors.append(f"{where}: not one cell address")
            continue
        if (ch["sheet"], ref) in seen:
            errors.append(f"{where}: listed twice")
        seen.add((ch["sheet"], ref))
        if ("value" in ch) == ("formula" in ch):
            errors.append(f"{where}: give value or formula, one of them")
        elif "formula" in ch and not (isinstance(ch["formula"], str) and ch["formula"].startswith("=")):
            errors.append(f"{where}: a formula starts with =")
        elif "value" in ch and (isinstance(ch["value"], bool) or not isinstance(ch["value"], (int, float, str)) or ch["value"] == ""):
            errors.append(f"{where}: a value is a number or a text; a cell is never emptied")
        elif isinstance(ch.get("value"), str) and ch["value"].startswith("="):
            errors.append(f"{where}: a formula goes in « formula »")
        if not str(ch.get("source") or "").strip():
            errors.append(f"{where}: no source")
        ws = book[ch["sheet"]]
        if ws[ref].value is not None and not str(ch.get("why") or "").strip():
            errors.append(f"{where}: the cell already holds {ws[ref].value!r}: say why it is replaced")
        if any(ref in m and ref != m.start_cell.coordinate for m in ws.merged_cells.ranges):
            errors.append(f"{where}: inside a merged cell")
        if any(inside(ref, r) for r in array_ranges(sheets[ch["sheet"]][1])):
            errors.append(f"{where}: part of an array formula or data table")
        if any(inside(ref, t.ref) and CELL.match(ref).group(2) == CELL.match(t.ref.split(":")[0]).group(2) for t in ws.tables.values()):
            errors.append(f"{where}: the header of an Excel table")
        if ch.get("style_from") and not CELL.match(str(ch["style_from"])):
            errors.append(f"{where}: style_from is not a cell")
    return errors


def style_of(sheet, ref, style_from):
    """Look of a new cell: the one named, else its left neighbour's."""
    if not style_from:
        col, row = CELL.match(ref).groups()
        n = column_index_from_string(col)
        style_from = f"{get_column_letter(n - 1)}{row}" if n > 1 else None
    c = sheet.cells.get(style_from)
    return c.get("s") if c is not None else None


def log_sheet(rows):
    root = etree.Element(q("worksheet"), nsmap={None: M})
    cols = etree.SubElement(root, q("cols"))
    for i, w in enumerate((22, 10, 32, 32, 60, 60), 1):
        etree.SubElement(cols, q("col"), min=str(i), max=str(i), width=str(w), customWidth="1")
    data = etree.SubElement(root, q("sheetData"))
    for r, row in enumerate(rows, 1):
        el = etree.SubElement(data, q("row"), r=str(r))
        for i, v in enumerate(row, 1):
            if v is None:
                continue
            c = etree.SubElement(el, q("c"), r=f"{get_column_letter(i)}{r}")
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                etree.SubElement(c, q("v")).text = repr(v)
            else:
                put_text(c, str(v))
    return dump(root)


def set_cache(c, v, epoch):
    """The recalculated value of a formula cell, so previews and readers that do not recalculate are right too."""
    old = c.find(q("v"))
    if old is not None:
        c.remove(old)
    c.attrib.pop("t", None)
    if v is None:
        return
    if isinstance(v, bool):
        c.set("t", "b")
        text = "1" if v else "0"
    elif isinstance(v, (int, float)):
        text = repr(v)
    elif isinstance(v, (dt.datetime, dt.date, dt.time, dt.timedelta)):
        text = repr(to_excel(v, epoch))
    else:
        c.set("t", "e" if is_error(v) else "str")
        text = str(v)
    etree.SubElement(c, q("v")).text = text


def apply(original, changes, out, date):
    raw, order, files, wb_part, wb, rel_path, wb_rels, by_id, parts = opened(original)
    untouched = dict(files)
    book = openpyxl.load_workbook(io.BytesIO(raw), keep_vba=True)
    wanted = {c["sheet"] for c in changes if isinstance(c, dict) and c.get("sheet") in parts} if isinstance(changes, list) else set()
    sheets = {n: (parts[n], Sheet(files[parts[n]])) for n in wanted}
    errors = check(changes, sheets, book)
    if errors:
        raise Refused(*errors)

    rows = [["Sheet", "Cell", "Before", "After", "Source", "Why"]]
    for name, (part, sheet) in sheets.items():
        mine = [c for c in changes if c["sheet"] == name]
        unshare(sheet, book[name], [c["cell"] for c in mine])
        for ch in mine:
            old = book[name][ch["cell"]].value
            known = ch["cell"] in sheet.cells
            style = style_of(sheet, ch["cell"], ch.get("style_from"))
            c = sheet.cell(ch["cell"])
            if style is not None and (ch.get("style_from") or not known or c.get("s") is None):
                c.set("s", style)
            put(c, ch)
            rows.append([name, ch["cell"], str(old) if isinstance(old, str) else old, ch.get("formula", ch.get("value")), ch["source"], ch.get("why") or "New period"])
        dim = sheet.root.find(q("dimension"))
        if dim is not None:
            sheet.root.remove(dim)
        files[part] = dump(sheet.root)

    # the list of changes, last sheet
    title, n = f"Dualis update {date}", 1
    while title.lower() in {s.lower() for s in parts}:
        n += 1
        title = f"Dualis update {date} {n}"
    log_part, k = "", 1
    while not log_part or log_part in files:
        log_part = posixpath.join(posixpath.dirname(wb_part), f"worksheets/dualis{k}.xml")
        k += 1
    files[log_part] = log_sheet(rows)
    rid, k = "rIdDualis1", 1
    while rid in by_id:
        k += 1
        rid = f"rIdDualis{k}"
    etree.SubElement(wb_rels, f"{{{P}}}Relationship", Id=rid, Type=f"{R}/worksheet", Target=posixpath.relpath(log_part, posixpath.dirname(wb_part)))
    listed = wb.find(q("sheets"))
    s = etree.SubElement(listed, q("sheet"), name=title, sheetId=str(max(int(x.get("sheetId")) for x in listed) + 1))
    s.set(f"{{{R}}}id", rid)
    types = xml(files["[Content_Types].xml"])
    etree.SubElement(types, f"{{{CT}}}Override", PartName=f"/{log_part}", ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml")
    # the order Excel recalculates in is rebuilt on open
    for r in [r for r in wb_rels if r.get("Type").endswith("/calcChain")]:
        chain = target(wb_part, r.get("Target"))
        files.pop(chain, None)
        wb_rels.remove(r)
        for o in [o for o in types if o.get("PartName") == f"/{chain}"]:
            types.remove(o)
    calc = wb.find(q("calcPr"))
    if calc is None:
        calc = etree.Element(q("calcPr"))
        before = [e for e in wb if e.tag in (q("sheets"), q("functionGroups"), q("externalReferences"), q("definedNames"))]
        wb.insert(wb.index(before[-1]) + 1, calc)
    calc.set("fullCalcOnLoad", "1")
    files[wb_part], files[rel_path], files["[Content_Types].xml"] = dump(wb), dump(wb_rels), dump(types)

    # recalculate before and after: fill the values, and name every cell that turned into an error
    new_errors = []
    with tempfile.TemporaryDirectory() as t:
        ext = Path(original).suffix or ".xlsx"
        for d in ("a", "b"):
            (Path(t) / d).mkdir()
        write(Path(t) / f"before{ext}", for_calc(untouched, parts.values()), order)
        write(Path(t) / f"after{ext}", for_calc(files, parts.values()), order)
        before, after = recalc(Path(t) / f"before{ext}", Path(t) / "a"), recalc(Path(t) / f"after{ext}", Path(t) / "b")
        for name, part in parts.items():
            if name not in after.sheetnames:
                continue
            try:
                sheet = Sheet(files[part])
            except Refused:
                continue  # a chart sheet
            skip = {c.get("r") for c in addin_cells(sheet.root)}
            touched = False
            for ref, c in sheet.cells.items():
                if c.find(q("f")) is None or ref in skip:
                    continue
                now, was = after[name][ref].value, before[name][ref].value if name in before.sheetnames else None
                if is_error(now):
                    if not is_error(was):
                        new_errors.append(f"{name}!{ref}: {now}")
                    elif c.find(q("v")) is not None:
                        continue  # a function LibreOffice does not know: its last value stays until Excel opens the file
                set_cache(c, now, book.epoch)
                touched = True
            if touched:
                files[part] = dump(sheet.root)
    write(out, files, order)
    openpyxl.load_workbook(out, keep_vba=True).close()
    return {"ok": True, "errors": [], "changed": len(changes), "new_errors": new_errors[:50]}


def main():
    if sys.argv[1:2] == ["--values"]:
        return values(sys.argv[2], sys.argv[3])
    a = argparse.ArgumentParser()
    a.add_argument("original")
    a.add_argument("changes")
    a.add_argument("out")
    a.add_argument("--date", required=True)
    o = a.parse_args()
    try:
        result = apply(o.original, json.loads(Path(o.changes).read_text("utf8")).get("changes"), o.out, o.date)
    except Refused as e:
        result = {"ok": False, "errors": [str(x) for x in e.args], "changed": 0, "new_errors": []}
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(0 if result["ok"] else 1)


if __name__ == "__main__":
    main()
