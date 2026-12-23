"use client";

import { Badge, Button } from "@cloudflare/kumo";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { BuildStatus } from "@/db/schema/builds";
import { requestBuildAction } from "./build-actions";

export type LatestBuild = { status: BuildStatus; note: string | null; modelUrl: string | null; reportUrl: string | null; day: string } | null;

const BADGE: Record<BuildStatus, { label: string; variant: "neutral" | "warning" | "success" | "error" }> = {
  queued: { label: "Queued", variant: "neutral" },
  building: { label: "Building", variant: "neutral" },
  done: { label: "Ready", variant: "success" },
  needs_review: { label: "Needs review", variant: "warning" },
  failed: { label: "Failed", variant: "error" },
  skipped: { label: "Not needed", variant: "neutral" },
};

type ResultsFile = { title: string | null; url: string } | null;

/** One file link of the row. */
function FileLink({ href, children }: { href: string; children: string }) {
  return (
    <a className="text-kumo-link underline" href={href} target="_blank" rel="noreferrer">
      {children} ↗
    </a>
  );
}

/**
 * « Build model & IC report » (Antoine 2026-12-21, pending Thierry's OK): the button, the latest request, its files.
 * After results, only the links: the updated model and « Latest - FY2026 » beside the IC report, never a status line
 * (Thierry 2026-12-23: « what is all this text… i just want Latest - FY2026 ↗ next to ic report »).
 */
export function BuildButton({ symbol, latest, paused, updated, document }: { symbol: string; latest: LatestBuild; paused: boolean; updated: ResultsFile; document: ResultsFile }) {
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
      {latest?.modelUrl && <FileLink href={latest.modelUrl}>Model</FileLink>}
      {updated && <FileLink href={updated.url}>Updated model</FileLink>}
      {latest?.reportUrl && <FileLink href={latest.reportUrl}>IC report</FileLink>}
      {document && <FileLink href={document.url}>{(document.title ?? "Latest").replace("Latest update", "Latest")}</FileLink>}
      {latest?.note && (latest.status === "failed" || latest.status === "needs_review") && <span className="text-kumo-subtle">{latest.note}</span>}
      {error && <span className="text-kumo-danger">{error}</span>}
    </div>
  );
}
