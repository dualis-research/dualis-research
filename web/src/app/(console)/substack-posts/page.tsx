import { ImagesIcon } from "@phosphor-icons/react/ssr";
import { Chip } from "@/console/chip";
import { THEMES } from "@/console/substack-calendar";
import { DraftChart } from "@/console/substack-posts-ui";
import { ComingNext } from "@/console/ui";
import { getDb } from "@/db/client";
import { currentPerson } from "@/substack-posts/person";
import { countPosts, listPosts } from "@/substack-posts/posts";

export const metadata = { title: "Substack posts" };

const NO_THEME = "none";
const href = (theme: string, disliked: boolean) => {
  const q = new URLSearchParams({ ...(theme && { theme }), ...(disliked && { show: "disliked" }) }).toString();
  return `/substack-posts${q ? `?${q}` : ""}`;
};

/** Substack posts > Draft charts: what was uploaded, waiting for Thierry's like (then it moves to Notes) or dislike. Filtered by theme (Antoine 2026-12-24); « Disliked » shows only when there is one. */
export default async function DraftChartsPage({ searchParams }: { searchParams: Promise<{ show?: string; theme?: string }> }) {
  const params = await searchParams;
  const db = getDb();
  const n = await countPosts(db);
  const disliked = params.show === "disliked" && n.disliked > 0;
  const [all, person] = await Promise.all([listPosts(db, [disliked ? "disliked" : "draft"]), currentPerson()]);
  const themeOf = (t: string) => t || NO_THEME;
  const count = (t: string) => all.filter((p) => themeOf(p.theme) === t).length;
  const theme = params.theme && (THEMES as readonly string[]).concat(NO_THEME).includes(params.theme) ? params.theme : "";
  const posts = theme ? all.filter((p) => themeOf(p.theme) === theme) : all;
  return (
    <>
      <nav className="flex flex-wrap gap-2" aria-label="Filter by theme">
        <Chip href={href("", disliked)} active={!theme} label={disliked ? "All disliked" : "All"} count={all.length} />
        {THEMES.map((t) => (
          <Chip key={t} href={href(t, disliked)} active={theme === t} label={t} count={count(t)} />
        ))}
        {count(NO_THEME) > 0 && <Chip href={href(NO_THEME, disliked)} active={theme === NO_THEME} label="No theme" count={count(NO_THEME)} />}
        {n.disliked > 0 && <Chip href={disliked ? href(theme, false) : href(theme, true)} active={disliked} label="Disliked" count={n.disliked} />}
      </nav>
      {posts.length === 0 ? (
        <ComingNext icon={<ImagesIcon size={40} className="text-kumo-inactive" />} title={disliked ? "No disliked chart here" : "No chart to review here"} description="" />
      ) : (
        <div className="grid gap-5 md:grid-cols-2">
          {posts.map((p) => (
            <DraftChart key={p.id} post={p} approver={person?.approver ?? false} />
          ))}
        </div>
      )}
    </>
  );
}
