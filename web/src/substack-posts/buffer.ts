import { and, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { type CopyChannel, substackPostCopies, substackPosts } from "@/db/schema/substack-posts";
import type { Db } from "@/db/types";
import { type Channel, CHANNEL_NAME, CHANNELS, compose, copyText, type Delivery, toSend, type Todo } from "./compose";
import { type ActResult, getPost, type Person, postFile, type SubstackPost, unschedulePost } from "./posts";

/**
 * Substack has no API: Buffer's (https://developers.buffer.com, free plan) schedules a Note on the Substack account
 * Thierry connected there, and moves or removes it while it waits. `BUFFER_API_KEY` = a key he makes in Buffer >
 * Settings > API (repo secret -> console.env). Nothing leaves without his click on the page's button. The same post goes
 * to the Dualis X account and LinkedIn page connected there (Thierry 2026-12-24), each with its own state.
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

type Account = { id: string; organizationId: string };
let known: { key: string; at: number; accounts: Record<Channel, Account[]> } | null = null;
/** Buffer's own names for them. */
const SERVICE: Record<string, Channel> = { substack: "substack", twitter: "x", x: "x", linkedin: "linkedin" };

/** The one account of that channel connected in Buffer; kept 10 minutes, a run asks once. */
async function accountOf(o: BufferOptions, channel: Channel): Promise<Account> {
  let accounts = !o.fetch && known?.key === o.key && Date.now() - known.at < 600_000 ? known.accounts : null;
  if (!accounts) {
    accounts = { substack: [], x: [], linkedin: [] };
    const { account } = await gql<{ account: { organizations: { id: string }[] } }>(o, "query { account { organizations { id } } }");
    for (const { id } of account.organizations) {
      const { channels } = await gql<{ channels: { id: string; service: string }[] }>(o, "query Channels($input: ChannelsInput!) { channels(input: $input) { id service } }", { input: { organizationId: id } });
      for (const c of channels) if (SERVICE[c.service]) accounts[SERVICE[c.service]!].push({ id: c.id, organizationId: id });
    }
    known = { key: o.key, at: Date.now(), accounts };
  }
  const found = accounts[channel];
  if (found.length === 1) return found[0]!;
  known = null;
  const name = CHANNEL_NAME[channel];
  throw new Stop(found.length ? `Buffer holds several ${name} accounts: keep only one connected there.` : `No ${name} account is connected in Buffer yet.`);
}

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
const b64 = (s: string) => Buffer.from(s).toString("base64");

/** Buffer takes pictures only from its own store: the file goes there first, its id goes on the post. */
async function uploadPicture(o: BufferOptions, account: Account, id: string, p: { file: Buffer; mime: string }): Promise<string> {
  const r = await call(o, UPLOADS, {
    headers: {
      "tus-resumable": "1.0.0",
      "content-type": "application/offset+octet-stream",
      "upload-length": String(p.file.length),
      "upload-metadata": `filename ${b64(`${id}.${EXT[p.mime] ?? "png"}`)},organizationId ${b64(account.organizationId)}`,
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

async function createInBuffer(o: BufferOptions, channel: Channel, account: Account, post: SubstackPost, asset: string | null): Promise<string> {
  const { text, card } = channel === "substack" ? compose(post) : { text: copyText(post), card: null };
  const { createPost } = await gql<{ createPost: Answer }>(o, `mutation Create($input: CreatePostInput!) { createPost(input: $input) ${POST_ANSWER} }`, {
    input: {
      channelId: account.id,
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

/** Substack's state sits on the post itself, the other two in their own rows. */
async function save(db: Db, id: string, channel: Channel, set: Partial<Delivery>): Promise<void> {
  if (channel === "substack") await db.update(substackPosts).set(set).where(eq(substackPosts.id, id));
  else await db.insert(substackPostCopies).values({ postId: id, channel, ...set }).onConflictDoUpdate({ target: [substackPostCopies.postId, substackPostCopies.channel], set });
}

/** Claimed right before the post is made: two clicks, or an answer that never came, never make it twice. */
async function claim(db: Db, id: string, version: number, channel: Channel): Promise<boolean> {
  const current = and(eq(substackPosts.id, id), eq(substackPosts.version, version));
  if (channel === "substack") {
    const rows = await db
      .update(substackPosts)
      .set({ bufferClaimedAt: sql`now()` })
      .where(and(current, isNull(substackPosts.bufferId), isNull(substackPosts.bufferClaimedAt)))
      .returning({ id: substackPosts.id });
    return rows.length > 0;
  }
  return db.transaction(async (tx) => {
    // Locked: the post cannot go back to writing between this check and the claim.
    if (!(await tx.select({ id: substackPosts.id }).from(substackPosts).where(current).for("update")).length) return false;
    const rows = await tx
      .insert(substackPostCopies)
      .values({ postId: id, channel, bufferClaimedAt: new Date() })
      .onConflictDoUpdate({
        target: [substackPostCopies.postId, substackPostCopies.channel],
        set: { bufferClaimedAt: new Date() },
        setWhere: and(isNull(substackPostCopies.bufferId), isNull(substackPostCopies.bufferClaimedAt), isNull(substackPostCopies.postedAt)),
      })
      .returning({ id: substackPostCopies.postId });
    return rows.length > 0;
  });
}

const held = (post: SubstackPost, channel: Channel): Delivery => (channel === "substack" ? post : (post.copies[channel] ?? { ...NOT_IN_BUFFER, bufferError: null }));

/** `stop` = the rest of the run would fail the same way. */
export type SendResult = { ok: true } | { ok: false; error: string; stop: boolean };
const CHANGED = "Someone changed this post since you opened the page: reload it and try again.";

/** The button, for one post: puts it on every channel at its calendar time, moves it there when it was moved here, or takes it off. */
export async function sendPost(db: Db, person: Person, id: string, version: number, o: BufferOptions): Promise<SendResult> {
  if (!person.approver) return { ok: false, error: "Only Thierry or Antoine can do this.", stop: true };
  const post = await getPost(db, id);
  if (!post || post.version !== version) return { ok: false, error: CHANGED, stop: false };
  const errors: string[] = [];
  let stop = false;
  // One channel that refuses (a full queue, no account) never holds back the others.
  for (const { channel, what } of toSend(post, (o.now ?? (() => new Date()))())) {
    const r = await sendOn(db, post, channel, what, o);
    if (r.ok) continue;
    errors.push(`${CHANNEL_NAME[channel]}: ${r.error}`);
    // Substack leads: when it is full or gone, a later post must not go out on the other two alone.
    if (channel === "substack" && r.stop) return { ok: false, error: errors.join(" "), stop: true };
    stop ||= r.unknown;
  }
  return errors.length ? { ok: false, error: errors.join(" "), stop } : { ok: true };
}

type SentOn = { ok: true } | { ok: false; error: string; stop: boolean; /** No answer at all. */ unknown: boolean };

async function sendOn(db: Db, post: SubstackPost, channel: Channel, what: Todo, o: BufferOptions): Promise<SentOn> {
  const { id } = post;
  const now = held(post, channel);
  if (now.bufferClaimedAt) return { ok: false, error: UNCONFIRMED, stop: false, unknown: false };
  try {
    if (what === "remove") {
      await deleteInBuffer(o, now.bufferId!);
      await save(db, id, channel, { ...NOT_IN_BUFFER, bufferError: null });
    } else if (what === "move") {
      const { editPost } = await gql<{ editPost: Answer }>(o, `mutation Edit($input: EditPostInput!) { editPost(input: $input) ${POST_ANSWER} }`, {
        input: { id: now.bufferId, mode: "customScheduled", schedulingType: "automatic", dueAt: post.scheduledFor!.toISOString() },
      });
      accepted(editPost, "PostActionSuccess");
      await save(db, id, channel, { bufferFor: post.scheduledFor, bufferError: null });
    } else {
      const account = await accountOf(o, channel);
      const picture = post.picture ? await postFile(db, id) : null;
      const asset = picture && (await uploadPicture(o, account, id, picture));
      if (!(await claim(db, id, post.version, channel))) return { ok: false, error: CHANGED, stop: false, unknown: false };
      const bufferId = await createInBuffer(o, channel, account, post, asset);
      await save(db, id, channel, { bufferId, bufferFor: post.scheduledFor, bufferClaimedAt: null, bufferError: null });
    }
    return { ok: true };
  } catch (e) {
    const refused = e instanceof Refused;
    const gone = what === "move" && refused && e.type === "NotFoundError";
    const error = gone ? "It was deleted in Buffer: click again to schedule it anew." : refused ? e.message : what === "create" ? "Buffer did not answer." : "Buffer did not answer: try again.";
    // The claim stays only when nobody knows whether Buffer made the post.
    await save(db, id, channel, { bufferError: error, ...(gone && NOT_IN_BUFFER), ...(refused && { bufferClaimedAt: null }) });
    // No answer: the next posts would only be left in doubt too.
    return { ok: false, error, stop: !refused || e instanceof Stop, unknown: !refused };
  }
}
export const UNCONFIRMED = "Buffer never confirmed this one. Look for it in Buffer, delete it there if you see it, then send it back to writing and approve it again.";

/** Back to writing for a post already in Buffer: taken off every channel first, so it never goes out unapproved. */
export async function takeBack(db: Db, person: Person, id: string, version: number, o: BufferOptions | null): Promise<ActResult> {
  const post = await getPost(db, id);
  if (!post || post.version !== version) return { ok: false, error: "Someone changed this post since you opened it: reload the page." };
  const all = CHANNELS.map((channel) => ({ channel, ...held(post, channel) }));
  if (all.some((h) => h.bufferClaimedAt && !h.bufferId && Date.now() - h.bufferClaimedAt.getTime() < 120_000)) return { ok: false, error: "This post is being sent right now: try again in two minutes." };
  const there = all.filter((h) => h.bufferId && !(h.channel !== "substack" && post.copies[h.channel]?.postedAt));
  if (there.length) {
    if (!o) return { ok: false, error: "Buffer is not connected: this post cannot be taken off from here." };
    if (there.some((h) => h.bufferFor && h.bufferFor <= new Date())) return { ok: false, error: "This post is already out." };
    for (const h of there) {
      try {
        await deleteInBuffer(o, h.bufferId!);
      } catch (e) {
        return { ok: false, error: `${CHANNEL_NAME[h.channel]}: ${e instanceof Refused ? e.message : "Buffer did not answer: try again."}` };
      }
      await save(db, id, h.channel, NOT_IN_BUFFER);
    }
  }
  const r = await unschedulePost(db, person, id, version);
  // A copy already out keeps its row: it is never sent there twice.
  if (r.ok) await db.delete(substackPostCopies).where(and(eq(substackPostCopies.postId, id), isNull(substackPostCopies.postedAt)));
  return r;
}

type Fate = { status: string; sentAt: string | null; error: { message: string } | null };

/** Reads what became of the posts whose time has passed: out = Posted; failed on Substack = back among the approved ones, with why. Returns how many changed. */
export async function syncPosted(db: Db, o: BufferOptions): Promise<number> {
  const now = (o.now ?? (() => new Date()))();
  const due: { id: string; channel: Channel; bufferId: string | null; bufferFor: Date | null }[] = [
    ...(await db
      .select({ id: substackPosts.id, channel: sql<"substack">`'substack'`, bufferId: substackPosts.bufferId, bufferFor: substackPosts.bufferFor })
      .from(substackPosts)
      .where(and(eq(substackPosts.status, "scheduled"), isNotNull(substackPosts.bufferId), lte(substackPosts.bufferFor, now)))),
    ...(await db
      .select({ id: substackPostCopies.postId, channel: sql<CopyChannel>`${substackPostCopies.channel}`, bufferId: substackPostCopies.bufferId, bufferFor: substackPostCopies.bufferFor })
      .from(substackPostCopies)
      .where(and(isNull(substackPostCopies.postedAt), isNotNull(substackPostCopies.bufferId), lte(substackPostCopies.bufferFor, now)))),
  ];
  let changed = 0;
  for (const p of due) {
    let post: Fate;
    try {
      ({ post } = await gql<{ post: Fate }>(o, "query Post($input: PostInput!) { post(input: $input) { status sentAt error { message } } }", { input: { id: p.bufferId } }));
    } catch (e) {
      if (e instanceof Stop) break;
      continue;
    }
    if (post.status !== "sent" && post.status !== "error") continue;
    const at = post.sentAt ? new Date(post.sentAt) : p.bufferFor;
    const failed = { ...NOT_IN_BUFFER, bufferError: `Not posted: ${post.error?.message ?? "Buffer gave no reason."}` };
    if (p.channel === "substack") {
      const bump = { version: sql`${substackPosts.version} + 1`, updatedAt: new Date() };
      await db
        .update(substackPosts)
        .set(post.status === "sent" ? { ...bump, status: "posted", scheduledFor: at, bufferError: null } : { ...bump, ...failed, scheduledFor: null })
        .where(eq(substackPosts.id, p.id));
    } else {
      await db
        .update(substackPostCopies)
        .set(post.status === "sent" ? { postedAt: at, bufferError: null } : failed)
        .where(and(eq(substackPostCopies.postId, p.id), eq(substackPostCopies.channel, p.channel)));
    }
    changed++;
  }
  return changed;
}
