import type { Publication } from "./queries";

/**
 * A report's cover photo chosen by the owner instead of the one the console's `cover-photos` collector picked
 * (the owner 2026-12-09: the primer of 2026-12-08 takes its Substack cover, the EXPO Nur Alem sphere). Keyed by
 * the report's id in gold.content_library (the silver post's id, stable: the row is upserted on its URL, never
 * deleted). A report listed here shows this photo and credit; any other shows the collector's pick. Changed through
 * Claude Code, as a pull request, like every word on the site.
 */
export const COVERS: Record<string, NonNullable<Publication["photo"]>> = {
  // « Cheap Market, Big Build-Out » (Industry/Thematic Primer, 2026-12-08)
  "2410d5eb-4f53-47a5-8b80-ab2e390b77cc": {
    url: "https://upload.wikimedia.org/wikipedia/commons/thumb/2/25/Ai_Alem_museum.jpg/2048px-Ai_Alem_museum.jpg",
    credit: "Photo: Dauren Nabijan, CC0",
    link: "https://commons.wikimedia.org/wiki/File:Ai_Alem_museum.jpg",
  },
};
