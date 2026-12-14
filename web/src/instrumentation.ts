/** Next calls this once when the server starts, before any request. */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { captureRootContext } = await import("./db/root-context");
  captureRootContext();
}
