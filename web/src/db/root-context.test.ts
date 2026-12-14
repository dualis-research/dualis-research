import { AsyncLocalStorage } from "node:async_hooks";
import net from "node:net";
import { expect, test } from "vitest";
import { captureRootContext, outsideRequest } from "./root-context";

captureRootContext();
const request = new AsyncLocalStorage<{ page: string }>();

test("work run outside the request does not see the request's context", () => {
  request.run({ page: "analysis" }, () => {
    expect(request.getStore()).toEqual({ page: "analysis" });
    expect(outsideRequest(() => request.getStore())).toBeUndefined();
  });
});

test("a socket opened outside the request does not carry the request's context into its events", async () => {
  const server = net.createServer((s) => s.end()).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as net.AddressInfo).port;
  const seen = (open: (fn: () => net.Socket) => net.Socket) =>
    new Promise<unknown>((resolve) => request.run({ page: "analysis" }, () => open(() => net.connect(port, "127.0.0.1")).once("close", () => resolve(request.getStore()))));
  expect(await seen((fn) => fn())).toEqual({ page: "analysis" });
  expect(await seen(outsideRequest)).toBeUndefined();
  server.close();
});
