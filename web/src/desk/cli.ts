import { queueAfterResults } from "@/collectors/dimensions/earnings-saves";
import { connectedRoot } from "@/collectors/dimensions/onedrive/shared";
import { buildsAllowed, documentsAllowed, modelUpdatesAllowed, notesAllowed, redrawsAllowed, refreshAllowed } from "@/collectors/freeze";
import { connectNode } from "@/db/node";
import { accessToken } from "@/onedrive/auth";
import { Drive } from "@/onedrive/graph";
import { buildRequest, deskEnv } from "./build";
import { saveBuild } from "./onedrive";
import { runNotes } from "./note";
import { redrawChart, runRedraws } from "./redraw";
import { refreshRequest } from "./refresh";
import { resultsRequest } from "./results";
import { runQueue } from "./runner";
import { updateRequest } from "./update";
import type { BuildKind } from "@/db/schema/builds";

/**
 * pnpm desk: one poll of the « Build model & IC report » and after-results (model update, « Latest update » document, IC report refresh) queue (server timer `dualis-desk.timer`, every 10 minutes;
 * one build at a time, the timer's lock skips a poll while one runs). It queues itself what a saved report calls for
 * (Thierry 2026-12-23: « why do you always wait for server? »), never waiting for the next news check, every 6 hours. Does nothing while builds are off (freeze.ts).
 */
async function main() {
  // The notes of liked Substack pictures (`note.ts`): their own switch, first (one short call each).
  if (notesAllowed()) {
    const { db, close } = connectNode();
    try {
      const done = await runNotes(db, deskEnv(process.env));
      if (done.length) console.log(`[desk] notes: ${done.join(", ")}`);
    } finally {
      await close();
    }
  }
  // The Dualis redraws of liked Substack charts (`redraw.ts`): their own switch, before the builds (minutes, not hours).
  // ponytail: picked up at the next 10-minute poll, `wait.ts` watches build requests only; watch redraws there too if a Like must start one at once.
  if (redrawsAllowed()) {
    const { db, close } = connectNode();
    try {
      const done = await runRedraws(db, deskEnv(process.env), redrawChart);
      if (done.length) console.log(`[desk] redraws: ${done.join(", ")}`);
    } finally {
      await close();
    }
  }
  const kinds: BuildKind[] = [...(buildsAllowed() ? (["build"] as const) : []), ...(modelUpdatesAllowed() ? (["update"] as const) : []), ...(documentsAllowed() ? (["results"] as const) : []), ...(refreshAllowed() ? (["refresh"] as const) : [])];
  if (!kinds.length) {
    console.log("[desk] builds and model updates are off (collectors/freeze.ts): nothing run");
    return;
  }
  const env = deskEnv(process.env);
  const { db, close } = connectNode();
  try {
    const queued = await queueAfterResults(db);
    if (queued.length) console.log(`[desk] queued: ${queued.join(", ")}`);
    const status = await runQueue(db, {
      allowed: true,
      kinds,
      build: async (req) => {
        console.log(`[desk] ${{ build: "building", update: "updating the model of", results: "writing the latest update of", refresh: "refreshing the IC report of" }[req.kind]} ${req.symbol} (request ${req.id})`);
        // Checked first: hours of building for files that cannot be saved are wasted.
        if (!(await connectedRoot(db))) return { status: "failed", note: "OneDrive is not connected (Settings > OneDrive: sign in and pick the research folder)" };
        // A fresh sign-in per use: a build outlives an access token.
        const connect = async () => new Drive(await accessToken(db, process.env, fetch), fetch);
        if (req.kind === "update") return updateRequest(db, env, req, connect);
        if (req.kind === "results") return resultsRequest(db, env, req, connect);
        if (req.kind === "refresh") return refreshRequest(db, env, req, connect);
        return buildRequest(db, env, req, connect, async (o) => saveBuild(db, await connect(), o));
      },
    });
    console.log(`[desk] ${status}`);
  } finally {
    await close();
  }
}

main().catch((err) => {
  console.error("[desk]", err);
  process.exit(1);
});
