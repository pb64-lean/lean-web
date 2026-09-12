import { createVirtualClock, monotonicClock } from "./effects.mjs";

const FORMAT = 1;
const callable = (value, name) => { if (typeof value !== "function") throw new TypeError(`Replay requires ${name}`); return value; };
const bound = (value, name, maximum) => {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new RangeError(`Invalid replay ${name}`);
  return value;
};
const scalar = value => {
  if (typeof value === "string" && value.length <= 256) return "s:" + value;
  if (typeof value === "bigint" && value >= 0n && value < 2n ** 128n) return "i:" + value;
  if (Number.isSafeInteger(value) && value >= 0) return "n:" + value;
  throw new TypeError("Invalid replay identity");
};
export const replayOwner = value => ({ session: scalar(value.session), generation: scalar(value.generation) });
const token = context => {
  if (!context?.token || !context.owner || !context.token.owner) throw new TypeError("Replay requires a scoped operation");
  const owner = replayOwner(context.owner);
  if (JSON.stringify(owner) !== JSON.stringify(replayOwner(context.token.owner))) throw new TypeError("Replay operation owner differs");
  return { owner, key: scalar(context.token.key), revision: scalar(context.token.revision) };
};
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
function settings(options) {
  const codecs = options.codecs;
  for (const name of ["encodeInput", "decodeInput", "encodeOperation", "encodeOutcome", "decodeOutcome", "projectState"]) callable(codecs?.[name], name);
  if (typeof options.schema !== "string" || !options.schema || options.schema.length > 256) throw new TypeError("Replay requires a named codec schema");
  return { codecs, schema: options.schema,
    entries: bound(options.maxEntries ?? 4096, "entry limit", 100000),
    bytes: bound(options.maxBytes ?? 1048576, "byte limit", 16777216),
    payload: bound(options.maxPayloadBytes ?? 65536, "payload limit", 1048576) };
}
function encoded(value, limit) {
  if (typeof value !== "string" || new TextEncoder().encode(value).length > limit) throw new TypeError("Replay codec requires bounded text");
  return value;
}
function outcome(value) {
  if (!value || typeof value.ok !== "boolean" || !Object.hasOwn(value, value.ok ? "value" : "error")) throw new TypeError("Replay decoder requires a typed outcome");
  return value;
}

export function createReplayCapture(options) {
  const config = settings(options), clock = options.clock ?? monotonicClock;
  const origin = clock.now();
  const events = [];
  let bytes = 0, calls = 0, last = 0, closed = false, error = null;
  const append = (kind, make) => {
    if (closed || error) return;
    try {
      const at = clock.now() - origin;
      if (!Number.isFinite(at) || at < last) throw new Error("Replay clock moved backwards");
      const event = { kind, at, ...make() };
      const size = new TextEncoder().encode(JSON.stringify(event)).length;
      if (events.length >= config.entries || bytes + size > config.bytes) throw new Error("Replay capture capacity exceeded");
      events.push(event); bytes += size; last = at;
      return event;
    } catch (cause) {
      error = String(cause?.message ?? cause).slice(0, 500);
      try { options.onError?.(error); } catch {}
    }
  };
  const encode = value => encoded(value, config.payload);
  const finish = (id, operation, value) => {
    append("outcome", () => ({ id, value: encode(config.codecs.encodeOutcome(operation, outcome(value))) }));
    return value;
  };
  const start = (kind, operation, context) => {
    const id = calls++;
    append("start", () => ({ id, mode: kind, token: token(context), operation: encode(config.codecs.encodeOperation(operation)) }));
    return id;
  };
  const cancelled = (id, cleanup) => {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      append("cancel", () => ({ id }));
      cleanup?.();
    };
  };
  return Object.freeze({
    input(owner, value, send) {
      callable(send, "input delivery");
      const event = append("input", () => ({ owner: replayOwner(owner), value: encode(config.codecs.encodeInput(value)), accepted: false }));
      try {
        const result = send(value, owner);
        if (event) event.accepted = result !== false;
        return result;
      } catch (cause) { append("unavailable", () => { throw cause; }); throw cause; }
    },
    trace: Object.freeze({ capacity: config.entries, project(event) {
      if (event.kind === "render") append("render", () => ({ state: encode(config.codecs.projectState(event.state, event)), owners: event.scopes.map(replayOwner) }));
      return null;
    } }),
    wrapRegistry(resolve) {
      callable(resolve, "live interpreter resolution");
      return operation => {
        const selected = resolve(operation);
        const handler = typeof selected === "function" ? { run: selected } : selected;
        if (!handler) throw new Error("Missing capture interpreter");
        return {
          equals: handler.equals,
          run(operation, context) {
            const id = start("task", operation, context);
            let result;
            try { result = handler.run(operation, context); }
            catch (cause) { append("unavailable", () => { throw cause; }); throw cause; }
            const failed = cause => { append("unavailable", () => { throw cause; }); throw cause; };
            if (result && Object.hasOwn(result, "promise")) return {
              promise: Promise.resolve(result.promise).then(value => finish(id, operation, value), failed),
              cancel: cancelled(id, result.cancel ? () => result.cancel() : undefined),
            };
            if (result && typeof result.then === "function") return Promise.resolve(result).then(value => finish(id, operation, value), failed);
            return finish(id, operation, result);
          },
          subscribe(operation, emit, context) {
            const id = start("subscription", operation, context);
            let handle;
            try { handle = handler.subscribe(operation, value => emit(finish(id, operation, value)), context); }
            catch (cause) { append("unavailable", () => { throw cause; }); throw cause; }
            const cleanup = typeof handle === "function" ? handle : handle?.cancel ? () => handle.cancel() : undefined;
            return cancelled(id, cleanup);
          },
        };
      };
    },
    finish() {
      closed = true;
      return JSON.parse(JSON.stringify({ format: FORMAT, schema: config.schema,
        checkpoint: encoded(options.checkpoint ?? "", config.payload), complete: error === null, error, events }));
    },
    inspect: () => ({ entries: events.length, bytes, complete: error === null, error, closed }),
  });
}

export function createReplay(tape, options) {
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
  const owners = new Map(), reverseOwners = new Map(), calls = new Map();
  let index = 0, stopped = false, playing = false;
  const owner = source => {
    if (!source || typeof source.session !== "string" || typeof source.generation !== "string") throw new Error("Invalid replay owner");
    const key = JSON.stringify(source);
    if (!owners.has(key)) {
      const value = options.mapOwner(Object.freeze({ ...source }));
      const mapped = replayOwner(value), target = JSON.stringify(mapped);
      if (mapped.session === source.session || reverseOwners.has(target)) throw new Error("Replay requires distinct fresh owner identities");
      owners.set(key, Object.freeze({ ...value })); reverseOwners.set(target, key);
    }
    return owners.get(key);
  };
  const consume = kind => {
    if (stopped) throw new Error("Replay has stopped");
    const event = tape.events[index];
    if (event?.kind !== kind || event.at < clock.now()) throw new Error(`Replay differs at ${index}: expected ${event?.kind ?? "end"}, received ${kind}`);
    index++; return event;
  };
  const cancel = call => {
    if (call.cancelled || stopped) return;
    const expected = consume("cancel");
    if (expected.id !== call.id) throw new Error("Replay cancellation differs");
    call.cancelled = true;
  };
  const start = (mode, operation, context, emit) => {
    const expected = consume("start"), actual = token(context);
    const mapped = { ...expected.token, owner: replayOwner(owner(expected.token?.owner)) };
    if (expected.mode !== mode || !same(actual, mapped) || expected.operation !== encoded(config.codecs.encodeOperation(operation), config.payload) ||
        !Number.isSafeInteger(expected.id) || expected.id < 0 || calls.has(expected.id)) throw new Error("Replay operation or correlation differs");
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    const call = { id: expected.id, operation, context, emit, resolve, cancelled: false, settled: false };
    calls.set(call.id, call);
    return mode === "subscription" ? () => cancel(call) : { promise, cancel: () => cancel(call) };
  };
  const registry = Object.freeze({
    run: (operation, context) => start("task", operation, context),
    subscribe: (operation, emit, context) => start("subscription", operation, context, emit),
    equals: (left, right) => config.codecs.encodeOperation(left) === config.codecs.encodeOperation(right),
  });
  return Object.freeze({
    clock, checkpoint: tape.checkpoint, registry: () => registry,
    schedule: callback => clock.setTimeout(callback, 0),
    trace: Object.freeze({ capacity: config.entries, project(event) {
      if (event.kind !== "render") return null;
      const expected = consume("render");
      if (expected.state !== encoded(config.codecs.projectState(event.state, event), config.payload) ||
          !same(expected.owners.map(value => replayOwner(owner(value))), event.scopes.map(replayOwner))) throw new Error("Replay state or scope differs");
      return null;
    } }),
    async play(send) {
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
                (send(value.value, owner(event.owner)) !== false) !== event.accepted) throw new Error("Replay input acceptance differs");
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
