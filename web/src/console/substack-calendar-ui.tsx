"use client";

import { Button, Dialog, Input, Popover } from "@cloudflare/kumo";
import {
  ArrowsClockwiseIcon,
  ArrowSquareOutIcon,
  BookOpenIcon,
  CaretLeftIcon,
  CaretRightIcon,
  ChartLineIcon,
  CheckCircleIcon,
  ClockIcon,
  HandIcon,
  type Icon,
  LightbulbIcon,
  PaperPlaneTiltIcon,
  QuotesIcon,
  ArticleIcon,
  ShuffleIcon,
  SmileyIcon,
  WarningIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { COPY_CHANNELS, type SubstackPostKind } from "@/db/schema/substack-posts";
import { byHand, CHANNEL_NAME, compose, inBuffer, substackStill, toSend, toSendOn } from "@/substack-posts/compose";
import type { SubstackPost } from "@/substack-posts/posts";
import { CopyButton } from "./content-ui";
import { dateFormat } from "./format";
import { addDays, backToBack, daySlots, KIND_LIST, KINDS, fromInput, pictureSrc, type Placed, sameDay, shuffleWeek, toInput, weekStart, ZONE } from "./substack-calendar";
import { confirmMovedAction, markPostedAction, placeAction, sendAction, syncAction, unscheduleAction } from "./substack-posts-actions";
import { PostLink, Problem, useAct } from "./substack-posts-ui";

const KIND_ICON: Record<SubstackPostKind, Icon> = {
  chart: ChartLineIcon,
  quote: QuotesIcon,
  article: ArticleIcon,
  restack: ArrowsClockwiseIcon,
  meme: SmileyIcon,
  correlation: LightbulbIcon,
  book: BookOpenIcon,
};

const time = (d: Date) => dateFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: ZONE }).format(d);
const dayMonth = (d: Date) => dateFormat("en-GB", { day: "numeric", month: "short", timeZone: ZONE }).format(d);
const placed = (p: SubstackPost): Placed[] => (p.scheduledFor ? [{ id: p.id, kind: p.kind, theme: p.theme, at: p.scheduledFor }] : []);

type State = { label: string; icon: Icon; tone: string };
/** Where a post stands on Substack, then on X and LinkedIn, in two or three words. */
function stateOf(p: SubstackPost, now: Date): State {
  const failed = COPY_CHANNELS.filter((c) => p.copies[c]?.bufferError).map((c) => CHANNEL_NAME[c]);
  if (p.status === "posted") return failed.length ? { label: `Not on ${failed.join(", ")}`, icon: WarningIcon, tone: "text-kumo-danger" } : { label: "Posted", icon: CheckCircleIcon, tone: "text-kumo-success" };
  const still = substackStill(p);
  if (still) return { label: `Substack: ${dayMonth(still)}, ${time(still)}`, icon: WarningIcon, tone: "text-kumo-warning" };
  if (p.onSubstack) return { label: "On Substack", icon: CheckCircleIcon, tone: "text-kumo-success" };
  if (byHand(p.kind)) return { label: "Post by hand", icon: HandIcon, tone: "text-kumo-subtle" };
  const todo = toSendOn(p, "substack", now);
  if (todo === "move") return { label: "Moved, not updated", icon: WarningIcon, tone: "text-kumo-warning" };
  if (todo === "remove") return { label: "Still on Substack", icon: WarningIcon, tone: "text-kumo-warning" };
  if (p.bufferError) return { label: "Not sent", icon: WarningIcon, tone: "text-kumo-danger" };
  if (failed.length) return { label: `Not on ${failed.join(", ")}`, icon: WarningIcon, tone: "text-kumo-danger" };
  const others = toSend(p, now);
  if (p.bufferId && others.length) return { label: `Not on ${others.map((t) => CHANNEL_NAME[t.channel]).join(", ")} yet`, icon: WarningIcon, tone: "text-kumo-warning" };
  if (p.bufferId) return { label: ["Substack", ...COPY_CHANNELS.filter((c) => p.copies[c]?.bufferId).map((c) => CHANNEL_NAME[c])].join(", "), icon: CheckCircleIcon, tone: "text-kumo-success" };
  if (p.scheduledFor && p.scheduledFor <= now) return { label: "Time passed", icon: WarningIcon, tone: "text-kumo-warning" };
  return { label: "Not sent yet", icon: ClockIcon, tone: "text-kumo-subtle" };
}

/** May still be moved: approved and not out yet. */
const movable = (p: SubstackPost, now: Date) => {
  const out = p.bufferFor ?? (p.onSubstack ? p.scheduledFor : null);
  return p.status === "scheduled" && (!out || out > now);
};

/** The post as its reader gets it. */
function Preview({ post }: { post: SubstackPost }) {
  const { text, card } = compose(post);
  return (
    <div className="flex flex-col gap-3">
      {text && <p className="m-0 text-sm break-words whitespace-pre-wrap text-kumo-default">{text}</p>}
      {post.picture && (
        // eslint-disable-next-line @next/next/no-img-element -- a private file streamed by our own route, never optimised
        <img src={pictureSrc(post)} alt={post.title} className="max-h-80 w-full rounded-md object-contain" />
      )}
      {card && <PostLink href={card} />}
    </div>
  );
}

/** One post on the calendar: drag it, hover it to read it, click it for its time and the rest. */
function PostCard({ post, now, alike, disabled, onOpen, onDrag }: { post: SubstackPost; now: Date; alike: boolean; disabled: boolean; onOpen: () => void; onDrag: (id: string | null) => void }) {
  const [hover, setHover] = useState(false);
  const KindIcon = KIND_ICON[post.kind];
  const s = stateOf(post, now);
  const drag = movable(post, now) && !disabled;
  return (
    <Popover open={hover} onOpenChange={(open, e) => (open ? e.reason === "trigger-hover" && setHover(true) : setHover(false))}>
      <Popover.Trigger
        openOnHover
        delay={250}
        closeDelay={80}
        render={
          <button
            type="button"
            draggable={drag}
            onDragStart={(e) => {
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", post.id);
              setHover(false);
              onDrag(post.id);
            }}
            onDragEnd={() => onDrag(null)}
            onClick={() => {
              setHover(false);
              onOpen();
            }}
            className={`flex w-full min-w-0 flex-col gap-1.5 rounded-md bg-kumo-base p-2 text-left ring-1 transition-colors hover:bg-kumo-tint ${alike ? "ring-kumo-warning" : "ring-kumo-line"} ${drag ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"} ${post.status === "posted" ? "opacity-60" : ""}`}
          >
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-kumo-subtle">
              <KindIcon size={14} className="shrink-0" />
              <span className="truncate">{KINDS[post.kind].label}</span>
              {post.scheduledFor && <span className="ml-auto shrink-0 font-medium text-kumo-default">{time(post.scheduledFor)}</span>}
            </span>
            {post.picture && (
              // eslint-disable-next-line @next/next/no-img-element -- a private file streamed by our own route, never optimised
              <img src={pictureSrc(post)} alt="" loading="lazy" draggable={false} className="h-16 w-full rounded-sm object-cover" />
            )}
            <span className="line-clamp-2 text-sm break-words text-kumo-strong">{post.title}</span>
            {post.theme && <span className="truncate text-xs text-kumo-subtle">{post.theme}</span>}
            <span className={`flex items-center gap-1 text-xs ${s.tone}`}>
              <s.icon size={12} className="shrink-0" />
              {s.label}
            </span>
          </button>
        }
      />
      <Popover.Content side="right" className="w-80 max-w-[90vw]">
        <Preview post={post} />
      </Popover.Content>
    </Popover>
  );
}

/** A place a dragged post can land on: an empty time, or a post it changes places with. */
function Drop({ on, onDrop, children, className = "" }: { on: boolean; onDrop: (id: string) => void; children: React.ReactNode; className?: string }) {
  const [over, setOver] = useState(false);
  if (!on) return <div className={className}>{children}</div>;
  return (
    <div
      className={`${className} rounded-md ${over ? "outline-2 outline-kumo-brand" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        onDrop(e.dataTransfer.getData("text/plain"));
      }}
    >
      {children}
    </div>
  );
}

/** What only a person can do: these were scheduled in Substack's own composer, out of Buffer's reach. */
function InSubstack({ posts, onClose }: { posts: SubstackPost[]; onClose: () => void }) {
  const { pending, error, act } = useAct();
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog size="lg" className="flex max-h-[90vh] flex-col gap-4 overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4">
          <Dialog.Title className="text-lg font-semibold">Change these in Substack</Dialog.Title>
          <Dialog.Close render={(props) => <Button {...props} variant="secondary" shape="square" icon={<XIcon />} aria-label="Close" />} />
        </div>
        <p className="m-0 text-sm text-kumo-subtle">They were scheduled in Substack itself, so only you can change them there. Once deleted there, a post goes out through Buffer. New York time.</p>
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {posts.map((p) => {
            const still = substackStill(p)!;
            return (
              <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-md p-3 ring-1 ring-kumo-line">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-sm break-words text-kumo-strong">{p.title}</span>
                  <span className="text-sm text-kumo-warning">
                    {p.scheduledFor ? `Move from ${dayMonth(still)}, ${time(still)} to ${dayMonth(p.scheduledFor)}, ${time(p.scheduledFor)}` : `Remove it, still set for ${dayMonth(still)}, ${time(still)}`}
                  </span>
                </div>
                {p.scheduledFor && (
                  <Button variant="secondary" disabled={pending} onClick={() => act(() => confirmMovedAction(p.id, p.version, false))}>
                    I moved it there
                  </Button>
                )}
                <Button variant="secondary" disabled={pending} onClick={() => act(() => confirmMovedAction(p.id, p.version, true))}>
                  I deleted it there
                </Button>
              </li>
            );
          })}
        </ul>
        <div>
          <Button variant="primary" icon={ArrowSquareOutIcon} onClick={() => window.open("https://substack.com/home", "_blank", "noopener,noreferrer")}>
            Open Substack
          </Button>
        </div>
        <Problem text={error} />
      </Dialog>
    </Dialog.Root>
  );
}

function PostDialog({ post, now, connected, place, onClose }: { post: SubstackPost; now: Date; connected: boolean; place: (moves: { id: string; at: Date | null }[]) => void; onClose: () => void }) {
  const { pending, error, act } = useAct();
  const [when, setWhen] = useState(post.scheduledFor ? toInput(post.scheduledFor) : "");
  const s = stateOf(post, now);
  const can = movable(post, now);
  const still = substackStill(post);
  const move = (at: Date | null) => {
    place([{ id: post.id, at }]);
    onClose();
  };
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog size="lg" className="flex max-h-[90vh] flex-col gap-4 overflow-y-auto p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 flex-col gap-1">
            <Dialog.Title className="text-lg font-semibold break-words">{post.title}</Dialog.Title>
            <p className="m-0 text-sm text-kumo-subtle">
              {[KINDS[post.kind].label, post.theme, s.label].filter(Boolean).join(" · ")}
            </p>
          </div>
          <Dialog.Close render={(props) => <Button {...props} variant="secondary" shape="square" icon={<XIcon />} aria-label="Close" />} />
        </div>
        <Preview post={post} />
        {can && (
          <div className="flex flex-wrap items-end gap-2">
            <Input type="datetime-local" label="New York time" value={when} disabled={pending} onChange={(e) => setWhen(e.target.value)} />
            <Button variant="primary" disabled={pending || !when || when === (post.scheduledFor && toInput(post.scheduledFor))} onClick={() => move(fromInput(when))}>
              Move
            </Button>
            {post.scheduledFor && (
              <Button variant="secondary" disabled={pending} onClick={() => move(null)}>
                Take off the calendar
              </Button>
            )}
          </div>
        )}
        {still && (
          <p className="m-0 text-sm text-kumo-warning">
            Substack still posts it on {dayMonth(still)} at {time(still)}, New York time. {post.scheduledFor ? "Move it or delete it in Substack too." : "Delete it in Substack too."}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <CopyButton text={compose(post).text} label="Copy text" />
          {post.link && (
            <Button variant="secondary" icon={ArrowSquareOutIcon} onClick={() => window.open(post.link, "_blank", "noopener,noreferrer")}>
              Open link
            </Button>
          )}
          {can && !inBuffer(post) && !post.onSubstack && (
            <Button variant="secondary" disabled={pending} onClick={() => act(() => markPostedAction(post.id, post.version), onClose)}>
              Mark as posted
            </Button>
          )}
          {can && still && post.scheduledFor && (
            <Button variant="secondary" disabled={pending} onClick={() => act(() => confirmMovedAction(post.id, post.version, false), onClose)}>
              I moved it in Substack
            </Button>
          )}
          {can && still && (
            <Button variant="secondary" disabled={pending} onClick={() => act(() => confirmMovedAction(post.id, post.version, true), onClose)}>
              I deleted it in Substack
            </Button>
          )}
          {can && !post.onSubstack && (
            <Button variant="ghost" disabled={pending || (inBuffer(post) && !connected)} onClick={() => act(() => unscheduleAction(post.id, post.version), onClose)}>
              Back to writing
            </Button>
          )}
        </div>
        <Problem text={error ?? ([post.bufferError, ...COPY_CHANNELS.map((c) => post.copies[c]?.bufferError && `${CHANNEL_NAME[c]}: ${post.copies[c]!.bufferError}`)].filter(Boolean).join("\n") || null)} />
      </Dialog>
    </Dialog.Root>
  );
}

/** The week. Drawn in the browser only: it depends on the minute it is read at. */
export function SubstackCalendar(props: { posts: SubstackPost[]; approver: boolean; connected: boolean }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  return now ? <Calendar {...props} now={now} /> : <div className="min-h-[60vh]" />;
}

function Calendar({ posts: saved, approver, connected, now }: { posts: SubstackPost[]; approver: boolean; connected: boolean; now: Date }) {
  const router = useRouter();
  const { pending, error, act } = useAct();
  const [monday, setMonday] = useState(() => weekStart(now));
  const [dragged, setDragged] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [sending, setSending] = useState<{ done: number; all: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [told, setTold] = useState<string | null>(null);
  const [inSubstack, setInSubstack] = useState(false);
  /** Moves shown at once, until the saved ones arrive. */
  const [moved, setMoved] = useState<Map<string, Date | null>>(new Map());
  useEffect(() => setMoved(new Map()), [saved, error]);

  // What went out since the last visit is read once per opening.
  useEffect(() => {
    void syncAction().then((changed) => changed && router.refresh(), () => {});
  }, [router]);

  const posts = useMemo(() => saved.map((p) => (moved.has(p.id) ? { ...p, scheduledFor: moved.get(p.id)! } : p)), [saved, moved]);
  const end = addDays(monday, 7);
  const inWeek = posts.filter((p) => p.scheduledFor && p.scheduledFor >= monday && p.scheduledFor < end);
  // Oldest approved first.
  const ready = posts.filter((p) => p.status === "scheduled" && !p.scheduledFor).sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime());
  const busy = pending || sending !== null;

  const place = (moves: { id: string; at: Date | null }[]) => {
    const real = moves.flatMap((m) => {
      const p = posts.find((x) => x.id === m.id);
      return p && p.scheduledFor?.getTime() !== m.at?.getTime() ? [{ ...m, version: p.version }] : [];
    });
    if (!real.length) return;
    setFailed(null);
    setTold(null);
    setMoved(new Map(real.map((m) => [m.id, m.at])));
    act(() => placeAction(real.map((m) => ({ id: m.id, version: m.version, at: m.at?.toISOString() ?? null }))));
  };

  /** Onto an empty time, or onto a post: the two change places. */
  const drop = (id: string, at: Date, onto?: SubstackPost) => {
    const p = posts.find((x) => x.id === id);
    if (!p || p.id === onto?.id || busy) return;
    const back = p.scheduledFor && p.scheduledFor > now ? p.scheduledFor : null;
    place([{ id, at }, ...(onto ? [{ id: onto.id, at: back }] : [])]);
    // Substack keeps its own time for this one: say so at once.
    if (p.onSubstack) setOpenId(p.id);
  };

  const shuffle = () => {
    const mine = inWeek.filter((p) => movable(p, now) && !p.onSubstack && p.scheduledFor! > now);
    const others = posts.filter((p) => p.scheduledFor && !inWeek.includes(p)).flatMap(placed).sort((a, b) => a.at.getTime() - b.at.getTime());
    const before = others.filter((p) => p.at < monday).at(-1);
    const after = others.find((p) => p.at >= end);
    const fixed = [...inWeek.filter((p) => !mine.includes(p)).flatMap(placed), ...(before ? [before] : []), ...(after ? [after] : [])];
    place(shuffleWeek({ monday, now, movable: mine.flatMap(placed), ready, fixed }));
  };

  const todo = posts.filter((p) => toSend(p, now).length).sort((a, b) => (a.scheduledFor?.getTime() ?? 0) - (b.scheduledFor?.getTime() ?? 0));
  /** Moved or removed here, still at its old time in Substack's own scheduler. */
  const byPerson = posts.filter((p) => movable(p, now) && substackStill(p));
  const changes = todo.length + byPerson.length;
  /** Makes Substack, X and LinkedIn match the calendar: what was added, moved or taken off since the last click. */
  const update = async () => {
    setFailed(null);
    setTold(null);
    if (!changes) return setTold("Nothing changed since the last update.");
    if (byPerson.length) setInSubstack(true);
    if (!todo.length) return;
    if (!connected) return setFailed(`Buffer is not connected yet: ${todo.length === 1 ? "1 post waits" : `${todo.length} posts wait`} for it.`);
    const errors: string[] = [];
    let done = 0;
    for (const p of todo) {
      setSending({ done, all: todo.length });
      try {
        const r = await sendAction(p.id, p.version);
        if (r.ok) done++;
        else {
          errors.push(`${p.title}: ${r.error}`);
          if (r.stop) break;
        }
      } catch {
        errors.push("Check your connection and try again.");
        break;
      }
    }
    setSending(null);
    if (errors.length) setFailed([`${done} of ${todo.length} updated.`, ...errors].join("\n"));
    else setTold(`Substack, X and LinkedIn are updated: ${done === 1 ? "1 post" : `${done} posts`}.`);
    router.refresh();
  };

  const alike = new Set(backToBack(posts.flatMap(placed)).map((p) => p.id));
  const opened = posts.find((p) => p.id === openId);
  const card = (p: SubstackPost) => <PostCard post={p} now={now} alike={alike.has(p.id)} disabled={busy} onOpen={() => setOpenId(p.id)} onDrag={setDragged} />;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" shape="square" icon={CaretLeftIcon} aria-label="Previous week" onClick={() => setMonday(addDays(monday, -7))} />
        <Button variant="secondary" shape="square" icon={CaretRightIcon} aria-label="Next week" onClick={() => setMonday(addDays(monday, 7))} />
        <Button variant="secondary" onClick={() => setMonday(weekStart(new Date()))}>
          This week
        </Button>
        <h2 className="m-0 px-2 text-base font-medium text-kumo-strong">
          {dayMonth(monday)} to {dayMonth(addDays(monday, 6))}
        </h2>
        <span className="text-sm text-kumo-subtle">New York time</span>
        <div className="flex flex-wrap gap-2 md:ml-auto">
          <Button variant="secondary" icon={ShuffleIcon} disabled={busy || end <= now} onClick={shuffle}>
            Shuffle
          </Button>
          {approver && (
            <Button variant="primary" icon={PaperPlaneTiltIcon} loading={sending !== null} disabled={busy} onClick={() => void update()}>
              {sending ? `Updating ${sending.done + 1} of ${sending.all}` : `Update Substack${changes ? ` · ${changes}` : ""}`}
            </Button>
          )}
        </div>
      </div>
      <Problem text={error ?? failed} />
      {told && <p role="status" className="m-0 text-sm text-kumo-subtle">{told}</p>}
      {approver && !connected && <p className="m-0 text-sm text-kumo-subtle">Buffer is not connected yet.</p>}

      <ul className="m-0 flex list-none flex-wrap gap-x-5 gap-y-2 p-0 text-sm" aria-label="This week's mix">
        {KIND_LIST.map((k) => {
          const n = inWeek.filter((p) => p.kind === k).length;
          const KindIcon = KIND_ICON[k];
          return (
            <li key={k} className="flex items-center gap-1.5 text-kumo-subtle">
              <KindIcon size={16} />
              {KINDS[k].plural}
              <span className={`font-medium ${n === KINDS[k].perWeek ? "text-kumo-success" : "text-kumo-strong"}`}>
                {n}/{KINDS[k].perWeek}
              </span>
            </li>
          );
        })}
        {inWeek.some((p) => alike.has(p.id)) && (
          <li className="flex items-center gap-1.5 text-kumo-warning">
            <WarningIcon size={16} />
            {inWeek.filter((p) => alike.has(p.id)).length} back to back, same theme or format
          </li>
        )}
      </ul>

      <div className="grid gap-3 lg:grid-cols-7 lg:gap-2">
        {Array.from({ length: 7 }, (_, i) => {
          const date = addDays(monday, i);
          const slots = daySlots(monday, i);
          const mine = inWeek.filter((p) => sameDay(p.scheduledFor!, date));
          // Every post at its own time, then the day's times nobody holds.
          const rows: { at: Date; post?: SubstackPost }[] = [
            ...mine.map((p) => ({ at: p.scheduledFor!, post: p })),
            ...slots.filter((s) => s > now && !mine.some((p) => p.scheduledFor!.getTime() === s.getTime())).map((at) => ({ at })),
          ].sort((a, b) => a.at.getTime() - b.at.getTime());
          return (
            <section key={i} aria-label={dayMonth(date)} className="flex min-w-0 flex-col gap-2 rounded-lg bg-kumo-tint p-2">
              <h3 className={`m-0 flex items-baseline gap-1.5 text-sm font-medium ${sameDay(date, now) ? "text-kumo-brand" : "text-kumo-default"}`}>
                {dateFormat("en-GB", { weekday: "short", timeZone: ZONE }).format(date)}
                <span className="text-kumo-subtle">{dateFormat("en-GB", { day: "numeric", timeZone: ZONE }).format(date)}</span>
              </h3>
              {rows.map((r) =>
                r.post ? (
                  <Drop key={r.post.id} on={dragged !== null && dragged !== r.post.id && movable(r.post, now) && r.at > now} onDrop={(id) => drop(id, r.at, r.post)}>
                    {card(r.post)}
                  </Drop>
                ) : (
                  <Drop key={r.at.getTime()} on={dragged !== null} onDrop={(id) => drop(id, r.at)}>
                    <div className="rounded-md border border-dashed border-kumo-line px-2 py-3 text-xs text-kumo-subtle">{time(r.at)}</div>
                  </Drop>
                ),
              )}
            </section>
          );
        })}
      </div>

      <Drop on={dragged !== null && !ready.some((p) => p.id === dragged)} onDrop={(id) => place([{ id, at: null }])} className="flex flex-col gap-3">
        <h2 className="m-0 text-base font-medium text-kumo-strong">Approved, no date · {ready.length}</h2>
        {ready.length ? (
          <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-7">
            {ready.map((p) => (
              <div key={p.id} className="min-w-0">
                {card(p)}
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-md border border-dashed border-kumo-line px-3 py-4 text-sm text-kumo-subtle">None</div>
        )}
      </Drop>
      {inSubstack && byPerson.length > 0 && <InSubstack posts={byPerson} onClose={() => setInSubstack(false)} />}
      {opened && <PostDialog key={opened.id} post={opened} now={now} connected={connected} place={place} onClose={() => setOpenId(null)} />}
    </div>
  );
}
