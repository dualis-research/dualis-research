import { auth } from "@clerk/nextjs/server";
import { getDb } from "@/db/client";
import { postFile } from "@/substack-posts/posts";

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

/** The chart of one Substack post: signed-in only, cached for a year (a chart never changes). `?download=1` saves it under its title. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  await auth.protect();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new Response("Not found", { status: 404 });
  const p = await postFile(getDb(), id);
  if (!p) return new Response("Not found", { status: 404 });
  const headers = new Headers({ "content-type": p.mime, "x-content-type-options": "nosniff", "cache-control": "private, max-age=31536000, immutable" });
  if (new URL(req.url).searchParams.has("download")) headers.set("content-disposition", `attachment; filename="${p.title.replace(/[^\w.-]+/g, "_").slice(0, 80)}.${EXT[p.mime] ?? "bin"}"`);
  return new Response(new Uint8Array(p.file), { headers });
}
