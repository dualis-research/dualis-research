import { NotePencilIcon } from "@phosphor-icons/react/ssr";
import { Chip } from "@/console/chip";
import { NoteEditor, ScheduledPost } from "@/console/substack-posts-ui";
import { ComingNext } from "@/console/ui";
import { getDb } from "@/db/client";
import { currentPerson } from "@/substack-posts/person";
import { countPosts, listPosts } from "@/substack-posts/posts";

export const metadata = { title: "Substack posts" };

const VIEWS = [
  { value: "liked", label: "To write", empty: "No liked chart waiting for a note" },
  { value: "scheduled", label: "Scheduled", empty: "Nothing scheduled" },
  { value: "posted", label: "Posted", empty: "Nothing posted yet" },
] as const;

const at = (d: Date | null) => d?.getTime() ?? 0;

/** Substack posts > Notes: the note of each liked chart, Thierry's approval with its time, then what is scheduled and posted. */
export default async function NotesPage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show } = await searchParams;
  const view = VIEWS.find((v) => v.value === show) ?? VIEWS[0];
  const db = getDb();
  const [posts, scheduled, n, person] = await Promise.all([listPosts(db, [view.value]), listPosts(db, ["scheduled"]), countPosts(db), currentPerson()]);
  // Scheduled: the next one out first. Posted: the last one out first.
  if (view.value !== "liked") posts.sort((a, b) => (at(a.scheduledFor) - at(b.scheduledFor)) * (view.value === "posted" ? -1 : 1));
  const taken = scheduled.flatMap((p) => p.scheduledFor ?? []);
  return (
    <>
      <nav className="flex flex-wrap gap-2" aria-label="Filter by step">
        {VIEWS.map((v) => (
          <Chip key={v.value} href={v.value === "liked" ? "/substack-posts/notes" : `/substack-posts/notes?show=${v.value}`} active={v === view} label={v.label} count={n[v.value]} />
        ))}
      </nav>
      {posts.length === 0 ? (
        <ComingNext icon={<NotePencilIcon size={40} className="text-kumo-inactive" />} title={view.empty} description="" />
      ) : (
        <div className="flex flex-col gap-5">
          {posts.map((p) => (view.value === "liked" ? <NoteEditor key={p.id} post={p} approver={person?.approver ?? false} taken={taken} /> : <ScheduledPost key={p.id} post={p} />))}
        </div>
      )}
    </>
  );
}
