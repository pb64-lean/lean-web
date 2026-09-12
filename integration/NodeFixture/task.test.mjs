import assert from "node:assert/strict";
import test from "node:test";
import * as api from "./program.mjs";
import { createRequestScope } from "../../runtime/server-scope.mjs";
import { createServerTaskRunner } from "../../runtime/server-task.mjs";

test("compiled server tasks execute sequentially and release each operation before continuing", async () => {
  const events = [];
  let active = 0;
  const runner = createServerTaskRunner(api, {
    run(operation) {
      assert.equal(active++, 0);
      assert.equal(api.operationValue(operation), 1n);
      events.push("start");
      return { promise: Promise.resolve({ ok: true, value: 2n }), cancel() { active--; events.push("release"); } };
    },
  });
  const scope = createRequestScope();
  const value = await runner.run(api.repeatedTask(1000n), scope);
  assert.equal(api.serverResponseStatus(api.serverResultValues(value)[0]), 200n);
  assert.deepEqual(events, Array.from({ length: 1000 }, () => ["start", "release"]).flat());
  assert.deepEqual(scope.inspect(), { reason: null, resources: 0, pendingCleanup: 0 });
  await scope.close("completed");
});

test("an operation limit stops the compiled continuation before another effect starts", async () => {
  let started = 0, released = 0;
  const runner = createServerTaskRunner(api, { run() {
    started++;
    return { promise: Promise.resolve({ ok: true, value: 0n }), cancel() { released++; } };
  } }, { maxOperations: 2 });
  const scope = createRequestScope();
  await assert.rejects(runner.run(api.repeatedTask(3n), scope), /WEB_SERVER_TASK_LIMIT/);
  assert.equal(started, 2); assert.equal(released, 2);
  assert.equal(scope.inspect().resources, 0);
  await scope.close("failed");
});

test("closing the request rejects a pending task and ignores its late outcome", async () => {
  let complete, started = 0, released = 0;
  const runner = createServerTaskRunner(api, { run() {
    started++;
    return { promise: new Promise(resolve => { complete = resolve; }), cancel() { released++; } };
  } });
  const scope = createRequestScope();
  const check = assert.rejects(runner.run(api.repeatedTask(2n), scope), error => error.reason === "cancelled");
  await scope.close("cancelled");
  complete({ ok: true, value: 0n });
  await check;
  assert.equal(started, 1); assert.equal(released, 1);
  assert.deepEqual(scope.inspect(), { reason: "cancelled", resources: 0, pendingCleanup: 0 });
});

test("a malformed asynchronous result still releases its acquired operation", async () => {
  for (const malformed of [() => null, () => { throw new Error("result getter failed"); }]) {
    let started = 0, released = 0;
    const runner = createServerTaskRunner(api, { run() {
      started++;
      return { get promise() { return malformed(); }, cancel() { released++; } };
    } });
    const scope = createRequestScope();
    await assert.rejects(runner.run(api.repeatedTask(2n), scope), /cancellable promise|result getter failed/);
    assert.equal(started, 1); assert.equal(released, 1);
    assert.equal(scope.inspect().resources, 0);
    await scope.close("failed");
    assert.equal(released, 1);
  }
});

test("bounded task turns let a request deadline interrupt immediate asynchronous outcomes", async () => {
  let started = 0;
  const runner = createServerTaskRunner(api, { run() {
    started++;
    return { promise: Promise.resolve({ ok: true, value: 0n }), cancel() {} };
  } }, { yieldEvery: 8 });
  const scope = createRequestScope();
  const timer = setTimeout(() => { void scope.close("timeout"); }, 1);
  try {
    await assert.rejects(runner.run(api.repeatedTask(5000n), scope), error => error.reason === "timeout");
    assert.ok(started < 5000);
    await scope.closed;
    assert.equal(scope.inspect().resources, 0);
  } finally { clearTimeout(timer); await scope.close(); }
});
