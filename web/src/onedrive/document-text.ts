import { unzip } from "@/collectors/dimensions/financials/zip";

/** The text of one of Thierry's documents, by extension: Word, Excel, PowerPoint, PDF and plain text. */
export class UnreadableDocument extends Error {}

const PLAIN = /\.(txt|md|csv|tsv|json|url)$/i;
const HTML = /\.(html?|xml)$/i;

const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const attr = (tag: string, name: string) => {
  const m = tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`));
  return m ? decode(m[1]) : null;
};
const tidy = (s: string) => s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

/** Text runs (`<w:t>`, `<a:t>`) in reading order; a paragraph ends a line, a table cell a tab. */
function runs(xml: string, ns: "w" | "a"): string {
  const token = new RegExp(`<${ns}:t(?:\\s[^>]*)?>([^<]*)</${ns}:t>|<${ns}:tab/>|<${ns}:br[^>]*/>|</${ns}:p>|</${ns}:tc>`, "g");
  let out = "";
  for (const m of xml.matchAll(token)) {
    if (m[1] !== undefined) out += decode(m[1]);
    else if (m[0].startsWith(`</${ns}:tc`)) out = `${out.replace(/\n$/, "")}\t`;
    else out += m[0].includes(":tab") ? "\t" : "\n";
  }
  return tidy(out);
}

const numbered = (names: Iterable<string>, re: RegExp) =>
  [...names].flatMap((n) => { const m = n.match(re); return m ? [{ name: n, n: Number(m[1]) }] : []; }).sort((a, b) => a.n - b.n);

/** Excel's day number (1900 system) as a date; the 1904 system starts 1,462 days later. */
const excelDate = (serial: number, d1904: boolean) => new Date(Math.round((serial + (d1904 ? 1462 : 0) - 25569) * 86_400_000)).toISOString().replace(/T00:00:00\.000Z$/, "").replace(/\.\d+Z$/, "Z");

/** Every sheet, one line per row: `A1=value`, a formula after its last computed value: `B2=120 {=B1*1.2}`. */
function workbook(files: Map<string, Uint8Array>): string {
  const read = (n: string) => { const f = files.get(n); return f ? new TextDecoder().decode(f) : ""; };
  const book = read("xl/workbook.xml");
  const d1904 = /<workbookPr[^>]*date1904="(1|true)"/.test(book);
  const shared = [...read("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) =>
    [...(m[1] ?? "").replace(/<rPh[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((t) => decode(t[1])).join(""));
  const styles = read("xl/styles.xml");
  const custom = new Map([...styles.matchAll(/<numFmt\s[^>]*>/g)].map((m) => [attr(m[0], "numFmtId"), attr(m[0], "formatCode") ?? ""]));
  const isDate = [...(styles.match(/<cellXfs[\s\S]*?<\/cellXfs>/)?.[0] ?? "").matchAll(/<xf\s[^>]*>/g)].map((m) => {
    const id = attr(m[0], "numFmtId");
    const code = custom.get(id);
    return code !== undefined ? /[yd]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "")) : Number(id) >= 14 && Number(id) <= 17 || Number(id) === 22;
  });
  const targets = new Map([...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], "Id"), attr(m[0], "Target") ?? ""]));
  return [...book.matchAll(/<sheet\s[^>]*>/g)].map((s) => {
    const target = targets.get(attr(s[0], "r:id")) ?? "";
    const xml = read(target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    const hidden = /state="(hidden|veryHidden)"/.test(s[0]) ? " (hidden)" : "";
    const rows = [...xml.matchAll(/<row(?:\s[^>]*)?>([\s\S]*?)<\/row>/g)].flatMap((r) => {
      const cells = [...r[1].matchAll(/<c((?:\s[^>]*?)?)(?:\/>|>([\s\S]*?)<\/c>)/g)].flatMap((c) => {
        const type = attr(c[1], "t");
        const body = c[2] ?? "";
        const raw = body.match(/<v[^>]*>([^<]*)<\/v>/)?.[1];
        let value = "";
        if (type === "inlineStr") value = [...body.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((t) => decode(t[1])).join("");
        else if (raw !== undefined) {
          if (type === "s") value = shared[Number(raw)] ?? "";
          else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
          else if (!type || type === "n") value = isDate[Number(attr(c[1], "s") ?? 0)] ? excelDate(Number(raw), d1904) : raw;
          else value = decode(raw);
        }
        const formula = body.match(/<f(?:\s[^>]*)?>([^<]+)<\/f>/)?.[1];
        if (!value && !formula) return [];
        return [`${attr(c[1], "r") ?? "?"}=${value.replace(/\s+/g, " ")}${formula ? ` {=${decode(formula)}}` : ""}`];
      });
      return cells.length ? [cells.join(" | ")] : [];
    });
    return `## Sheet: ${attr(s[0], "name")}${hidden}\n${rows.length ? rows.join("\n") : "(no cell values)"}`;
  }).join("\n\n");
}

export async function documentText(name: string, bytes: Uint8Array): Promise<string> {
  const utf8 = () => new TextDecoder().decode(bytes);
  if (PLAIN.test(name)) return utf8();
  if (HTML.test(name)) return tidy(decode(utf8().replace(/<(script|style)[\s\S]*?<\/\1>/gi, "").replace(/<\/(p|div|tr|h\d|li)>|<br[^>]*>/gi, "\n").replace(/<\/t[dh]>/gi, "\t").replace(/<[^>]+>/g, "")));
  if (/\.pdf$/i.test(name)) {
    const { pdfPages } = await import("@/collectors/dimensions/financials/pdf-text");
    const pages = await pdfPages(bytes);
    if (!pages.some((p) => p.trim())) throw new UnreadableDocument(`"${name}" is a scan: its pages are pictures with no text to read`);
    return pages.map((p, i) => `## Page ${i + 1}\n${p.trim()}`).join("\n\n");
  }
  if (/\.(docx|docm)$/i.test(name)) {
    const files = await unzip(bytes, (n) => n === "word/document.xml" || /^word\/(foot|end)notes\.xml$/.test(n));
    return [...files.values()].map((f) => runs(new TextDecoder().decode(f), "w")).filter(Boolean).join("\n\n");
  }
  if (/\.(xlsx|xlsm)$/i.test(name)) {
    return workbook(await unzip(bytes, (n) => /^xl\/(workbook\.xml|sharedStrings\.xml|styles\.xml|_rels\/|worksheets\/[^/]+\.xml$)/.test(n)));
  }
  if (/\.(pptx|pptm)$/i.test(name)) {
    const files = await unzip(bytes, (n) => /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/.test(n));
    const text = (n: string) => runs(new TextDecoder().decode(files.get(n)), "a");
    const notes = numbered(files.keys(), /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/).map((s) => text(s.name)).filter(Boolean);
    return [...numbered(files.keys(), /^ppt\/slides\/slide(\d+)\.xml$/).map((s) => `## Slide ${s.n}\n${text(s.name)}`), ...(notes.length ? [`## Speaker notes\n${notes.join("\n\n")}`] : [])].join("\n\n");
  }
  throw new UnreadableDocument(`"${name}" is a kind of file Dualis cannot read (readable: Word .docx, Excel .xlsx, PowerPoint .pptx, PDF, text, CSV, HTML)`);
}
