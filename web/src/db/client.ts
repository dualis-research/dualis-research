import { drizzle } from "drizzle-orm/postgres-js";
import net from "node:net";
import postgres from "postgres";
import { outsideRequest } from "./root-context";
import type { Db } from "./types";
import { databaseUrl } from "./url";

let pool: Db | undefined;

/**
 * The console's database: ONE pool for the Node server process (web/deploy/README.md), shared by every request.
 * Up to 10 connections, closed after a minute idle.
 */
export function getDb(): Db {
  pool ??= drizzle(
    postgres(databaseUrl(), {
      max: 10,
      idle_timeout: 60,
      fetch_types: false,
      // No lifetime timer: postgres.js starts it inside the request, and a timer holds that request's data like a socket
      // does (30 to 60 minutes per connection). A minute idle already closes a connection.
      max_lifetime: 0,
      // Opened outside the request that needed it, or the connection keeps that request's data alive (root-context.ts).
      // (`socket` is a postgres.js option its types do not declare.)
      socket: (o: { path?: string; host: string[]; port: number[] }) => outsideRequest(() => (o.path ? net.connect(o.path) : net.connect(Number(o.port[0]), o.host[0]))),
    } as postgres.Options<Record<string, never>>),
  );
  return pool;
}
