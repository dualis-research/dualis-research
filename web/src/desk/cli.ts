import { connectedRoot } from "@/collectors/dimensions/onedrive/shared";
import { buildsAllowed } from "@/collectors/freeze";
import { connectNode } from "@/db/node";
import { accessToken } from "@/onedrive/auth";
import { Drive } from "@/onedrive/graph";
import { buildRequest, deskEnv } from "./build";
import { saveBuild } from "./onedrive";
import { runOnce } from "./runner";

/**
 * pnpm desk: one poll of the « Build model & IC report » queue (server timer `dualis-desk.timer`, every 10 minutes;
 * one build at a time, the timer's lock skips a poll while one runs). Does nothing while builds are off (freeze.ts).
 */
async function main() {
  if (!buildsAllowed()) {
    console.log("[desk] builds are off (BUILDS_ENABLED / COMPUTE_FROZEN in collectors/freeze.ts): nothing run");
    return;
  }
  const env = deskEnv(process.env);
  const { db, close } = connectNode();
  try {
    const status = await runOnce(db, {
      allowed: true,
      build: async (req) => {
        console.log(`[desk] building ${req.symbol} (request ${req.id})`);
        // Checked first: hours of building for files that cannot be saved are wasted.
        if (!(await connectedRoot(db))) return { status: "failed", note: "OneDrive is not connected (Settings > OneDrive: sign in and pick the research folder)" };
        return buildRequest(db, env, req, async (o) => saveBuild(db, new Drive(await accessToken(db, process.env, fetch), fetch), o));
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
