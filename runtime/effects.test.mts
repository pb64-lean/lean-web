import test from "node:test";
import assert from "node:assert/strict";
import { pure, request, bind, defaultTaskAdapter, createVirtualClock, createScriptedInterpreter, createTimerInterpreter, type Outcome } from "./effects.mjs";

const context = { owner: { session: "test", generation: 0n }, token: { key: "test", revision: 0n } };

test("task bind preserves request order and explicit failure handling", () => {
  const task = bind(request("read", reply => { const outcome = reply as Outcome; return pure(outcome.ok ? outcome.value : "failed"); }), value =>
    request({ write: value }, result => pure(result)));
  const read = defaultTaskAdapter.inspect(task);
  assert.equal(read.kind, "request");
  assert.equal(read.operation, "read");
  const write = defaultTaskAdapter.inspect(read.resume({ ok: false, error: "denied" }));
  assert.equal(write.kind, "request");
  assert.deepEqual(write.operation, { write: "failed" });
  assert.deepEqual(write.resume({ ok: true, value: 1 }), pure({ ok: true, value: 1 }));
  assert.throws(() => defaultTaskAdapter.inspect({ kind: "request" }), /continuation/);
});

test("virtual timers preserve arrival order at equal times and cancellation removes pending work", () => {
  const clock = createVirtualClock(5);
  const observed: (string | number)[][] = [];
  clock.setTimeout(() => { observed.push(["first", clock.now()]); clock.setTimeout(() => observed.push(["nested", clock.now()]), 0); }, 2);
  clock.setTimeout(() => observed.push(["second", clock.now()]), 2);
  const cancelled = clock.setTimeout(() => observed.push(["cancelled"]), 1);
  assert.equal(clock.clearTimeout(cancelled), true);
  assert.equal(clock.clearTimeout(cancelled), false);
  clock.advance(3);
  assert.deepEqual(observed, [["first", 7], ["second", 7], ["nested", 7]]);
  assert.equal(clock.now(), 8);
  assert.equal(clock.pending, 0);
});

test("virtual time rejects invalid durations and stops an unbounded timer loop", () => {
  const clock = createVirtualClock();
  const tick = () => clock.setTimeout(tick, 0);
  tick();
  assert.throws(() => clock.advance(0, 4), /work limit/);
  assert.equal(clock.pending, 1);
  assert.throws(() => clock.advance(-1), /invalid/);
  assert.throws(() => clock.setTimeout(() => {}, Infinity), /finite delay/);
  assert.throws(() => createVirtualClock(Number.MAX_VALUE).setTimeout(() => {}, Number.MAX_VALUE), /overflow/);
});

test("scripted tasks support arbitrary completion order and late cancelled outcomes", async () => {
  const interpreter = createScriptedInterpreter();
  interpreter.script({ match: operation => operation === "first", afterCancellation: true });
  interpreter.script({ match: operation => operation === "second" });
  const first = interpreter.registry().run("first", context);
  const second = interpreter.registry().run("second", context);
  first.cancel();
  assert.equal(interpreter.calls[0].cancelled, true);
  interpreter.deliver(1n, { ok: true, value: 2 });
  interpreter.deliver(0n, { ok: false, error: "late" });
  assert.deepEqual(await second.promise, { ok: true, value: 2 });
  assert.deepEqual(await first.promise, { ok: false, error: "late" });
  assert.equal(interpreter.deliver(0n, { ok: true, value: 3 }), false);
  assert.equal(interpreter.pending, 0);
  assert.equal(interpreter.remaining, 0);
});

test("scripted subscriptions deliver ordered virtual notifications and can notify after cancellation", () => {
  const interpreter = createScriptedInterpreter<string, Outcome<string>>();
  interpreter.script({ kind: "subscription", match: () => true, afterCancellation: true,
    notifications: [{ delay: 3, outcome: { ok: true, value: "early" } }, { delay: 7, outcome: { ok: true, value: "late" } }] });
  const received: unknown[] = [];
  const cancel = interpreter.registry().subscribe("changes", outcome => { assert(outcome.ok); received.push(outcome.value); return true; }, context);
  interpreter.clock.advance(3);
  cancel();
  interpreter.clock.advance(4);
  assert.deepEqual(received, ["early", "late"]);
  assert.equal(interpreter.calls[0].cancelled, true);
  assert.equal(interpreter.pending, 0);
});

test("scripted cancellation can suppress timers and unexpected task failures stay distinct", async () => {
  const interpreter = createScriptedInterpreter();
  interpreter.script({ match: () => true, delay: 1, outcome: { ok: true, value: "unused" } });
  const stopped = interpreter.registry().run("timer", context);
  stopped.cancel();
  assert.equal(interpreter.clock.pending, 0);
  assert.equal(interpreter.deliver(0n, { ok: true, value: "unused" }), false);
  interpreter.script({ match: () => true });
  const failed = interpreter.registry().run("failure", context);
  const rejection = assert.rejects(failed.promise, /unexpected/);
  interpreter.deliver(1n, Error("unexpected"), true);
  await rejection;
});

test("timer interpreter uses virtual elapsed time and chunks long browser delays", async () => {
  const clock = createVirtualClock(20);
  const delays: number[] = [];
  const measured = { ...clock, setTimeout(callback: () => void, milliseconds: number) { delays.push(milliseconds); return clock.setTimeout(callback, milliseconds); } };
  const timer = createTimerInterpreter().run({ milliseconds: 2147483649n }, { clock: measured });
  let finished = false;
  timer.promise.then(() => { finished = true; });
  clock.advance(2147483647);
  await Promise.resolve();
  assert.equal(finished, false);
  assert.deepEqual(delays, [2147483647, 2]);
  clock.advance(2);
  assert.deepEqual(await timer.promise, { ok: true, value: undefined });
  assert.equal(clock.pending, 0);
});

test("timer cancellation is idempotent and abort before start acquires no timer", () => {
  const clock = createVirtualClock();
  const controller = new AbortController();
  const timer = createTimerInterpreter().run({ milliseconds: 20 }, { clock, signal: controller.signal });
  assert.equal(clock.pending, 1);
  controller.abort();
  timer.cancel();
  assert.equal(clock.pending, 0);
  createTimerInterpreter().run({ milliseconds: 20 }, { clock, signal: controller.signal });
  assert.equal(clock.pending, 0);
});

test("timer interpreter rejects unsafe durations and backwards monotonic values", async () => {
  const interpreter = createTimerInterpreter();
  assert.throws(() => interpreter.run({ milliseconds: 9007199254740992n }, {}), /exact nonnegative/);
  assert.throws(() => interpreter.run({ milliseconds: -1 }, {}), /exact nonnegative/);
  assert.throws(() => interpreter.run({ milliseconds: 0.5 }, {}), /exact nonnegative/);
  const clock = createVirtualClock();
  let current = 10;
  const timer = interpreter.run({ milliseconds: 1 }, { clock: { ...clock, now: () => current } });
  const rejected = assert.rejects(timer.promise, /backwards/);
  current = 9;
  clock.advance(1);
  await rejected;
});

test("virtual clock prevents nested advances from moving time backwards", () => {
  const clock = createVirtualClock();
  clock.setTimeout(() => clock.advance(20), 1);
  assert.throws(() => clock.advance(10), /recursively/);
  assert.equal(clock.now(), 1);
  clock.advance(2);
  assert.equal(clock.now(), 3);
});
