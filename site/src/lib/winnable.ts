/**
 * The site's thread (Thierry 2026-11-06): « play winnable games ». A poker player picks the table where they hold an
 * edge; Dualis picks the markets where it does. One short line of the analogy per page. No point animation
 * (Kevin 2026-11-09: removed). Home, Research and Company carry none (Thierry 2026-11-17). Team's line is no longer poker: « Analysts with diverse
 * institutional backgrounds » (Thierry 2026-11-30).
 */
export type ThreadPage = "team" | "contact" | "plans";

export const WINNABLE: Record<ThreadPage, string> = {
  team: "Analysts with diverse institutional backgrounds",
  contact: "Pull up a chair. Every message gets read.",
  plans: "One seat at the table is yours.",
};
