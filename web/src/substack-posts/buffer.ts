import { and, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { substackPosts } from "@/db/schema/substack-posts";
import type { Db } from "@/db/types";
import { compose, toSend } from "./compose";
import { type ActResult, getPost, type Person, postFile, type SubstackPost, unschedulePost } from "./posts";

/**
 * Substack has no API: Buffer's (https://developers.buffer.com, free plan) schedules a Note on the Substack account
 * Thierry connected there, and moves or removes it while it waits. `BUFFER_API_KEY` = a key he makes in Buffer >
 * Settings > API (repo secret -> console.env). Nothing leaves without his click on the page's button.
 */
export type BufferOptions = { key: string; fetch?: typeof fetch; now?: () => Date };
export const bufferConnected = () => Boolean(process.env.BUFFER_API_KEY);

/** Buffer's own no: nothing was done. Any other failure (no answer, a 5xx) leaves it unknown whether it was. */
class Refused extends Error {
  constructor(
    message: string,
    public type = "",
  ) {
    super(message);
  }
}
/** Nothing else can be sent in this run: the queue is full, the key or the connection is wrong. */
class Stop extends Refused {}

const API = "https://api.buffer.com";
const UPLOADS = "https://uploads.buffer.com/uploads";

async function call(o: BufferOptions, url: string, init: { headers: Record<string, string>; body: BodyInit }): Promise<Record<string, unknown>> {
  const res = await (o.fetch ?? fetch)(url, { method: "POST", ...init, headers: { authorization: `Bearer ${o.key}`, ...init.headers }, signal: AbortSignal.timeout(30_000) });
  const text = await res.text();
  if (res.status === 401 || res.status === 403) throw new Stop("Buffer refused the key: make a new one in Buffer > Settings > API.");
  if (res.status === 429) throw new Stop("Buffer allows no more requests for now: try again later.");
  if (res.status >= 500) throw new Error(`Buffer answered ${res.status}`);
  if (!res.ok) throw new Refused(`Buffer refused: ${text.slice(0, 200) || res.status}`);
  return JSON.parse(text) as Record<string, unknown>;
}

async function gql<T>(o: BufferOptions, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const r = (await call(o, API, { headers: { "content-type": "application/json" }, body: JSON.stringify({ query, variables }) })) as { data?: T | null; errors?: { message: string }[] };
  if (r.errors?.length) throw new Refused(`Buffer refused: ${r.errors.map((e) => e.message).join("; ")}`);
  if (!r.data) throw new Error("Buffer answered nothing");
  return r.data;
}

type Channel = { id: string; organizationId: string };
let known: { key: string; at: number; channel: Channel } | null = null;

/** The one Substack account connected in Buffer; kept 10 minutes, a run asks once. */
async function substackChannel(o: BufferOptions): Promise<Channel> {
  if (!o.fetch && known?.key === o.key && Date.now() - known.at < 600_000) return known.channel;
  const { account } = await gql<{ account: { organizations: { id: string }[] } }>(o, "query { account { organizations { id } } }");
  const found: Channel[] = [];
  for (const { id } of account.organizations) {
    const { channels } = await gql<{ channels: { id: string; service: string }[] }>(o, "query Channels($input: ChannelsInput!) { channels(input: $input) { id service } }", { input: { organizationId: id } });
    found.push(...channels.filter((c) => c.service === "substack").map((c) => ({ id: c.id, organizationId: id })));
  }
  if (found.length !== 1) throw new Stop(found.length ? "Buffer holds several Substack accounts: keep only one connected there." : "No Substack account is connected in Buffer yet.");
  known = { key: o.key, at: Date.now(), channel: found[0]! };
  return found[0]!;
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const b64 = (s: string) => Buffer.from(s).toString("base64");

/** Buffer takes pictures only from its own store: the file goes there first, its id goes on the post. */
async function uploadPicture(o: BufferOptions, channel: Channel, id: string, p: { file: Buffer; mime: string }): Promise<string> {
  const r = await call(o, UPLOADS, {
    headers: {
      "tus-resumable": "1.0.0",
      "content-type": "application/offset+octet-stream",
      "upload-length": String(p.file.length),
      "upload-metadata": `filename ${b64(`${id}.${EXT[p.mime] ?? "png"}`)},organizationId ${b64(channel.organizationId)}`,
    },
    body: new Uint8Array(p.file),
  });
  if (typeof r.id !== "string") throw new Refused("Buffer did not take the picture.");
  return r.id;
}

type Answer = { __typename: string; post?: { id: string }; id?: string; message?: string };
function accepted(a: Answer, success: string): Answer {
  if (a.__typename === success) return a;
  const message = a.message ?? "Buffer refused, without saying why.";
  if (a.__typename === "LimitReachedError") throw new Stop(`Buffer's queue is full: ${message}`, a.__typename);
  if (a.__typename === "UnauthorizedError") throw new Stop(`Buffer refused the key: ${message}`, a.__typename);
  // Nobody can say whether an unexpected failure happened before or after the post was made.
  if (a.__typename === "UnexpectedError" || a.__typename === "RestProxyError") throw new Error(message);
  throw new Refused(message, a.__typename);
}
const POST_ANSWER = "{ __typename ... on PostActionSuccess { post { id } } ... on MutationError { message } }";

async function createInBuffer(o: BufferOptions, channel: Channel, post: SubstackPost, asset: string | null): Promise<string> {
  const { text, card } = compose(post);
  const { createPost } = await gql<{ createPost: Answer }>(o, `mutation Create($input: CreatePostInput!) { createPost(input: $input) ${POST_ANSWER} }`, {
    input: {
      channelId: channel.id,
      text,
      schedulingType: "automatic",
      mode: "customScheduled",
      dueAt: post.scheduledFor!.toISOString(),
      ...(asset && { assets: [{ image: { id: asset } }] }),
      ...(card && { metadata: { substack: { linkAttachment: { url: card } } } }),
    },
  });
  const id = accepted(createPost, "PostActionSuccess").post?.id;
  if (!id) throw new Error("Buffer gave no id for the post");
  return id;
}

async function deleteInBuffer(o: BufferOptions, id: string): Promise<void> {
  const { deletePost } = await gql<{ deletePost: Answer }>(o, "mutation Delete($input: DeletePostInput!) { deletePost(input: $input) { __typename ... on DeletePostSuccess { id } ... on MutationError { message } } }", { input: { id } });
  try {
    accepted(deletePost, "DeletePostSuccess");
  } catch (e) {
    // Someone deleted it in Buffer already.
    if (!(e instanceof Error && /not found/i.test(e.message))) throw e;
  }
}

const NOT_IN_BUFFER = { bufferId: null, bufferFor: null, bufferClaimedAt: null };
const save = (db: Db, id: string, set: Partial<typeof substackPosts.$inferInsert>) => db.update(substackPosts).set(set).where(eq(substackPosts.id, id));

/** `stop` = the rest of the run would fail the same way. */
export type SendResult = { ok: true } | { ok: false; error: string; stop: boolean };

/** The button, for one post: puts it on Substack at its calendar time, moves it there when it was moved here, or takes it off. */
export async function sendPost(db: Db, person: Person, id: string, version: number, o: BufferOptions): Promise<SendResult> {
  if (!person.approver) return { ok: false, error: "Only Thierry or Antoine can do this.", stop: true };
  const post = await getPost(db, id);
  if (!post || post.version !== version) return { ok: false, error: "Someone changed this post since you opened the page: reload it and try again.", stop: false };
  const what = toSend(post, (o.now ?? (() => new Date()))());
  if (!what) return { ok: true };
  if (post.bufferClaimedAt) return { ok: false, error: UNCONFIRMED, stop: false };
  try {
    if (what === "remove") {
      await deleteInBuffer(o, post.bufferId!);
      await save(db, id, { ...NOT_IN_BUFFER, bufferError: null });
    } else if (what === "move") {
      const { editPost } = await gql<{ editPost: Answer }>(o, `mutation Edit($input: EditPostInput!) { editPost(input: $input) ${POST_ANSWER} }`, {
        input: { id: post.bufferId, mode: "customScheduled", schedulingType: "automatic", dueAt: post.scheduledFor!.toISOString() },
      });
      accepted(editPost, "PostActionSuccess");
      await save(db, id, { bufferFor: post.scheduledFor, bufferError: null });
    } else {
      const channel = await substackChannel(o);
      const picture = post.picture ? await postFile(db, id) : null;
      const asset = picture && (await uploadPicture(o, channel, id, picture));
      // Claimed right before the post is made: two clicks, or an answer that never came, never make it twice.
      const claimed = await db
        .update(substackPosts)
        .set({ bufferClaimedAt: sql`now()` })
        .where(and(eq(substackPosts.id, id), eq(substackPosts.version, version), isNull(substackPosts.bufferId), isNull(substackPosts.bufferClaimedAt)))
        .returning({ id: substackPosts.id });
      if (!claimed.length) return { ok: false, error: "Someone changed this post since you opened the page: reload it and try again.", stop: false };
      const bufferId = await createInBuffer(o, channel, post, asset);
      await save(db, id, { bufferId, bufferFor: post.scheduledFor, bufferClaimedAt: null, bufferError: null });
    }
    return { ok: true };
  } catch (e) {
    const refused = e instanceof Refused;
    const gone = what === "move" && refused && e.type === "NotFoundError";
    const error = gone ? "It was deleted in Buffer: click again to schedule it anew." : refused ? e.message : what === "create" ? "Buffer did not answer." : "Buffer did not answer: try again.";
    // The claim stays only when nobody knows whether Buffer made the post.
    await save(db, id, { bufferError: error, ...(gone && NOT_IN_BUFFER), ...(refused && { bufferClaimedAt: null }) });
    // No answer: the next posts would only be left in doubt too.
    return { ok: false, error, stop: !refused || e instanceof Stop };
  }
}
export const UNCONFIRMED = "Buffer never confirmed this one. Look for it in Buffer, delete it there if you see it, then send it back to writing and approve it again.";

/** Back to writing for a post already on Substack's schedule: taken off there first, so it never goes out unapproved. */
export async function takeBack(db: Db, person: Person, id: string, version: number, o: BufferOptions | null): Promise<ActResult> {
  const post = await getPost(db, id);
  if (!post || post.version !== version) return { ok: false, error: "Someone changed this post since you opened it: reload the page." };
  if (post.bufferClaimedAt && !post.bufferId && Date.now() - post.bufferClaimedAt.getTime() < 120_000) return { ok: false, error: "This post is being sent right now: try again in two minutes." };
  if (post.bufferId) {
    if (!o) return { ok: false, error: "Buffer is not connected: this post cannot be taken off Substack from here." };
    if (post.bufferFor && post.bufferFor <= new Date()) return { ok: false, error: "This post is already out." };
    try {
      await deleteInBuffer(o, post.bufferId);
    } catch (e) {
      return { ok: false, error: e instanceof Refused ? e.message : "Buffer did not answer: try again." };
    }
    await save(db, id, NOT_IN_BUFFER);
  }
  return unschedulePost(db, person, id, version);
}

/** Reads what became of the posts whose time has passed: out = Posted; failed = back among the approved ones, with why. Returns how many changed. */
export async function syncPosted(db: Db, o: BufferOptions): Promise<number> {
  const due = await db
    .select({ id: substackPosts.id, bufferId: substackPosts.bufferId, bufferFor: substackPosts.bufferFor })
    .from(substackPosts)
    .where(and(eq(substackPosts.status, "scheduled"), isNotNull(substackPosts.bufferId), lte(substackPosts.bufferFor, (o.now ?? (() => new Date()))())));
  let changed = 0;
  for (const p of due) {
    let post: { status: string; sentAt: string | null; error: { message: string } | null };
    try {
      ({ post } = await gql<{ post: typeof post }>(o, "query Post($input: PostInput!) { post(input: $input) { status sentAt error { message } } }", { input: { id: p.bufferId } }));
    } catch (e) {
      if (e instanceof Stop) break;
      continue;
    }
    const bump = { version: sql`${substackPosts.version} + 1` as unknown as number, updatedAt: new Date() };
    if (post.status === "sent") await save(db, p.id, { ...bump, status: "posted", scheduledFor: post.sentAt ? new Date(post.sentAt) : p.bufferFor, bufferError: null });
    else if (post.status === "error") await save(db, p.id, { ...bump, ...NOT_IN_BUFFER, scheduledFor: null, bufferError: `Not posted: ${post.error?.message ?? "Buffer gave no reason."}` });
    else continue;
    changed++;
  }
  return changed;
}
