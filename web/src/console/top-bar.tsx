import { Badge } from "@cloudflare/kumo";
import Link from "@/console/link";
import { UserMenu } from "./user-menu";
import { KSidebarTrigger } from "./kumo";
import { relativeTime, utc } from "./format";
import { type PaletteTicker, TickerSearch } from "./command-palette";
import type { listRuns } from "./queries";
import { RunStatus } from "./ui";
import { scheduleStopped } from "./schedule-health";

type Run = Awaited<ReturnType<typeof listRuns>>[number];

export function TopBar({
  tickers,
  lastRun,
  lastScheduledAt,
}: {
  tickers: PaletteTicker[];
  lastRun: Run | null;
  lastScheduledAt: Date | null;
}) {
  const stopped = scheduleStopped(lastScheduledAt);
  return (
    <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-kumo-hairline bg-kumo-base px-4 md:px-6">
      <div className="flex min-w-0 items-center gap-2">
        {/* Phone: opens the sidebar sheet (Kumo renders it as a dialog below 768 px). */}
        <span className="md:hidden">
          <KSidebarTrigger />
        </span>
        <TickerSearch tickers={tickers} />
      </div>
      <div className="flex shrink-0 items-center gap-4">
        {stopped && (
          <Link
            href="/data"
            title="The dualis-cron Worker started no run in its last slots: no morning email, Growth brief, critical-news email or analysis until it is fixed."
          >
            <Badge variant="error">
              {lastScheduledAt ? `No scheduled run since ${relativeTime(lastScheduledAt)}` : "No scheduled run yet"}
            </Badge>
          </Link>
        )}
        <Link
          href="/data"
          className="hidden items-center gap-2 text-sm text-kumo-subtle hover:text-kumo-default sm:flex"
          title={lastRun ? `Last collection ${utc(lastRun.startedAt)}` : undefined}
        >
          {lastRun ? (
            <>
              <RunStatus status={lastRun.status} />
              <span className="hidden md:inline">
                {lastRun.dimension} · {relativeTime(lastRun.startedAt)}
              </span>
            </>
          ) : (
            <span>No collection yet</span>
          )}
        </Link>
        <UserMenu />
      </div>
    </header>
  );
}
