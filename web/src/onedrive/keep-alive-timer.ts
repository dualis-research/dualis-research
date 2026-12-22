import { withWriteDb } from "@/db/write";
import { KEEP_ALIVE_EVERY_MS, keepOnedriveConnected } from "./keep-alive";

const held = globalThis as { __dualisOnedriveKeepAlive?: ReturnType<typeof setInterval> };

/** Started once with the console server, outside any request. A failure is logged and shown on Settings > OneDrive. */
export function startOnedriveKeepAlive(): void {
  if (process.env.NODE_ENV !== "production" || held.__dualisOnedriveKeepAlive) return;
  let busy = false;
  held.__dualisOnedriveKeepAlive = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const done = await withWriteDb((db) => keepOnedriveConnected(db, process.env, fetch));
      if (done !== "idle" && done !== "off" && done !== "signing-in") console.log(`[onedrive] ${done}`);
    } catch (err) {
      console.error("[onedrive] keep-alive:", err instanceof Error ? err.message : err);
    } finally {
      busy = false;
    }
  }, KEEP_ALIVE_EVERY_MS);
  held.__dualisOnedriveKeepAlive.unref();
}
