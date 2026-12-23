import { notFound } from "next/navigation";
import { AnalysisBody, analysisData } from "@/console/analysis";
import { itemView } from "@/console/item-detail";
import { ItemPanelHost } from "@/console/item-panel-host";
import { BuildButton } from "@/console/build-button";
import { day } from "@/console/format";
import { buildsAllowed } from "@/collectors/freeze";
import { getDb } from "@/db/client";
import { hasModel, latestBuild, latestDocument } from "@/desk/requests";

/** The Analysis page (level B, full page) and, on `?item=`, one item's detail in a panel inside it (level C). */
export default async function AnalysisPage({ params, searchParams }: { params: Promise<{ symbol: string }>; searchParams: Promise<{ item?: string; thesis?: string }> }) {
  const symbol = decodeURIComponent((await params).symbol);
  const { item, thesis: t } = await searchParams;
  // `?thesis=` of old links is ignored: a ticker has ONE narrative since 2026-11-24.
  const [analysis, view, build, model, report, document] = await Promise.all([analysisData(symbol, true), item ? itemView(symbol, item) : null, latestBuild(getDb(), symbol), hasModel(getDb(), symbol), latestDocument(getDb(), symbol, ["build", "refresh"]), latestDocument(getDb(), symbol, ["results"])]);
  if (!analysis) notFound();
  const shown = (r: typeof build) => r && { status: r.status, note: r.note, day: day(r.finishedAt ?? r.requestedAt) };
  const base = `/tickers/${encodeURIComponent(symbol)}`;
  return (
    <div className="flex max-w-4xl flex-col gap-6 pt-6">
      <BuildButton
        symbol={symbol}
        paused={!buildsAllowed()}
        latest={shown(build)}
        model={model}
        report={report}
        document={document}
      />
      <AnalysisBody analysis={analysis} variant="page" />
      {/* Level C: later panels load alone through item-nav.ts, never this whole page again (Workers CPU, 2026-11-17). */}
      <ItemPanelHost
        symbol={symbol}
        base={base}
        shown={analysis.objects.side}
        competing={false}
        initial={item ? { item, thesis: t ?? null, view: view && { title: view.title, subtitle: view.subtitle ?? null, body: view.body } } : null}
      />
    </div>
  );
}
