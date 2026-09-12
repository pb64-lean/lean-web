export const pure = value => ({ kind: "pure", value });
export const request = (operation, resume) => ({ kind: "request", operation, resume });

export const defaultTaskAdapter = Object.freeze({
  inspect(task) {
    if (!task || (task.kind !== "pure" && task.kind !== "request")) {
      throw new TypeError("invalid task description");
    }
    if (task.kind === "request" && typeof task.resume !== "function") {
      throw new TypeError("task continuation must be callable");
    }
    return task;
  },
});

export function bind(task, continuation) {
  const next = defaultTaskAdapter.inspect(task);
  return next.kind === "pure"
    ? continuation(next.value)
    : request(next.operation, outcome => bind(next.resume(outcome), continuation));
}

export function createVirtualClock(initial = 0) {
  if (!Number.isFinite(initial) || initial < 0) throw new RangeError("invalid clock origin");
  let time = initial;
  let sequence = 0n;
  let advancing = false;
  const timers = new Map();
  const clock = {
    now: () => time,
    setTimeout(callback, delay) {
      if (typeof callback !== "function" || !Number.isFinite(delay) || delay < 0) {
        throw new TypeError("timer requires a callback and nonnegative finite delay");
      }
      const due = time + delay;
      if (!Number.isFinite(due)) throw new RangeError("virtual timer overflow");
      const id = sequence++;
      timers.set(id, { id, due, callback });
      return id;
    },
    clearTimeout: id => timers.delete(id),
    advance(duration, workLimit = 10000) {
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

export function createScriptedInterpreter(clock = createVirtualClock()) {
  let sequence = 0n;
  const scripts = [];
  const calls = [];
  const registry = {
    run(operation, context) {
      const index = scripts.findIndex(script => script.kind !== "subscription" && script.match(operation));
      if (index < 0) throw new Error("no scripted outcome for operation");
      const script = scripts.splice(index, 1)[0];
      const call = { id: sequence++, kind: "task", operation, owner: context.owner, token: context.token,
        cancelled: false, settled: false };
      calls.push(call);
      let resolve;
      let reject;
      const promise = new Promise((accept, fail) => { resolve = accept; reject = fail; });
      const finish = (value, unexpected = false) => {
        if (call.settled) return false;
        if (call.cancelled && !script.afterCancellation) return false;
        call.settled = true;
        if (unexpected) reject(value); else resolve(value);
        return true;
      };
      call.deliver = finish;
      let timer;
      if (script.delay !== undefined) timer = clock.setTimeout(() => finish(script.outcome, script.unexpected), script.delay);
      return { promise, cancel() {
        if (call.cancelled || call.settled) return;
        call.cancelled = true;
        if (!script.afterCancellation && timer !== undefined) clock.clearTimeout(timer);
      } };
    },
    subscribe(operation, emit, context) {
      const index = scripts.findIndex(script => script.kind === "subscription" && script.match(operation));
      if (index < 0) throw new Error("no scripted subscription for operation");
      const script = scripts.splice(index, 1)[0];
      const call = { id: sequence++, kind: "subscription", operation, owner: context.owner, token: context.token,
        cancelled: false, settled: false };
      calls.push(call);
      const finish = outcome => {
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
    script(script) {
      if (!script || typeof script.match !== "function") throw new TypeError("script requires operation matching");
      scripts.push({ ...script });
    },
    deliver(id, outcome, unexpected = false) {
      const call = calls.find(value => value.id === id);
      if (!call) throw new Error("unknown scripted call");
      return call.deliver(outcome, unexpected);
    },
    get calls() { return calls.map(({ deliver, ...call }) => ({ ...call })); },
    get pending() { return calls.filter(call => !call.settled && !call.cancelled).length; },
    get remaining() { return scripts.length; },
  });
}

export const monotonicClock = Object.freeze({
  now: () => performance.now(),
  setTimeout: (callback, milliseconds) => setTimeout(callback, milliseconds),
  clearTimeout: timer => clearTimeout(timer),
});

export function createTimerInterpreter(milliseconds = operation => operation.milliseconds, result = () => undefined) {
  return Object.freeze({
    run(operation, context) {
      const raw = milliseconds(operation);
      if ((typeof raw !== "bigint" && typeof raw !== "number") || raw < 0 || raw > Number.MAX_SAFE_INTEGER ||
          (typeof raw === "number" && !Number.isSafeInteger(raw))) {
        throw new RangeError("timer duration must be an exact nonnegative number of milliseconds");
      }
      const clock = context.clock ?? monotonicClock;
      if (typeof clock.now !== "function" || typeof clock.setTimeout !== "function" || typeof clock.clearTimeout !== "function") {
        throw new TypeError("timer interpreter requires a monotonic timer clock");
      }
      let remaining = Number(raw);
      let previous = clock.now();
      if (!Number.isFinite(previous)) throw new RangeError("invalid monotonic clock value");
      let active = true;
      let timer;
      let resolve;
      let reject;
      const promise = new Promise((accept, fail) => { resolve = accept; reject = fail; });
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
