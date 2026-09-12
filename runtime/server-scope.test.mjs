import assert from "node:assert/strict";
import test from "node:test";
import { createRequestScope, ScopeClosedError } from "./server-scope.mjs";

test("request scopes release once in LIFO order and isolate cleanup errors", async () => {
  const calls = [], errors = [];
  const scope = createRequestScope({ onCleanupError: error => errors.push(error.message) });
  scope.acquire(() => calls.push("first"));
  const early = scope.acquire(() => calls.push("early"));
  scope.acquire(async () => { calls.push("last"); throw new Error("cleanup failed"); });
  await early(); await early();
  const closing = scope.close("completed");
  assert.equal(scope.close("failed"), closing);
  assert.equal(scope.signal.aborted, true);
  assert.equal(scope.reason, "completed");
  await closing;
  await scope.closed;
  assert.deepEqual(calls, ["early", "last", "first"]);
  assert.deepEqual(errors, ["cleanup failed"]);
  assert.deepEqual(scope.inspect(), { reason: "completed", resources: 0, pendingCleanup: 0 });
  await scope.acquire(() => calls.push("late"))();
  assert.deepEqual(calls, ["early", "last", "first", "late"]);
  assert.throws(() => scope.check(), error => error instanceof ScopeClosedError && error.reason === "completed");
});

test("cancellation interrupts waiting without accepting a late result", async () => {
  const scope = createRequestScope();
  let reject;
  const delayed = new Promise((_resolve, fail) => { reject = fail; });
  const pending = scope.race(delayed);
  await scope.close("timeout");
  await assert.rejects(pending, error => error instanceof ScopeClosedError && error.reason === "timeout");
  reject(new Error("late failure"));
  await assert.rejects(scope.race(Promise.reject(new Error("already failed"))), ScopeClosedError);
  assert.equal(scope.signal.reason, "timeout");
});

test("asynchronous cleanup completes before scope.closed and close remains reentrant", async () => {
  const order = [];
  let finish;
  let announce;
  const started = new Promise(resolve => { announce = resolve; });
  const scope = createRequestScope({ onCleanupError() { throw new Error("observer"); } });
  scope.acquire(() => order.push("outer"));
  scope.acquire(async () => { order.push("inner-start"); announce(); await new Promise(resolve => { finish = resolve; }); order.push("inner-end"); });
  let fromAbort;
  scope.signal.addEventListener("abort", () => { fromAbort = scope.close("failed"); });
  const closing = scope.close("shutdown");
  assert.equal(fromAbort, closing);
  await started;
  assert.deepEqual(order, ["inner-start"]);
  assert.equal(scope.inspect().pendingCleanup, 1);
  finish();
  await closing;
  assert.deepEqual(order, ["inner-start", "inner-end", "outer"]);
  assert.equal(scope.close("failed"), closing);
});

test("early releases are removed and closing waits for existing and newly acquired cleanup", async () => {
  const scope = createRequestScope();
  for (let index = 0; index < 1000; index++) await scope.acquire(() => {})();
  assert.deepEqual(scope.inspect(), { reason: null, resources: 0, pendingCleanup: 0 });
  let finishFirst, finishSecond, secondStarted;
  const started = new Promise(resolve => { secondStarted = resolve; });
  const first = scope.acquire(async () => {
    await new Promise(resolve => { finishFirst = resolve; });
    scope.acquire(() => { secondStarted(); return new Promise(resolve => { finishSecond = resolve; }); });
  });
  const releasedFirst = first();
  await Promise.resolve();
  let finished = false;
  const closing = scope.close("shutdown").then(() => { finished = true; });
  finishFirst();
  await started;
  await releasedFirst;
  assert.equal(finished, false);
  assert.equal(scope.inspect().pendingCleanup, 1);
  finishSecond();
  await closing;
  assert.equal(scope.inspect().pendingCleanup, 0);
});
