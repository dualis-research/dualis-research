"use client";

import { Badge, Button } from "@cloudflare/kumo";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { BuildStatus } from "@/db/schema/builds";
import { requestBuildAction } from "./build-actions";

export type LatestBuild = { status: BuildStatus; note: string | null; title: string | null; modelUrl: string | null; reportUrl: string | null; day: string } | null;

const BADGE: Record<BuildStatus, { label: string; variant: "neutral" | "warning" | "success" | "error" }> = {
  queued: { label: "Queued", variant: "neutral" },
  building: { label: "Building", variant: "neutral" },
  done: { label: "Ready", variant: "success" },
  needs_review: { label: "Needs review", variant: "warning" },
  failed: { label: "Failed", variant: "error" },
  skipped: { label: "Not needed", variant: "neutral" },
};

/** After new results: the updated model (Thierry 2026-12-22) and, next to it, the « Latest update » document (2026-12-23). */
export function AfterResults({ update, document }: { update: LatestBuild; document: LatestBuild }) {
  return (
    <>
      <ResultsRow name="Model update after results" latest={update} link="Updated model" url={update?.modelUrl} />
      <ResultsRow name="Latest update" latest={document} link={document?.title ?? "Latest update"} url={document?.reportUrl} />
    </>
  );
}

function ResultsRow({ name, latest, link, url }: { name: string; latest: LatestBuild; link: string; url?: string | null }) {
  if (!latest) return null;
  const badge = BADGE[latest.status];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-kumo-default">
      <span>{name}</span>
      <Badge appearance="dot" variant={badge.variant}>
        {badge.label} · {latest.day}
      </Badge>
      {url && (
        <a className="text-kumo-link underline" href={url} target="_blank" rel="noreferrer">
          {link} ↗
        </a>
      )}
      {latest.note && latest.status !== "done" && <span className="text-kumo-subtle">{latest.note}</span>}
    </div>
  );
}

/** « Build model & IC report » (Antoine 2026-12-21, pending Thierry's OK): the button, the latest request, its files. */
export function BuildButton({ symbol, latest, paused }: { symbol: string; latest: LatestBuild; paused: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const open = latest?.status === "queued" || latest?.status === "building";
  const badge = latest && BADGE[latest.status];
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-kumo-default">
      <Button
        variant="secondary"
        loading={pending}
        disabled={open || pending}
        onClick={() =>
          start(async () => {
            setError(null);
            try {
              await requestBuildAction(symbol);
              router.refresh();
            } catch (e) {
              setError(e instanceof Error ? e.message : String(e));
            }
          })
        }
      >
        Build model &amp; IC report
      </Button>
      {badge && (
        <Badge appearance="dot" variant={badge.variant}>
          {badge.label} · {latest.day}
        </Badge>
      )}
      {latest?.status === "queued" && paused && <span className="text-kumo-subtle">Builds are paused for now</span>}
      {latest?.modelUrl && (
        <a className="text-kumo-link underline" href={latest.modelUrl} target="_blank" rel="noreferrer">
          Model ↗
        </a>
      )}
      {latest?.reportUrl && (
        <a className="text-kumo-link underline" href={latest.reportUrl} target="_blank" rel="noreferrer">
          IC report ↗
        </a>
      )}
      {latest?.note && (latest.status === "failed" || latest.status === "needs_review") && <span className="text-kumo-subtle">{latest.note}</span>}
      {error && <span className="text-kumo-danger">{error}</span>}
    </div>
  );
}
