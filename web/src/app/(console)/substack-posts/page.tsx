import { ImagesIcon } from "@phosphor-icons/react/ssr";
import { Chip } from "@/console/chip";
import { DraftChart } from "@/console/substack-posts-ui";
import { ComingNext } from "@/console/ui";
import { getDb } from "@/db/client";
import { currentPerson } from "@/substack-posts/person";
import { countPosts, listPosts } from "@/substack-posts/posts";

export const metadata = { title: "Substack posts" };

/** Substack posts > Draft charts: what was uploaded, waiting for Thierry's like (then it moves to Notes) or dislike. */
export default async function DraftChartsPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const show = (await searchParams).show === "disliked" ? "disliked" : "draft";
  const db = getDb();
  const [posts, n, person] = await Promise.all([listPosts(db, [show]), countPosts(db), currentPerson()]);
  return (
    <>
      <nav className="flex flex-wrap gap-2" aria-label="Filter by review">
        <Chip href="/substack-posts" active={show === "draft"} label="To review" count={n.draft} />
        <Chip href="/substack-posts?show=disliked" active={show === "disliked"} label="Disliked" count={n.disliked} />
      </nav>
      {posts.length === 0 ? (
        <ComingNext icon={<ImagesIcon size={40} className="text-kumo-inactive" />} title={show === "draft" ? "No chart to review" : "No disliked chart"} description="" />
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
