/**
 * Did the dualis-cron Worker stop starting runs? (CRON-STOPPED-1128: its GitHub token was revoked in the 2026-11-28
 * rotation and nothing ran for 3 days, unseen.) The Worker starts a scheduled run at least every 6 hours (news-alert
 * at 00:40, 06:40, 12:40, 18:40 UTC; collect at 02:00), each recorded in ops.runs with trigger "schedule". No such run
 * for longer than this = a missed slot, shown red in the top bar of every console page.
 */
export const SCHEDULE_GAP_HOURS = 8;

/** True when the latest scheduled run is older than SCHEDULE_GAP_HOURS (or there never was one). */
export function scheduleStopped(lastScheduledAt: Date | null, now: Date = new Date()): boolean {
  if (!lastScheduledAt) return true;
  return now.getTime() - lastScheduledAt.getTime() > SCHEDULE_GAP_HOURS * 3600_000;
}
