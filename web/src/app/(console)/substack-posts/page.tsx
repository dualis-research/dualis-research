import { ImagesIcon, ThumbsDownIcon } from "@phosphor-icons/react/ssr";
import { Chip } from "@/console/chip";
import { Drawer } from "@/console/drawer";
import { THEMES } from "@/console/substack-calendar";
import { DraftChart } from "@/console/substack-posts-ui";
import { ComingNext } from "@/console/ui";
import { getDb } from "@/db/client";
import type { SubstackPost } from "@/substack-posts/posts";
import { listPosts } from "@/substack-posts/posts";

export const metadata = { title: "Substack posts" };

const NO_THEME = "none";
const themeOf = (p: SubstackPost) => p.theme || NO_THEME;

const Grid = ({ posts }: { posts: SubstackPost[] }) => (
  <div className="grid gap-5 md:grid-cols-2">
    {posts.map((p) => (
      <DraftChart key={p.id} post={p} />
    ))}
  </div>
);

/**
 * Substack posts > Draft charts: what was uploaded, waiting for a like (it moves to Notes) or a dislike (it drops into
 * the « Disliked » drawer at the bottom). Pills filter by theme (Antoine 2026-12-24).
 */
export default async function DraftChartsPage({ searchParams }: { searchParams: Promise<{ theme?: string }> }) {
  const wanted = (await searchParams).theme;
  const theme = wanted && (THEMES as readonly string[]).concat(NO_THEME).includes(wanted) ? wanted : "";
  const all = await listPosts(getDb(), ["draft", "disliked"]);
  const drafts = all.filter((p) => p.status === "draft");
  const count = (t: string) => drafts.filter((p) => themeOf(p) === t).length;
  const shown = theme ? all.filter((p) => themeOf(p) === theme) : all;
  const toReview = shown.filter((p) => p.status === "draft");
  const disliked = shown.filter((p) => p.status === "disliked");
  return (
    <>
      <nav className="flex flex-wrap gap-2" aria-label="Filter by theme">
        <Chip href="/substack-posts" active={!theme} label="All" count={drafts.length} />
        {THEMES.map((t) => (
          <Chip key={t} href={`/substack-posts?theme=${encodeURIComponent(t)}`} active={theme === t} label={t} count={count(t)} />
        ))}
        {count(NO_THEME) > 0 && <Chip href={`/substack-posts?theme=${NO_THEME}`} active={theme === NO_THEME} label="No theme" count={count(NO_THEME)} />}
      </nav>
      {toReview.length === 0 ? <ComingNext icon={<ImagesIcon size={40} className="text-kumo-inactive" />} title="No chart to review here" description="" /> : <Grid posts={toReview} />}
      {disliked.length > 0 && (
        <Drawer title={`Disliked · ${disliked.length}`} icon={<ThumbsDownIcon size={16} />}>
          <Grid posts={disliked} />
        </Drawer>
      )}
    </>
  );
}
