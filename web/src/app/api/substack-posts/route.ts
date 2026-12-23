import { withWriteDb } from "@/db/write";
import { currentPerson } from "@/substack-posts/person";
import { addPost, MAX_FILE_BYTES, titleFromFile } from "@/substack-posts/posts";

const refuse = (error: string, status: number) => Response.json({ error }, { status });

/** Uploads one draft chart (form fields: `file`, and optionally `title` and a first `note`). One picture per request: a server action takes 1 MB at most. */
export async function POST(req: Request) {
  const person = await currentPerson();
  if (!person) return refuse("Sign in to the console first.", 401);
  // Refused before the body is read into memory (the server's heap is 640 MB); 64 KB = the other fields.
  if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE_BYTES + 65_536) return refuse("The picture is over 8 MB, the most a Substack Note takes.", 413);
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return refuse("No picture was sent.", 400);
  const text = (name: string) => {
    const v = form!.get(name);
    return typeof v === "string" ? v : "";
  };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const r = await withWriteDb((db) => addPost(db, person, { title: text("title") || titleFromFile(file.name), file: bytes, note: text("note") }));
  return r.ok ? Response.json({ id: r.id }) : refuse(r.error, 400);
}
