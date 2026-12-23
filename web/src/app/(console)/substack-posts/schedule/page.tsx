import { SubstackCalendar } from "@/console/substack-calendar-ui";
import { getDb } from "@/db/client";
import { bufferConnected } from "@/substack-posts/buffer";
import { currentPerson } from "@/substack-posts/person";
import { listPosts } from "@/substack-posts/posts";

export const metadata = { title: "Substack posts" };

/** Substack posts > Schedule: the approved posts on a week calendar, the shuffle, and the button that puts them on Substack. */
export default async function SchedulePage() {
  const [posts, person] = await Promise.all([listPosts(getDb(), ["scheduled", "posted"]), currentPerson()]);
  return <SubstackCalendar posts={posts} approver={person?.approver ?? false} connected={bufferConnected()} />;
}
