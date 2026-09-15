export type Outcome<Value = unknown, Failure = unknown> = { ok: true; value: Value } | { ok: false; error: Failure };
export type Task<Value = unknown, Operation = unknown, Reply = unknown> =
  | { kind: "pure"; value: Value }
  | { kind: "request"; operation: Operation; resume: (outcome: Reply) => Task<Value, Operation, Reply> };
export interface Clock<Timer = unknown> {
  now(): number;
  setTimeout(callback: () => void, delay: number): Timer;
  clearTimeout(timer: Timer): unknown;
}
export interface Owner {
  session: string | number | bigint;
  generation: string | number | bigint;
  path?: readonly { slot: string; componentType: string; key: string }[];
}
export interface OperationToken {
  owner?: Owner;
  key: string;
  revision: bigint;
}
export interface EffectContext {
  owner?: Owner;
  token?: OperationToken;
  clock?: Clock;
  signal?: AbortSignal;
  isActive?: () => boolean;
  fail?: (error: unknown) => void;
}
export interface EffectHandle<Value = unknown> {
  promise: PromiseLike<Value>;
  cancel?: () => void;
}
interface Script<Operation, Reply> {
  kind?: "task" | "subscription";
  match(operation: Operation): boolean;
  afterCancellation?: boolean;
  delay?: number;
  outcome?: Reply;
  unexpected?: boolean;
  notifications?: { delay: number; outcome: Reply }[];
}
interface ScriptedCall<Operation, Reply> {
  id: bigint;
  kind: "task" | "subscription";
  operation: Operation;
  owner: EffectContext["owner"];
  token: EffectContext["token"];
  cancelled: boolean;
  settled: boolean;
  deliver?: (value: Reply, unexpected?: boolean) => boolean;
}

export const pure = <Value,>(value: Value): { kind: "pure"; value: Value } => ({ kind: "pure", value });
export const request = <Value, Operation, Reply>(operation: Operation, resume: (outcome: Reply) => Task<Value, Operation, Reply>): Extract<Task<Value, Operation, Reply>, { kind: "request" }> => ({ kind: "request", operation, resume });

export const defaultTaskAdapter = Object.freeze({
  inspect(task: unknown): Task {
    const value = task as Task;
    if (!value || (value.kind !== "pure" && value.kind !== "request")) {
      throw new TypeError("invalid task description");
    }
    if (value.kind === "request" && typeof value.resume !== "function") {
      throw new TypeError("task continuation must be callable");
    }
    return value;
  },
});

export function bind<Value, Result>(task: Task<Value>, continuation: (value: Value) => Task<Result>): Task<Result> {
  const next = defaultTaskAdapter.inspect(task) as Task<Value>;
  return next.kind === "pure"
    ? continuation(next.value)
    : request(next.operation, outcome => bind(next.resume(outcome), continuation));
}

export function createVirtualClock(initial = 0) {
  if (!Number.isFinite(initial) || initial < 0) throw new RangeError("invalid clock origin");
  let time = initial;
  let sequence = 0n;
  let advancing = false;
  const timers = new Map<bigint, { id: bigint; due: number; callback: () => void }>();
  const clock = {
    now: () => time,
    setTimeout(callback: () => void, delay: number) {
      if (typeof callback !== "function" || !Number.isFinite(delay) || delay < 0) {
        throw new TypeError("timer requires a callback and nonnegative finite delay");
      }
      const due = time + delay;
      if (!Number.isFinite(due)) throw new RangeError("virtual timer overflow");
      const id = sequence++;
      timers.set(id, { id, due, callback });
      return id;
    },
    clearTimeout: (id: bigint) => timers.delete(id),
    advance(duration: number, workLimit = 10000) {
      if (!Number.isFinite(duration) || duration < 0 || !Number.isSafeInteger(workLimit) || workLimit <= 0) {
        throw new RangeError("invalid virtual clock advance");
      }
      if (advancing) throw new Error("virtual clock cannot advance recursively");
      const end = time + duration;
      if (!Number.isFinite(end)) throw new RangeError("virtual clock overflow");
      let work = 0;
      advancing = true;
      try {
        for (;;) {
          let next;
          for (const timer of timers.values()) {
            if (timer.due <= end && (!next || timer.due < next.due ||
                (timer.due === next.due && timer.id < next.id))) next = timer;
          }
          if (!next) break;
          if (work++ === workLimit) throw new Error("virtual clock work limit exceeded");
          time = next.due;
          timers.delete(next.id);
          next.callback();
        }
        time = end;
      } finally { advancing = false; }
    },
    get pending() { return timers.size; },
  };
  return Object.freeze(clock);
}

export function createScriptedInterpreter<Operation = unknown, Reply = unknown>(clock = createVirtualClock()) {
  let sequence = 0n;
  const scripts: Script<Operation, Reply>[] = [];
  const calls: ScriptedCall<Operation, Reply>[] = [];
  const registry = {
    run(operation: Operation, context: EffectContext) {
      const index = scripts.findIndex(script => script.kind !== "subscription" && script.match(operation));
      if (index < 0) throw new Error("no scripted outcome for operation");
      const script = scripts.splice(index, 1)[0];
      const call: ScriptedCall<Operation, Reply> = { id: sequence++, kind: "task", operation, owner: context.owner, token: context.token,
        cancelled: false, settled: false };
      calls.push(call);
      let resolve!: (value: Reply | PromiseLike<Reply>) => void;
      let reject!: (error: unknown) => void;
      const promise = new Promise<Reply>((accept, fail) => { resolve = accept; reject = fail; });
      const finish = (value: Reply, unexpected = false) => {
        if (call.settled) return false;
        if (call.cancelled && !script.afterCancellation) return false;
        call.settled = true;
        if (unexpected) reject(value); else resolve(value);
        return true;
      };
      call.deliver = finish;
      let timer: bigint | undefined;
      if (script.delay !== undefined) timer = clock.setTimeout(() => finish(script.outcome as Reply, script.unexpected), script.delay);
      return { promise, cancel() {
        if (call.cancelled || call.settled) return;
        call.cancelled = true;
        if (!script.afterCancellation && timer !== undefined) clock.clearTimeout(timer);
      } };
    },
    subscribe(operation: Operation, emit: (outcome: Reply) => boolean, context: EffectContext) {
      const index = scripts.findIndex(script => script.kind === "subscription" && script.match(operation));
      if (index < 0) throw new Error("no scripted subscription for operation");
      const script = scripts.splice(index, 1)[0];
      const call: ScriptedCall<Operation, Reply> = { id: sequence++, kind: "subscription", operation, owner: context.owner, token: context.token,
        cancelled: false, settled: false };
      calls.push(call);
      const finish = (outcome: Reply) => {
        if (call.cancelled && !script.afterCancellation) return false;
        return emit(outcome);
      };
      call.deliver = finish;
      const scheduled = (script.notifications ?? []).map(notification =>
        clock.setTimeout(() => finish(notification.outcome), notification.delay));
      return () => {
        if (call.cancelled) return;
        call.cancelled = true;
        if (!script.afterCancellation) for (const timer of scheduled) clock.clearTimeout(timer);
      };
    },
  };
  return Object.freeze({
    clock,
    registry: () => registry,
    script(script: Script<Operation, Reply>) {
      if (!script || typeof script.match !== "function") throw new TypeError("script requires operation matching");
      scripts.push({ ...script });
    },
    deliver(id: bigint, outcome: Reply, unexpected = false) {
      const call = calls.find(value => value.id === id);
      if (!call) throw new Error("unknown scripted call");
      return call.deliver!(outcome, unexpected);
    },
    get calls() { return calls.map(({ deliver, ...call }) => ({ ...call })); },
    get pending() { return calls.filter(call => !call.settled && !call.cancelled).length; },
    get remaining() { return scripts.length; },
  });
}

export const monotonicClock = Object.freeze({
  now: () => performance.now(),
  setTimeout: (callback: () => void, milliseconds: number) => setTimeout(callback, milliseconds),
  clearTimeout: (timer: ReturnType<typeof setTimeout>) => clearTimeout(timer),
});

export function createTimerInterpreter<Operation = { milliseconds: number | bigint }, Value = undefined>(milliseconds: (operation: Operation) => number | bigint = operation => (operation as { milliseconds: number | bigint }).milliseconds, result: (operation: Operation) => Value = () => undefined as Value) {
  return Object.freeze({
    run(operation: Operation, context: EffectContext) {
      const raw = milliseconds(operation);
      if ((typeof raw !== "bigint" && typeof raw !== "number") || raw < 0 || raw > Number.MAX_SAFE_INTEGER ||
          (typeof raw === "number" && !Number.isSafeInteger(raw))) {
        throw new RangeError("timer duration must be an exact nonnegative number of milliseconds");
      }
      const clock: Clock = context.clock ?? monotonicClock;
      if (typeof clock.now !== "function" || typeof clock.setTimeout !== "function" || typeof clock.clearTimeout !== "function") {
        throw new TypeError("timer interpreter requires a monotonic timer clock");
      }
      let remaining = Number(raw);
      let previous = clock.now();
      if (!Number.isFinite(previous)) throw new RangeError("invalid monotonic clock value");
      let active = true;
      let timer: unknown;
      let resolve!: (value: Outcome<Value>) => void;
      let reject!: (error: unknown) => void;
      const promise = new Promise<Outcome<Value>>((accept, fail) => { resolve = accept; reject = fail; });
      const removeAbort = () => context.signal?.removeEventListener("abort", cancel);
      const cancel = () => {
        if (!active) return;
        active = false;
        removeAbort();
        if (timer !== undefined) clock.clearTimeout(timer);
      };
      const tick = () => {
        if (!active) return;
        timer = undefined;
        try {
          const current = clock.now();
          if (!Number.isFinite(current) || current < previous) throw new RangeError("timer clock moved backwards");
          remaining -= current - previous;
          previous = current;
          if (remaining <= 0) {
            active = false;
            removeAbort();
            resolve({ ok: true, value: result(operation) });
          } else timer = clock.setTimeout(tick, Math.min(remaining, 2147483647));
        } catch (error) {
          active = false;
          removeAbort();
          reject(error);
        }
      };
      context.signal?.addEventListener("abort", cancel, { once: true });
      if (context.signal?.aborted) cancel();
      else {
        try { timer = clock.setTimeout(tick, Math.min(remaining, 2147483647)); }
        catch (error) { active = false; removeAbort(); throw error; }
      }
      return { promise, cancel };
    },
  });
}
