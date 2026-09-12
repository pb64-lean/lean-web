import assert from "node:assert/strict";
import test from "node:test";
import * as api from "./program.mjs";
import { createRequestScope } from "../../runtime/server-scope.mjs";
import { createServerTaskRunner } from "../../runtime/server-task.mjs";

const taskRunner = (storage, options = {}) => createServerTaskRunner(api, {
  ...options, effects: { "Web.Integration.NodeFixture.provider": { storage } }, effectEntries: ["repeatedTask"],
});

test("server tasks require their selected provider before starting a request", () => {
  assert.throws(() => createServerTaskRunner(api), /Storage save implementation is required/);
  assert.throws(() => createServerTaskRunner(api, { registry: () => ({ run() {} }) }), /declared provider configuration/);
});

test("invalid storage outcomes stop the task and release the active operation", async () => {
  for (const outcome of [{ ok: true, value: -1n }, { ok: true, value: 1 }, { ok: false, error: 0 }]) {
    let started = 0, released = 0;
    const runner = taskRunner({ save() {
      started++;
      return { promise: Promise.resolve(outcome), cancel() { released++; } };
    } });
    const scope = createRequestScope();
    await assert.rejects(runner.run(api.repeatedTask(2n), scope), /Storage (success|failure) must/);
    assert.equal(started, 1); assert.equal(released, 1);
    assert.equal(scope.inspect().resources, 0);
    await scope.close("failed");
  }
});

test("compiled server tasks execute sequentially and release each operation before continuing", async () => {
  const events = [];
  let active = 0;
  const runner = taskRunner({
    save(subject, key, value) {
      assert.equal(active++, 0);
      assert.equal(subject, "task");
      assert.equal(key, "repeat");
      assert.equal(value, 1n);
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

test("synchronous provider outcomes retain task limits and request deadlines", async () => {
  let started = 0;
  const storage = { save() {
    return ++started % 2 ? { ok: true, value: 2n } : { ok: false, error: "unavailable" };
  } };
  const limitedScope = createRequestScope();
  await assert.rejects(taskRunner(storage, { maxOperations: 3 }).run(api.repeatedTask(4n), limitedScope), /WEB_SERVER_TASK_LIMIT/);
  assert.equal(started, 3);
  assert.equal(limitedScope.inspect().resources, 0);
  await limitedScope.close("failed");
  started = 0;
  const scope = createRequestScope();
  const timer = setTimeout(() => { void scope.close("timeout"); }, 1);
  try {
    await assert.rejects(taskRunner(storage, { yieldEvery: 8 }).run(api.repeatedTask(5000n), scope), error => error.reason === "timeout");
    assert.ok(started > 0 && started < 5000);
    assert.equal(scope.inspect().resources, 0);
  } finally { clearTimeout(timer); await scope.close(); }
});

test("an operation limit stops the compiled continuation before another effect starts", async () => {
  let started = 0, released = 0;
  const runner = taskRunner({ save() {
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
  const runner = taskRunner({ save() {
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
    const runner = taskRunner({ save() {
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
  const runner = taskRunner({ save() {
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

test("cancellation after a task yield resolves prevents the next operation from starting", async () => {
  const owner = createRequestScope();
  let races = 0, started = 0, released = 0;
  const scope = Object.freeze({ ...owner, race(value) {
    const pending = owner.race(value);
    if (++races === 2) pending.then(() => { void owner.close("cancelled"); }, () => {});
    return pending;
  } });
  const runner = taskRunner({ save() {
    started++;
    return { promise: Promise.resolve({ ok: true, value: 0n }), cancel() { released++; } };
  } }, { yieldEvery: 1 });
  await assert.rejects(runner.run(api.repeatedTask(3n), scope), error => error.reason === "cancelled");
  await owner.closed;
  assert.equal(races, 2);
  assert.equal(started, 1);
  assert.equal(released, 1);
  assert.deepEqual(owner.inspect(), { reason: "cancelled", resources: 0, pendingCleanup: 0 });
});
