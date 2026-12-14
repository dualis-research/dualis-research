/**
 * Did the server's timers stop starting runs? (CRON-STOPPED-1128: the old dualis-cron Worker's GitHub token was revoked
 * and nothing ran for 3 days, unseen; the timers of web/deploy/collector own the schedule since 2026-12-09.) They start a scheduled run at least every 6 hours (news-alert
 * at 00:40, 06:40, 12:40, 18:40 UTC; collect at 02:00), each recorded in ops.runs with trigger "schedule". No such run
 * for longer than this = a missed slot, shown red in the top bar of every console page.
 */
export const SCHEDULE_GAP_HOURS = 8;

/** True when the latest scheduled run is older than SCHEDULE_GAP_HOURS (or there never was one). */
export function scheduleStopped(lastScheduledAt: Date | null, now: Date = new Date()): boolean {
  if (!lastScheduledAt) return true;
  return now.getTime() - lastScheduledAt.getTime() > SCHEDULE_GAP_HOURS * 3600_000;
}
