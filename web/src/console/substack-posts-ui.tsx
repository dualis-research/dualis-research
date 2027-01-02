"use client";

import { Button, Dialog, Input, InputArea, Select, Tabs } from "@cloudflare/kumo";
import { CalendarPlusIcon, PlusIcon, ThumbsDownIcon, ThumbsUpIcon, UploadSimpleIcon, XIcon } from "@phosphor-icons/react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { SubstackPostKind } from "@/db/schema/substack-posts";
import type { ActResult, PostDetails, SubstackPost } from "@/substack-posts/posts";
import { dateFormat } from "./format";
import { NOTES_ON, REDRAWS_ON } from "@/collectors/freeze";
import { KIND_LIST, KINDS, pictureSrc, THEMES, ZONE } from "./substack-calendar";
import { judgeAction, saveDetailsAction, saveNoteAction, scheduleAction } from "./substack-posts-actions";
import { VisualZoom } from "./visual-zoom";

const TABS = { drafts: "/substack-posts", notes: "/substack-posts/notes", schedule: "/substack-posts/schedule" } as const;

/** Draft charts (upload, like, dislike), then Notes (write, approve), then Schedule (the calendar). */
export function SubstackPostsTabs({ drafts, notes, approved }: { drafts: number; notes: number; approved: number }) {
  const router = useRouter();
  const path = usePathname();
  const value = path.startsWith(TABS.notes) ? "notes" : path.startsWith(TABS.schedule) ? "schedule" : "drafts";
  // Two people work here: pages stay 5 minutes in the browser, so coming back to the tab reads the other's work again.
  useEffect(() => {
    router.refresh();
    const onFocus = () => router.refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [router, value]);
  return (
    <Tabs
      variant="underline"
      value={value}
      onValueChange={(v) => router.push(TABS[v as keyof typeof TABS], { scroll: false })}
      tabs={[
        { value: "drafts", label: `Draft charts · ${drafts}` },
        { value: "notes", label: `Notes · ${notes}` },
        { value: "schedule", label: `Schedule · ${approved}` },
      ]}
    />
  );
}

export const Problem = ({ text }: { text: string | null }) =>
  text ? (
    <p role="alert" className="m-0 text-sm whitespace-pre-line text-kumo-danger">
      {text}
    </p>
  ) : null;

/** Uploads the picked pictures one after the other; one that fails is named and never stops the others. */
export function UploadCharts() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [left, setLeft] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const upload = async (files: File[]) => {
    setError(null);
    const failed: string[] = [];
    for (const [i, file] of files.entries()) {
      setLeft(files.length - i);
      const body = new FormData();
      body.set("file", file);
      try {
        const res = await fetch("/api/substack-posts", { method: "POST", body });
        if (!res.ok) failed.push(`${file.name}: ${((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "not uploaded, try again."}`);
      } catch {
        failed.push(`${file.name}: not uploaded. Check your connection and try again.`);
      }
    }
    setLeft(0);
    setError(failed.join("\n") || null);
    router.refresh();
  };

  return (
    <div className="flex flex-col items-end gap-2">
      <input
        ref={input}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp"
        aria-label="Charts to upload"
        className="hidden"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          if (files.length) void upload(files);
        }}
      />
      <Button variant="primary" icon={UploadSimpleIcon} loading={left > 0} disabled={left > 0} onClick={() => input.current?.click()}>
        {left > 0 ? `Uploading, ${left} left` : "Upload charts"}
      </Button>
      <Problem text={error} />
    </div>
  );
}

/** Runs one act, then reads the page again; a refused one says why and changes nothing. */
export function useAct() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const act = (fn: () => Promise<ActResult>, done?: () => void) =>
    start(async () => {
      setError(null);
      try {
        const r = await fn();
        if (!r.ok) return setError(r.error);
        done?.();
        router.refresh();
      } catch {
        setError("Not saved. Check your connection and try again.");
      }
    });
  return { pending, error, act };
}

const Picture = ({ post }: { post: SubstackPost }) =>
  post.picture ? (
    <div className="flex flex-col gap-1.5">
      <VisualZoom src={pictureSrc(post)} video={false} whole title={post.title} alt={post.title} downloadHref={`/api/substack-posts/${post.id}?download=1`} />
      <Redraw post={post} />
      <NoteDraft post={post} />
    </div>
  ) : post.pictureName ? (
    <AddPicture post={post} />
  ) : null;

/** Where the Dualis redraw a Like asked for stands (`desk/redraw.ts`). */
function Redraw({ post }: { post: SubstackPost }) {
  if (!post.redraw) return null;
  const line = "m-0 text-sm text-kumo-subtle";
  if (post.redraw === "done")
    return (
      <p className={line}>
        Dualis style ·{" "}
        <a href={`/api/substack-posts/${post.id}?original=1`} target="_blank" rel="noreferrer" className="text-kumo-link">
          Original ↗
        </a>
      </p>
    );
  if (post.redraw === "failed") return <p className={line}>Not redrawn: {post.redrawNote}</p>;
  if (post.redraw === "drawing") return <p className={line}>Redrawing in Dualis style…</p>;
  return <p className={line}>{REDRAWS_ON ? "Dualis redraw queued" : "Dualis redraw queued, redraws are off for now"}</p>;
}

/** Where the note Claude writes for a liked picture stands (`desk/note.ts`); once written it is the note, nothing to say. */
function NoteDraft({ post }: { post: SubstackPost }) {
  const line = "m-0 text-sm text-kumo-subtle";
  if (post.noteDraft === "failed") return <p className={line}>Note not written: {post.noteDraftError}</p>;
  if (post.noteDraft === "writing") return <p className={line}>Writing the note…</p>;
  if (post.noteDraft === "queued") return <p className={line}>{NOTES_ON ? "Note queued" : "Note queued, note writing is off for now"}</p>;
  return null;
}

/** A post brought in without its picture: pick it here, or drop every file at once on « Upload charts » (matched by name). */
function AddPicture({ post }: { post: SubstackPost }) {
  const input = useRef<HTMLInputElement>(null);
  const { pending, error, act } = useAct();
  const give = async (file: File): Promise<ActResult> => {
    const body = new FormData();
    body.set("file", file);
    body.set("for", post.id);
    const res = await fetch("/api/substack-posts", { method: "POST", body });
    return res.ok ? { ok: true } : { ok: false, error: ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Not uploaded, try again." };
  };
  return (
    <div className="flex min-h-32 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-kumo-line p-4 text-center">
      <p className="m-0 text-sm break-all text-kumo-subtle">Waiting for {post.pictureName}.png</p>
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        aria-label={`Picture for ${post.title}`}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (file) act(() => give(file));
        }}
      />
      <Button variant="secondary" icon={UploadSimpleIcon} loading={pending} disabled={pending} onClick={() => input.current?.click()}>
        Add picture
      </Button>
      <Problem text={error} />
    </div>
  );
}

/** The post's link, opened in a new tab. */
export const PostLink = ({ href }: { href: string }) => (
  <a href={href} target="_blank" rel="noreferrer" className="text-sm break-all text-kumo-link hover:underline">
    {href}
  </a>
);

const KIND_ITEMS = Object.fromEntries(KIND_LIST.map((k) => [k, KINDS[k].label]));
const NO_THEME = "none";
const THEME_ITEMS: Record<string, string> = { [NO_THEME]: "No theme", ...Object.fromEntries(THEMES.map((t) => [t, t])) };

function KindAndTheme({ kind, theme, disabled, onChange }: { kind: SubstackPostKind; theme: string; disabled: boolean; onChange: (d: { kind?: SubstackPostKind; theme?: string }) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Select aria-label="Format" className="w-48" items={KIND_ITEMS} value={kind} disabled={disabled} onValueChange={(v) => v && onChange({ kind: v as SubstackPostKind })} />
      <Select aria-label="Theme" className="w-40" items={THEME_ITEMS} value={theme || NO_THEME} disabled={disabled} onValueChange={(v) => v && onChange({ theme: v === NO_THEME ? "" : (v as string) })} />
    </div>
  );
}

/** A post's format and theme (saved as picked) and its link: what the shuffle spreads over the week. */
function Details({ post }: { post: SubstackPost }) {
  const { pending, error, act } = useAct();
  const [link, setLink] = useState(post.link);
  const save = (d: Partial<PostDetails>) => act(() => saveDetailsAction(post.id, post.version, { kind: post.kind, theme: post.theme, link: post.link, ...d }));
  const linked = post.link !== "" || ["restack", "article", "book"].includes(post.kind);
  return (
    <div className="flex flex-col gap-2">
      <KindAndTheme kind={post.kind} theme={post.theme} disabled={pending} onChange={save} />
      {linked && (
        <div className="flex gap-2">
          <Input className="w-full min-w-0" type="url" aria-label={`Link for ${post.title}`} placeholder="https://" value={link} disabled={pending} onChange={(e) => setLink(e.target.value)} />
          {link.trim() !== post.link && (
            <Button variant="secondary" disabled={pending} onClick={() => save({ link })}>
              Save link
            </Button>
          )}
        </div>
      )}
      <Problem text={error} />
    </div>
  );
}

/** A quote, a meme, a book, a restack, an article: one post at a time, with or without a picture. */
export function AddPost() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [d, setD] = useState<{ kind: SubstackPostKind; theme: string }>({ kind: "quote", theme: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (form: HTMLFormElement) => {
    setBusy(true);
    setError(null);
    const body = new FormData(form);
    body.set("kind", d.kind);
    body.set("theme", d.theme);
    try {
      const res = await fetch("/api/substack-posts", { method: "POST", body });
      if (!res.ok) return setError(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? "Not added, try again.");
      setOpen(false);
      router.refresh();
    } catch {
      setError("Not added. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger
        render={(p) => (
          <Button {...p} variant="secondary" icon={PlusIcon}>
            Add post
          </Button>
        )}
      />
      <Dialog size="lg" className="max-h-[90vh] overflow-y-auto p-6">
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit(e.currentTarget);
          }}
        >
          <div className="flex items-center justify-between gap-4">
            <Dialog.Title className="text-lg font-semibold">Add post</Dialog.Title>
            <Dialog.Close render={(props) => <Button {...props} variant="secondary" shape="square" icon={<XIcon />} aria-label="Close" />} />
          </div>
          <KindAndTheme kind={d.kind} theme={d.theme} disabled={busy} onChange={(c) => setD({ ...d, ...c })} />
          <Input name="title" label="Title" required maxLength={200} disabled={busy} />
          <Input name="link" type="url" label="Link" placeholder="https://" required={d.kind === "restack" || d.kind === "article"} disabled={busy} />
          <InputArea name="note" label={d.kind === "restack" ? "Comment" : "Note"} required={false} rows={5} disabled={busy} />
          <label className="flex flex-col gap-2 text-sm font-medium text-kumo-default">
            Picture
            <input name="file" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} className="text-sm font-normal text-kumo-subtle file:mr-3 file:rounded-md file:border-0 file:bg-kumo-tint file:px-3 file:py-2 file:text-sm file:font-medium file:text-kumo-default" />
          </label>
          <Problem text={error} />
          <Button type="submit" variant="primary" className="self-end" loading={busy} disabled={busy}>
            Add post
          </Button>
        </form>
      </Dialog>
    </Dialog.Root>
  );
}

const CARD = "rounded-lg bg-kumo-base p-4 ring-1 ring-kumo-hairline";
const uploaded = (p: SubstackPost) => `${p.uploadedByName}, ${dateFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(p.uploadedAt)}`;

/** The open edit of a note and the version it started from; null = showing what is saved. A refresh never drops typed words. */
function useNoteEdit(post: SubstackPost) {
  const [edit, setEdit] = useState<{ text: string; version: number } | null>(null);
  const version = edit?.version ?? post.version;
  return {
    text: edit?.text ?? post.note,
    version,
    changed: edit !== null && edit.text.trim() !== post.note,
    setText: (text: string) => setEdit({ text, version }),
    done: () => setEdit(null),
  };
}

const NoteArea = ({ post, rows, value, disabled, onChange }: { post: SubstackPost; rows: number; value: string; disabled: boolean; onChange: (text: string) => void }) => (
  <InputArea
    className="w-full"
    aria-label={`Note for ${post.title}`}
    placeholder={post.kind === "restack" ? "Write the comment" : "Write the note"}
    rows={rows}
    value={value}
    disabled={disabled}
    onChange={(e) => onChange(e.target.value)}
  />
);

/** A draft's note, editable before Thierry likes it; « Save note » shows only once it changed. */
function NoteField({ post, rows }: { post: SubstackPost; rows: number }) {
  const { pending, error, act } = useAct();
  const { text, version, changed, setText, done } = useNoteEdit(post);
  return (
    <div className="flex flex-col gap-2">
      <NoteArea post={post} rows={rows} value={text} disabled={pending} onChange={setText} />
      {changed && (
        <Button variant="secondary" className="self-start" disabled={pending} onClick={() => act(() => saveNoteAction(post.id, version, text), done)}>
          Save note
        </Button>
      )}
      <Problem text={error} />
    </div>
  );
}

/** [x] in a card's corner (Antoine 2026-12-25): straight into the « Disliked » drawer, from review or from Notes; « Back to review » brings it back. */
const Remove = ({ post, disabled, act }: { post: SubstackPost; disabled: boolean; act: ReturnType<typeof useAct>["act"] }) => (
  <Button
    variant="secondary"
    shape="square"
    size="sm"
    icon={XIcon}
    aria-label={`Remove ${post.title}`}
    title="Remove (goes to Disliked)"
    className="absolute top-2 right-2 z-10"
    disabled={disabled}
    onClick={() => act(() => judgeAction(post.id, post.version, "disliked"))}
  />
);

/** One draft chart. Like sends it to Notes, Dislike to the « Disliked » drawer at the bottom of the page. */
export function DraftChart({ post }: { post: SubstackPost }) {
  const { pending, error, act } = useAct();
  const judge = (v: "liked" | "disliked" | "draft") => act(() => judgeAction(post.id, post.version, v));
  return (
    <article className={`${CARD} relative flex flex-col gap-3`}>
      {post.status !== "disliked" && <Remove post={post} disabled={pending} act={act} />}
      <Picture post={post} />
      <div className={`flex flex-col gap-0.5 ${post.picture || post.pictureName ? "" : "pr-10"}`}>
        <h2 className="m-0 text-base font-medium break-words text-kumo-strong">{post.title}</h2>
        <p className="m-0 text-sm text-kumo-subtle">{uploaded(post)}</p>
      </div>
      <Details key={post.version} post={post} />
      <NoteField post={post} rows={4} />
      <div className="mt-auto flex flex-wrap gap-2">
        <Button variant="primary" icon={ThumbsUpIcon} disabled={pending} onClick={() => judge("liked")}>
          Like
        </Button>
        {post.status === "disliked" ? (
          <Button variant="secondary" disabled={pending} onClick={() => judge("draft")}>
            Back to review
          </Button>
        ) : (
          <Button variant="secondary" icon={ThumbsDownIcon} disabled={pending} onClick={() => judge("disliked")}>
            Dislike
          </Button>
        )}
      </div>
      <Problem text={error} />
    </article>
  );
}

/** A liked post: anyone writes its note; « Schedule » (anyone) approves it and puts it at its first fitting time on the calendar. */
export function NoteEditor({ post }: { post: SubstackPost }) {
  const { pending, error, act } = useAct();
  const { text, version, changed, setText, done } = useNoteEdit(post);

  return (
    <article className={`${CARD} relative grid gap-5 ${post.picture || post.pictureName ? "md:grid-cols-[minmax(0,360px)_minmax(0,1fr)]" : ""}`}>
      <Remove post={post} disabled={pending} act={act} />
      <Picture post={post} />
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-col gap-0.5 pr-10">
          <h2 className="m-0 text-base font-medium break-words text-kumo-strong">{post.title}</h2>
          <p className="m-0 text-sm text-kumo-subtle">{uploaded(post)}</p>
        </div>
        <Details key={post.version} post={post} />
        <NoteArea post={post} rows={6} value={text} disabled={pending} onChange={setText} />
        <div className="flex flex-wrap items-end gap-2">
          <Button variant="secondary" disabled={pending || !changed} onClick={() => act(() => saveNoteAction(post.id, version, text), done)}>
            Save note
          </Button>
          <Button variant="primary" icon={CalendarPlusIcon} disabled={pending} onClick={() => act(() => scheduleAction(post.id, version, text), done)}>
            Schedule
          </Button>
          <Button variant="ghost" disabled={pending || changed} onClick={() => act(() => judgeAction(post.id, version, "draft"))}>
            Back to draft charts
          </Button>
        </div>
        <Problem text={error} />
      </div>
    </article>
  );
}

const postedAt = (at: Date) => dateFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: ZONE }).format(at);

/** A note that is out. */
export function PostedNote({ post }: { post: SubstackPost }) {
  return (
    <article className={`${CARD} grid gap-5 ${post.picture ? "md:grid-cols-[minmax(0,360px)_minmax(0,1fr)]" : ""}`}>
      <Picture post={post} />
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 text-base font-medium break-words text-kumo-strong">{post.title}</h2>
          {post.scheduledFor && (
            <p className="m-0 text-sm font-medium text-kumo-default">
              <time dateTime={post.scheduledFor.toISOString()}>{postedAt(post.scheduledFor)}, New York time</time>
            </p>
          )}
        </div>
        <p className="m-0 text-base break-words whitespace-pre-wrap text-kumo-default">{post.note}</p>
        {post.link && <PostLink href={post.link} />}
      </div>
    </article>
  );
}
