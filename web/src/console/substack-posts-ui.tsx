"use client";

import { Button, Input, InputArea, Tabs } from "@cloudflare/kumo";
import { ThumbsDownIcon, ThumbsUpIcon, UploadSimpleIcon } from "@phosphor-icons/react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import type { ActResult, SubstackPost } from "@/substack-posts/posts";
import { CopyButton } from "./content-ui";
import { dateFormat } from "./format";
import { approveAction, judgeAction, markPostedAction, saveNoteAction, unscheduleAction } from "./substack-posts-actions";
import { localInput, nextSlot } from "./substack-posts-slots";
import { VisualZoom } from "./visual-zoom";

/** Draft charts (upload, like, dislike), then Notes (write, approve, schedule). */
export function SubstackPostsTabs({ drafts, notes }: { drafts: number; notes: number }) {
  const router = useRouter();
  const value = usePathname().startsWith("/substack-posts/notes") ? "notes" : "drafts";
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
      onValueChange={(v) => router.push(v === "drafts" ? "/substack-posts" : "/substack-posts/notes", { scroll: false })}
      tabs={[
        { value: "drafts", label: `Draft charts · ${drafts}` },
        { value: "notes", label: `Notes · ${notes}` },
      ]}
    />
  );
}

const Problem = ({ text }: { text: string | null }) =>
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
function useAct() {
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

const Picture = ({ post }: { post: SubstackPost }) => (
  <VisualZoom src={`/api/substack-posts/${post.id}`} video={false} whole title={post.title} alt={post.title} downloadHref={`/api/substack-posts/${post.id}?download=1`} />
);

const CARD = "rounded-lg bg-kumo-base p-4 ring-1 ring-kumo-hairline";
const uploaded = (p: SubstackPost) => `${p.uploadedByName}, ${dateFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(p.uploadedAt)}`;

/** One draft chart. Like sends it to Notes; only Thierry has the two buttons. */
export function DraftChart({ post, approver }: { post: SubstackPost; approver: boolean }) {
  const { pending, error, act } = useAct();
  const judge = (v: "liked" | "disliked" | "draft") => act(() => judgeAction(post.id, post.version, v));
  return (
    <article className={`${CARD} flex flex-col gap-3`}>
      <Picture post={post} />
      <div className="flex flex-col gap-0.5">
        <h2 className="m-0 text-base font-medium break-words text-kumo-strong">{post.title}</h2>
        <p className="m-0 text-sm text-kumo-subtle">{uploaded(post)}</p>
      </div>
      {post.note && <p className="m-0 line-clamp-4 text-sm break-words whitespace-pre-wrap text-kumo-default">{post.note}</p>}
      {approver && (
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
      )}
      <Problem text={error} />
    </article>
  );
}

/** A liked chart: anyone writes its note, Thierry approves it with its time. */
export function NoteEditor({ post, approver, taken }: { post: SubstackPost; approver: boolean; taken: Date[] }) {
  const { pending, error, act } = useAct();
  /** The open edit and the version it started from; null = showing what is saved. A refresh never drops typed words. */
  const [edit, setEdit] = useState<{ text: string; version: number } | null>(null);
  /** Set in the browser only: the server does not know the reader's time zone. */
  const [when, setWhen] = useState("");
  const picked = useRef(false);
  const takenKey = taken.map((d) => d.getTime()).join();
  useEffect(() => {
    if (!picked.current) setWhen(localInput(nextSlot(takenKey ? takenKey.split(",").map((t) => new Date(Number(t))) : [], new Date())));
  }, [takenKey]);
  const text = edit?.text ?? post.note;
  const version = edit?.version ?? post.version;
  const changed = edit !== null && edit.text.trim() !== post.note;

  return (
    <article className={`${CARD} grid gap-5 md:grid-cols-[minmax(0,360px)_minmax(0,1fr)]`}>
      <Picture post={post} />
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 text-base font-medium break-words text-kumo-strong">{post.title}</h2>
          <p className="m-0 text-sm text-kumo-subtle">{uploaded(post)}</p>
        </div>
        <InputArea
          className="w-full"
          aria-label={`Note for ${post.title}`}
          placeholder="Write the note"
          rows={6}
          value={text}
          disabled={pending}
          onChange={(e) => setEdit({ text: e.target.value, version })}
        />
        <div className="flex flex-wrap items-end gap-2">
          <Button variant="secondary" disabled={pending || !changed} onClick={() => act(() => saveNoteAction(post.id, version, text), () => setEdit(null))}>
            Save note
          </Button>
          {approver && (
            <>
              <Input
                type="datetime-local"
                aria-label={`Time to post ${post.title}`}
                value={when}
                disabled={pending}
                onChange={(e) => {
                  picked.current = true;
                  setWhen(e.target.value);
                }}
              />
              <Button variant="primary" disabled={pending || !text.trim() || !when} onClick={() => act(() => approveAction(post.id, version, text, new Date(when).toISOString()), () => setEdit(null))}>
                Approve and schedule
              </Button>
              <Button variant="ghost" disabled={pending || changed} onClick={() => act(() => judgeAction(post.id, version, "draft"))}>
                Back to draft charts
              </Button>
            </>
          )}
        </div>
        <Problem text={error} />
      </div>
    </article>
  );
}

/** The time in the reader's own zone, known only in the browser. */
function LocalTime({ at }: { at: Date }) {
  const [label, setLabel] = useState("");
  const time = at.getTime();
  useEffect(() => setLabel(dateFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(time))), [time]);
  return <time dateTime={at.toISOString()}>{label}</time>;
}

/** An approved note: ready to put in Substack's own scheduler, then marked posted. */
export function ScheduledPost({ post }: { post: SubstackPost }) {
  const { pending, error, act } = useAct();
  return (
    <article className={`${CARD} grid gap-5 md:grid-cols-[minmax(0,360px)_minmax(0,1fr)]`}>
      <Picture post={post} />
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="m-0 text-base font-medium break-words text-kumo-strong">{post.title}</h2>
          {post.scheduledFor && (
            <p className="m-0 text-sm font-medium text-kumo-default">
              <LocalTime at={post.scheduledFor} />
            </p>
          )}
        </div>
        <p className="m-0 text-base break-words whitespace-pre-wrap text-kumo-default">{post.note}</p>
        {post.status === "scheduled" && (
          <div className="flex flex-wrap gap-2">
            <CopyButton text={post.note} label="Copy note" />
            <Button variant="secondary" disabled={pending} onClick={() => act(() => markPostedAction(post.id, post.version))}>
              Mark as posted
            </Button>
            <Button variant="ghost" disabled={pending} onClick={() => act(() => unscheduleAction(post.id, post.version))}>
              Unschedule and edit
            </Button>
          </div>
        )}
        <Problem text={error} />
      </div>
    </article>
  );
}
