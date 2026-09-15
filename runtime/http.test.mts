import { createHttpInterpreter, HttpPolicyError, type HttpApi, type HttpOptions, type HttpRequestDetail, type HeaderPair } from "./http.mjs";
import { createHttpClientProvider, createHttpProvider } from "./http-provider.mjs";
import { createVirtualClock, pure, request, type EffectContext, type Outcome } from "./effects.mjs";
import { createScheduler } from "./scheduler.mjs";

interface TestOperation {
  method: string;
  target: string;
  body: Uint8Array;
  contentType: string;
  keys: string[];
  permissions: string[];
  timeout: bigint;
  retry: string;
  attempts: bigint;
  limit: bigint;
}
interface TestFailure { kind: string; message?: string; limit?: bigint }
interface TestResponse { status: bigint; contentType: string | HeaderPair[]; body: Uint8Array }
type TestRequest = RequestInit & { headers: Headers; signal: AbortSignal; body?: Uint8Array<ArrayBuffer> };
type TestOptions = Omit<Partial<HttpOptions>, "fetch"> & {
  fetch?: (url: string, configuration: TestRequest) => unknown;
};
function failure<Value, Failure>(outcome: Outcome<Value, Failure> | undefined): Failure {
  if (!outcome || outcome.ok) throw new Error("Expected a failed HTTP operation");
  return outcome.error;
}
function success<Value, Failure>(outcome: Outcome<Value, Failure> | undefined): Value {
  if (!outcome || !outcome.ok) throw new Error("Expected a successful HTTP operation");
  return outcome.value;
}

const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
const equal = (actual: unknown, expected: unknown, message: string) => assert(Object.is(actual, expected), `${message}: ${String(actual)} !== ${String(expected)}`);
const flush = async () => { for (let turn = 0; turn < 8; turn++) await Promise.resolve(); };
const bytes = (text: string) => new TextEncoder().encode(text);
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
} satisfies HttpApi<TestOperation, TestResponse, TestFailure>;
const operation = (changes: Partial<TestOperation> = {}) => ({ method: "POST", target: "/api/item", body: bytes("{}"), contentType: "application/json; charset=utf-8",
  keys: [] as string[], permissions: [] as string[], timeout: 100n, retry: "never", attempts: 1n, limit: 16n, ...changes });
const options = (changes: TestOptions = {}): HttpOptions => ({ baseURL: "https://app.example", allowedOrigins: ["https://app.example"], credentials: "omit", ...changes } as HttpOptions);

export async function runHttpTests() {
  const cases: string[] = [];
  let calls = 0;
  const policy = createHttpInterpreter(api, options({ fetch: async () => { calls++; return new Response("{}"); } }));
  for (const value of [operation({ target: "https://other.example/api" }), operation({ target: "//other.example/api" }),
    operation({ target: "/a/../api/item" }), operation({ target: "/api/item#secret" }), operation({ target: "/api\\item" }),
    operation({ method: "TRACE" }), operation({ retry: "read", attempts: 2n }), operation({ retry: "keyed", attempts: 2n }),
    operation({ retry: "never", attempts: 2n }), operation({ permissions: ["edit"] })]) {
    equal(failure(await policy.run(value).promise).kind, "policy", "invalid operation rejected");
  }
  equal(calls, 0, "policy failure does not perform HTTP");
  for (const changes of [{ credentials: undefined }, { allowedOrigins: [] }, { baseURL: "https://user:secret@app.example" }]) {
    let failed = false;
    try { createHttpInterpreter(api, options(changes)); } catch (error) { failed = error instanceof HttpPolicyError; }
    assert(failed, "invalid interpreter configuration rejected");
  }
  const forbidden = createHttpInterpreter(api, options({ allowedHeaders: ["cookie"], headers: [["Cookie", "session=value"]], fetch: async () => { calls++; } }));
  equal(failure(await forbidden.run(operation()).promise).kind, "policy", "browser-controlled headers rejected");
  const duplicateKey = createHttpInterpreter(api, options({ allowedHeaders: ["idempotency-key"],
    headers: [["Idempotency-Key", "replacement"]], fetch: async () => { calls++; } }));
  equal(failure(await duplicateKey.run(operation({ retry: "keyed", keys: ["original"] })).promise).kind,
    "policy", "custom headers cannot replace the typed idempotency key");
  equal(calls, 0, "reserved headers fail before transport");
  cases.push("explicit URL, credential, authentication and header policy");

  let cancelled = 0;
  const stream = () => new ReadableStream({ start(controller) { controller.enqueue(bytes("0123456789")); controller.enqueue(bytes("0123456789")); }, cancel() { cancelled++; } });
  const oversized = createHttpInterpreter(api, options({ fetch: async () => new Response(stream()) }));
  equal(failure(await oversized.run(operation()).promise).kind, "limit", "stream byte limit");
  equal(cancelled, 1, "oversized stream cancelled");
  const announced = createHttpInterpreter(api, options({ fetch: async () => new Response(stream(), { headers: { "Content-Length": "99999999999999999999" } }) }));
  equal(failure(await announced.run(operation()).promise).kind, "limit", "content length early bound");
  equal(cancelled, 2, "announced oversized stream cancelled");
  const binary = createHttpInterpreter(api, options({ fetch: async () => new Response(new Uint8Array([0xc0, 0xaf]), { status: 422 }) }));
  const binaryResult = await binary.run(operation()).promise;
  equal(success(binaryResult).status, 422n, "status retained for Lean classification");
  equal(success(binaryResult).body[0], 0xc0, "bytes retained for strict Lean UTF-8 decoding");
  const compressed = createHttpInterpreter(api, options({ fetch: async () => new Response(new Uint8Array([65]),
    { headers: [["Content-Encoding", "gzip"], ["Content-Length", "21"]] }) }));
  assert((await compressed.run(operation({ limit: 2n })).promise)!.ok, "encoded transfer size does not exceed the decoded byte limit");
  cases.push("stream bounds precede decoding and preserve raw status and bytes");

  const clock = createVirtualClock();
  let signal!: AbortSignal;
  const hanging = createHttpInterpreter(api, options({ fetch: (_url, configuration) => {
    signal = configuration.signal;
    return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true }));
  } }));
  const timed = hanging.run(operation(), { clock });
  clock.advance(100);
  equal(failure(await timed.promise).kind, "timeout", "whole-call timeout");
  assert(signal.aborted, "timeout aborts fetch");
  equal(clock.pending, 0, "timeout timer removed");
  let authenticatedFetches = 0;
  const credentialsHang = createHttpInterpreter(api, options({ authentication: () => new Promise(() => {}), fetch: () => { authenticatedFetches++; } }));
  const credentialWait = credentialsHang.run(operation({ permissions: ["edit"] }), { clock });
  clock.advance(100);
  equal(failure(await credentialWait.promise).kind, "timeout", "authentication provider shares deadline");
  equal(authenticatedFetches, 0, "expired credentials cannot start fetch");
  let finishHeaders!: (headers: HeaderPair[]) => void;
  let authenticationCalls = 0;
  const lateHeaders = createHttpInterpreter(api, options({ headers: () => new Promise(resolve => { finishHeaders = resolve; }),
    authentication: () => { authenticationCalls++; return []; }, fetch: () => { authenticatedFetches++; } }));
  const lateCall = lateHeaders.run(operation({ permissions: ["edit"] }), { clock });
  lateCall.cancel();
  equal(failure(await lateCall.promise).kind, "cancelled", "pending header provider cancellation");
  finishHeaders([]);
  await flush();
  equal(authenticationCalls, 0, "late header completion cannot start authentication");
  equal(authenticatedFetches, 0, "late header completion cannot start fetch");
  const abort = new AbortController();
  const cancelledCall = hanging.run(operation(), { signal: abort.signal, clock });
  abort.abort();
  equal(failure(await cancelledCall.promise).kind, "cancelled", "scope signal cancellation");
  assert(signal.aborted, "scope cancellation aborts transport");
  cancelledCall.cancel();
  equal(clock.pending, 0, "cancel clears timeout");
  const before = calls;
  const already = new AbortController(); already.abort();
  equal(failure(await policy.run(operation(), { signal: already.signal, clock }).promise).kind, "cancelled", "pre-cancelled call");
  equal(calls, before, "pre-cancelled call performs no HTTP");
  for (const reason of ["timeout", "cancelled"]) {
    let readerCancels = 0;
    let releases = 0;
    let reads = 0;
    let readerStarted!: () => void;
    const reading = new Promise<void>(resolve => { readerStarted = resolve; });
    let finishRead!: (result: ReadableStreamReadResult<Uint8Array>) => void;
    const reader = { read() { reads++; readerStarted(); return new Promise(resolve => { finishRead = resolve; }); },
      cancel() { readerCancels++; }, releaseLock() { releases++; } };
    const stubborn = createHttpInterpreter(api, options({ fetch: async () => ({ status: 200, type: "basic", headers: new Headers(), body: { getReader: () => reader } }) }));
    const handle = stubborn.run(operation(), { clock });
    await reading;
    equal(reads, 1, "reader acquired before cancellation");
    if (reason === "timeout") clock.advance(100); else handle.cancel();
    equal(failure(await handle.promise).kind, reason, "noncooperative stream cancellation outcome");
    equal(readerCancels, 1, "active reader cancelled exactly once");
    equal(releases, 1, "active reader released exactly once");
    finishRead({ done: false, value: bytes("late") });
    await flush();
    equal(reads, 1, "late bytes do not resume reading");
    equal(clock.pending, 0, "stream cancellation timer cleared");
  }
  cases.push("whole-call timeout and scoped cancellation release resources");

  let retries = 0;
  const configurations: TestRequest[] = [];
  const retrying = createHttpInterpreter(api, options({ fetch: async (_url, configuration) => {
    configurations.push(configuration);
    if (++retries % 2 === 1) throw new Error("connection lost");
    return new Response("{}", { headers: { "Content-Type": "application/json" } });
  } }));
  equal(failure(await retrying.run(operation()).promise).kind, "network", "no implicit mutation retry");
  equal(retries, 1, "default one attempt");
  retries = 0; configurations.length = 0;
  assert((await retrying.run(operation({ retry: "keyed", attempts: 3n, keys: ["order-42"] })).promise)!.ok, "explicit keyed retry succeeds");
  equal(retries, 2, "retry count");
  assert(configurations.every(value => value.headers.get("Idempotency-Key") === "order-42"), "same key across attempts");
  assert(configurations.every(value => value.redirect === "error" && value.credentials === "omit" && value.cache === "no-store"), "fetch policy explicit");
  assert(configurations.every(value => value.referrerPolicy === "strict-origin-when-cross-origin"), "fetch preserves same-origin request origin");
  let statusCalls = 0;
  const statuses = createHttpInterpreter(api, options({ fetch: async () => { statusCalls++; return new Response("failure", { status: 503 }); } }));
  equal(success(await statuses.run(operation({ retry: "keyed", attempts: 3n, keys: ["order-42"] })).promise).status, 503n, "non-success preserved");
  equal(statusCalls, 1, "HTTP statuses are not transport retries");
  let authenticationDetail!: HttpRequestDetail;
  const authenticated = createHttpInterpreter(api, options({ allowedHeaders: ["authorization"], authentication: detail => {
    authenticationDetail = detail;
    return [["Authorization", "Bearer fixture"]];
  }, fetch: async (_url, configuration) => { equal(configuration.headers.get("Authorization"), "Bearer fixture", "configured authentication header"); return new Response("{}"); } }));
  assert((await authenticated.run(operation({ permissions: ["counter.write"] })).promise)!.ok, "authenticated request");
  equal(authenticationDetail.permission, "counter.write", "endpoint permission passed to provider");
  cases.push("mutation retries require explicit stable idempotency and do not retry statuses");

  const owner = { session: 200n, generation: 0n };
  const requests: { resolve(response: Response): void; signal: AbortSignal }[] = [];
  const scoped = createHttpInterpreter(api, options({ fetch: (_url, configuration) => new Promise(resolve => requests.push({ resolve, signal: configuration.signal })) }));
  const messages: unknown[] = [];
  let delivered!: () => void;
  const completion = new Promise<void>(resolve => { delivered = resolve; });
  const task = () => request(operation(), result => { const value = result as Outcome<TestResponse, TestFailure>; return pure(value.ok ? "finished" : value.error.kind); });
  const scheduler = createScheduler({ state: 0, clock, registry: () => scoped,
    prepare(state: number, input: { message?: unknown }) {
      if (input.message === "replace") return plan();
      messages.push(input.message);
      delivered();
      return { state: state + 1, view: null, scopes: [{ owner, parent: null }], plans: [], outputs: [] };
    },
    dom: { prepare: (value: unknown) => value, commit() {}, dispose() {} }, onError: (error: unknown) => { throw error; },
  });
  const plan = () => ({ state: 0, view: null, scopes: [{ owner, parent: null }], plans: [{ owner, directives: [{ kind: "start" as const, key: "request", task: task() }] }], outputs: [] });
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

const clientOperation = (changes: object = {}) => ({ format: 3, method: "GET", target: "/resource", headers: [], body: "",
  permissions: [], timeout: "100", cancellation: "abort", retry: "never", attempts: "1", responseLimit: "1024",
  targetLimit: "8192", requestLimit: "1024", headerLimit: "1024", credentials: "omit", redirect: "error", originPolicy: ["any"], ...changes });
const clientCall = async (provider: ReturnType<typeof createHttpClientProvider>, changes: object = {}, context: EffectContext = {}) => {
  const result = (await provider.run(JSON.stringify(clientOperation(changes)), context).promise)!;
  return { ok: result.ok, value: (JSON.parse(result.ok ? result.value : result.error) as unknown[]) };
};

export async function runHttpClientTests() {
  const cases: string[] = [];
  let calls = 0;
  const configuration = options({ fetch: async () => { calls++; return new Response(null); } });
  const provider = createHttpClientProvider({}, configuration);
  for (const value of [null, [], {}, clientOperation({ format: 1 }), clientOperation({ extra: true }),
    clientOperation({ headers: [["accept"]] }), clientOperation({ headers: [["accept", 3]] }),
    clientOperation({ headers: {} }), clientOperation({ body: "0" }), clientOperation({ body: "FF" }),
    clientOperation({ timeout: "01" }), clientOperation({ attempts: 1 }), clientOperation({ requestLimit: "-1" }),
    clientOperation({ headerLimit: null }), clientOperation({ permissions: ["a", "b"] })]) {
    let rejected = false;
    try { provider.run(JSON.stringify(value)); } catch (error) { rejected = error instanceof TypeError; }
    assert(rejected, "invalid encoded HTTP client operation rejected");
  }
  let legacyRejected = false;
  try { createHttpProvider({}, configuration).run(JSON.stringify(clientOperation())); } catch (error) { legacyRejected = error instanceof TypeError; }
  assert(legacyRejected, "endpoint provider rejects the client wire format");
  equal(calls, 0, "wire validation precedes HTTP");
  cases.push("HTTP client wire format remains distinct from endpoint operations");

  const requests: (TestRequest & { url: string })[] = [];
  const binary = createHttpClientProvider({}, options({ fetch: async (url, init) => {
    requests.push({ url, ...init });
    return new Response(new Uint8Array([0, 255, 128]), { status: 201,
      headers: [["Content-Type", "application/octet-stream"], ["ETag", '"v2"'], ["X-Revision", "2"]] });
  } }));
  const result = await clientCall(binary, { headers: [["Accept", "application/octet-stream"], ["X-Version", "2"]] });
  assert(result.ok, "binary GET succeeds");
  equal(JSON.stringify(result.value), '["response","201",[["content-type","application/octet-stream"],["etag","\\\"v2\\\""],["x-revision","2"]],"00ff80","","","default"]',
    "HTTP response retains status, exposed headers and bytes");
  equal(requests[0].body, undefined, "GET omits the request body");
  equal(requests[0].headers.get("Accept"), "application/octet-stream", "caller Accept retained");
  equal(requests[0].headers.get("X-Version"), "2", "caller headers need no duplicate configuration");
  assert((await clientCall(binary, { method: "POST", body: "00ff80", headers: [["Content-Type", "application/octet-stream"]] })).ok,
    "binary POST succeeds");
  equal(Array.from(requests[1].body!).join(","), "0,255,128", "arbitrary request bytes retained");
  equal(requests[1].headers.get("Content-Type"), "application/octet-stream", "caller media type retained");
  assert((await clientCall(binary, { method: "PUT", body: "68656c6c6f", headers: [["Content-Type", "text/plain; charset=utf-8"]] })).ok,
    "plain-text PUT succeeds");
  assert((await clientCall(binary, { method: "PATCH", body: "ff" })).ok, "media type can be omitted");
  equal(requests[3].headers.has("Content-Type"), false, "client does not impose a media type");
  let headMethod;
  const head = createHttpClientProvider({}, options({ fetch: async (_url, init) => {
    headMethod = init.method;
    equal(init.body, undefined, "HEAD omits the body");
    return new Response(null, { headers: [["Content-Length", "9999999999999999"]] });
  } }));
  const headResult = await clientCall(head, { method: "head" });
  assert(headResult.ok, "HEAD length describes the selected representation without counting as received bytes");
  equal(headMethod, "HEAD", "Fetch standard methods are normalized");
  equal(headResult.value[3], "", "HEAD response body is empty");
  let extensionMethod;
  const extension = createHttpClientProvider({}, options({ fetch: async (_url, init) => {
    extensionMethod = init.method;
    equal(init.referrerPolicy, "strict-origin-when-cross-origin", "same-origin methods retain their Origin header");
    equal(init.mode, "same-origin", "same-origin HTTP policy retained");
    return new Response(null);
  } }));
  assert((await clientCall(extension, { method: "MiXeD", originPolicy: ["same-origin"] })).ok, "HTTP extension method succeeds");
  equal(extensionMethod, "MiXeD", "extension method case is preserved");
  cases.push("general HTTP methods preserve caller headers and binary request and response bodies");

  const before = calls;
  for (const changes of [{ method: "GET", body: "01" }, { method: "HEAD", body: "01" }, { method: "TRACE" },
    { method: "connect" }, { method: "TRACK" }, { method: "GET\r\nPOST" }, { requestLimit: "0" },
    { headerLimit: "0" }, { method: "POST", body: "0102", requestLimit: "1" },
    { headers: [["Cookie", "a=b"]] }, { headers: [["Content-Length", "1"]] }, { headers: [["Sec-Fetch-Site", "same-origin"]] },
    { headers: [["Proxy-Authorization", "fixture"]] }, { headers: [["User-Agent", "fixture"]] },
    { headers: [["X-HTTP-Method-Override", "GET, TRACE"]] }, { headers: [["Bad Name", "value"]] },
    { headers: [["X-Test", "one\r\nX-Other: two"]] }, { headers: [["X-Test", "🦀"]] },
    { headers: [["Idempotency-Key", "one"], ["idempotency-key", "two"]] }]) {
    const rejected = await clientCall(provider, changes);
    assert(!rejected.ok && rejected.value[0] === "policy", "invalid request rejected before Fetch");
  }
  equal(calls, before, "invalid client requests perform no HTTP");
  assert((await clientCall(provider, { headers: [["X-U", "é"]], headerLimit: "9" })).ok, "header size uses UTF-8 bytes including field separators");
  equal((await clientCall(provider, { headers: [["X-U", "é"]], headerLimit: "8" })).value[0], "policy", "request header byte limit");
  const injected = createHttpClientProvider({}, options({ allowedHeaders: ["authorization"], headers: [["Authorization", "Bearer fixture"]],
    fetch: async () => new Response(null) }));
  equal((await clientCall(injected, { headerLimit: "1" })).value[0], "policy", "injected headers count toward the request bound");
  equal((await clientCall(injected, { headers: [["Authorization", "caller"]] })).value[0], "policy", "injected headers cannot replace caller headers");
  const disallowed = createHttpClientProvider({}, options({ headers: [["Authorization", "Bearer fixture"]], fetch: async () => new Response(null) }));
  equal((await clientCall(disallowed)).value[0], "policy", "injected headers require explicit permission");
  let cancelled = 0;
  const stream = () => new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array([1, 2])); }, cancel() { cancelled++; } });
  const largeHeaders = createHttpClientProvider({}, options({ fetch: async () => new Response(stream(), { headers: [["X-Large", "0123456789"]] }) }));
  equal((await clientCall(largeHeaders, { headerLimit: "8" })).value[0], "policy", "response header byte limit");
  equal(cancelled, 1, "response exceeding header bound releases the body");
  const largeBody = createHttpClientProvider({}, options({ fetch: async () => new Response(stream()) }));
  equal(JSON.stringify((await clientCall(largeBody, { responseLimit: "1" })).value), '["responseLimit","1"]', "response body byte limit");
  equal(cancelled, 2, "response exceeding body bound releases the body");
  const compressed = createHttpClientProvider({}, options({ fetch: async () => new Response(new Uint8Array([65]),
    { headers: [["Content-Encoding", "gzip"], ["Content-Length", "21"]] }) }));
  const decoded = await clientCall(compressed, { responseLimit: "2" });
  assert(decoded.ok, "HTTP client limit counts decoded bytes instead of compressed transfer bytes");
  equal(decoded.value[3], "41", "decoded compressed response bytes retained");
  const filtered = createHttpClientProvider({}, options({ fetch: async () => ({ type: "cors", status: 200,
    headers: new Headers([["Content-Length", "21"]]), body: new Response(new Uint8Array([65])).body }) }));
  assert((await clientCall(filtered, { responseLimit: "2" })).ok, "CORS can hide Content-Encoding while exposing transfer size");
  cases.push("request and response bounds include caller and configured headers and release oversized streams");

  const urls: string[] = [];
  const crossOrigin = createHttpClientProvider({}, options({ allowedOrigins: ["https://app.example", "https://api.example"],
    fetch: async (url, init) => {
      urls.push(url);
      assert(init.redirect === "error" && init.credentials === "omit" && init.mode === "cors", "browser origin and credential settings retained");
      return new Response(null);
    } }));
  assert((await clientCall(crossOrigin, { target: "https://api.example/items?limit=2" })).ok, "explicitly allowed HTTP origin");
  assert((await clientCall(crossOrigin, { target: "/items?limit=2" })).ok, "origin-relative request");
  assert((await clientCall(crossOrigin, { target: "/items?" })).ok, "empty query remains a valid origin-relative target");
  equal(urls.join(","), "https://api.example/items?limit=2,https://app.example/items?limit=2,https://app.example/items?", "destinations resolved from client configuration");
  for (const target of ["https://other.example/items", "https://user:secret@api.example/items", "ftp://api.example/items",
    "//api.example/items", "https://api.example/items#fragment", "/a/../items", "https://api.example\\@other.example/items",
    "/items\n", "https://api.example:8443/items", "items", "https://"]) {
    equal((await clientCall(crossOrigin, { target })).value[0], "policy", "unpermitted destination rejected");
  }
  const unicodeTarget = "https://api.example/é";
  equal((await clientCall(crossOrigin, { target: unicodeTarget, targetLimit: String(bytes(unicodeTarget).length) })).value[0],
    "policy", "absolute target bound includes URL percent encoding");
  equal(urls.length, 3, "rejected destinations never reach Fetch");
  cases.push("absolute and relative HTTP targets obey the configured allowed origins");

  const clock = createVirtualClock();
  let signal!: AbortSignal;
  const hanging = createHttpClientProvider({}, options({ fetch: (_url, init) => {
    signal = init.signal;
    return new Promise(() => {});
  } }));
  const timed = hanging.run(JSON.stringify(clientOperation()), { clock });
  clock.advance(100);
  equal(failure(await timed.promise), '["timeout"]', "generic client shares the whole-call timeout");
  assert(signal.aborted, "client timeout aborts Fetch");
  const cancel = new AbortController();
  const pending = hanging.run(JSON.stringify(clientOperation()), { clock, signal: cancel.signal });
  cancel.abort();
  equal(failure(await pending.promise), '["cancelled"]', "generic client shares scoped cancellation");
  assert(signal.aborted, "client cancellation aborts Fetch");
  equal(clock.pending, 0, "client completion clears timers");
  let authenticationDetail!: HttpRequestDetail;
  const authenticated = createHttpClientProvider({}, options({ allowedHeaders: ["authorization"], authentication: detail => {
    authenticationDetail = detail;
    return [["Authorization", "Bearer fixture"]];
  }, fetch: async (_url, init) => { equal(init.headers.get("Authorization"), "Bearer fixture", "generic client authentication headers"); return new Response(null); } }));
  assert((await clientCall(authenticated, { permissions: ["items.read"] }, { owner: { session: 1n } } as EffectContext)).ok, "generic client authentication");
  equal(authenticationDetail.permission, "items.read", "generic client passes permission to authentication provider");
  equal(authenticationDetail.owner!.session, 1n, "generic client passes owner to authentication provider");
  cases.push("generic HTTP client shares cancellation, timeout and authentication handling");

  for (const method of ["GET", "HEAD", "OPTIONS"]) {
    let attempts = 0;
    const retrying = createHttpClientProvider({}, options({ fetch: async () => {
      if (++attempts === 1) throw new Error("connection lost");
      return new Response(null);
    } }));
    assert((await clientCall(retrying, { method, retry: "read", attempts: "2" })).ok, "safe request can explicitly retry");
    equal(attempts, 2, "safe request retry count");
  }
  const keys: (string | null)[] = [];
  const keyed = createHttpClientProvider({}, options({ fetch: async (_url, init) => {
    keys.push(init.headers.get("Idempotency-Key"));
    if (keys.length === 1) throw new Error("connection lost");
    return new Response(null);
  } }));
  assert((await clientCall(keyed, { method: "POST", retry: "keyed", attempts: "2", headers: [["Idempotency-Key", "item-42"]] })).ok,
    "idempotency key from the typed request enables explicit mutation retry");
  equal(keys.join(","), "item-42,item-42", "key retained across mutation attempts");
  assert((await clientCall(provider, { method: "POST", headers: [["Idempotency-Key", "item-42"]] })).ok,
    "caller may supply an idempotency key without requesting retries");
  for (const changes of [{ retry: "keyed", attempts: "2" }, { method: "POST", retry: "keyed", attempts: "2" },
    { method: "POST", retry: "read", attempts: "2" }, { retry: "never", attempts: "2" },
    { method: "POST", retry: "keyed", attempts: "2", headers: [["Idempotency-Key", "bad key"]] }]) {
    equal((await clientCall(provider, changes)).value[0], "policy", "invalid generic retry policy rejected");
  }
  cases.push("safe and keyed retries reuse the HTTP interpreter without retrying mutations implicitly");
  return cases;
}
