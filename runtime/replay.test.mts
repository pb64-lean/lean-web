import assert from "node:assert/strict";
import test from "node:test";
import { createScheduler, type Directive, type SchedulerOptions } from "./scheduler.mjs";
import { createVirtualClock, request, pure, type Outcome, type Owner } from "./effects.mjs";
import { createReplayCapture, createReplay } from "./replay.mjs";
import { combineTraces, createInspector } from "./inspector.mjs";

type Message = { kind: "start" | "cancel" | "value"; value?: unknown };
type RuntimeOptions = Pick<SchedulerOptions<unknown[], Message>, "registry" | "trace" | "clock">;

const flush = async () => { for (let step = 0; step < 8; step++) await Promise.resolve(); };
const codecs = { encodeInput: JSON.stringify, decodeInput: (value: string) => ({ ok: true as const, value: JSON.parse(value) }),
  encodeOperation: JSON.stringify, encodeOutcome: (_operation: unknown, value: unknown) => JSON.stringify(value),
  decodeOutcome: (_operation: unknown, value: string) => JSON.parse(value), projectState: (value: unknown) => JSON.stringify(value) };
function mount(owner: Owner, { registry, trace, clock }: RuntimeOptions) {
  const errors: unknown[] = [];
  const frame = (state: unknown[], directives: Directive<Message>[] = []) => ({ state, view: state, scopes: [{ owner }], plans: [{ owner, directives }] });
  const app = createScheduler<unknown[], Message>({ state: [], registry, trace, clock, onError: error => errors.push(error),
    dom: { prepare: value => value, commit() {}, dispose() {} },
    prepare(state, { message: input }) {
      const message = input!;
      if (message.kind === "start") return frame(state, [{ kind: "start", key: "work",
        task: request(message.value, result => { const outcome = result as Outcome; return pure({ kind: "value", value: outcome.ok ? outcome.value : outcome.error }); }) }]);
      if (message.kind === "cancel") return frame(state, [{ kind: "cancel", key: "work" }]);
      return frame([...state, message.value]);
    } });
  app.start(frame([]));
  return { app, errors, send: (message: unknown, target = owner) => app.enqueue({ target, message: message as Message }) };
}

test("captured outcomes replay in order without invoking live writes and retain cancelled revisions", async () => {
  const owner = { session: "live", generation: 0n }, clock = createVirtualClock();
  const capture = createReplayCapture({ schema: "test-v1", checkpoint: "[]", clock, codecs });
  const inspector = createInspector({ projectInput: (value: Message) => value.kind, projectState: value => value });
  let writes = 0, cleanups = 0;
  const pending: ((value: Outcome) => void)[] = [];
  const registry = capture.wrapRegistry(() => ({ run() {
    writes++;
    let resolve!: (value: Outcome) => void;
    const promise = new Promise<Outcome>(done => { resolve = done; });
    pending.push(resolve);
    return { promise, cancel() { cleanups++; } };
  } }));
  const live = mount(owner, { registry, trace: combineTraces(inspector.trace, capture.trace), clock });
  const send = (value: Message) => capture.input(owner, value, live.send);
  send({ kind: "start", value: "first" });
  clock.advance(5);
  send({ kind: "start", value: "replacement" });
  clock.advance(5);
  pending[0]({ ok: true, value: "obsolete" }); await flush();
  pending[1]({ ok: true, value: "accepted" }); await flush();
  send({ kind: "start", value: "cancelled" });
  send({ kind: "cancel" });
  pending[2]({ ok: false, error: "late failure" }); await flush();
  assert.deepEqual(live.app.state, ["accepted"]);
  assert.equal(cleanups, 2);
  const tape = capture.finish(); live.app.dispose();
  const fresh = { session: "replay", generation: 0n };
  const replay = createReplay(tape, { schema: "test-v1", codecs, mapOwner: () => fresh });
  const played = mount(fresh, replay);
  const summary = await replay.play(played.send);
  assert.equal(summary.pending, 0);
  assert.deepEqual(played.app.state, live.app.state);
  assert.deepEqual([...live.errors, ...played.errors], []);
  assert.equal(writes, 3, "Replay has no live interpreter path");
  played.app.dispose();
  assert.equal(played.app.inspect().scopes.length, 0);
  assert.equal(replay.clock.pending, 0);
});

test("capture overflow or unavailable codecs disables replay without failing the live application", () => {
  for (const options of [{ maxEntries: 1 }, { codecs: { ...codecs, encodeInput() { throw new Error("unavailable handle"); } } }]) {
    const capture = createReplayCapture({ schema: "test", codecs, ...options });
    let inputs = 0;
    for (let index = 0; index < 3; index++) capture.input({ session: "live", generation: 0n }, index, () => inputs++);
    assert.equal(inputs, 3);
    const tape = capture.finish();
    assert.equal(tape.complete, false);
    assert.throws(() => createReplay(tape, { schema: "test", codecs, mapOwner: () => ({ session: "fresh", generation: 0n }) }), /incomplete/);
  }
});

test("replay rejects changed inputs, wrong outcomes, reused sessions, and owner aliasing", async () => {
  const clock = createVirtualClock(), old = { session: "old", generation: 0n };
  const capture = createReplayCapture({ schema: "test", codecs, clock });
  const live = mount(old, { clock, trace: capture.trace, registry: capture.wrapRegistry(() => ({ run: () => ({ ok: true, value: 4 }) })) });
  capture.input(old, { kind: "start", value: 1 }, live.send);
  const tape = capture.finish(); live.app.dispose();
  for (const mode of ["operation", "outcome", "session"]) {
    const changed = structuredClone(tape);
    if (mode === "operation") changed.events.find(event => event.kind === "start")!.token.revision = "i:999";
    if (mode === "outcome") changed.events.find(event => event.kind === "outcome")!.value = "{}";
    const fresh = { session: mode === "session" ? "old" : "new", generation: 0n };
    const replay = createReplay(changed, { schema: "test", codecs, mapOwner: () => fresh });
    const app = mount(fresh, replay);
    if (mode === "session") assert.match(String(app.errors[0]), /fresh/);
    else await assert.rejects(replay.play(app.send));
    app.app.dispose();
  }
  const copied = structuredClone(tape);
  assert.equal(copied.events[0].kind, "render");
  copied.events[0].owners.push({ session: "old", generation: "i:1" });
  const replay = createReplay(copied, { schema: "test", codecs, mapOwner: () => ({ session: "new", generation: 0n }) });
  const app = mount({ session: "new", generation: 0n }, replay);
  assert.match(String(app.errors[0]), /distinct fresh/);
  app.app.dispose();
});

test("subscriptions replay notifications after replacement through their original callbacks", async () => {
  const clock = createVirtualClock(), old = { session: "old", generation: 0n };
  const capture = createReplayCapture({ schema: "subscription", codecs, clock });
  const notifications: ((value: Outcome) => unknown)[] = [];
  const registry = capture.wrapRegistry(() => ({ equals: (left, right) => left === right,
    subscribe(_operation, emit) { notifications.push(emit); return () => {}; } }));
  const fixture = (owner: Owner, options: Pick<SchedulerOptions<unknown[], number | { value: unknown }>, "registry" | "trace" | "clock">) => {
    const errors: unknown[] = [];
    const frame = (state: unknown[], directives: Directive<number | { value: unknown }>[] = []) => ({ state, view: state, scopes: [{ owner }], plans: [{ owner, directives }] });
    const app = createScheduler<unknown[], number | { value: unknown }>({ ...options, state: [], onError: error => errors.push(error),
      dom: { prepare: value => value, commit() {} }, prepare(state, { message: input }) {
      const message = input!;
        return typeof message === "number" ? frame(state, [{ kind: "subscribe", key: "sub", operation: message,
          success: value => ({ value }), error: value => ({ value }) }]) : frame([...state, message.value]);
      } });
    app.start(frame([]));
    return { app, errors, send: (message: unknown, target = owner) => app.enqueue({ target, message: message as number | { value: unknown } }) };
  };
  const live = fixture(old, { clock, registry, trace: capture.trace });
  capture.input(old, 1, live.send); notifications[0]({ ok: true, value: "first" });
  capture.input(old, 2, live.send); notifications[0]({ ok: true, value: "old" }); notifications[1]({ ok: true, value: "next" });
  const tape = capture.finish(); live.app.dispose();
  const fresh = { session: "new", generation: 0n };
  const replay = createReplay(tape, { schema: "subscription", codecs, mapOwner: () => fresh });
  const played = fixture(fresh, replay);
  await replay.play(played.send);
  assert.deepEqual(played.app.state, ["first", "next"]);
  assert.deepEqual(played.errors, []); played.app.dispose();
});

test("replay retains external arrivals between a captured promise outcome and its continuation", async () => {
  const clock = createVirtualClock(), old = { session: "live", generation: 0n };
  const capture = createReplayCapture({ schema: "interleaving", codecs, clock });
  let resolve!: (value: Outcome) => void;
  const live = mount(old, { clock, trace: capture.trace, registry: capture.wrapRegistry(() => ({ run: () => ({
    promise: new Promise<Outcome>(done => { resolve = done; }), cancel() {} }) })) });
  capture.input(old, { kind: "start", value: 1 }, live.send);
  resolve({ ok: true, value: "outcome" });
  queueMicrotask(() => capture.input(old, { kind: "value", value: "external" }, live.send));
  await flush();
  assert.deepEqual(live.app.state, ["external", "outcome"]);
  const tape = capture.finish(); live.app.dispose();
  const fresh = { session: "replay", generation: 0n };
  const replay = createReplay(tape, { schema: "interleaving", codecs, mapOwner: () => fresh });
  const played = mount(fresh, replay);
  await replay.play(played.send);
  assert.deepEqual(played.app.state, ["external", "outcome"]);
  assert.deepEqual(played.errors, []); played.app.dispose();
});

test("replay preserves an explicitly rejected stale input", async () => {
  const capture = createReplayCapture({ schema: "stale", codecs });
  capture.input({ session: "old", generation: 1n }, { kind: "value", value: "obsolete" }, () => false);
  const tape = capture.finish();
  const replay = createReplay(tape, { schema: "stale", codecs, mapOwner: () => ({ session: "new", generation: 1n }) });
  assert.equal((await replay.play(() => false)).pending, 0);
});
