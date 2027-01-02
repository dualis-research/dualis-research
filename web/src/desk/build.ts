import { execFile } from "node:child_process";
import { appendFile, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { asc, desc, eq } from "drizzle-orm";
import { SEC_HEADERS } from "@/collectors/markets";
import { documentPages, documents } from "@/db/schema/documents";
import * as gold from "@/db/schema/gold";
import type { BuildRequest } from "@/db/schema/builds";
import type { Db } from "@/db/types";
import { safeName } from "@/onedrive/rules";
import { companyFiles, type FileDrive, OLD_FORMAT, readable, UNCLEAR } from "./model";
import { askModel, readModel, recalculate, writePrice } from "./read-model";
import type { BuildOutcome } from "./requests";

/**
 * The desk builders, ported from Antoine's Mac desk (`model.sh`, `ic.sh`): Opus builds, a fresh Sonnet checks at least
 * 25 numbers against the sources, up to FIX_ROUNDS repair rounds (Antoine 2026-12-29: « do 3 review run and never leave a problem »). Thierry's private documents (his model
 * template, Model Builder, IC outline, process doc) come from `DESK_DOCS_DIR`, never from git. Claude = the server's
 * signed-in subscription (`CLAUDE_OAUTH_TOKEN`, as `llm/complete.ts`), Python = `DESK_PYTHON` (openpyxl, pypdf,
 * python-docx, matplotlib, yfinance), LibreOffice recalculates the workbook (Dockerfile in `deploy/collector`).
 */

export const run = promisify(execFile);
export const HERE = fileURLToPath(new URL(".", import.meta.url));
export const SKILL = fileURLToPath(new URL("../../../.claude/skills/dualis-charts", import.meta.url));
export const OPUS = "opus";
export const SONNET = "sonnet";
/** Repair rounds after the first check, each followed by a fresh check (Antoine 2026-12-29; NCC: 8 problems, then 4 after one round). */
export const FIX_ROUNDS = 3;
export const BUILD_TOOLS = ["Bash", "Read", "Write", "Edit", "Glob", "Grep"];
const WEB_TOOLS = ["WebSearch", "WebFetch"];

export const REQUIRED_DOCS = ["Model Builder.docx", "IC.docx", "Dualis Reserach Process - Longs.docx"];
const TEMPLATE = /^Dualis Model Template.*\.xlsx$/;

export type Env = { docs: string; work: string; python: string; token: string };

export function deskEnv(env: NodeJS.ProcessEnv): Env {
  const need = (k: string) => env[k] || (() => { throw new Error(`${k} is not set (web/deploy/collector/README.md, « Desk builds »)`); })();
  return { docs: need("DESK_DOCS_DIR"), work: need("DESK_WORK_DIR"), python: env.DESK_PYTHON || "python3", token: need("CLAUDE_OAUTH_TOKEN") };
}

export const fill = (s: string, vars: Record<string, string>) => s.replace(/\{([A-Z0-9_]+)\}/g, (m, k: string) => vars[k] ?? m);
const lastLine = async (file: string) => (await readFile(file, "utf8").catch(() => "")).trim().split("\n").pop() ?? "";
export const passed = async (file: string) => /^RESULT PASS/.test(await lastLine(file));
export const problems = async (file: string) => (await lastLine(file)).match(/(\d+)\s*\w*\s*$/)?.[1] ?? "some";

/** One headless Claude session in `cwd`, its messages logged to `log`. Throws on an error (a usage limit included). */
export async function claude(env: Env, o: { prompt: string; model: string; tools: string[]; cwd: string; log: string }): Promise<string> {
  const stream = query({
    prompt: o.prompt,
    options: {
      model: o.model,
      cwd: o.cwd,
      additionalDirectories: [env.docs, SKILL, env.work],
      tools: o.tools,
      allowedTools: o.tools,
      permissionMode: "dontAsk",
      settingSources: [],
      persistSession: false,
      maxTurns: 500,
      // Replaces the subprocess env: no ANTHROPIC_API_KEY can leak in (llm/complete.ts).
      env: { PATH: process.env.PATH, HOME: process.env.HOME, CLAUDE_CODE_OAUTH_TOKEN: env.token },
    },
  });
  for await (const m of stream) {
    await appendFile(o.log, `${JSON.stringify(m)}\n`);
    if (m.type !== "result") continue;
    if (m.subtype !== "success" || m.is_error) throw new Error(`Claude ${o.model} failed: ${m.subtype === "success" ? m.result.slice(0, 300) : m.subtype}`);
    return m.result;
  }
  throw new Error("Claude session ended without a result");
}

/** CIK (10 digits) from SEC's ticker map, or null: not an SEC filer. */
export async function secCik(symbol: string): Promise<string | null> {
  const res = await fetch("https://www.sec.gov/files/company_tickers.json", { headers: SEC_HEADERS });
  if (!res.ok) throw new Error(`SEC ticker map HTTP ${res.status}`);
  const map = (await res.json()) as Record<string, { cik_str: number; ticker: string }>;
  const hit = Object.values(map).find((v) => v.ticker.toUpperCase() === symbol.toUpperCase().replace(".", "-"));
  return hit ? String(hit.cik_str).padStart(10, "0") : null;
}

export const csv = (rows: unknown[][]) => rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");

/** What the builders read from the console: its stored documents page by page, every filing's link, daily prices. */
export async function exportInputs(db: Db, symbol: string, dir: string): Promise<void> {
  await mkdir(join(dir, "filings"), { recursive: true });
  const docs = await db.select().from(documents).where(eq(documents.symbol, symbol)).orderBy(desc(documents.filedAt));
  for (const d of docs) {
    const pages = await db.select().from(documentPages).where(eq(documentPages.documentId, d.id)).orderBy(asc(documentPages.page));
    const head = `# ${d.title}\n\n${d.form ?? ""} filed ${d.filedAt.toISOString().slice(0, 10)}, ${d.registry}${d.viewUrl ? `, ${d.viewUrl}` : ""}\n`;
    const name = safeName(`${d.filedAt.toISOString().slice(0, 10)} ${d.form ?? d.kind} ${d.title}`, 120);
    await writeFile(join(dir, "filings", `${name}.md`), [head, ...pages.map((p) => `\n## Page ${p.page}\n\n${p.text}`)].join("\n"));
  }
  const filings = await db.select().from(gold.filings).where(eq(gold.filings.symbol, symbol)).orderBy(desc(gold.filings.filedAt));
  await writeFile(join(dir, "filings.csv"), csv([["filed", "registry", "form", "title", "url"], ...filings.map((f) => [f.filedAt.toISOString().slice(0, 10), f.registry, f.form, f.title, f.url])]));
  const bars = await db.select().from(gold.priceBars).where(eq(gold.priceBars.symbol, symbol)).orderBy(asc(gold.priceBars.date));
  await writeFile(join(dir, "prices.csv"), csv([["date", "open", "high", "low", "close", "volume"], ...bars.map((b) => [b.date, b.open, b.high, b.low, b.close, b.volume])]));
}

export type Step = { status: "ready" | "needs_review" | "failed"; note: string; file?: string };

async function buildModel(env: Env, v: Record<string, string>, out: string, ask: typeof claude): Promise<Step> {
  const { TICKER: T, DATE: D, NAME, CIK10 } = v;
  const sec = CIK10 !== "none";
  let prompt = fill(await readFile(join(HERE, "model_prompt.md"), "utf8"), { ...v, OUT: out });
  const tools = sec ? BUILD_TOOLS : [...BUILD_TOOLS, ...WEB_TOOLS];
  const src = sec
    ? `https://data.sec.gov/api/xbrl/companyfacts/CIK${CIK10}.json (header "User-Agent: ${v.SEC_UA}") or the documents in ${v.INPUTS}/filings`
    : `the company's annual and interim report PDFs the builder saved in ${out}/sources/ (read them with ${env.python} -I and pypdf; fetch any missing one from the exchange or the company's investor-relations site)`;
  if (!sec)
    prompt += `

## This company is NOT an SEC filer (no XBRL): overrides to the rules above
- Numbers come from the company's own annual and interim reports (Hong Kong: https://www.hkexnews.hk and the company's investor-relations site; Japan: TDnet / EDINET; elsewhere the exchange or IR site). Use the documents in ${v.INPUTS}/filings first; download each report you use as a PDF into ${out}/sources/ (curl, or WebFetch to find the link) and read it with ${env.python} -I and pypdf.
- If the company reports half-yearly, use half-years where the template expects quarters (at least 6 halves and 3 fiscal years), label the columns clearly, and say so in build.log.md.
- Keep the reporting currency (state it in every sheet header); the share price for valuation comes from ${v.INPUTS}/prices.csv.
- sources.csv: in place of xbrl_tag and accession, give the PDF file name and its page number.
- verify_model.py checks the statements against numbers you typed into a small table read from the PDFs (file, page, value), never against SEC data.`;
  const check = `You are the second, independent checker of a company model. Folder: ${out} (ticker ${T}, ${NAME}, CIK ${CIK10}). You did not build it; trust nothing in it. Python: ${env.python} -I.
1. Open the recalculated workbook in ${out}/recalc/ with openpyxl (data_only=True) and sources.csv.
2. Pick at least 25 historical numbers spread over income statement, balance sheet, cash flow and share counts, across different years. For each, fetch the value yourself from ${src}, and compare (tolerance 0.1 in the model's units).
3. Check share counts and per-share numbers across years for splits applied to the wrong year.
3b. Valuation method (Thierry 2026-12-23): the value is the template's, on the Summary sheet: forecast adjusted earnings times a multiple in the Base, Bull and Bear cases. Each multiple traces to a named peer set (check two peers' multiples yourself on Yahoo Finance via yfinance) with a stated discount or premium. A DCF used as the headline value, a new sheet (DCF, Downside or other), or added rows that are not KPI, revenue-driver or cost-driver rows is a problem. Each Summary row (Sales, Adj. EBIT, Adj. EBITDA, Adj. Net Inc, Norm. FCF) points to the Model row of that label. Customers' prepayments, client money and restricted cash are not in the Cash input.
4. Check every number in writeup.md against the workbook.
5. If an earlier check exists (${out}/check (round N).md), first confirm each of its problems is fixed.
Write ${out}/check.md: a table of every comparison (cell, model, source, match), then a list of problems with the fix. Last line exactly: RESULT PASS or RESULT FAIL <n problems>. Do not edit any other file.`;
  const xlsx = join(out, `${T} Model - ${D}.xlsx`);
  const log = join(out, "builder.jsonl");
  const verify = () => run(env.python, ["-I", join(out, "verify_model.py")], { cwd: out, timeout: 20 * 60_000 }).then(() => true, () => false);
  const checker = () => ask(env, { prompt: check, model: SONNET, tools: ["Bash", "Read", "Write", "Glob", "Grep"], cwd: out, log: join(out, "checker.jsonl") });

  await ask(env, { prompt, model: OPUS, tools, cwd: out, log });
  // gate 1: the builder's own verification must pass on the recalculated workbook
  await verify();
  if (!(await readdir(out)).includes(`${T} Model - ${D}.xlsx`)) return { status: "failed", note: "the model builder produced no workbook" };
  await checker();
  // repair rounds: the builder fixes what the checker found, then a fresh check
  for (let r = 1; r <= FIX_ROUNDS && !(await passed(join(out, "check.md"))); r++) {
    await rename(join(out, "check.md"), join(out, `check (round ${r}).md`));
    await ask(env, {
      prompt: `${prompt}\n\nA second checker found problems, listed in ${out}/check (round ${r}).md. Fix every one in the workbook, sources.csv and writeup.md, rerun verify_model.py until it passes, and keep the workbook as it was as '${T} Model - ${D} (before fix ${r}).xlsx'. Add what you changed and why to build.log.md.`,
      model: OPUS,
      tools,
      cwd: out,
      log,
    });
    await checker();
  }
  const verified = await verify();
  if (verified && (await passed(join(out, "check.md")))) return { status: "ready", note: "model checked and passed", file: xlsx };
  return {
    status: "needs_review",
    note: `model: the second AI still found ${await problems(join(out, "check.md"))} problem(s) after ${FIX_ROUNDS} repair rounds${verified ? "" : "; the built-in checks also failed"}`,
    file: xlsx,
  };
}

async function buildIc(env: Env, v: Record<string, string>, out: string, ask: typeof claude): Promise<Step> {
  const { TICKER: T, NAME } = v;
  await mkdir(join(out, "charts"), { recursive: true });
  await mkdir(join(out, "sources"), { recursive: true });
  const prompt = fill(await readFile(join(HERE, "ic_prompt.md"), "utf8"), { ...v, OUT: out });
  const tools = [...BUILD_TOOLS, ...WEB_TOOLS];
  const check = `You are the second, independent checker of an initiating coverage report. Folder: ${out} (ticker ${T}, ${NAME}). You did not write it; trust nothing in it. Python: ${env.python} -I.
1. Coverage: read ${v.DOCS}/IC.docx (python-docx) and check that every bullet is answered in ${out}/report.md (pictures that show what the company sells, segments, unit economics with operating leverage, KPIs, history, price chart with labeled inflection points, management backgrounds, insider ownership, pay alignment, delivery vs guidance table, insider buys chart, industry CAGR past and forward, value chain, where value accrues, competitors, substitutes, market shares and their trend, comps table).
2. Numbers: pick at least 25 numbers and dated facts spread across all sections. For each, open the source named in ${out}/sources.csv yourself (a document in ${v.INPUTS}/filings, ${v.INPUTS}/prices.csv, the URL, or Yahoo Finance via yfinance; SEC requests need the header "User-Agent: ${v.SEC_UA}") and compare. Check that each labeled price move really happened on that date and that the event named is dated then.
3. Look at every PNG in ${out}/charts: units on axes, nothing cut off or overlapping, claim titles, Dualis logo.
3b. Visuals: count the charts and the tables in report.md; flag as a problem every table of numbers that a chart could show (the brief says visuals first: tables only for words; the delivery vs guidance tables are the allowed exception), every paragraph that strings together 3 or more figure comparisons instead of putting them in a table, and any report with fewer than 12 exhibits. Also a problem (Thierry 2026-12-23): no picture or diagram in the product / service description; no diagram of the value chain or of how the business works; market shares that are not company revenue / market size, or that leave out the listed peers or the rest of the market; delivery vs guidance that keeps guidance a later update replaced (only the latest guidance per year counts) or is drawn as anything but a dot chart (hollow guided, filled delivered, green met, red missed), revenue by segment over years drawn as anything but connected stacked bars, or profit shown as a waterfall or bridge instead of a vertical (top to bottom) Sankey diagram (Antoine 2026-12-30); a unit economics section that does not say how much operating leverage there is and whether margins would rise or fall sharply as revenue moves.
4. Style: no em dashes or en dashes in report.md, and no lexicon or terms-and-definitions section.
4b. Sources: every external source must be the company's or a competitor's own filing or report, Yahoo Finance, IBISWorld, a Big 4 firm (Deloitte, PwC, EY, KPMG), a bulge-bracket bank (Goldman Sachs, Morgan Stanley, J.P. Morgan, BofA, Citi, Barclays, UBS, Deutsche Bank) a Big 3 consultancy (McKinsey, BCG, Bain) or a government statistics office or regulator. Any other source (associations, market research firms, news, trade press) is a problem.
4c. The model: the report uses the company's one model and no other:
${v.MODEL}
Its forecasts, normalized profit, cash, net debt, share count, multiples and values per share are the model's cells (read them yourself with openpyxl), today's price is the one in ${v.INPUTS}/price.md, and the Valuation section holds nothing the model does not.
5. If an earlier check exists (${out}/check (round N).md), first confirm each of its problems is fixed.
A problem = a wrong number or date, a false statement, a missing IC.docx bullet, a source that does not hold the claim, a wrong logo, an unreadable chart. Wording and layout preferences go under 'Advisory' and do not count.
Write ${out}/check.md: a coverage checklist (bullet, answered yes/no), a table of every number checked (claim, report, source, match), then a list of problems with the fix, then the advisory list. Last line exactly: RESULT PASS or RESULT FAIL <n problems>. Do not edit any other file.`;
  const log = join(out, "builder.jsonl");
  const checker = () => ask(env, { prompt: check, model: SONNET, tools: ["Bash", "Read", "Write", "Glob", "Grep", "WebFetch"], cwd: out, log: join(out, "checker.jsonl") });
  const report = join(out, "report.md");

  await ask(env, { prompt, model: OPUS, tools, cwd: out, log });
  if (!(await readFile(report, "utf8").catch(() => "")).trim()) return { status: "failed", note: "the IC writer produced no report" };
  await checker();
  // repair rounds (first CVEO run 2026-12-19: one round left 8 small problems)
  for (let r = 1; r <= FIX_ROUNDS; r++) {
    if (await passed(join(out, "check.md"))) break;
    await writeFile(join(out, `report (before fix ${r}).md`), await readFile(report));
    await rename(join(out, "check.md"), join(out, `check (round ${r}).md`));
    await ask(env, {
      prompt: `${prompt}\n\nA second checker found problems, listed in ${out}/check (round ${r}).md. Fix every one in report.md, the charts and sources.csv. Add what you changed and why to build.log.md.`,
      model: OPUS,
      tools,
      cwd: out,
      log,
    });
    await checker();
  }
  // the Word file always matches the final report
  const docx = join(out, `${T} IC Report - ${v.DATE}.docx`);
  try {
    await run(env.python, ["-I", join(HERE, "md2docx.py"), report, docx], { cwd: out, timeout: 10 * 60_000 });
  } catch (err) {
    return { status: "failed", note: `IC report: Word conversion failed: ${err instanceof Error ? err.message.slice(0, 200) : err}` };
  }
  if (await passed(join(out, "check.md"))) return { status: "ready", note: "IC report checked and passed", file: docx };
  return { status: "needs_review", note: `IC report: the second AI still found ${await problems(join(out, "check.md"))} problem(s) after the repair rounds`, file: docx };
}

/**
 * One request end to end: inputs from the console, the company's one model, the IC report written from it. His own model
 * when he has one (Thierry 2026-12-23: « A Dualis model is built only when you don't have one »), a Dualis one already in
 * the folder else (moved to Archive = built again), a new one last. What was made goes to OneDrive by `save`. Output files stay in `DESK_WORK_DIR/<date>-<ticker>-<id>/` for a look when one needs review.
 */
export async function buildRequest(
  db: Db,
  env: Env,
  req: BuildRequest,
  connect: () => Promise<FileDrive>,
  save: (o: { symbol: string; date: string; model: Uint8Array | null; report: Uint8Array | null }) => Promise<{ modelUrl: string | null; modelItemId: string | null; reportUrl: string | null }>,
  ask: typeof claude = claude,
): Promise<BuildOutcome> {
  const symbol = req.symbol;
  const date = new Date().toISOString().slice(0, 10);
  const files = await readdir(env.docs).catch(() => [] as string[]);
  const template = files.find((f) => TEMPLATE.test(f));
  const missing = [...REQUIRED_DOCS.filter((d) => !files.includes(d)), ...(template ? [] : ["Dualis Model Template ... .xlsx"])];
  if (missing.length) return { status: "failed", note: `The server is missing Thierry's documents: ${missing.join(", ")} (DESK_DOCS_DIR)` };
  const [profile] = await db.select({ name: gold.companyProfiles.name }).from(gold.companyProfiles).where(eq(gold.companyProfiles.symbol, symbol));

  const base = join(env.work, safeName(`${date}-${symbol}-${req.id.slice(0, 8)}`));
  const inputs = join(base, "inputs");
  const modelDir = join(base, "model");
  const icDir = join(base, "ic");
  await mkdir(modelDir, { recursive: true });
  await mkdir(icDir, { recursive: true });
  const drive = await connect();
  const mine = await companyFiles(db, drive, symbol);
  const picked = await askModel(ask, env, mine, `${profile?.name ?? symbol} (${symbol})`, base);
  // A second model beside one we could not tell apart is how the reports came to contradict each other.
  if (!picked.model && picked.why === "unclear") return { status: "failed", note: `${UNCLEAR}: keep the one to use there and move the others to Archive` };
  if (picked.model && !readable(picked.model)) return { status: "failed", note: OLD_FORMAT(picked.model.name) };
  await exportInputs(db, symbol, inputs);
  await writePrice(db, symbol, inputs);
  const cik = await secCik(symbol);
  const vars = {
    TICKER: symbol,
    NAME: profile?.name ?? symbol,
    DATE: date,
    CIK10: cik ?? "none",
    DOCS: env.docs,
    TEMPLATE: join(env.docs, template!),
    INPUTS: inputs,
    PYTHON: env.python,
    SKILL,
    SEC_UA: SEC_HEADERS["User-Agent"],
  };

  const his = picked.model ? await readModel(env, drive, mine, picked.model, join(inputs, "model"), { earlier: false }) : null;
  const model: Step = his ? { status: "ready", note: `from the model "${his.file.name}"` } : await buildModel(env, vars, modelDir, ask);
  let brief = his?.brief;
  if (model.file) {
    const values = join(modelDir, "model (values).xlsx");
    await recalculate(env.python, model.file, values);
    brief = `- The model Dualis just built: formulas in ${model.file}, values in ${values}, its write-up in ${modelDir}/writeup.md`;
  }
  const ic = model.status === "failed" ? null : await buildIc(env, { ...vars, MODEL: brief! }, icDir, ask);
  const bytes = async (s: Step | null) => (s?.file ? new Uint8Array(await readFile(s.file).catch(() => Buffer.alloc(0))) : null);
  const [m, r] = [await bytes(model), await bytes(ic)];
  const urls = m?.length || r?.length ? await save({ symbol, date, model: m?.length ? m : null, report: r?.length ? r : null }) : { modelUrl: null, modelItemId: null, reportUrl: null };
  if (his) Object.assign(urls, { modelUrl: his.file.webUrl ?? null, modelItemId: his.file.id });
  const steps = [model, ic].filter((s): s is Step => !!s);
  const status = steps.some((s) => s.status === "failed") ? "failed" : steps.every((s) => s.status === "ready") && ic ? "done" : "needs_review";
  return { status, note: steps.map((s) => s.note).join("; "), ...urls };
}
