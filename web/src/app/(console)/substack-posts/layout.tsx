import { AddPost, SubstackPostsTabs, UploadCharts } from "@/console/substack-posts-ui";
import { PageHeader } from "@/console/ui";
import { getDb } from "@/db/client";
import { countPosts } from "@/substack-posts/posts";

export default async function SubstackPostsLayout({ children }: { children: React.ReactNode }) {
  const n = await countPosts(getDb());
  return (
    <>
      <PageHeader title="Substack posts" actions={
          <div className="flex flex-wrap items-start justify-end gap-2">
            <AddPost />
            <UploadCharts />
          </div>
        } />
      <SubstackPostsTabs drafts={n.draft} notes={n.liked} approved={n.scheduled} />
      {children}
    </>
  );
}
