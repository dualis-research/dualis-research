"use client";

import { Button, InputArea } from "@cloudflare/kumo";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveThesisAction } from "./thesis-actions";

export type ShownThesis = { id: string; text: string; day: string } | null;

/**
 * The content of the « Thesis » drawer, right below Valuation (Thierry 2026-12-22: « the thesis in the accordion below
 * valuation », « with button edit to modify text »): his own words on the stock, which the news emails check each item against.
 */
export function ThesisSection({ symbol, thesis: rendered }: { symbol: string; thesis: ShownThesis }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  /** The open editor: its text and the version it started from; null = reading. */
  const [draft, setDraft] = useState<{ text: string; basedOn: string | null } | null>(null);
  /** The version just saved, shown until the page's own render carries a newer one (it took 10 to 20 s, still reading the old text). */
  const [saved, setSaved] = useState<{ over: ShownThesis; thesis: ShownThesis } | null>(null);
  const thesis = saved && saved.over?.id === rendered?.id ? saved.thesis : rendered;
  const [error, setError] = useState<string | null>(null);

  const save = (d: { text: string; basedOn: string | null }) =>
    start(async () => {
      setError(null);
      try {
        const r = await saveThesisAction(symbol, d.text, d.basedOn);
        if (!r.ok) return setError(r.error);
        setSaved({ over: rendered, thesis: r.thesis });
        router.refresh();
        setDraft(null);
      } catch {
        setError("Not saved. Check your connection and try again.");
      }
    });

  return (
    <div className="flex flex-col items-start gap-4 px-3">
      {draft ? (
        <>
          <InputArea className="w-full" aria-label={`Thesis on ${symbol}`} rows={10} value={draft.text} disabled={pending} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <Button variant="primary" loading={pending} disabled={pending} onClick={() => save(draft)}>
              Save
            </Button>
            <Button
              variant="secondary"
              disabled={pending}
              onClick={() => {
                setError(null);
                setDraft(null);
              }}
            >
              Cancel
            </Button>
            {error && (
              <span role="alert" className="text-kumo-danger">
                {error}
              </span>
            )}
          </div>
        </>
      ) : thesis?.text ? (
        <>
          <p className="m-0 text-base break-words whitespace-pre-wrap text-kumo-default">{thesis.text}</p>
          <p className="m-0 text-sm text-kumo-subtle">Saved {thesis.day}</p>
        </>
      ) : (
        <p className="m-0 text-base text-kumo-subtle">No thesis yet</p>
      )}
      {!draft && (
        <Button
          variant="secondary"
          onClick={() => {
            setError(null);
            setDraft({ text: thesis?.text ?? "", basedOn: thesis?.id ?? null });
          }}
        >
          Edit
        </Button>
      )}
    </div>
  );
}
