import { LightningIcon } from "@phosphor-icons/react/ssr";
import { AnalysisBody, analysisData, OpenFullAnalysis, PanelHeading } from "@/console/analysis";
import { InactiveTable, SignalTable } from "@/console/board";
import { inactiveBoard, signalBoard } from "@/console/board-queries";
import { BoardTabs } from "@/console/board-tabs";
import { ItemPanelHost } from "@/console/item-panel-host";
import { SlideOver } from "@/console/slide-over";
import { ComingNext, PageHeader } from "@/console/ui";
import { TableSearch } from "@/console/table-search";

export const metadata = { title: "Signals" };

/**
 * Level A: which ticker has a signal, in one glance. Strong signals on top; Weak and Noise in tabs below.
 * The portfolio is never here: it has its own page. A row opens its analysis in the right panel (`?ticker=`).
 */
export default async function SignalsPage({ searchParams }: { searchParams: Promise<{ tab?: string; ticker?: string }> }) {
  const { tab: tabParam, ticker } = await searchParams;
  const tab = tabParam === "noise" || tabParam === "inactive" ? tabParam : "weak";
  const [rows, inactive, analysis] = await Promise.all([signalBoard(), inactiveBoard(), ticker ? analysisData(ticker) : null]);
  const strong = rows.filter((r) => r.strength === "strong");
  const weak = rows.filter((r) => r.strength === "weak");
  const noise = rows.filter((r) => r.strength === "noise");
  const base = tab === "weak" ? "/" : `/?tab=${tab}`;
  const panelHref = (symbol: string) => `${base}${base.includes("?") ? "&" : "?"}ticker=${encodeURIComponent(symbol)}`;
  const below = tab === "noise" ? noise : tab === "inactive" ? inactive : weak;

  return (
    <>
      <PageHeader title="Signals" />
      {strong.length === 0 ? (
        <ComingNext
          icon={<LightningIcon size={40} className="text-kumo-inactive" />}
          size="sm"
          title="No strong signal today"
          description="Weaker ones are below."
        />
      ) : (
        <SignalTable rows={strong} panelHref={panelHref} />
      )}
      <div className="pt-6">
      <TableSearch placeholder="Search a company or ticker" tabs={<BoardTabs value={tab} weak={weak.length} noise={noise.length} inactive={inactive.length} />}>
        {below.length === 0 ? (
          <p className="text-base text-kumo-subtle">{tab === "weak" ? "No weak signal." : tab === "noise" ? "No ticker without a signal." : "Every watchlist ticker is analysed."}</p>
        ) : tab === "inactive" ? (
          <InactiveTable rows={below} />
        ) : (
          <SignalTable rows={below} panelHref={panelHref} />
        )}
      </TableSearch>
      </div>
      {analysis && (
        <SlideOver title={<PanelHeading row={analysis.row} />} actions={<OpenFullAnalysis symbol={analysis.row.symbol} />} closeHref={base} size="lg">
          <AnalysisBody analysis={analysis} variant="panel" />
        </SlideOver>
      )}
      {/* An item clicked in the ticker panel opens over it at once, loaded alone (item-nav.ts), never the whole Analysis page. */}
      {analysis && <ItemPanelHost symbol={analysis.row.symbol} base={panelHref(analysis.row.symbol)} itemPath={`/tickers/${encodeURIComponent(analysis.row.symbol)}`} shown={analysis.objects.side} competing={false} initial={null} />}
    </>
  );
}
