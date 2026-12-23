import type { BuildKind, BuildRequest } from "@/db/schema/builds";
import type { Db } from "@/db/types";
import { isUsageLimit } from "@/llm/usage-limit";
import { type BuildOutcome, claimNext, finishBuild } from "./requests";

export type Build = (req: BuildRequest) => Promise<BuildOutcome>;

/**
 * One poll of the desk runner (systemd timer, every 10 minutes): nothing at all while builds are off (`buildsAllowed`
 * and `modelUpdatesAllowed` in `collectors/freeze.ts`); else the oldest queued request of the `kinds` allowed (a model +
 * IC report, or a model update or a « Latest update » document after new results), closed with what came out.
 * A Claude usage limit puts the request back in the queue: a later poll starts it again after the reset.
 */
export async function runOnce(db: Db, o: { allowed: boolean; kinds?: BuildKind[]; build: Build }): Promise<"off" | "idle" | BuildOutcome["status"]> {
  if (!o.allowed) return "off";
  const req = await claimNext(db, o.kinds);
  if (!req) return "idle";
  let outcome: BuildOutcome;
  try {
    outcome = await o.build(req);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    outcome = isUsageLimit(message)
      ? { status: "queued", note: "Claude usage limit reached; the build starts again after the reset" }
      : { status: "failed", note: message.slice(0, 500) };
  }
  await finishBuild(db, req.id, outcome);
  return outcome.status;
}

/** Long after this, the next poll goes on: the server stops a run after 8 hours (`dualis-desk.service`), a build takes up to 3. */
const QUEUE_HOURS = 4;

/** Every queued request one after the other, so the steps after results do not each wait for a poll. Stops when one goes back in the queue. */
export async function runQueue(db: Db, o: Parameters<typeof runOnce>[1]): Promise<string> {
  const end = Date.now() + QUEUE_HOURS * 3_600_000;
  const done: string[] = [];
  do {
    const status = await runOnce(db, o);
    if (status === "off" || (status === "idle" && done.length)) break;
    done.push(status);
    if (status === "idle" || status === "queued") break;
  } while (Date.now() < end);
  return done.join(", ") || "off";
}
