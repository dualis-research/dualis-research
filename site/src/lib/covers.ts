import type { Publication } from "./queries";
import data from "./covers.json";

/**
 * A report's cover photo chosen by the owner by hand, instead of the one the console's `cover-photos` collector gave it
 * (the photo of the cover he made for the article with the connector, else its automatic pick). The owner 2026-12-09:
 * the primer of 2026-12-08 takes its Substack cover, the EXPO Nur Alem sphere. The list is `covers.json` beside this
 * file: one entry per report, keyed by its id in gold.content_library (the silver post's id, stable: the row is upserted
 * on its URL, never deleted), with `report` (its title and date, for the reader of the file), `url`, `credit`, `link`.
 * A report listed there shows this photo and credit, above everything else; the connector's get_report_cover and
 * list_report_covers read the same file from main, so they return what the site shows (the owner 2026-12-21). Changed
 * through Claude Code, as a pull request, like every word on the site.
 */
export const COVERS: Record<string, NonNullable<Publication["photo"]>> = Object.fromEntries(
  Object.entries(data as Record<string, { url: string; credit: string; link: string }>).map(([id, p]) => [id, { url: p.url, credit: p.credit, link: p.link }]),
);
