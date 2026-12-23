import { pathToFileURL } from "node:url";
import postgres from "postgres";

/**
 * Between two polls of the desk runner (`dualis-desk.timer`, every 10 minutes): watches the queue and ends as soon as a
 * build is asked, so it starts within seconds (Thierry 2026-12-23: « when i ask for model/report build, it should not
 * wait until the next server check »). Exit 0 = `pnpm desk` runs the queue, 1 = nothing asked, the next poll is due.
 * Its own small process, run by Node alone (no `@/` import): the runner's libraries would sit in the server's memory
 * all day. A request put back by a Claude limit is an old one: it waits for the next poll, never asked again at once.
 */
const POLL_MS = 10 * 60_000;
/** Ends before the timer fires: a poll that finds the last one still running is skipped. */
const MARGIN_MS = 15_000;
const EVERY_MS = 3_000;

export const waitUntil = (now: number): number => (Math.floor(now / POLL_MS) + 1) * POLL_MS - MARGIN_MS;

/** True once `asked` is, false at `until`. */
export async function waitFor(asked: () => Promise<boolean>, until: number, every = EVERY_MS): Promise<boolean> {
  while (Date.now() < until) {
    if (await asked()) return true;
    await new Promise((r) => setTimeout(r, every));
  }
  return false;
}

async function main(): Promise<boolean> {
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL_UNPOOLED / DATABASE_URL is not set");
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    // From a little before: a click between the runner's last look and this one is not missed.
    const [{ since }] = await sql`SELECT (now() - interval '30 seconds')::text AS since`;
    return await waitFor(async () => (await sql`SELECT 1 FROM app.build_requests WHERE status = 'queued' AND requested_at > ${since}::text::timestamptz LIMIT 1`).length > 0, waitUntil(Date.now()));
  } finally {
    await sql.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (asked) => process.exit(asked ? 0 : 1),
    (err) => {
      console.error("[desk] wait:", err);
      process.exit(1);
    },
  );
}
