import { readFile } from "./github";

/**
 * The skills Thierry's Claude (Claude Desktop) reads through the connector, from GitHub main, so he uploads nothing
 * (Kevin 2026-11-18). The connector never edits anything: the site, the console, the design system and the skills
 * change through Claude Code, as a pull request (Kevin 2026-11-29).
 */
type Env = Record<string, string | undefined>;
export type ToolContext = { author: string; env?: Env; fetch?: typeof fetch };
type Result = { text: string; isError?: boolean };

export const SKILLS = ["dualis-charts", "site-wording"] as const;

export const TOOLS = [
  {
    name: "read_skill",
    description:
      "Read a Dualis skill from GitHub main, always the latest: dualis-charts (how to draw any Dualis chart; also returns dualis_charts.py, save it next to your script and import it) or site-wording (the website's words and their rules). Read it before drawing a chart or drafting site text. No skill upload needed.",
    inputSchema: { type: "object", properties: { name: { type: "string", enum: ["dualis-charts", "site-wording"] } }, required: ["name"], additionalProperties: false },
  },
] as const;

export async function callTool(name: string, args: Record<string, unknown>, ctx: ToolContext): Promise<Result> {
  if (name !== "read_skill") throw new Error(`Unknown tool ${name}`);
  const skill = String(args.name);
  if (!(SKILLS as readonly string[]).includes(skill)) throw new Error(`Skills: ${SKILLS.join(", ")}`);
  const body = await readFile(`.claude/skills/${skill}/SKILL.md`, ctx.env, ctx.fetch);
  if (skill !== "dualis-charts") return { text: body };
  const helper = await readFile(".claude/skills/dualis-charts/dualis_charts.py", ctx.env, ctx.fetch);
  return { text: `${body}\n\n--- dualis_charts.py (save it as dualis_charts.py; it reads design/tokens.json live from GitHub) ---\n${helper}` };
}
