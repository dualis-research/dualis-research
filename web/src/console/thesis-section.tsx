"use client";

import { Button, InputArea } from "@cloudflare/kumo";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveThesisAction } from "./thesis-actions";

export type ShownThesis = { id: string; text: string; day: string } | null;

/**
 * « Thesis », under the analysis drawers (Thierry 2026-12-22: « add Thesis below accordion. with button edit to modify
 * text »): his own words on the stock, which the news emails check each item against.
 */
export function ThesisSection({ symbol, thesis }: { symbol: string; thesis: ShownThesis }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  /** The open editor: its text and the version it started from; null = reading. */
  const [draft, setDraft] = useState<{ text: string; basedOn: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = (d: { text: string; basedOn: string | null }) =>
    start(async () => {
      setError(null);
      try {
        const r = await saveThesisAction(symbol, d.text, d.basedOn);
        if (!r.ok) return setError(r.error);
        router.refresh();
        setDraft(null);
      } catch {
        setError("Not saved. Check your connection and try again.");
      }
    });

  return (
    <section id="thesis" className="flex scroll-mt-20 flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h2 className="m-0 text-lg font-medium text-kumo-strong">Thesis</h2>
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
      {draft ? (
        <>
          <InputArea aria-label={`Thesis on ${symbol}`} rows={10} value={draft.text} disabled={pending} onChange={(e) => setDraft({ ...draft, text: e.target.value })} />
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
    </section>
  );
}
