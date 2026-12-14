import { AsyncLocalStorage } from "node:async_hooks";

type Run = <T>(fn: () => T) => T;
const held = globalThis as { __dualisRootContext?: Run };

/**
 * Called once when the server starts (`src/instrumentation.ts`), before any request: keeps the empty async context.
 */
export function captureRootContext(): void {
  held.__dualisRootContext ??= AsyncLocalStorage.snapshot() as Run;
}

/**
 * Runs `fn` outside the request being served. A socket remembers the async context it was opened in for as long as it
 * lives: a database connection opened while a page rendered kept that page's whole React `cache()` (every row it
 * read, ~20 MB for an Analysis page) until the connection closed, so ten busy connections held ~200 MB of the
 * server's 640 MB heap and it died « Ineffective mark-compacts near heap limit » (2026-12-14). Nothing captured
 * (a script, a test) = `fn` runs as is.
 */
export const outsideRequest: Run = (fn) => (held.__dualisRootContext ? held.__dualisRootContext(fn) : fn());
