import type { EffectHandle } from "../../runtime/effects.mjs";
import * as api from "./program.mjs";
import { createBridge } from "../../runtime/bridge.mjs";
import { createEffectRegistry } from "../../runtime/capability.mjs";

export { api };

type FetchOptions = { method: string; body?: Uint8Array; headers: Headers; credentials: RequestCredentials; redirect: RequestRedirect };
interface FetchCall {
  url: string;
  method: string;
  body: number[] | null;
  headers: [string, string][];
  credentials: RequestCredentials;
  redirect: RequestRedirect;
}
type Assertions = Pick<typeof import("node:assert/strict"), "deepEqual" | "equal">;

export async function runCases() {
  const calls: FetchCall[] = [];
  const bytes = new Uint8Array([0, 192, 175, 255, 128]);
  const responseHeaders = { "Content-Type": "application/octet-stream", "X-Reply": "received" };
  const registry = createEffectRegistry(api, { effects: { "Web.Http.provider": {
    baseURL: "https://fixture.invalid/", allowedOrigins: ["https://fixture.invalid"],
    credentials: "omit", allowedHeaders: ["x-fixture"],
    async fetch(url: string, options: FetchOptions) {
      calls.push({ url, method: options.method, body: options.body === undefined ? null : Array.from(options.body),
        headers: [...options.headers], credentials: options.credentials, redirect: options.redirect });
      const path = new URL(url).pathname;
      if (path === "/network") throw new TypeError("disconnected");
      if (path === "/timeout") return new Promise(() => {});
      if (path === "/compressed") return new Response(new Uint8Array([65]), {
        status: 200, headers: { ...responseHeaders, "Content-Encoding": "gzip", "Content-Length": "21" },
      });
      if (options.method === "HEAD") return new Response(null, { status: 200, headers: responseHeaders });
      return new Response(bytes, { status: path === "/status" ? 422 : 201, headers: responseHeaders });
    },
  } } });
  const adapter = createBridge(api).taskAdapter;
  async function run(task: unknown, context: { signal?: AbortSignal } = {}) {
    for (let step = 0; step < 4; step++) {
      const current = adapter.inspect(task);
      if (current.kind === "pure") return current.value;
      if (typeof registry !== "function") throw new Error("Expected a linked HTTP provider");
      const handler = registry(current.operation);
      if (!handler || typeof handler === "function" || !handler.run) throw new Error("Expected an HTTP task handler");
      task = current.resume(await (handler.run(current.operation, context) as EffectHandle).promise);
    }
    throw new Error("HTTP client fixture task did not terminate");
  }
  const make = (method: string, target: string, body = new Uint8Array(), limit = 1024n, timeout = 2000n) =>
    api.task(method, target, body, limit, timeout);
  const results: { [name: string]: unknown } = {};
  results.post = await run(make("POST", "/bytes?name=raw", bytes));
  results.get = await run(make("GET", "/read?item=one"));
  results.head = await run(make("HEAD", "/head"));
  results.options = await run(make("OPTIONS", "/options"));
  results.std = await run(api.stdTask("/std?name=typed", "std", bytes));
  results.stdEmptyQuery = await run(api.stdTask("/std?", "empty", bytes));
  results.compressed = await run(make("GET", "/compressed", new Uint8Array(), 2n));
  results.status = await run(make("GET", "/status"));
  results.network = await run(make("GET", "/network"));
  results.timeout = await run(make("GET", "/timeout", new Uint8Array(), 1024n, 10n));
  results.limit = await run(make("GET", "/limit", new Uint8Array(), 4n));
  const controller = new AbortController();
  controller.abort();
  results.cancelled = await run(make("GET", "/cancelled"), { signal: controller.signal });
  results.getBody = await run(make("GET", "/body", bytes));
  results.origin = await run(make("GET", "https://other.invalid/private"));
  return { results, calls };
}

export function checkCases(assert: Assertions, { results, calls }: Awaited<ReturnType<typeof runCases>>) {
  const success = ["ok", "201", "received", "application/octet-stream", "0", "192", "175", "255", "128"];
  for (const mode of ["post", "get", "options", "std", "stdEmptyQuery"]) assert.deepEqual(results[mode], success, mode);
  assert.deepEqual(results.compressed, ["ok", "200", "received", "application/octet-stream", "65"]);
  assert.deepEqual(results.head, ["ok", "200", "received", "application/octet-stream"]);
  assert.deepEqual(results.status, ["ok", "422", ...success.slice(2)]);
  for (const [mode, failure] of [["network", "network"], ["timeout", "timeout"], ["limit", "response-limit"],
    ["cancelled", "cancelled"], ["getBody", "policy"], ["origin", "policy"]]) {
    assert.deepEqual(results[mode], ["error", failure], mode);
  }
  assert.equal(calls.length, 11);
  assert.deepEqual(calls[0], {
    url: "https://fixture.invalid/bytes?name=raw", method: "POST", body: [0, 192, 175, 255, 128],
    headers: [["content-type", "application/octet-stream"], ["x-fixture", "lean"]], credentials: "omit", redirect: "error",
  });
  assert.equal(calls[1].method, "GET");
  assert.equal(calls[1].body, null);
  assert.deepEqual(calls[1].headers, [["x-fixture", "lean"]]);
  assert.equal(calls[2].method, "HEAD");
  assert.equal(calls[2].body, null);
  assert.equal(calls[3].method, "OPTIONS");
  assert.deepEqual(calls[4], {
    ...calls[0], url: "https://fixture.invalid/std?name=typed",
    headers: [["content-type", "application/octet-stream"], ["x-fixture", "std"]],
  });
  assert.deepEqual(calls[5], {
    ...calls[0], url: "https://fixture.invalid/std?",
    headers: [["content-type", "application/octet-stream"], ["x-fixture", "empty"]],
  });
}
