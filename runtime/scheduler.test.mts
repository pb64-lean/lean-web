import test from "node:test";
import assert from "node:assert/strict";
import { createScheduler } from "./scheduler.mjs";
import type { Directive, PreparedFrame, SchedulerOptions, ScopedEffectContext } from "./scheduler.mjs";
import type { Outcome, Task } from "./effects.mjs";

interface TestOperation { name?: string; value?: number; key?: string; milliseconds?: number }
type Frame = PreparedFrame<unknown[], unknown, unknown[], TestOperation>;
type Options = SchedulerOptions<unknown[], unknown, unknown[], unknown[], TestOperation>;
type Reply = Outcome & { value?: unknown; error?: unknown };
import { pure, request, createVirtualClock, createScriptedInterpreter } from "./effects.mjs";

const root = Object.freeze({ session: "test", generation: 0n });
const child = Object.freeze({ session: "test", generation: 1n });
const other = Object.freeze({ session: "test", generation: 2n });
const scopes = [{ owner: root, parent: null }];
const frame = (state: unknown[], plans: NonNullable<Frame["plans"]> = [], outputs: NonNullable<Frame["outputs"]> = [], tree: Frame["scopes"] = scopes): Frame => ({ state, view: state, scopes: tree, plans, outputs });
const plan = (...directives: Directive<unknown, TestOperation>[]) => ({ owner: root, directives });
const start = (key: string, task: unknown, extra: Partial<Directive<unknown, TestOperation>> = {}): Directive<unknown, TestOperation> => ({ kind: "start", key, task, ...extra });
const operation = (name: string, map: (outcome: Reply) => Task = outcome => pure(outcome)) => request({ name }, map);
const ticks = async () => { for (let index = 0; index < 8; index++) await Promise.resolve(); };

function harness(configuration: Partial<Options> = {}) {
  const log: unknown[][] = [];
  const errors: Error[] = [];
  const cleanupErrors: unknown[] = [];
  const turns: (() => void)[] = [];
  const dom: Options["dom"] = {
    prepare(view) { log.push(["prepare", view]); return view; },
    commit(view) { log.push(["commit", view]); },
    fallback(error) { log.push(["fallback", (error as Error).message]); },
    dispose() { log.push(["dispose"]); },
  };
  const scheduler = createScheduler<unknown[], unknown, unknown[], unknown[], TestOperation>({ state: [], dom,
    prepare(state, input) { log.push(["transition", input.message]); return frame([...state, input.message]); },
    onError: error => errors.push(error as Error), onCleanupError: values => cleanupErrors.push(...values),
    schedule: callback => turns.push(callback), ...configuration });
  return { scheduler, log, errors, cleanupErrors, turns, dom };
}

test("startup commits before outputs and immediate task results, preserving FIFO", () => {
  const { scheduler, log, errors } = harness();
  scheduler.start(frame([], [plan(start("task", pure("done")))], [{ target: root, message: "output" }]));
  assert.deepEqual(scheduler.state, ["output", "done"]);
  assert.deepEqual(log.slice(0, 4), [["prepare", []], ["commit", []], ["transition", "output"], ["prepare", ["output"]]]);
  assert.deepEqual(errors, []);
  assert.equal(scheduler.inspect().scopes[0].operations.length, 0);
  assert.equal(scheduler.inspect().scopes[0].resources, 0);
});

test("replacement rejects old completions, including callbacks delivered during cancellation", async () => {
  const interpreter = createScriptedInterpreter<TestOperation, Outcome>();
  interpreter.script({ match: () => true, afterCancellation: true });
  interpreter.script({ match: () => true, afterCancellation: true });
  const { scheduler } = harness({ registry: interpreter.registry,
    prepare(state, input) {
      return input.message === "replace"
        ? frame([...state, "replace"], [plan(start("search", operation("search", outcome => pure(outcome.value))))])
        : frame([...state, input.message]);
    } });
  scheduler.start(frame([], [plan(start("search", operation("search", outcome => pure(outcome.value)), { cancelled: "cancelled" }))]));
  const oldToken = scheduler.inspect().scopes[0].operations[0];
  scheduler.enqueue({ target: root, message: "replace" });
  const newToken = scheduler.inspect().scopes[0].operations[0];
  assert.notEqual(oldToken.revision, newToken.revision);
  assert.equal(interpreter.calls[0].cancelled, true);
  interpreter.deliver(0n, { ok: true, value: "stale" });
  interpreter.deliver(1n, { ok: true, value: "fresh" });
  await ticks();
  assert.deepEqual(scheduler.state, ["replace", "cancelled", "fresh"]);
  assert.equal(scheduler.enqueue({ target: root, message: "duplicate", completion: newToken }), false);
});

test("completion already queued is rejected after an earlier queued cancellation", () => {
  const { scheduler } = harness({ registry: () => ({ run: () => new Promise(() => {}) }),
    prepare(state, input) {
      return frame([...state, input.message], input.message === "cancel" ? [plan({ kind: "cancel", key: "pending" })] : []);
    } });
  scheduler.start(frame([], [plan(start("pending", operation("wait")))]));
  const token = scheduler.inspect().scopes[0].operations[0];
  scheduler.dispatch(root, { cancelable: false }, {
    snapshot: () => ({}), message: () => "cancel", immediate() {
      scheduler.enqueue({ target: root, message: "stale", completion: token });
    },
  });
  assert.deepEqual(scheduler.state, ["cancel"]);
});

test("subscription retains registration and refreshes mapping for equal configuration", () => {
  let emit!: (outcome: Outcome) => boolean;
  let registered = 0;
  let stopped = 0;
  const subscription = (value: number, prefix: string): Directive<unknown, TestOperation> => ({ kind: "subscribe", key: "listener", operation: { name: "listen", value },
    equals: (left, right) => left.value === right.value,
    success: message => `${prefix}${message}`, error: error => error });
  const { scheduler } = harness({ registry: () => ({ subscribe(_, callback) {
    registered++; emit = callback; return () => stopped++;
  } }), prepare(state, input) {
    const directives = input.message === "mapping" ? [subscription(1, "b")]
      : input.message === "config" ? [subscription(2, "c")] : [];
    return frame([...state, input.message], [plan(...directives)]);
  } });
  scheduler.start(frame([], [plan(subscription(1, "a"))]));
  emit({ ok: true, value: "one" });
  scheduler.enqueue({ target: root, message: "mapping" });
  emit({ ok: true, value: "two" });
  assert.equal(registered, 1);
  assert.equal(stopped, 0);
  const oldEmit = emit;
  scheduler.enqueue({ target: root, message: "config" });
  assert.equal(registered, 2);
  assert.equal(stopped, 1);
  assert.equal(oldEmit({ ok: true, value: "stale" }), false);
  emit({ ok: true, value: "three" });
  assert.deepEqual(scheduler.state, ["aone", "mapping", "btwo", "config", "cthree"]);
  scheduler.dispose();
  assert.equal(stopped, 2);
});

test("events reserve the triggering position before nested callbacks and immediate outcomes", () => {
  const { scheduler } = harness();
  scheduler.start(frame([]));
  const native: { value: string; cancelable: boolean; prevented?: boolean; stopped?: boolean; preventDefault(): void; stopPropagation(): void } = { value: "captured", cancelable: true, preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; } };
  let saved!: { value: string; nested: string[] };
  scheduler.dispatch(root, native, {
    snapshot: event => ({ value: event.value, nested: ["one"] }),
    message: snapshot => { saved = snapshot; return "trigger"; },
    policy: { preventDefault: true, stopPropagation: true },
    immediate(snapshot, state) {
      assert.deepEqual(state, []);
      assert.equal(snapshot.value, "captured");
      assert.equal(native.prevented, true);
      scheduler.dispatch(root, { cancelable: false }, { snapshot: () => ({}), message: () => "nested" });
      assert.deepEqual(scheduler.state, []);
      return "accepted";
    }, outcome: outcome => "value" in outcome ? outcome.value : undefined,
  });
  native.value = "mutated";
  assert.equal(saved.value, "captured");
  assert.equal(Object.isFrozen(saved.nested), true);
  assert.deepEqual(scheduler.state, ["trigger", "nested", "accepted"]);
  assert.equal(native.stopped, true);
});

test("scope removal is child first, reverse acquisition, inactive before cleanup, and resilient to throws", () => {
  const order: unknown[] = [];
  const tree = [...scopes, { owner: child, parent: root }, { owner: other, parent: child }];
  const { scheduler, cleanupErrors } = harness({ prepare: state => frame(state) });
  scheduler.start(frame([], [], [], tree));
  scheduler.acquire(root, () => order.push("root"));
  scheduler.acquire(child, () => order.push("child-first"));
  scheduler.acquire(child, () => { assert.equal(scheduler.isLive(other), false); order.push("child-last"); throw Error("cleanup failed"); });
  scheduler.acquire(other, () => { assert.equal(scheduler.isLive(child), false); order.push("grandchild"); });
  scheduler.enqueue({ target: root, message: "remove" });
  assert.deepEqual(order, ["grandchild", "child-last", "child-first"]);
  assert.equal(cleanupErrors.length, 1);
  assert.equal(scheduler.status, "running");
  scheduler.dispose();
  scheduler.dispose();
  assert.deepEqual(order, ["grandchild", "child-last", "child-first", "root"]);
});

test("duplicate plan keys fail during preparation before DOM changes and replacement acquisition", () => {
  let started = 0;
  const { scheduler, log, errors } = harness({ registry: () => ({ run() { started++; return new Promise(() => {}); } }),
    prepare: state => frame(state, [plan(start("same", operation("x")), { kind: "cancel", key: "same" })]) });
  scheduler.start(frame([]));
  scheduler.enqueue({ target: root, message: "bad" });
  assert.equal(scheduler.status, "failed");
  assert.equal(started, 0);
  assert.equal(log.filter(entry => entry[0] === "commit").length, 1);
  assert.match(errors[0].message, /duplicate operation key/);
});

test("bounded turns preserve transaction boundaries and overflow fails the root", () => {
  const { scheduler, turns, errors } = harness({ workBudget: 1, capacity: 3 });
  scheduler.start(frame([]));
  scheduler.dispatch(root, { cancelable: false }, {
    snapshot: () => ({}), message: () => "first", immediate() {
      scheduler.enqueue({ target: root, message: "second" });
      scheduler.enqueue({ target: root, message: "third" });
    },
  });
  assert.deepEqual(scheduler.state, ["first"]);
  assert.equal(turns.length, 1);
  turns.shift()!();
  assert.deepEqual(scheduler.state, ["first", "second"]);
  turns.shift()!();
  assert.deepEqual(scheduler.state, ["first", "second", "third"]);
  scheduler.dispatch(root, { cancelable: false }, {
    snapshot: () => ({}), message: () => "overflow", immediate() {
      for (let index = 0; index < 3; index++) scheduler.enqueue({ target: root, message: index });
    },
  });
  assert.equal(scheduler.status, "failed");
  assert.match(errors[0].message, /capacity exceeded/);
  assert.deepEqual(scheduler.state, ["first", "second", "third"]);
});

test("DOM failure cleans old and newly acquired resources and other roots remain usable", () => {
  const order: unknown[] = [];
  let scheduler: ReturnType<typeof harness>["scheduler"];
  const h = harness({ dom: {
    prepare: value => value,
    commit(value, context) {
      context.acquire(root, () => order.push(value.length));
      if (value.length) throw Error("DOM mutation failed");
    },
    fallback: () => order.push("fallback"),
  } });
  scheduler = h.scheduler;
  const independent = harness().scheduler;
  scheduler.start(frame([]));
  independent.start(frame([]));
  scheduler.enqueue({ target: root, message: "failure" });
  assert.equal(scheduler.status, "failed");
  assert.deepEqual(order, [1, 0, "fallback"]);
  assert.equal(scheduler.inspect().scopes.length, 0);
  assert.equal(scheduler.enqueue({ target: root, message: "ignored" }), false);
  independent.enqueue({ target: root, message: "working" });
  assert.deepEqual(independent.state, ["working"]);
});

test("scripted outcomes use virtual time and can complete after cancellation", async () => {
  const clock = createVirtualClock(10);
  const interpreter = createScriptedInterpreter<TestOperation, Outcome>(clock);
  interpreter.script({ match: value => value.name === "timer", delay: 25, outcome: { ok: true, value: "tick" }, afterCancellation: true });
  const { scheduler } = harness({ registry: interpreter.registry });
  scheduler.start(frame([], [plan(start("timer", operation("timer", outcome => pure(outcome.value))))]));
  clock.advance(24);
  await ticks();
  assert.deepEqual(scheduler.state, []);
  clock.advance(1);
  await ticks();
  assert.deepEqual(scheduler.state, ["tick"]);
  assert.equal(clock.now(), 35);
  assert.equal(interpreter.pending, 0);
});

test("synchronous task chains yield without reentering transitions", () => {
  const next = (value: number): Task<unknown, unknown, { value: number }> => value === 4 ? pure("done") : request({ name: "next", value }, (outcome: { value: number }) => next(outcome.value));
  const { scheduler, turns } = harness({ taskBudget: 2, registry: () => ({ run: value => ({ ok: true, value: value.value! + 1 }) }) });
  scheduler.start(frame([], [plan(start("chain", next(0)))]));
  assert.deepEqual(scheduler.state, []);
  assert.equal(turns.length, 1);
  turns.shift()!();
  assert.equal(turns.length, 1);
  turns.shift()!();
  assert.deepEqual(scheduler.state, ["done"]);
});

test("trace is bounded and only retains application-projected data", () => {
  const { scheduler } = harness({ trace: { capacity: 2, project: value => ({ kind: value.kind }) } });
  scheduler.start(frame([]));
  scheduler.enqueue({ target: root, message: { privateValue: "hidden" } });
  assert.deepEqual(scheduler.inspect().trace, [{ kind: "input" }, { kind: "render" }]);
});

test("removed scope generations cannot be reused and remount uses a fresh generation", () => {
  const tree = [...scopes, { owner: child, parent: root }];
  const h = harness({ prepare(state, input) {
    return frame([...state, input.message], [], [], input.message === "remove" ? scopes : tree);
  } });
  h.scheduler.start(frame([], [], [], tree));
  h.scheduler.enqueue({ target: root, message: "remove" });
  assert.equal(h.scheduler.enqueue({ target: child, message: "stale" }), false);
  h.scheduler.enqueue({ target: root, message: "reuse" });
  assert.equal(h.scheduler.status, "failed");
  assert.match(h.errors[0].message, /monotonically fresh/);
  const freshTree = [...scopes, { owner: other, parent: root }];
  const fresh = harness({ prepare: (state, input) => frame(state, [], [], input.message === "remove" ? scopes : freshTree) }).scheduler;
  fresh.start(frame([], [], [], tree));
  fresh.enqueue({ target: root, message: "remove" });
  fresh.enqueue({ target: root, message: "mount" });
  assert.equal(fresh.isLive(other), true);
  assert.equal(fresh.isLive(child), false);
});

test("child outputs survive source removal and precede synchronous task results", () => {
  const tree = [...scopes, { owner: child, parent: root }];
  const { scheduler } = harness({ prepare(state, input) {
    return input.message === "remove"
      ? frame([...state, "remove"], [plan(start("done", pure("task")))], [{ target: root, message: "child-output" }])
      : frame([...state, input.message]);
  } });
  scheduler.start(frame([], [], [], tree));
  scheduler.enqueue({ target: root, message: "remove" });
  assert.deepEqual(scheduler.state, ["remove", "child-output", "task"]);
  assert.equal(scheduler.isLive(child), false);
});

test("host outputs run after commit, before task acquisition, and queue their callbacks", () => {
  const observations: unknown[][] = [];
  let scheduler: ReturnType<typeof harness>["scheduler"];
  const h = harness({ onOutput(value) {
    observations.push(["output", value, scheduler.state]);
    scheduler.enqueue({ target: root, message: "host" });
  }, registry: () => ({ run() { observations.push(["effect"]); return { ok: true, value: "task" }; } }),
  prepare(state, input) {
    const result = frame([...state, input.message]);
    if (input.message === "publish") {
      result.externalOutputs = ["published"];
      result.outputs = [{ target: root, message: "internal" }];
      result.plans = [plan(start("effect", operation("read", outcome => pure(outcome.value))))];
    }
    return result;
  } });
  scheduler = h.scheduler;
  scheduler.start(frame([]));
  scheduler.enqueue({ target: root, message: "publish" });
  assert.deepEqual(observations, [["output", "published", ["publish"]], ["effect"]]);
  assert.deepEqual(scheduler.state, ["publish", "internal", "host", "task"]);
  const missing = harness();
  const initial = frame([]); initial.externalOutputs = ["unhandled"];
  missing.scheduler.start(initial);
  assert.equal(missing.log.filter(entry => entry[0] === "commit").length, 0);
  assert.match(missing.errors[0].message, /host handler/);
});

test("events omit absent messages while retaining constructor zero and immediate outcomes", () => {
  const { scheduler } = harness();
  scheduler.start(frame([]));
  scheduler.dispatch(root, {}, { snapshot: () => ({}), message: () => null,
    immediate: () => "outcome", outcome: value => "value" in value ? value.value : undefined });
  scheduler.dispatch(root, {}, { snapshot: () => ({}), message: () => 0 });
  assert.deepEqual(scheduler.state, ["outcome", 0]);
});

test("immediate results may omit a message without dropping constructor zero", async () => {
  const { scheduler, errors } = harness();
  scheduler.start(frame([]));
  for (const value of [null, undefined, 0]) scheduler.dispatch(root, {}, {
    snapshot: () => ({}), message: () => null, immediate: () => value, outcome: result => "value" in result ? result.value : undefined,
  });
  scheduler.dispatch(root, {}, { snapshot: () => ({}), message: () => null,
    immediate: () => Promise.resolve("ignored"), outcome: () => null });
  await ticks();
  assert.deepEqual(scheduler.state, [0]);
  assert.deepEqual(errors, []);
});

test("all replaced operation revisions change before any foreign cleanup can emit", () => {
  const emits: ((outcome: Outcome) => boolean)[] = [];
  const stopped: unknown[] = [];
  const subscription = (key: string): Directive<unknown, TestOperation> => ({ kind: "subscribe", key, operation: { name: "listen", key, value: stopped.length },
    equals: () => false, success: value => value, error: value => value });
  const { scheduler } = harness({ registry: () => ({ subscribe(value, emit) {
    emits.push(emit);
    return () => { stopped.push(value.key); for (const notify of emits.slice(0, 2)) notify({ ok: true, value: "stale" }); };
  } }), prepare(state, input) {
    return frame([...state, input.message], input.message === "replace" ? [plan(subscription("a"), subscription("b"))] : []);
  } });
  scheduler.start(frame([], [plan(subscription("a"), subscription("b"))]));
  scheduler.enqueue({ target: root, message: "replace" });
  assert.deepEqual(scheduler.state, ["replace"]);
  assert.deepEqual(stopped, ["a", "b"]);
});

test("unexpected interpreter failure releases resources acquired synchronously before the throw", () => {
  let released = 0;
  const { scheduler, errors } = harness({ registry: () => ({ run() { throw Error("interpreter crashed"); } }),
    dom: { prepare: value => value, commit(_, context) { context.acquire(root, () => released++); } } });
  scheduler.start(frame([], [plan(start("broken", operation("broken")))]));
  assert.equal(scheduler.status, "failed");
  assert.equal(released, 1);
  assert.match(errors[0].message, /interpreter crashed/);
});

test("stale sessions cannot send messages or borrow an active operation revision", () => {
  const { scheduler } = harness({ registry: () => ({ run: () => new Promise(() => {}) }) });
  scheduler.start(frame([], [plan(start("pending", operation("wait")))]));
  const token = scheduler.inspect().scopes[0].operations[0];
  const stale = { session: "different", generation: root.generation };
  assert.equal(scheduler.enqueue({ target: stale, message: "stale" }), false);
  assert.equal(scheduler.enqueue({ target: root, message: "stale", completion: { ...token, owner: stale } }), false);
  assert.equal(scheduler.dispatch(stale, {}, { snapshot: () => { throw Error("must not run"); } }), false);
  assert.deepEqual(scheduler.state, []);
  scheduler.dispose();
});

test("cleanup acquisition immediately releases inactive owners and preserves unaffected owners", () => {
  const actions: unknown[] = [];
  const tree = [...scopes, { owner: child, parent: root }];
  const { scheduler, cleanupErrors } = harness({ prepare: state => frame(state) });
  scheduler.start(frame([], [], [], tree));
  scheduler.acquire(child, () => {
    scheduler.acquire(child, () => { actions.push("inactive"); throw Error("nested cleanup"); });
    scheduler.acquire(root, () => actions.push("parent"));
    actions.push("child");
  });
  scheduler.enqueue({ target: root, message: "remove" });
  assert.deepEqual(actions, ["inactive", "child"]);
  assert.equal(cleanupErrors.length, 1);
  assert.equal(scheduler.inspect().scopes[0].resources, 1);
  scheduler.dispose();
  assert.deepEqual(actions, ["inactive", "child", "parent"]);
});

test("manual resource release completes cleanup before queued transitions run", () => {
  const actions: unknown[] = [];
  const { scheduler } = harness({ prepare(state, input) { actions.push("transition"); return frame([...state, input.message]); } });
  scheduler.start(frame([]));
  const release = scheduler.acquire(root, () => {
    actions.push("cleanup-start");
    scheduler.enqueue({ target: root, message: "callback" });
    actions.push("cleanup-end");
  });
  assert.equal(release(), true);
  assert.equal(release(), false);
  assert.deepEqual(actions, ["cleanup-start", "cleanup-end", "transition"]);
});

test("asynchronous DOM failure stops work and disposes resources exactly once", () => {
  const { scheduler, errors } = harness();
  let cleaned = 0;
  scheduler.start(frame([]));
  scheduler.acquire(root, () => cleaned++);
  scheduler.context.fail(Error("foreign boundary removed"));
  scheduler.context.fail(Error("repeat"));
  scheduler.dispose();
  assert.equal(scheduler.status, "failed");
  assert.equal(cleaned, 1);
  assert.equal(errors.length, 1);
});

test("promise rejection after disposal cannot fail or restore the disposed root", async () => {
  let reject!: (reason: unknown) => void;
  const { scheduler, errors } = harness({ registry: () => ({ run: () => new Promise((_, fail) => { reject = fail; }) }) });
  scheduler.start(frame([], [plan(start("pending", operation("wait")))]));
  scheduler.dispose();
  reject(Error("late transport error"));
  await ticks();
  assert.equal(scheduler.status, "disposed");
  assert.deepEqual(errors, []);
});

test("external cleanup batches report failures after all nested resource releases", () => {
  const actions: unknown[] = [];
  const { scheduler } = harness({ onCleanupError(errors) {
    actions.push(["reported", errors.map(error => (error as Error).message)]);
  } });
  scheduler.start(frame([]));
  const first = scheduler.acquire(root, () => { actions.push("first"); throw Error("first failed"); });
  const second = scheduler.acquire(root, () => { actions.push("second"); throw Error("second failed"); });
  scheduler.context.cleanupBatch(() => {
    first();
    scheduler.context.cleanupBatch(() => second());
    actions.push("batch finished");
  });
  assert.deepEqual(actions, ["first", "second", "batch finished", ["reported", ["first failed", "second failed"]]]);
  assert.equal(scheduler.inspect().scopes[0].resources, 0);
  assert.equal(scheduler.status, "running");
});

test("cancellation notices follow child outputs and precede replacement task acquisition", () => {
  const actions: unknown[] = [];
  const { scheduler } = harness({ registry: () => ({ run(value) {
    actions.push(value.name);
    return { promise: new Promise(() => {}), cancel: () => actions.push("stopped") };
  } }), prepare(state, input) {
    return input.message === "replace"
      ? frame([...state, input.message], [plan(start("a", operation("second")), { kind: "cancel", key: "b" })],
        [{ target: root, message: "output" }])
      : frame([...state, input.message]);
  } });
  scheduler.start(frame([], [plan(start("a", operation("first"), { cancelled: "cancel-a" }),
    start("b", operation("other"), { cancelled: "cancel-b" }))]));
  scheduler.enqueue({ target: root, message: "replace" });
  assert.deepEqual(scheduler.state, ["replace", "output", "cancel-a", "cancel-b"]);
  assert.deepEqual(actions, ["first", "other", "stopped", "stopped", "second"]);
  scheduler.dispose();
  assert.deepEqual(scheduler.state, ["replace", "output", "cancel-a", "cancel-b"]);
});

test("cancellation mapping failure occurs during preparation before requested DOM mutation", () => {
  let mapped = 0;
  let commits = 0;
  const directive = start("task", operation("pending"));
  Object.defineProperty(directive, "cancelled", { get() { mapped++; throw Error("mapping failed"); } });
  const { scheduler, errors } = harness({ registry: () => ({ run: () => new Promise(() => {}) }),
    dom: { prepare: value => value, commit: () => commits++ },
    prepare: state => frame(state, [plan({ kind: "cancel", key: "task" })]) });
  scheduler.start(frame([], [plan(directive)]));
  scheduler.enqueue({ target: root, message: "cancel" });
  assert.equal(mapped, 1);
  assert.equal(commits, 1);
  assert.equal(scheduler.status, "failed");
  assert.match(errors[0].message, /mapping failed/);
});

test("retained subscription mappings change only with committed state", () => {
  let emit!: (outcome: Outcome) => boolean;
  let changing = false;
  const subscription = (prefix: string): Directive<unknown, TestOperation> => ({ kind: "subscribe", key: "listen", operation: { name: "listen" },
    equals: () => true, success: value => prefix + value, error: value => value });
  const { scheduler } = harness({ registry: value => value.name === "listen"
    ? { subscribe(_, notify) { emit = notify; return () => {}; } }
    : { run() { return { promise: new Promise(() => {}), cancel() { emit({ ok: true, value: "cleanup" }); } }; } },
    dom: { prepare: value => value, commit() { if (changing) { changing = false; emit({ ok: true, value: "dom" }); } } },
    prepare(state, input) {
      if (input.message === "change") {
        changing = true;
        return frame([...state, input.message], [plan(subscription("new-"), { kind: "cancel", key: "task" })]);
      }
      return frame([...state, input.message]);
    } });
  scheduler.start(frame([], [plan(subscription("old-"), start("task", operation("pending")))]));
  scheduler.enqueue({ target: root, message: "change" });
  emit({ ok: true, value: "after" });
  assert.deepEqual(scheduler.state, ["change", "old-cleanup", "old-dom", "new-after"]);
});

test("cancelling during retry delay prevents the next request", async () => {
  const { createTimerInterpreter } = await import("./effects.mjs");
  const clock = createVirtualClock();
  let attempts = 0;
  const retry = request<unknown, TestOperation, unknown>({ name: "attempt" }, () => request<unknown, TestOperation, unknown>({ name: "wait", milliseconds: 10 }, () =>
    request<unknown, TestOperation, unknown>({ name: "attempt" }, outcome => pure(outcome))));
  const timer = createTimerInterpreter<TestOperation>(operation => operation.milliseconds!);
  const { scheduler } = harness({ clock, registry: operation => operation.name === "wait" ? timer : {
    run() { attempts++; return { ok: false, error: "temporary" }; },
  }, prepare: state => frame(state, [plan({ kind: "cancel", key: "retry" })]) });
  scheduler.start(frame([], [plan(start("retry", retry))]));
  assert.equal(attempts, 1);
  assert.equal(clock.pending, 1);
  scheduler.enqueue({ target: root, message: "cancel" });
  assert.equal(clock.pending, 0);
  clock.advance(100);
  await ticks();
  assert.equal(attempts, 1);
  assert.equal(scheduler.status, "running");
});

test("subscription event dispatch waits for adapter completion and rejects superseded contexts", () => {
  const contexts: { emit: (outcome: Outcome) => boolean; context: ScopedEffectContext<unknown[], unknown> }[] = [];
  const order: unknown[] = [];
  const subscription = (value: number): Directive<unknown, TestOperation> => ({ kind: "subscribe", key: "location", operation: { value },
    equals: (left, right) => left.value === right.value, success: value => value, error: value => value });
  const { scheduler } = harness({ registry: () => ({ subscribe(_, emit, context) {
    contexts.push({ emit, context: context as ScopedEffectContext<unknown[], unknown> });
    return () => {};
  } }), prepare(state, input) {
    order.push(input.message);
    return frame([...state, input.message], input.message === "replace" ? [plan(subscription(2))] : []);
  } });
  scheduler.start(frame([], [plan(subscription(1))]));
  const first = contexts[0];
  first.context.dispatch({ cancelable: false }, {
    snapshot: () => ({}), message: () => null, immediate() {
      first.emit({ ok: true, value: "notification" });
      order.push("adapter-finished");
    },
  });
  assert.deepEqual(order, ["adapter-finished", "notification"]);
  scheduler.enqueue({ target: root, message: "replace" });
  let called = false;
  assert.equal(first.context.dispatch({}, {
    snapshot: () => ({}), message: () => null, immediate() { called = true; },
  }), false);
  assert.equal(called, false);
  assert.equal(contexts[1].context.isActive(), true);
  scheduler.dispose();
  assert.equal(contexts[1].context.isActive(), false);
});
