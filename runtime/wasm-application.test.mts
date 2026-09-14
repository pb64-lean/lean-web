import assert from "node:assert/strict";
import {
  decodeWasmApplicationView,
  decodeWasmClientCommand,
  decodeWasmRuntimeInfo,
  isWasmRouteAccepted,
} from "./wasm-application.mjs";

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
