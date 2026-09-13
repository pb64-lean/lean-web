import type { PreparedFrame } from "../../runtime/scheduler.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import type { InterpreterConfiguration } from "./interpreter.mjs";
import * as api from "./program.mjs";
import * as bundled from "./bundle.mjs";
import { createBridge } from "../../runtime/bridge.mjs";
import { createEffectRegistry } from "../../runtime/capability.mjs";
import { createScheduler } from "../../runtime/scheduler.mjs";
import { mountComponent } from "../../runtime/mount.mjs";

const name = "Web.Integration.CapabilityFixture.provider";
const bridge = createBridge(api);
const options = (configuration: InterpreterConfiguration) => ({ effects: { [name]: configuration } });
function run(task: unknown, configuration: InterpreterConfiguration = { offset: 1n }, module = api) {
  const bridge = createBridge(module);
  const registry = createEffectRegistry(module, options(configuration));
  for (let remaining = 10; remaining > 0; remaining--) {
    const step = bridge.taskAdapter.inspect(task);
    if (step.kind === "pure") return step.value;
    assert.equal(typeof registry, "function");
    if (typeof registry !== "function") throw new Error("Expected a linked provider");
    const handler = registry(step.operation);
    assert.ok(handler && typeof handler !== "function" && handler.run);
    task = step.resume(handler.run(step.operation, {}));
  }
  throw new Error("Task exceeded its test budget");
}

test("the linked provider executes with checked Lean outcomes", () => {
  const expected = JSON.parse(readFileSync(new URL("./native.json", import.meta.url), "utf8"));
  assert.deepEqual([3n, 8n, 9007199254740993123456789n].map(value => String(run(api.task(value)))), expected);
  assert.deepEqual(api.nativeValues().map(String), expected);
  assert.equal(run(api.task(3n), { offset: 7n }), 10n);
  assert.equal(api.__leanWebEffects.length, 1);
  assert.ok(api.__leanWebEffects[0].entries.includes("appUpdate"));
  assert.throws(() => run(api.invalid()), /invalid operation input/);
  const rejected = bridge.taskAdapter.inspect(api.rejected());
  assert.equal(rejected.kind, "request");
  if (rejected.kind !== "request") throw new Error("Expected a rejected request");
  const registry = createEffectRegistry(api, options({ offset: 1n }));
  if (typeof registry !== "function") throw new Error("Expected a linked provider");
  const handler = registry(rejected.operation);
  assert.ok(handler && typeof handler !== "function" && handler.run);
  assert.deepEqual(handler.run(rejected.operation, {}),
    { ok: false, error: "denied" });
});

test("browser bundling includes the provider and its transitive imports", () => {
  assert.equal(run(bundled.task(3n), { offset: 7n }, bundled), 10n);
});

test("provider output decoding rejects invalid types and malformed Unicode", () => {
  assert.throws(() => run(api.task(3n), { offset: 1n, outcome: { ok: true, value: "no number" } }), /expected a natural number/);
  assert.throws(() => run(api.task(3n), { offset: 1n, outcome: { ok: true, value: 7n } }), /string outcome/);
  assert.throws(() => run(api.task(3n), { offset: 1n, outcome: { ok: false, error: "\ud800" } }), /unpaired UTF-16 high surrogate/);
});

test("missing provider configuration fails before touching the mount host", () => {
  const host = new Proxy({}, { get() { throw new Error("Host was touched"); } });
  assert.throws(() => mountComponent(host as HTMLElement, api, 3n), /requires a bigint offset/);
  assert.throws(() => createEffectRegistry(api, { registry: () => ({ run() {} }) }), /declared provider configuration/);
  assert.throws(() => createEffectRegistry(api, { effectEntries: [] }), /omitted every required provider/);
});

test("manual schedulers use the linked provider and validate preparation before DOM commit", () => {
  const calls: string[] = [];
  let committed = 0;
  const owner = { session: "capability", generation: 0n };
  const frame = (task: unknown): PreparedFrame => ({ state: 0, view: {}, scopes: [{ owner, parent: null }],
    plans: [{ owner, directives: [{ kind: "start", key: "job", task }] }] });
  const make = () => createScheduler({ ...options({ offset: 1n, calls }), taskAdapter: bridge.taskAdapter,
    prepare: (_state: unknown, input) => ({ state: input.message, view: {}, scopes: [{ owner, parent: null }], plans: [] }),
    dom: { prepare: (value: unknown) => value, commit: () => { committed++; } }, onError() {} });
  const scheduler = make();
  scheduler.start(frame(api.task(5n)));
  assert.equal(scheduler.state, 6n);
  assert.deepEqual(calls, ["add:5"]);
  scheduler.dispose();
  committed = 0;
  const invalid = make();
  invalid.start(frame(api.invalid()));
  assert.equal(invalid.status, "failed");
  assert.equal(committed, 0);
});
