import type { SubstackPostKind } from "@/db/schema/substack-posts";
import { withWriteDb } from "@/db/write";
import { currentPerson } from "@/substack-posts/person";
import { addPost, givePicture, MAX_FILE_BYTES, titleFromFile } from "@/substack-posts/posts";

const refuse = (error: string, status: number) => Response.json({ error }, { status });

/** Adds one draft (form fields: `file`, and optionally `title`, `kind`, `theme`, `link` and a first `note`, or `for` = the post without a picture this file is for; a restack, a book or an article may have no `file`). One picture per request: a server action takes 1 MB at most. */
export async function POST(req: Request) {
  const person = await currentPerson();
  if (!person) return refuse("Sign in to the console first.", 401);
  // Refused before the body is read into memory (the server's heap is 640 MB); 64 KB = the other fields.
  if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE_BYTES + 65_536) return refuse("The picture is over 8 MB, the most a Substack Note takes.", 413);
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!form) return refuse("Nothing was sent.", 400);
  const text = (name: string) => {
    const v = form.get(name);
    return typeof v === "string" ? v : "";
  };
  // An empty file field = no picture picked.
  const picture = file instanceof File && file.size > 0 ? file : null;
  const bytes = picture && new Uint8Array(await picture.arrayBuffer());
  const target = text("for");
  if (target && !(bytes && /^[0-9a-f-]{36}$/.test(target))) return refuse("Pick a picture.", 400);
  const r = await withWriteDb(async (db) => {
    if (target) return (await givePicture(db, person, { id: target }, bytes!)) ?? { ok: false as const, error: "This post has its picture already: reload the page." };
    // A chart uploaded under the name a post waits for goes on that post, never beside it.
    const given = picture && !text("title") ? await givePicture(db, person, { fileName: picture.name }, bytes!) : null;
    return given ?? addPost(db, person, {
      title: text("title") || (picture ? titleFromFile(picture.name) : ""),
      file: bytes,
      note: text("note"),
      kind: (text("kind") || "chart") as SubstackPostKind, // checked by addPost
      theme: text("theme"),
      link: text("link"),
    });
  });
  return r.ok ? Response.json({ id: r.id }) : refuse(r.error, 400);
}
