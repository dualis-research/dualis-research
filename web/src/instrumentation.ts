/** Next calls this once when the server starts, before any request. */
export async function register(): Promise<void> {
  // Written as a positive test: Next drops the block from the edge bundle, which cannot load the database driver.
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { captureRootContext } = await import("./db/root-context");
    captureRootContext();
    const { startOnedriveKeepAlive } = await import("./onedrive/keep-alive-timer");
    startOnedriveKeepAlive();
  }
}
