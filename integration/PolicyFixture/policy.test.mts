import type { Job } from "./provider.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import * as api from "./program.mjs";
import { createBridge } from "../../runtime/bridge.mjs";
import { createScheduler } from "../../runtime/scheduler.mjs";
import { createVirtualClock, createScriptedInterpreter, type Outcome } from "../../runtime/effects.mjs";

const settle = async () => { for (let index = 0; index < 16; index++) await Promise.resolve(); };

function mount({ limit = 1n, pending = 2n, pause = false, cancelInFlight = false } = {}) {
  const owner = { session: "compiled-policy", generation: 0n };
  const clock = createVirtualClock();
  const scripted = createScriptedInterpreter<Job, Outcome<bigint, string>>(clock);
  const bridge = createBridge(api);
  const failures: unknown[] = [];
  const initial = api.appInit(limit, pending, pause ? 1 : 0, cancelInFlight ? 1 : 0);
  const frame = (state: unknown, plan: unknown) => ({ state, view: api.stateResults(state), scopes: [{ owner, parent: null }],
    plans: [bridge.plan(plan, owner)], outputs: [] });
  const scheduler = createScheduler({ state: initial, clock, taskAdapter: bridge.taskAdapter,
    effects: { "Web.Integration.PolicyFixture.provider": { scripted } },
    prepare(state, input) {
      const step = api.appUpdate(state, input.message);
      return frame(api.stepState(step), api.stepPlan(step));
    },
    dom: { prepare: (view: unknown) => view, commit() {} },
    onError: (error: unknown) => failures.push(error),
    onCleanupError: (errors: unknown[]) => failures.push(...errors),
  });
  scheduler.start(frame(initial, api.appActivate(initial)));
  return {
    scheduler, clock, scripted, failures,
    send: (message: unknown) => scheduler.enqueue({ target: owner, message }),
    script(value: bigint, extra: Partial<Parameters<typeof scripted.script>[0]> = {}) { scripted.script({ match: operation => operation.value === value, ...extra }); },
    results: () => api.stateResults(scheduler.state),
    errors: () => api.stateErrors(scheduler.state),
    active: () => api.queueActive(scheduler.state),
    pending: () => api.queuePending(scheduler.state),
    calls: () => scripted.calls.map(call => ({ value: call.operation.value,
      attempt: call.operation.attempt, key: call.operation.key, cancelled: call.cancelled })),
  };
}

test("compiled sequential policy starts after accepted completion and rejects overflow", async () => {
  const app = mount({ pending: 1n });
  app.script(10n);
  app.script(20n);
  app.send(api.submitQueue(10n));
  app.send(api.submitQueue(20n));
  app.send(api.submitQueue(30n));
  assert.deepEqual(app.calls().map(call => call.value), [10n]);
  assert.deepEqual(app.active(), [0n]);
  assert.deepEqual(app.pending(), [1n]);
  assert.deepEqual(app.errors(), ["capacity"]);
  app.scripted.deliver(0n, { ok: true, value: 11n });
  await settle();
  assert.deepEqual(app.results(), ["queue:0:11"]);
  assert.deepEqual(app.calls().map(call => call.value), [10n, 20n]);
  app.scripted.deliver(1n, { ok: true, value: 21n });
  await settle();
  assert.deepEqual(app.results(), ["queue:0:11", "queue:1:21"]);
  assert.deepEqual(app.active(), []);
  assert.deepEqual(app.failures, []);
  app.scheduler.dispose();
});

test("compiled bounded policy preserves pending order across reverse completions", async () => {
  const app = mount({ limit: 2n, pending: 2n });
  for (const value of [10n, 20n, 30n, 40n]) { app.script(value); app.send(api.submitQueue(value)); }
  assert.deepEqual(app.active(), [0n, 1n]);
  assert.equal(app.calls().length, 2);
  app.scripted.deliver(1n, { ok: true, value: 22n });
  await settle();
  assert.deepEqual(app.active(), [0n, 2n]);
  assert.deepEqual(app.calls().map(call => call.value), [10n, 20n, 30n]);
  app.scripted.deliver(0n, { ok: true, value: 11n });
  await settle();
  assert.deepEqual(app.active(), [2n, 3n]);
  assert.deepEqual(app.calls().map(call => call.value), [10n, 20n, 30n, 40n]);
  assert.deepEqual(app.pending(), []);
  assert.deepEqual(app.failures, []);
  app.scheduler.dispose();
});

test("compiled queue cancellation removes pending writes and follows explicit pause policy", async () => {
  const app = mount({ pause: true });
  app.script(10n, { afterCancellation: true });
  app.script(30n);
  app.send(api.submitQueue(10n));
  app.send(api.submitQueue(20n));
  app.send(api.submitQueue(30n));
  app.send(api.cancelQueue(1n));
  app.send(api.cancelQueue(0n));
  assert.equal(Boolean(api.queuePaused(app.scheduler.state)), true);
  assert.deepEqual(app.pending(), [2n]);
  assert.deepEqual(app.calls().map(call => call.value), [10n]);
  assert.equal(app.calls()[0].cancelled, true);
  app.scripted.deliver(0n, { ok: true, value: 999n });
  await settle();
  assert.deepEqual(app.results(), ["queue-cancelled:0"]);
  app.send(api.resumeQueue());
  assert.deepEqual(app.calls().map(call => call.value), [10n, 30n]);
  app.scripted.deliver(1n, { ok: true, value: 33n });
  await settle();
  assert.deepEqual(app.results(), ["queue-cancelled:0", "queue:2:33"]);
  assert.deepEqual(app.failures, []);
  app.scheduler.dispose();
});

test("compiled debounce replaces timers and keeps in-flight work only when selected", async () => {
  const app = mount();
  app.script(20n);
  app.script(30n);
  app.send(api.submitDebounce(10n));
  app.clock.advance(10);
  app.send(api.submitDebounce(20n));
  assert.equal(app.clock.pending, 1);
  app.clock.advance(24);
  await settle();
  assert.equal(app.calls().length, 0);
  app.clock.advance(1);
  await settle();
  assert.deepEqual(app.calls().map(call => call.value), [20n]);
  app.send(api.submitDebounce(30n));
  app.clock.advance(25);
  await settle();
  assert.deepEqual(app.calls().map(call => call.value), [20n, 30n]);
  assert.equal(app.calls()[0].cancelled, false);
  app.scripted.deliver(0n, { ok: true, value: 22n });
  app.scripted.deliver(1n, { ok: true, value: 33n });
  await settle();
  assert.deepEqual(app.results(), ["debounce:1:22", "debounce:2:33"]);
  assert.deepEqual(app.failures, []);
  app.scheduler.dispose();
});

test("compiled debounce can cancel work and pending timers without accepting late results", async () => {
  const app = mount({ cancelInFlight: true });
  app.script(10n, { afterCancellation: true });
  app.send(api.submitDebounce(10n));
  app.clock.advance(25);
  await settle();
  app.send(api.submitDebounce(20n));
  assert.equal(app.calls()[0].cancelled, true);
  app.scripted.deliver(0n, { ok: true, value: 999n });
  await settle();
  assert.deepEqual(app.results(), ["debounce-cancelled:0"]);
  app.send(api.cancelDebounce());
  assert.equal(app.clock.pending, 0);
  app.clock.advance(100);
  await settle();
  assert.equal(app.calls().length, 1);
  assert.deepEqual(app.failures, []);
  app.scheduler.dispose();
});

test("compiled retry preserves idempotency keys and injected backoff across attempts", async () => {
  const app = mount();
  app.script(7n);
  app.script(7n);
  app.script(7n);
  app.send(api.submitRetry(7n, 3n, "write-7"));
  app.scripted.deliver(0n, { ok: false, error: "temporary" });
  await settle();
  app.clock.advance(9);
  await settle();
  assert.equal(app.calls().length, 1);
  app.clock.advance(1);
  await settle();
  app.scripted.deliver(1n, { ok: false, error: "temporary" });
  await settle();
  app.clock.advance(19);
  await settle();
  assert.equal(app.calls().length, 2);
  app.clock.advance(1);
  await settle();
  app.scripted.deliver(2n, { ok: true, value: 77n });
  await settle();
  assert.deepEqual(app.results(), ["retry:77"]);
  assert.deepEqual(app.calls().map(({ attempt, key }) => ({ attempt, key })),
    [{ attempt: 1n, key: "write-7" }, { attempt: 2n, key: "write-7" }, { attempt: 3n, key: "write-7" }]);
  assert.equal(app.clock.now(), 30);
  assert.deepEqual(app.failures, []);
  app.scheduler.dispose();
});

test("compiled retry cancellation during backoff prevents subsequent writes", async () => {
  const app = mount();
  app.script(8n);
  app.send(api.submitRetry(8n, 3n, "write-8"));
  app.scripted.deliver(0n, { ok: false, error: "temporary" });
  await settle();
  assert.equal(app.clock.pending, 1);
  app.send(api.cancelRetry());
  assert.equal(app.clock.pending, 0);
  app.clock.advance(100);
  await settle();
  assert.equal(app.calls().length, 1);
  assert.deepEqual(app.results(), ["retry-cancelled"]);
  assert.deepEqual(app.failures, []);
  app.scheduler.dispose();
});

test("compiled retry rejects unsafe configuration and does not retry unselected errors", async () => {
  const app = mount();
  app.send(api.submitRetry(1n, 0n, "key"));
  app.send(api.submitRetry(2n, 3n, ""));
  assert.equal(app.calls().length, 0);
  assert.deepEqual(app.results(), ["invalid-attempts", "invalid-idempotency-key"]);
  app.script(3n);
  app.send(api.submitRetry(3n, 4n, "key"));
  app.scripted.deliver(0n, { ok: false, error: "denied" });
  await settle();
  assert.deepEqual(app.results(), ["invalid-attempts", "invalid-idempotency-key", "rejected:1:denied"]);
  assert.equal(app.clock.pending, 0);
  assert.deepEqual(app.failures, []);
  app.scheduler.dispose();
});
