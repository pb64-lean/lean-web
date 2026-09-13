import { createVirtualClock, monotonicClock, type Clock, type EffectContext, type EffectHandle, type Outcome, type Owner } from "./effects.mjs";

import type { TraceEvent, Trace } from "./inspector.mjs";

export interface SavedOwner { session: string; generation: string }
interface SavedToken { owner: SavedOwner; key: string; revision: string }
interface EventFields {
  input: { owner: SavedOwner; value: string; accepted: boolean };
  render: { state: string; owners: SavedOwner[] };
  start: { id: number; mode: "task" | "subscription"; token: SavedToken; operation: string };
  outcome: { id: number; value: string };
  cancel: { id: number };
  unavailable: never;
}
type Stamped<Kind extends keyof EventFields> = { kind: Kind; at: number } & EventFields[Kind];
export type ReplayEvent = { [Kind in keyof EventFields]: Stamped<Kind> }[keyof EventFields];
export interface ReplayTape {
  format: number;
  schema: string;
  checkpoint: string;
  complete: boolean;
  error: string | null;
  events: ReplayEvent[];
}
export interface ReplayCodecs<State = unknown, Input = unknown, Operation = unknown> {
  encodeInput(input: Input): string;
  decodeInput(value: string): Outcome<Input>;
  encodeOperation(operation: Operation): string;
  encodeOutcome(operation: Operation, value: Outcome): string;
  decodeOutcome(operation: Operation, value: string): Outcome;
  projectState(state: State, event: TraceEvent<State, Input>): string;
}
export interface ReplayOptions<State = unknown, Input = unknown, Operation = unknown> {
  schema: string;
  codecs: ReplayCodecs<State, Input, Operation>;
  maxEntries?: number;
  maxBytes?: number;
  maxPayloadBytes?: number;
}
type Delivery<Input> = (input: Input, owner: Owner) => unknown;
type Notify = (value: Outcome) => unknown;
type RunResult = Outcome | PromiseLike<Outcome> | EffectHandle<Outcome>;
type Runner<Operation> = (operation: Operation, context: EffectContext) => RunResult;
interface Interpreter<Operation> {
  equals?(left: Operation, right: Operation): boolean;
  run?: Runner<Operation>;
  subscribe?(operation: Operation, emit: Notify, context: EffectContext): (() => unknown) | { cancel?(): unknown } | undefined;
}
interface PlaybackCall<Operation> {
  id: number;
  operation: Operation;
  context: EffectContext;
  emit?: Notify;
  resolve(value: Outcome): void;
  cancelled: boolean;
  settled: boolean;
}

const FORMAT = 1;
const callable = (value: unknown, name: string) => { if (typeof value !== "function") throw new TypeError(`Replay requires ${name}`); return value; };
const bound = (value: number, name: string, maximum: number) => {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new RangeError(`Invalid replay ${name}`);
  return value;
};
const scalar = (value: unknown) => {
  if (typeof value === "string" && value.length <= 256) return "s:" + value;
  if (typeof value === "bigint" && value >= 0n && value < 2n ** 128n) return "i:" + value;
  if (Number.isSafeInteger(value) && (value as number) >= 0) return "n:" + value;
  throw new TypeError("Invalid replay identity");
};
export const replayOwner = (value: Owner): SavedOwner => ({ session: scalar(value.session), generation: scalar(value.generation) });
const token = (context: EffectContext): SavedToken => {
  if (!context?.token || !context.owner || !context.token.owner) throw new TypeError("Replay requires a scoped operation");
  const owner = replayOwner(context.owner);
  if (JSON.stringify(owner) !== JSON.stringify(replayOwner(context.token.owner))) throw new TypeError("Replay operation owner differs");
  return { owner, key: scalar(context.token.key), revision: scalar(context.token.revision) };
};
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
function settings<State, Input, Operation>(options: ReplayOptions<State, Input, Operation>) {
  const codecs = options.codecs;
  for (const name of ["encodeInput", "decodeInput", "encodeOperation", "encodeOutcome", "decodeOutcome", "projectState"] as const) callable(codecs?.[name], name);
  if (typeof options.schema !== "string" || !options.schema || options.schema.length > 256) throw new TypeError("Replay requires a named codec schema");
  return { codecs, schema: options.schema,
    entries: bound(options.maxEntries ?? 4096, "entry limit", 100000),
    bytes: bound(options.maxBytes ?? 1048576, "byte limit", 16777216),
    payload: bound(options.maxPayloadBytes ?? 65536, "payload limit", 1048576) };
}
function encoded(value: unknown, limit: number) {
  if (typeof value !== "string" || new TextEncoder().encode(value).length > limit) throw new TypeError("Replay codec requires bounded text");
  return value;
}
function outcome(input: unknown): Outcome {
  const value = input as Outcome;
  if (!value || typeof value.ok !== "boolean" || !Object.hasOwn(value, value.ok ? "value" : "error")) throw new TypeError("Replay decoder requires a typed outcome");
  return value;
}

export function createReplayCapture<State = unknown, Input = unknown, Operation = unknown>(options: ReplayOptions<State, Input, Operation> & { clock?: Clock; checkpoint?: string; onError?(message: string): void }) {
  const config = settings(options), clock = options.clock ?? monotonicClock;
  const origin = clock.now();
  const events: ReplayEvent[] = [];
  let bytes = 0, calls = 0, last = 0, closed = false;
  let error: string | null = null;
  const append = <Kind extends keyof EventFields>(kind: Kind, make: () => EventFields[Kind]) => {
    if (closed || error) return;
    try {
      const at = clock.now() - origin;
      if (!Number.isFinite(at) || at < last) throw new Error("Replay clock moved backwards");
      const event = { kind, at, ...make() } as Stamped<Kind>;
      const size = new TextEncoder().encode(JSON.stringify(event)).length;
      if (events.length >= config.entries || bytes + size > config.bytes) throw new Error("Replay capture capacity exceeded");
      events.push(event as ReplayEvent); bytes += size; last = at;
      return event;
    } catch (cause) {
      error = String((cause as { message?: unknown } | null)?.message ?? cause).slice(0, 500);
      try { options.onError?.(error); } catch {}
    }
  };
  const encode = (value: unknown) => encoded(value, config.payload);
  const finish = (id: number, operation: Operation, value: Outcome) => {
    append("outcome", () => ({ id, value: encode(config.codecs.encodeOutcome(operation, outcome(value))) }));
    return value;
  };
  const start = (kind: "task" | "subscription", operation: Operation, context: EffectContext) => {
    const id = calls++;
    append("start", () => ({ id, mode: kind, token: token(context), operation: encode(config.codecs.encodeOperation(operation)) }));
    return id;
  };
  const cancelled = (id: number, cleanup?: () => unknown) => {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      append("cancel", () => ({ id }));
      cleanup?.();
    };
  };
  return Object.freeze({
    input(owner: Owner, value: Input, send: Delivery<Input>) {
      callable(send, "input delivery");
      const event = append("input", () => ({ owner: replayOwner(owner), value: encode(config.codecs.encodeInput(value)), accepted: false }));
      try {
        const result = send(value, owner);
        if (event) event.accepted = result !== false;
        return result;
      } catch (cause) { append("unavailable", () => { throw cause; }); throw cause; }
    },
    trace: Object.freeze<Trace<State, Input>>({ capacity: config.entries, project(event: TraceEvent<State, Input>) {
      if (event.kind === "render") append("render", () => ({ state: encode(config.codecs.projectState(event.state, event)), owners: event.scopes.map(replayOwner) }));
      return null;
    } }),
    wrapRegistry(resolve: (operation: Operation) => Interpreter<Operation> | Runner<Operation>) {
      callable(resolve, "live interpreter resolution");
      return (operation: Operation) => {
        const selected = resolve(operation);
        const handler = typeof selected === "function" ? { run: selected } : selected;
        if (!handler) throw new Error("Missing capture interpreter");
        return {
          equals: handler.equals,
          run(operation: Operation, context: EffectContext) {
            const id = start("task", operation, context);
            let result;
            try { result = handler.run!(operation, context); }
            catch (cause) { append("unavailable", () => { throw cause; }); throw cause; }
            const failed = (cause: unknown): never => { append("unavailable", () => { throw cause; }); throw cause; };
            if (result && Object.hasOwn(result, "promise")) return {
              promise: Promise.resolve((result as EffectHandle<Outcome>).promise).then(value => finish(id, operation, value), failed),
              cancel: cancelled(id, (result as EffectHandle).cancel ? () => (result as EffectHandle).cancel!() : undefined),
            };
            if (result && typeof (result as PromiseLike<Outcome>).then === "function") return Promise.resolve(result as PromiseLike<Outcome>).then(value => finish(id, operation, value), failed);
            return finish(id, operation, result as Outcome);
          },
          subscribe(operation: Operation, emit: Notify, context: EffectContext) {
            const id = start("subscription", operation, context);
            let handle;
            try { handle = handler.subscribe!(operation, value => emit(finish(id, operation, value)), context); }
            catch (cause) { append("unavailable", () => { throw cause; }); throw cause; }
            const cleanup = typeof handle === "function" ? handle : handle?.cancel ? () => handle!.cancel!() : undefined;
            return cancelled(id, cleanup);
          },
        };
      };
    },
    finish() {
      closed = true;
      return JSON.parse(JSON.stringify({ format: FORMAT, schema: config.schema,
        checkpoint: encoded(options.checkpoint ?? "", config.payload), complete: error === null, error, events })) as ReplayTape;
    },
    inspect: () => ({ entries: events.length, bytes, complete: error === null, error, closed }),
  });
}

export function createReplay<State = unknown, Input = unknown, Operation = unknown>(input: unknown, options: ReplayOptions<State, Input, Operation> & { mapOwner(source: SavedOwner): Owner }) {
  let tape = input as ReplayTape;
  const config = settings(options);
  callable(options.mapOwner, "fresh owner mapping");
  if (!tape || tape.format !== FORMAT || tape.schema !== config.schema || tape.complete !== true ||
      !Array.isArray(tape.events) || tape.events.length > config.entries) throw new Error("Incompatible or incomplete replay");
  const serialized = JSON.stringify(tape);
  if (new TextEncoder().encode(serialized).length > config.bytes + config.payload + 4096) throw new Error("Replay exceeds byte limit");
  tape = JSON.parse(serialized);
  encoded(tape.checkpoint, config.payload);
  let previousTime = 0;
  for (const event of tape.events) {
    if (!event || !Number.isFinite(event.at) || event.at < previousTime ||
        !["input", "render", "start", "outcome", "cancel"].includes(event.kind)) throw new Error("Invalid replay timeline");
    previousTime = event.at;
  }
  const clock = createVirtualClock();
  const owners = new Map<string, Owner>(), reverseOwners = new Map<string, string>(), calls = new Map<number, PlaybackCall<Operation>>();
  let index = 0, stopped = false, playing = false;
  const owner = (source: SavedOwner): Owner => {
    if (!source || typeof source.session !== "string" || typeof source.generation !== "string") throw new Error("Invalid replay owner");
    const key = JSON.stringify(source);
    if (!owners.has(key)) {
      const value = options.mapOwner(Object.freeze({ ...source }));
      const mapped = replayOwner(value), target = JSON.stringify(mapped);
      if (mapped.session === source.session || reverseOwners.has(target)) throw new Error("Replay requires distinct fresh owner identities");
      owners.set(key, Object.freeze({ ...value })); reverseOwners.set(target, key);
    }
    return owners.get(key)!;
  };
  const consume = <Kind extends keyof EventFields>(kind: Kind): Stamped<Kind> => {
    if (stopped) throw new Error("Replay has stopped");
    const event = tape.events[index];
    if (event?.kind !== kind || event.at < clock.now()) throw new Error(`Replay differs at ${index}: expected ${event?.kind ?? "end"}, received ${kind}`);
    index++; return event as unknown as Stamped<Kind>;
  };
  const cancel = (call: PlaybackCall<Operation>) => {
    if (call.cancelled || stopped) return;
    const expected = consume("cancel");
    if (expected.id !== call.id) throw new Error("Replay cancellation differs");
    call.cancelled = true;
  };
  function start(mode: "task", operation: Operation, context: EffectContext): { promise: Promise<Outcome>; cancel(): void };
  function start(mode: "subscription", operation: Operation, context: EffectContext, emit: Notify): () => void;
  function start(mode: "task" | "subscription", operation: Operation, context: EffectContext, emit?: Notify) {
    const expected = consume("start"), actual = token(context);
    const mapped = { ...expected.token, owner: replayOwner(owner(expected.token?.owner)) };
    if (expected.mode !== mode || !same(actual, mapped) || expected.operation !== encoded(config.codecs.encodeOperation(operation), config.payload) ||
        !Number.isSafeInteger(expected.id) || expected.id < 0 || calls.has(expected.id)) throw new Error("Replay operation or correlation differs");
    let resolve!: (value: Outcome) => void;
    const promise = new Promise<Outcome>(done => { resolve = done; });
    const call = { id: expected.id, operation, context, emit, resolve, cancelled: false, settled: false };
    calls.set(call.id, call);
    return mode === "subscription" ? () => cancel(call) : { promise, cancel: () => cancel(call) };
  };
  const registry = Object.freeze({
    run: (operation: Operation, context: EffectContext) => start("task", operation, context),
    subscribe: (operation: Operation, emit: Notify, context: EffectContext) => start("subscription", operation, context, emit),
    equals: (left: Operation, right: Operation) => config.codecs.encodeOperation(left) === config.codecs.encodeOperation(right),
  });
  return Object.freeze({
    clock, checkpoint: tape.checkpoint, registry: () => registry,
    schedule: (callback: () => void) => clock.setTimeout(callback, 0),
    trace: Object.freeze<Trace<State, Input>>({ capacity: config.entries, project(event: TraceEvent<State, Input>) {
      if (event.kind !== "render") return null;
      const expected = consume("render");
      if (expected.state !== encoded(config.codecs.projectState(event.state, event), config.payload) ||
          !same(expected.owners.map(value => replayOwner(owner(value))), event.scopes.map(replayOwner))) throw new Error("Replay state or scope differs");
      return null;
    } }),
    async play(send: Delivery<Input>) {
      callable(send, "input delivery");
      if (playing || stopped) throw new Error("Replay cannot run again");
      playing = true;
      try {
        let waiting = 0;
        while (index < tape.events.length) {
          const event = tape.events[index];
          const before = index;
          clock.advance(event.at - clock.now());
          if (index !== before) { waiting = 0; continue; }
          if (event.kind === "input") {
            consume("input");
            const value = outcome(config.codecs.decodeInput(encoded(event.value, config.payload)));
            if (!value.ok || typeof event.accepted !== "boolean" ||
                (send(value.value as Input, owner(event.owner)) !== false) !== event.accepted) throw new Error("Replay input acceptance differs");
          } else if (event.kind === "outcome") {
            consume("outcome");
            const call = calls.get(event.id);
            if (!call || call.settled) throw new Error("Replay outcome has no pending operation");
            const value = outcome(config.codecs.decodeOutcome(call.operation, encoded(event.value, config.payload)));
            // Cancelled outcomes still reach the scheduler, which checks the original operation token.
            if (call.emit) call.emit(value);
            else { call.settled = true; call.resolve(value); }
          } else {
            if (++waiting > 1000) throw new Error(`Replay did not produce ${event.kind} at ${index}`);
            await Promise.resolve();
            continue;
          }
          waiting = 0;
        }
        return { events: index, pending: [...calls.values()].filter(call => !call.settled && !call.cancelled).length };
      } finally { playing = false; stopped = true; calls.clear(); owners.clear(); reverseOwners.clear(); }
    },
    stop() { stopped = true; calls.clear(); owners.clear(); reverseOwners.clear(); },
  });
}
