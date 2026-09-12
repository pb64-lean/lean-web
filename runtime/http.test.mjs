import { createHttpInterpreter, HttpPolicyError } from "./http.mjs";
import { createVirtualClock, pure, request } from "./effects.mjs";
import { createScheduler } from "./scheduler.mjs";

const assert = (value, message) => { if (!value) throw new Error(message); };
const equal = (actual, expected, message) => assert(Object.is(actual, expected), `${message}: ${String(actual)} !== ${String(expected)}`);
const flush = async () => { for (let turn = 0; turn < 8; turn++) await Promise.resolve(); };
const bytes = text => new TextEncoder().encode(text);
const api = {
  remoteMethod: operation => operation.method, remoteTarget: operation => operation.target,
  remoteBody: operation => operation.body, remoteContentType: operation => operation.contentType,
  remoteKey: operation => operation.keys, remoteAuthentication: operation => operation.permissions,
  remoteTimeout: operation => operation.timeout, remoteCancellation: () => "abort",
  remoteRetry: operation => operation.retry, remoteAttempts: operation => operation.attempts,
  remoteResponseLimit: operation => operation.limit, remoteTargetLimit: () => 8192n,
  remoteResponseMake: (status, contentType, body) => ({ status, contentType, body }),
  remoteNetwork: message => ({ kind: "network", message }), remoteTimeoutFailure: () => ({ kind: "timeout" }),
  remoteCancelled: () => ({ kind: "cancelled" }), remoteResponseLimitFailure: limit => ({ kind: "limit", limit }),
  remotePolicyFailure: message => ({ kind: "policy", message }),
};
const operation = changes => ({ method: "POST", target: "/api/item", body: bytes("{}"), contentType: "application/json; charset=utf-8",
  keys: [], permissions: [], timeout: 100n, retry: "never", attempts: 1n, limit: 16n, ...changes });
const options = changes => ({ baseURL: "https://app.example", allowedOrigins: ["https://app.example"], credentials: "omit", ...changes });

export async function runHttpTests() {
  const cases = [];
  let calls = 0;
  const policy = createHttpInterpreter(api, options({ fetch: async () => { calls++; return new Response("{}"); } }));
  for (const value of [operation({ target: "https://other.example/api" }), operation({ target: "//other.example/api" }),
    operation({ target: "/a/../api/item" }), operation({ target: "/api/item#secret" }), operation({ target: "/api\\item" }),
    operation({ method: "TRACE" }), operation({ retry: "read", attempts: 2n }), operation({ retry: "keyed", attempts: 2n }),
    operation({ retry: "never", attempts: 2n }), operation({ permissions: ["edit"] })]) {
    equal((await policy.run(value).promise).error.kind, "policy", "invalid operation rejected");
  }
  equal(calls, 0, "policy failure does not perform HTTP");
  for (const changes of [{ credentials: undefined }, { allowedOrigins: [] }, { baseURL: "https://user:secret@app.example" }]) {
    let failed = false;
    try { createHttpInterpreter(api, options(changes)); } catch (error) { failed = error instanceof HttpPolicyError; }
    assert(failed, "invalid interpreter configuration rejected");
  }
  const forbidden = createHttpInterpreter(api, options({ allowedHeaders: ["cookie"], headers: [["Cookie", "session=value"]], fetch: async () => { calls++; } }));
  equal((await forbidden.run(operation()).promise).error.kind, "policy", "browser-controlled headers rejected");
  const duplicateKey = createHttpInterpreter(api, options({ allowedHeaders: ["idempotency-key"],
    headers: [["Idempotency-Key", "replacement"]], fetch: async () => { calls++; } }));
  equal((await duplicateKey.run(operation({ retry: "keyed", keys: ["original"] })).promise).error.kind,
    "policy", "custom headers cannot replace the typed idempotency key");
  equal(calls, 0, "reserved headers fail before transport");
  cases.push("explicit URL, credential, authentication and header policy");

  let cancelled = 0;
  const stream = () => new ReadableStream({ start(controller) { controller.enqueue(bytes("0123456789")); controller.enqueue(bytes("0123456789")); }, cancel() { cancelled++; } });
  const oversized = createHttpInterpreter(api, options({ fetch: async () => new Response(stream()) }));
  equal((await oversized.run(operation()).promise).error.kind, "limit", "stream byte limit");
  equal(cancelled, 1, "oversized stream cancelled");
  const announced = createHttpInterpreter(api, options({ fetch: async () => new Response(stream(), { headers: { "Content-Length": "99999999999999999999" } }) }));
  equal((await announced.run(operation()).promise).error.kind, "limit", "content length early bound");
  equal(cancelled, 2, "announced oversized stream cancelled");
  const binary = createHttpInterpreter(api, options({ fetch: async () => new Response(new Uint8Array([0xc0, 0xaf]), { status: 422 }) }));
  const binaryResult = await binary.run(operation()).promise;
  equal(binaryResult.value.status, 422n, "status retained for Lean classification");
  equal(binaryResult.value.body[0], 0xc0, "bytes retained for strict Lean UTF-8 decoding");
  cases.push("stream bounds precede decoding and preserve raw status and bytes");

  const clock = createVirtualClock();
  let signal;
  const hanging = createHttpInterpreter(api, options({ fetch: (_url, configuration) => {
    signal = configuration.signal;
    return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
  } }));
  const timed = hanging.run(operation(), { clock });
  clock.advance(100);
  equal((await timed.promise).error.kind, "timeout", "whole-call timeout");
  assert(signal.aborted, "timeout aborts fetch");
  equal(clock.pending, 0, "timeout timer removed");
  let authenticatedFetches = 0;
  const credentialsHang = createHttpInterpreter(api, options({ authentication: () => new Promise(() => {}), fetch: () => { authenticatedFetches++; } }));
  const credentialWait = credentialsHang.run(operation({ permissions: ["edit"] }), { clock });
  clock.advance(100);
  equal((await credentialWait.promise).error.kind, "timeout", "authentication provider shares deadline");
  equal(authenticatedFetches, 0, "expired credentials cannot start fetch");
  let finishHeaders;
  let authenticationCalls = 0;
  const lateHeaders = createHttpInterpreter(api, options({ headers: () => new Promise(resolve => { finishHeaders = resolve; }),
    authentication: () => { authenticationCalls++; return []; }, fetch: () => { authenticatedFetches++; } }));
  const lateCall = lateHeaders.run(operation({ permissions: ["edit"] }), { clock });
  lateCall.cancel();
  equal((await lateCall.promise).error.kind, "cancelled", "pending header provider cancellation");
  finishHeaders([]);
  await flush();
  equal(authenticationCalls, 0, "late header completion cannot start authentication");
  equal(authenticatedFetches, 0, "late header completion cannot start fetch");
  const abort = new AbortController();
  const cancelledCall = hanging.run(operation(), { signal: abort.signal, clock });
  abort.abort();
  equal((await cancelledCall.promise).error.kind, "cancelled", "scope signal cancellation");
  assert(signal.aborted, "scope cancellation aborts transport");
  cancelledCall.cancel();
  equal(clock.pending, 0, "cancel clears timeout");
  const before = calls;
  const already = new AbortController(); already.abort();
  equal((await policy.run(operation(), { signal: already.signal, clock }).promise).error.kind, "cancelled", "pre-cancelled call");
  equal(calls, before, "pre-cancelled call performs no HTTP");
  for (const reason of ["timeout", "cancelled"]) {
    let readerCancels = 0;
    let releases = 0;
    let reads = 0;
    let finishRead;
    const reader = { read() { reads++; return new Promise(resolve => { finishRead = resolve; }); },
      cancel() { readerCancels++; }, releaseLock() { releases++; } };
    const stubborn = createHttpInterpreter(api, options({ fetch: async () => ({ status: 200, headers: new Headers(), body: { getReader: () => reader } }) }));
    const handle = stubborn.run(operation(), { clock });
    await flush();
    equal(reads, 1, "reader acquired before cancellation");
    if (reason === "timeout") clock.advance(100); else handle.cancel();
    equal((await handle.promise).error.kind, reason, "noncooperative stream cancellation outcome");
    equal(readerCancels, 1, "active reader cancelled exactly once");
    equal(releases, 1, "active reader released exactly once");
    finishRead({ done: false, value: bytes("late") });
    await flush();
    equal(reads, 1, "late bytes do not resume reading");
    equal(clock.pending, 0, "stream cancellation timer cleared");
  }
  cases.push("whole-call timeout and scoped cancellation release resources");

  let retries = 0;
  const configurations = [];
  const retrying = createHttpInterpreter(api, options({ fetch: async (_url, configuration) => {
    configurations.push(configuration);
    if (++retries % 2 === 1) throw new Error("connection lost");
    return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } }));
  equal((await retrying.run(operation()).promise).error.kind, "network", "no implicit mutation retry");
  equal(retries, 1, "default one attempt");
  retries = 0; configurations.length = 0;
  assert((await retrying.run(operation({ retry: "keyed", attempts: 3n, keys: ["order-42"] })).promise).ok, "explicit keyed retry succeeds");
  equal(retries, 2, "retry count");
  assert(configurations.every(value => value.headers.get("Idempotency-Key") === "order-42"), "same key across attempts");
  assert(configurations.every(value => value.redirect === "error" && value.credentials === "omit" && value.cache === "no-store"), "fetch policy explicit");
  let statusCalls = 0;
  const statuses = createHttpInterpreter(api, options({ fetch: async () => { statusCalls++; return new Response("failure", { status: 503 }); } }));
  equal((await statuses.run(operation({ retry: "keyed", attempts: 3n, keys: ["order-42"] })).promise).value.status, 503n, "non-success preserved");
  equal(statusCalls, 1, "HTTP statuses are not transport retries");
  let authenticationDetail;
  const authenticated = createHttpInterpreter(api, options({ allowedHeaders: ["authorization"], authentication: detail => {
    authenticationDetail = detail;
    return [["Authorization", "Bearer fixture"]];
  }, fetch: async (_url, configuration) => { equal(configuration.headers.get("Authorization"), "Bearer fixture", "configured authentication header"); return new Response("{}"); } }));
  assert((await authenticated.run(operation({ permissions: ["counter.write"] })).promise).ok, "authenticated request");
  equal(authenticationDetail.permission, "counter.write", "endpoint permission passed to provider");
  cases.push("mutation retries require explicit stable idempotency and do not retry statuses");

  const owner = { session: 200n, generation: 0n };
  const requests = [];
  const scoped = createHttpInterpreter(api, options({ fetch: (_url, configuration) => new Promise(resolve => requests.push({ resolve, signal: configuration.signal })) }));
  const messages = [];
  let delivered;
  const completion = new Promise(resolve => { delivered = resolve; });
  const task = () => request(operation(), value => pure(value.ok ? "finished" : value.error.kind));
  const scheduler = createScheduler({ state: 0, clock, registry: () => scoped,
    prepare(state, input) {
      if (input.message === "replace") return plan();
      messages.push(input.message);
      delivered();
      return { state: state + 1, view: null, scopes: [{ owner, parent: null }], plans: [], outputs: [] };
    },
    dom: { prepare: value => value, commit() {}, dispose() {} }, onError: error => { throw error; },
  });
  const plan = () => ({ state: 0, view: null, scopes: [{ owner, parent: null }], plans: [{ owner, directives: [{ kind: "start", key: "request", task: task() }] }], outputs: [] });
  scheduler.start(plan());
  scheduler.enqueue({ target: owner, message: "replace" });
  equal(requests.length, 2, "replacement starts independent request");
  assert(requests[0].signal.aborted, "superseded transport aborted");
  requests[0].resolve(new Response("{}"));
  requests[1].resolve(new Response("{}"));
  let deadline;
  try {
    await Promise.race([completion, new Promise((_resolve, reject) => { deadline = setTimeout(() => reject(new Error("HTTP completion did not arrive")), 1000); })]);
  } finally { clearTimeout(deadline); }
  equal(messages.join(","), "finished", "stale response cannot deliver to current operation");
  scheduler.dispose();
  equal(clock.pending, 0, "scoped completion clears timers");
  cases.push("scheduler replacement ignores stale HTTP completion");
  return cases;
}
