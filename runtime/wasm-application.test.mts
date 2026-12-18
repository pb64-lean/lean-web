import assert from "node:assert/strict";
import { decodeRouteSchema } from "./route-schema.mjs";
import {
  decodeWasmApplicationView,
  decodeWasmClientCommand,
  decodeWasmRuntimeInfo,
  isWasmRouteAccepted,
  startWasmBrowserApplication,
  prepareWasmHydration,
  combineWasmRendererOptions,
} from "./wasm-application.mjs";

const resolveResourceUrl = (value: string) => value;
assert.equal(combineWasmRendererOptions([{resolveResourceUrl}]).resolveResourceUrl, resolveResourceUrl);
assert.throws(() => combineWasmRendererOptions([
  {resolveResourceUrl}, {resolveResourceUrl: () => undefined},
]), /conflicting renderer option/);

const immediate = () => ({ ok: true, value: "ready" });
const rendererOptions = combineWasmRendererOptions([
  { immediateRegistry: { first: immediate }, rawHtml: { sanitizers: { text: (value: string) => value } } },
  { immediateRegistry: new Map([["second", immediate]]), movement: "preserve" },
]);
assert.equal((rendererOptions.immediateRegistry as Map<string, unknown>).size, 2);
assert.equal(rendererOptions.movement, "preserve");
assert.throws(() => combineWasmRendererOptions([
  { immediateRegistry: { first: immediate } }, { immediateRegistry: { first: immediate } },
]), /duplicate renderer registration/);
assert.throws(() => combineWasmRendererOptions([
  { movement: "preserve" }, { movement: "fallback" },
]), /conflicting renderer option/);

const routes = {
  kind: "patterns",
  patterns: [
    { segments: [], allowRemainder: false },
    { segments: [{ kind: "literal", value: "projects" }, { kind: "parameter" }], allowRemainder: false },
    { segments: [{ kind: "literal", value: "assets" }], allowRemainder: true },
  ],
} as const;

const wireView = {
  html: { kind: "text", value: "Ready" },
  bindingGeneration: "1",
  maxRetainedViews: "1025",
  host: "#app",
  title: "Application",
  dialogs: [],
  routeFocus: "h1",
  routes,
  keyboardRules: [],
  preferenceKeys: [],
  modalBackground: "",
  modalBodyClass: "",
};
const view = decodeWasmApplicationView(wireView);
assert.equal(isWasmRouteAccepted(view.routes, "/"), true);
assert.equal(isWasmRouteAccepted(view.routes, "/projects/42?tab=board"), true);
assert.equal(isWasmRouteAccepted(view.routes, "/projects/"), false);
assert.equal(isWasmRouteAccepted(view.routes, "/assets/icons/save.svg"), true);
assert.equal(isWasmRouteAccepted(view.routes, "/settings"), false);
assert.equal(isWasmRouteAccepted({ kind: "patterns", patterns: [{
  segments: [{ kind: "literal", value: "café?#" }], allowRemainder: false,
}] }, "/caf%C3%A9%3F%23"), true);
assert.equal(isWasmRouteAccepted(view.routes, "/projects/%GG"), false);
assert.equal(isWasmRouteAccepted(view.routes, "/projects/a%2Fb"), false);
const schema = decodeRouteSchema({
  cases: [{
    pieces: [{ kind: "literal", value: "projects" }, { kind: "capture", domain: "nat" }],
    query: [
      { name: "tab", domain: "text", multiplicity: "optional" },
      { name: "tag", domain: "text", multiplicity: "many" },
    ],
    allowExtraQuery: false, priority: "0",
  }],
  limits: { bytes: "8192", segments: "128", queryPairs: "100" },
});
const schemaPolicy = decodeWasmApplicationView({ ...wireView, routes: { kind: "schema", schema } }).routes;
for (const [target, accepted] of [
  ["/projects/42?tab=build+log&tag=a%2Bb&tag=%F0%9F%A6%80", true],
  ["/projects/42", true], ["/projects/042", false], ["/projects/%34%32?tag=🦀", true],
  ["/unknown", false], ["/projects/42?tab=x&%74ab=y", false], ["/projects/42?other=x", false],
  ["/projects/42?tab=%FF", false], ["/projects/1/../42?tag=x", true],
  ["/projects/42/", false], ["/projects/42?tag=one&tag=two", true],
  ["/projects/9007199254740993123456789", true], ["/projects/a%2Fb", false],
  ["/projects/42?tag=x#fragment", false],
] as const) assert.equal(isWasmRouteAccepted(schemaPolicy, target), accepted, target);
assert.equal(isWasmRouteAccepted({ kind: "schema", schema: { ...schema,
  limits: { ...schema.limits, bytes: "20" },
} }, "/projects/42?tag=🦀🦀"), false);
assert.equal(isWasmRouteAccepted({ kind: "schema", schema: { ...schema,
  limits: { ...schema.limits, queryPairs: "1" },
} }, "/projects/42?tag=one&tag=two"), false);
assert.throws(() => decodeRouteSchema({ ...schema, limits: { ...schema.limits, bytes: "-1" } }));
assert.equal(view.bindingGeneration, "1");
assert.equal(view.maxRetainedViews, 1025);
assert.throws(() => decodeWasmApplicationView({
  ...wireView,
  routes: { kind: "patterns", patterns: [{ segments: [{ kind: "literal", value: "bad/path" }], allowRemainder: false }] },
}));
assert.throws(() => decodeWasmApplicationView({
  ...wireView, bindingGeneration: "-1",
}));
assert.throws(() => decodeWasmApplicationView({
  ...wireView, maxRetainedViews: "0",
}));

assert.deepEqual(decodeWasmClientCommand({ kind: "focus", selector: "#query" }),
  { kind: "focus", selector: "#query" });
assert.deepEqual(decodeWasmClientCommand({ kind: "store", key: "theme", value: "dark" }),
  { kind: "store", key: "theme", value: "dark" });
assert.throws(() => decodeWasmClientCommand({ kind: "navigate", first: "/old", second: "" }));
assert.throws(() => decodeWasmClientCommand({ kind: "focus", selector: "#query", extra: true }));

const runtime = decodeWasmRuntimeInfo({
  leanVersion: "4.31.0",
  target: "wasm32-unknown-emscripten",
  wordBits: 32,
  memoryBytes: 16 * 1024 * 1024,
  threads: false,
  moduleCount: 1,
  revision: "abc123",
  execution: "worker",
});
assert.equal(runtime?.execution, "worker");
assert.throws(() => decodeWasmRuntimeInfo({
  leanVersion: "4.31.0", target: "wasm32", wordBits: 32,
  memoryBytes: Number.MAX_SAFE_INTEGER + 1, threads: false, moduleCount: 1,
  revision: "abc123", execution: "main",
}));

const host = { nodeType: 1, addEventListener() {}, removeEventListener() {} } as unknown as Element;
const document = {
  defaultView: undefined,
  querySelector: (selector: string) => selector === "#app" ? host : null,
  removeEventListener() {},
} as unknown as Document;
Object.assign(host, { ownerDocument: document });
Object.assign(host, { getRootNode: () => document, hasAttribute: () => false });
Object.assign(document, { querySelectorAll: () => [] });
const window = {
  document,
  Date,
  URL,
  location: { pathname: "/", search: "" },
  queueMicrotask,
  addEventListener() {},
  removeEventListener() {},
} as unknown as Window & Pick<typeof globalThis, "Date" | "URL">;
let closed = 0;
await assert.rejects(startWasmBrowserApplication({
  createClient() { throw new Error("client creation failed"); },
  close() { closed++; },
}, {window}), /client creation failed/);
assert.equal(closed, 1);
const retry = await startWasmBrowserApplication({
  createClient() {
    const frame = {revision: "1", view, outputs: []};
    return {initialize: async () => frame, dispatch: async () => frame, dispose: async () => {}};
  },
  close() { closed++; },
}, {window, documentOwner: false});
assert.equal(retry.status, "running");
await retry.dispose();
assert.equal(closed, 2);

const identity = {root: "hydrate", build: "test", abi: "1", protocol: "1", schema: "1", template: "test", view: "4"};
const envelope = {
  textContent: JSON.stringify({identity, paths: [], bindings: {kind: "text", value: "ready"}}),
  getAttribute: (name: string) => name === "type" ? "application/json" : identity.root,
};
const listeners = new Set<EventListener>();
const hydrationHost = {
  id: identity.root,
  getRootNode: () => ({querySelectorAll: (selector: string) => selector === "[id]" ? [hydrationHost] : [envelope]}),
  getAttribute: (name: string) => identity[name.slice("data-web-".length) as keyof typeof identity],
  addEventListener(_type: string, listener: EventListener) { listeners.add(listener); },
  removeEventListener(_type: string, listener: EventListener) { listeners.delete(listener); },
} as unknown as Element;
assert.throws(() => prepareWasmHydration(hydrationHost, undefined, 0), /startup binding limit/);
assert.equal(listeners.size, 0);

let rejectDisposal!: (reason: unknown) => void;
const pendingDisposal = new Promise<void>((_resolve, reject) => { rejectDisposal = reject; });
let closeStarted = false;
const startupCleanupErrors: unknown[] = [];
await assert.rejects(startWasmBrowserApplication({
  runtimeInfo: {
    leanVersion: "4.test", target: "wasm32-emscripten", wordBits: 32,
    memoryBytes: 65536, threads: false, moduleCount: 1, revision: "test", execution: "worker",
  },
  createClient() {
    return {
      initialize: () => Promise.reject(new Error("initialization failed")),
      dispatch: () => Promise.reject(new Error("unavailable")),
      dispose: () => pendingDisposal,
    };
  },
  async close() {
    closeStarted = true;
    rejectDisposal(new Error("worker terminated"));
    throw new Error("worker close failed");
  },
}, { window, onError: error => startupCleanupErrors.push(error) }), /initialization failed/);
assert.equal(closeStarted, true);
assert.equal(startupCleanupErrors.length, 1);
assert.match(String(startupCleanupErrors[0]), /worker close failed/);

const startupAbort = new AbortController();
let beginInitialization!: () => void;
const initializing = new Promise<void>(resolve => { beginInitialization = resolve; });
let failInitialization!: (error: Error) => void;
const initialization = new Promise<never>((_resolve, reject) => { failInitialization = reject; });
let closedOnAbort = 0;
const cancelledStartup = startWasmBrowserApplication({
  runtimeInfo: {
    leanVersion: "4.test", target: "wasm32-emscripten", wordBits: 32,
    memoryBytes: 65536, threads: false, moduleCount: 1, revision: "test", execution: "worker",
  },
  createClient() {
    return {
      initialize() { beginInitialization(); return initialization; },
      dispatch: () => Promise.reject(new Error("unavailable")),
      dispose: async () => {},
    };
  },
  async close() { closedOnAbort++; failInitialization(new Error("worker stopped during initialization")); },
}, {window, signal: startupAbort.signal, onError: error => { throw error; }});
await initializing;
startupAbort.abort();
await assert.rejects(cancelledStartup, /worker stopped during initialization/);
assert.equal(closedOnAbort, 1);
