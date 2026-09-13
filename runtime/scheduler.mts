import { defaultTaskAdapter, monotonicClock } from "./effects.mjs";
import { createEffectRegistry } from "./capability.mjs";
import type { EffectApi, EffectHandler, EffectOptions, EffectRegistry, EffectRunner } from "./capability.mjs";
import type { Clock, EffectContext, EffectHandle, OperationToken, Outcome, Owner } from "./effects.mjs";
import type { LeanClosure } from "./values.mjs";
import type { Trace, TraceEvent } from "./inspector.mjs";

export type Callable<Arguments extends unknown[], Result> = ((...args: Arguments) => Result) | LeanClosure<Result>;
export type TaskStep<Message = unknown, Operation = unknown> =
  | { kind: "pure"; value: Message }
  | { kind: "request"; operation: Operation; resume: Callable<[unknown], unknown> };
export interface TaskAdapter<Message = unknown, Operation = unknown> {
  effectApi?: EffectApi;
  inspect(task: unknown): TaskStep<Message, Operation>;
}
export interface SchedulerInput<Message = unknown> {
  target: Owner | null | undefined;
  message?: Message;
  props?: unknown;
  completion?: OperationToken;
  sequence?: bigint;
}
export interface Directive<Message = unknown, Operation = unknown> {
  kind: "start" | "cancel" | "subscribe" | "unsubscribe";
  key: string;
  task?: unknown;
  operation?: Operation;
  cancelled?: Message;
  equals?: Callable<[Operation, Operation], boolean>;
  success?: Callable<[unknown], Message>;
  error?: Callable<[unknown], Message>;
}
export interface PreparedFrame<State = unknown, Message = unknown, View = unknown, Operation = unknown> {
  state: State;
  view: View;
  scopes: { owner: Owner; parent?: Owner | null }[];
  plans?: { owner: Owner; directives?: Directive<Message, Operation>[] }[];
  outputs?: SchedulerInput<Message>[];
  externalOutputs?: unknown[];
}
export interface EventLike {
  cancelable?: boolean;
  preventDefault?(): void;
  stopPropagation?(): void;
  stopImmediatePropagation?(): void;
}
export interface EventPolicy {
  preventDefault?: boolean;
  passive?: boolean;
  stopPropagation?: boolean;
  stopImmediatePropagation?: boolean;
  propagation?: "stop" | "stopImmediate" | "continue";
}
export interface EventDescription<State = unknown, Message = unknown, NativeEvent = EventLike, Snapshot = unknown> {
  snapshot: Callable<[NativeEvent], Snapshot>;
  message?: Callable<[Snapshot, State], Message | null | undefined>;
  policy?: EventPolicy | Callable<[Snapshot, State], EventPolicy>;
  immediate?: Callable<[Snapshot, State], unknown>;
  outcome?: Callable<[Outcome, Snapshot], Message | null | undefined>;
}
export interface SchedulerContext<State = unknown, Message = unknown> {
  isLive(owner: Owner | null | undefined): boolean;
  acquire(owner: Owner, cleanup: () => unknown): () => boolean;
  dispatch<NativeEvent extends EventLike, Snapshot>(target: Owner | null | undefined, event: NativeEvent, description: EventDescription<State, Message, NativeEvent, Snapshot>): boolean;
  enqueue(input: SchedulerInput<Message>): boolean;
  fail(error: unknown): void;
  cleanupBatch(action: () => unknown): void;
  readonly state: State;
  readonly root: Owner | null;
}
export interface ScopedEffectContext<State = unknown, Message = unknown> extends EffectContext {
  owner: Owner;
  token: OperationToken & { owner: Owner };
  clock: Clock;
  isActive(): boolean;
  fail(error: unknown): void;
  dispatch<NativeEvent extends EventLike, Snapshot>(event: NativeEvent, description: EventDescription<State, Message, NativeEvent, Snapshot>): boolean;
}
export interface SchedulerOptions<State = unknown, Message = unknown, View = unknown, Patch = View, Operation = unknown> extends EffectOptions<Operation> {
  state?: State;
  prepare(state: State, input: SchedulerInput<Message>): PreparedFrame<State, Message, View, Operation>;
  dom: {
    prepare(view: View, previous: View | undefined, context: SchedulerContext<State, Message>): Patch;
    commit(patch: Patch, context: SchedulerContext<State, Message>): unknown;
    dispose?(): unknown;
    fallback?(error: unknown): unknown;
  };
  taskAdapter?: TaskAdapter<Message, Operation>;
  invoke?(callback: unknown, ...args: unknown[]): unknown;
  schedule?(callback: () => void): unknown;
  onError?(error: unknown): unknown;
  onCleanupError?(errors: unknown[]): unknown;
  onCommit?(state: State): unknown;
  onOutput?(output: unknown): unknown;
  clock?: Clock;
  capacity?: number;
  workBudget?: number;
  taskBudget?: number;
  trace?: Trace<State, Message | undefined, View>;
}
interface ActiveOperation<Message, Operation> {
  token: OperationToken & { owner: Owner };
  key: string;
  kind: Directive<Message, Operation>["kind"];
  directive: Directive<Message, Operation>;
  active: boolean;
  handle: (() => void) | null;
  controller: AbortController | null;
  release: (() => boolean) | null;
  terminalQueued: boolean;
}
interface Scope<Message, Operation> {
  id: string;
  owner: Owner;
  parent: string | null;
  depth: number;
  order: bigint;
  resources: Map<bigint, () => unknown>;
  operations: Map<string, ActiveOperation<Message, Operation>>;
}
interface CommitFrame<State, Message, View, Patch, Operation> {
  frame: PreparedFrame<State, Message, View, Operation>;
  next: Map<string, Scope<Message, Operation>>;
  nextRoot: Owner;
  nextGeneration: bigint;
  directives: { scope: Scope<Message, Operation>; directive: Directive<Message, Operation>; old: ActiveOperation<Message, Operation> | undefined; same: boolean }[];
  outputs: SchedulerInput<Message>[];
  notifications: SchedulerInput<Message>[];
  externalOutputs: unknown[];
  patch: Patch;
}

function identityPart(value: unknown): string {
  if (typeof value === "string") return `s${value.length}:${value}`;
  if (typeof value === "bigint" && value >= 0n) return `i${value}`;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return `n${value}`;
  throw new TypeError("invalid scope identity");
}

function ownerKey(owner: Owner | null | undefined): string {
  if (!owner) throw new TypeError("missing scope owner");
  return `${identityPart(owner.session)}/${identityPart(owner.generation)}`;
}

function snapshotValue(value: unknown, seen = new Map<object, object>()): unknown {
  if (value === null || typeof value !== "object") return value;
  if (seen.has(value)) return seen.get(value);
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype &&
      Object.getPrototypeOf(value) !== null) throw new TypeError("event snapshots require plain immutable values");
  const result = Array.isArray(value) ? [] : {};
  seen.set(value, result);
  for (const key of Object.keys(value)) {
    Object.defineProperty(result, key, { value: snapshotValue((value as { [key: string]: unknown })[key], seen), enumerable: true });
  }
  return Object.freeze(result);
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError(`${name} must be a positive integer`);
  return value;
}

function outcomeValue(value: unknown): asserts value is Outcome {
  if (!value || typeof (value as Outcome).ok !== "boolean") throw new TypeError("operation must return a typed outcome");
  return;
}

export function createScheduler<State = unknown, Message = unknown, View = unknown, Patch = View, Operation = unknown>(options: SchedulerOptions<State, Message, View, Patch, Operation>) {
  const { prepare, dom, taskAdapter = defaultTaskAdapter as TaskAdapter<Message, Operation>,
    invoke = (callback, ...args) => (callback as (...values: unknown[]) => unknown)(...args),
    schedule = callback => setTimeout(callback, 0),
    onError = error => console.error(error), onCleanupError = errors => console.error(errors),
    clock = monotonicClock } = options;
  const registry = taskAdapter.effectApi ? createEffectRegistry(taskAdapter.effectApi, options) : options.registry;
  if (typeof prepare !== "function" || typeof dom?.prepare !== "function" || typeof dom?.commit !== "function") {
    throw new TypeError("scheduler requires preparation and DOM adapters");
  }
  const capacity = positiveInteger(options.capacity ?? 1024, "queue capacity");
  const workBudget = positiveInteger(options.workBudget ?? 100, "work budget");
  const taskBudget = positiveInteger(options.taskBudget ?? workBudget, "task budget");
  const traceLimit = options.trace ? positiveInteger(options.trace.capacity ?? 256, "trace capacity") : 0;
  if (options.trace && typeof options.trace.project !== "function") throw new TypeError("tracing requires a projection");
  const trace: unknown[] = [];
  const queue: (SchedulerInput<Message> & { target: Owner; sequence: bigint })[] = [];
  let scopes = new Map<string, Scope<Message, Operation>>();
  let rootOwner: Owner | null = null;
  let state = options.state as State;
  let view: View | undefined;
  let status = "idle";
  let processing = false;
  let dispatchDepth = 0;
  let scheduled = false;
  let sequence = 0n;
  let revision = 0n;
  let acquisition = 0n;
  let maxGeneration = -1n;
  const cleanupErrors: unknown[] = [];
  let cleanupDepth = 0;

  function isLive(owner: Owner | null | undefined): boolean {
    try { return status !== "failed" && status !== "disposed" && scopes.has(ownerKey(owner)); }
    catch { return false; }
  }

  function emitTrace(event: TraceEvent<State, Message | undefined, View>): void {
    if (!options.trace) return;
    trace.push(options.trace.project(event));
    if (trace.length > traceLimit) trace.shift();
  }

  function reportCleanup() {
    if (cleanupDepth !== 0 || cleanupErrors.length === 0) return;
    const errors = cleanupErrors.splice(0);
    try { onCleanupError(errors); } catch (error) { console.error(error); }
  }

  function cleanup(callback: () => unknown): void {
    try { callback(); } catch (error) { cleanupErrors.push(error); }
  }

  function cleanupBatch(action: () => unknown): void {
    cleanupDepth++;
    try { action(); } finally {
      cleanupDepth--;
      reportCleanup();
      if (cleanupDepth === 0) requestDrain();
    }
  }

  function acquire(owner: Owner, callback: () => unknown): () => boolean {
    if (typeof callback !== "function") throw new TypeError("cleanup must be callable");
    const scope = scopes.get(ownerKey(owner));
    if (!scope || !isLive(owner)) {
      cleanupBatch(() => cleanup(callback));
      return () => false;
    }
    const id = acquisition++;
    scope.resources.set(id, callback);
    return () => {
      if (!scope.resources.has(id)) return false;
      scope.resources.delete(id);
      cleanupBatch(() => cleanup(callback));
      return true;
    };
  }

  function invalidate(scope: Scope<Message, Operation>, operation: ActiveOperation<Message, Operation>): void {
    if (scope.operations.get(operation.key) === operation) scope.operations.delete(operation.key);
    operation.active = false;
  }

  function disposeScopes(removed: Iterable<Scope<Message, Operation>>): void {
    const selected = [...removed].sort((a, b) => b.depth - a.depth || (a.order < b.order ? 1 : -1));
    for (const scope of selected) {
      scopes.delete(scope.id);
      for (const operation of scope.operations.values()) operation.active = false;
      scope.operations.clear();
    }
    cleanupBatch(() => {
      for (const scope of selected) {
        const callbacks = [...scope.resources.entries()].reverse();
        scope.resources.clear();
        for (const [, callback] of callbacks) cleanup(callback);
      }
    });
  }

  function fail(error: unknown): void {
    if (status === "failed" || status === "disposed") return;
    status = "failed";
    queue.length = 0;
    disposeScopes(scopes.values());
    try { dom.fallback?.(error); } catch (fallbackError) {
      error = new AggregateError([error, fallbackError], "root and error fallback failed");
    }
    try { onError(error); } catch (hostError) { console.error(hostError); }
  }

  function currentOperation(token: OperationToken | null | undefined): ActiveOperation<Message, Operation> | null {
    if (!token || !isLive(token.owner)) return null;
    const operation = scopes.get(ownerKey(token.owner))?.operations.get(token.key);
    return operation?.active && operation.token.revision === token.revision ? operation : null;
  }

  function requestDrain() {
    if (status !== "running" || processing || dispatchDepth !== 0 || cleanupDepth !== 0 || scheduled || queue.length === 0) return;
    drain();
  }

  function enqueue(input: SchedulerInput<Message>): boolean {
    if (status !== "running" || !input || !isLive(input.target)) return false;
    const completion = input.completion ? currentOperation(input.completion) : null;
    if (input.completion && (!completion ||
        ownerKey(input.completion.owner) !== ownerKey(input.target))) return false;
    if (queue.length >= capacity) {
      fail(new Error(`input queue capacity exceeded (${capacity})`));
      return false;
    }
    const item = { ...input, target: scopes.get(ownerKey(input.target))!.owner,
      completion: completion?.token, sequence: sequence++ };
    queue.push(item);
    try { emitTrace({ kind: "input", sequence: item.sequence, target: item.target, completion: item.completion,
      message: item.message }); } catch (error) { fail(error); return false; }
    requestDrain();
    return status === "running";
  }

  function resolve(operation: Operation): EffectHandler<Operation> {
    const object = registry as { resolve?: (operation: Operation) => EffectHandler<Operation> | EffectRunner<Operation> | undefined; [name: string]: unknown } | undefined;
    const value = operation as { name?: string; kind?: string } | null | undefined;
    const handler = typeof registry === "function" ? registry(operation)
      : typeof object?.resolve === "function" ? object.resolve(operation)
      : registry instanceof Map ? registry.get(value?.name ?? value?.kind ?? operation)
      : object?.[(value?.name ?? value?.kind ?? operation) as string];
    if (!handler) throw new Error("missing effect interpreter");
    return typeof handler === "function" ? { run: handler as EffectRunner<Operation> } : handler as EffectHandler<Operation>;
  }

  function prepareFrame(frame: PreparedFrame<State, Message, View, Operation>): CommitFrame<State, Message, View, Patch, Operation> {
    if (!frame || !Array.isArray(frame.scopes) || frame.scopes.length === 0) {
      throw new TypeError("prepared frame requires a complete scope tree");
    }
    const next = new Map<string, Scope<Message, Operation>>();
    let nextRoot: Owner | undefined;
    let nextGeneration = maxGeneration;
    for (const item of frame.scopes) {
      const id = ownerKey(item.owner);
      if (next.has(id)) throw new Error("duplicate scope identity");
      const parent = item.parent == null ? null : ownerKey(item.parent);
      if (parent === null) {
        if (nextRoot) throw new Error("prepared frame has multiple roots");
        nextRoot = item.owner;
      } else if (!next.has(parent)) throw new Error("scopes must be ordered parents before children");
      const old = scopes.get(id);
      if (!old) {
        if (!["number", "bigint"].includes(typeof item.owner.generation) ||
            BigInt(item.owner.generation) <= nextGeneration) throw new Error("scope generation must be monotonically fresh");
        nextGeneration = BigInt(item.owner.generation);
      }
      if (old && old.parent !== parent) throw new Error("retained scope cannot change parent");
      const owner = old?.owner ?? Object.freeze({ session: item.owner.session, generation: item.owner.generation });
      if (nextRoot && identityPart(owner.session) !== identityPart(nextRoot.session)) throw new Error("scope session mismatch");
      next.set(id, old ?? { id, owner, parent, depth: parent === null ? 0 : next.get(parent)!.depth + 1,
        order: acquisition++, resources: new Map(), operations: new Map() });
    }
    if (!nextRoot) throw new Error("prepared frame has no root");
    if (rootOwner && ownerKey(nextRoot) !== ownerKey(rootOwner)) throw new Error("root replacement requires a fresh scheduler");
    const directives: CommitFrame<State, Message, View, Patch, Operation>["directives"] = [];
    const notifications: SchedulerInput<Message>[] = [];
    const identities = new Set();
    for (const plan of frame.plans ?? []) {
      const scope = next.get(ownerKey(plan.owner));
      if (!scope) throw new Error("plan targets an absent scope");
      for (const directive of plan.directives ?? []) {
        if (!directive || typeof directive.key !== "string" ||
            !["start", "cancel", "subscribe", "unsubscribe"].includes(directive.kind)) {
          throw new TypeError("invalid plan directive");
        }
        const identity = `${scope.id}/${directive.key.length}:${directive.key}`;
        if (identities.has(identity)) throw new Error(`duplicate operation key: ${directive.key}`);
        identities.add(identity);
        const old = scope.operations.get(directive.key);
        let same = false;
        if (directive.kind === "subscribe") {
          const handler = resolve(directive.operation as Operation);
          if (typeof handler.subscribe !== "function") throw new TypeError("effect does not support subscriptions");
          handler.prepare?.(directive.operation as Operation);
          const equals = directive.equals ?? handler.equals;
          if (typeof equals !== "function") throw new TypeError("subscription requires explicit configuration comparison");
          if (old?.kind === "subscribe") same = Boolean(invoke(equals, old.directive.operation, directive.operation));
          if (typeof directive.success !== "function" && directive.success == null) throw new TypeError("subscription requires a success mapping");
          if (typeof directive.error !== "function" && directive.error == null) throw new TypeError("subscription requires an error mapping");
        } else if (directive.kind === "start") {
          const step = taskAdapter.inspect(directive.task);
          if (step.kind === "request") {
            const handler = resolve(step.operation);
            if (typeof handler.run !== "function") throw new TypeError("effect does not support tasks");
            handler.prepare?.(step.operation);
          } else if (step.kind !== "pure") throw new TypeError("invalid task adapter result");
        }
        if (!same && old?.active && old.kind === "start" && directive.kind !== "unsubscribe" &&
            Object.hasOwn(old.directive, "cancelled")) {
          notifications.push({ target: scope.owner, message: old.directive.cancelled });
        }
        directives.push({ scope, directive, old, same });
      }
    }
    const outputs = (frame.outputs ?? []).map(output => {
      const target = next.get(ownerKey(output.target));
      if (!target) throw new Error("output targets an absent scope");
      return { target: target.owner, message: output.message };
    });
    const externalOutputs = frame.externalOutputs ?? [];
    if (!Array.isArray(externalOutputs)) throw new TypeError("external outputs must be an array");
    if (externalOutputs.length && typeof options.onOutput !== "function") throw new Error("root outputs require a host handler");
    const patch = dom.prepare(frame.view, view, context);
    return { frame, next, nextRoot, nextGeneration, directives, outputs, notifications, externalOutputs, patch };
  }

  function stopOperation(scope: Scope<Message, Operation>, operation: ActiveOperation<Message, Operation>): void {
    invalidate(scope, operation);
    operation.release?.();
  }

  function makeOperation(scope: Scope<Message, Operation>, directive: Directive<Message, Operation>): ActiveOperation<Message, Operation> {
    const token = Object.freeze({ owner: scope.owner, key: directive.key, revision: revision++ });
    const operation: ActiveOperation<Message, Operation> = { token, key: directive.key, kind: directive.kind, directive, active: true,
      handle: null, controller: null, release: null, terminalQueued: false };
    scope.operations.set(directive.key, operation);
    return operation;
  }

  function installHandle(operation: ActiveOperation<Message, Operation>, handle: unknown): void {
    const cancel = typeof handle === "function" ? handle : (handle as { cancel?: unknown } | null | undefined)?.cancel;
    if (cancel != null && typeof cancel !== "function") throw new TypeError("operation cancellation must be callable");
    if (!cancel) return;
    const callback = () => cancel.call(handle);
    if (!operation.active) cleanupBatch(() => cleanup(callback)); else operation.handle = callback;
  }

  function startOperation(scope: Scope<Message, Operation>, operation: ActiveOperation<Message, Operation>): void {
    operation.release = acquire(scope.owner, () => {
      const controller = operation.controller;
      const handle = operation.handle;
      operation.controller = null;
      operation.handle = null;
      if (controller) cleanup(() => controller.abort());
      if (handle) cleanup(handle);
    });
    const operationContext = (): ScopedEffectContext<State, Message> => ({ owner: scope.owner, token: operation.token, clock,
      signal: operation.controller?.signal, isActive: () => currentOperation(operation.token) === operation,
      fail,
      dispatch: <NativeEvent extends EventLike, Snapshot>(event: NativeEvent, description: EventDescription<State, Message, NativeEvent, Snapshot>) => currentOperation(operation.token) === operation &&
        dispatch(scope.owner, event, description) });
    if (operation.kind === "subscribe") {
      operation.controller = new AbortController();
      const handler = resolve(operation.directive.operation as Operation);
      if (typeof handler.subscribe !== "function") throw new TypeError("effect does not support subscriptions");
      const emit = (outcome: Outcome): boolean => {
        if (currentOperation(operation.token) !== operation) return false;
        try {
          outcomeValue(outcome);
          const mapping = outcome.ok ? operation.directive.success : operation.directive.error;
          const message = invoke(mapping, outcome.ok ? outcome.value : outcome.error) as Message;
          return enqueue({ target: scope.owner, message, completion: operation.token });
        } catch (error) { fail(error); return false; }
      };
      installHandle(operation, handler.subscribe(operation.directive.operation as Operation, emit, operationContext()));
      return;
    }
    let task = operation.directive.task;
    const resume = (step: Extract<TaskStep<Message, Operation>, { kind: "request" }>, outcome: unknown): void => {
      if (currentOperation(operation.token) !== operation) return;
      outcomeValue(outcome);
      operation.handle = null;
      operation.controller = null;
      task = invoke(step.resume, outcome);
      advance();
    };
    const advance = () => {
      if (currentOperation(operation.token) !== operation) return;
      try {
        for (let work = 0; work < taskBudget; work++) {
          const step = taskAdapter.inspect(task);
          if (step.kind === "pure") {
            if (!operation.terminalQueued) {
              operation.terminalQueued = true;
              enqueue({ target: scope.owner, message: step.value, completion: operation.token });
            }
            return;
          }
          if (step.kind !== "request") throw new TypeError("invalid task adapter result");
          operation.controller = new AbortController();
          const handler = resolve(step.operation);
          if (typeof handler.run !== "function") throw new TypeError("effect does not support tasks");
          const result = handler.run(step.operation, operationContext());
          if (result && typeof (result as PromiseLike<unknown>).then === "function") {
            Promise.resolve(result).then(outcome => { try { resume(step, outcome); } catch (error) { fail(error); } },
              error => { if (currentOperation(operation.token) === operation) fail(error); });
            return;
          }
          if (result && Object.hasOwn(result, "promise")) {
            installHandle(operation, result);
            Promise.resolve((result as EffectHandle).promise).then(outcome => { try { resume(step, outcome); } catch (error) { fail(error); } },
              error => { if (currentOperation(operation.token) === operation) fail(error); });
            return;
          }
          if (currentOperation(operation.token) !== operation) { installHandle(operation, result); return; }
          outcomeValue(result);
          operation.controller = null;
          task = invoke(step.resume, result);
        }
        schedule(advance);
      } catch (error) { fail(error); }
    };
    advance();
  }

  function commit(prepared: CommitFrame<State, Message, View, Patch, Operation>): void {
    const { frame, next, nextRoot, nextGeneration, directives, outputs, notifications, externalOutputs, patch } = prepared;
    const removed = [...scopes.values()].filter(scope => !next.has(scope.id));
    const stopped: [Scope<Message, Operation>, ActiveOperation<Message, Operation>][] = [];
    const mappings: [ActiveOperation<Message, Operation>, Directive<Message, Operation>][] = [];
    const started: [Scope<Message, Operation>, ActiveOperation<Message, Operation>][] = [];
    cleanupBatch(() => {
      for (const { scope, directive, old, same } of directives) {
        if (same) { mappings.push([old!, directive]); continue; }
        if (old) { invalidate(scope, old); stopped.push([scope, old]); }
        if (directive.kind === "start" || directive.kind === "subscribe") started.push([scope, makeOperation(scope, directive)]);
      }
      disposeScopes(removed);
      for (const [scope, old] of stopped) stopOperation(scope, old);
    });
    if (status !== "running") return;
    scopes = next;
    maxGeneration = nextGeneration;
    rootOwner = scopes.get(ownerKey(nextRoot))!.owner;
    dom.commit(patch, context);
    if (status !== "running") return;
    state = frame.state;
    view = frame.view;
    options.onCommit?.(state);
    if (status !== "running") return;
    for (const [operation, directive] of mappings) operation.directive = directive;
    emitTrace({ kind: "render", state, view, scopes: [...scopes.values()].map(scope => scope.owner) });
    for (const output of outputs) if (!enqueue(output) && status !== "running") return;
    for (const notification of notifications) if (!enqueue(notification) && status !== "running") return;
    for (const output of externalOutputs) {
      if (status !== "running") return;
      options.onOutput!(output);
    }
    for (const [scope, operation] of started) {
      if (status !== "running") return;
      if (currentOperation(operation.token) === operation) startOperation(scope, operation);
    }
  }

  function drain() {
    if (processing || dispatchDepth !== 0 || status !== "running") return;
    processing = true;
    try {
      let work = 0;
      while (queue.length && status === "running" && work++ < workBudget) {
        const input = queue.shift()!;
        if (!isLive(input.target)) continue;
        if (input.completion) {
          const operation = currentOperation(input.completion);
          if (!operation || ownerKey(input.target) !== ownerKey(input.completion.owner)) continue;
          if (operation.kind === "start") {
            const scope = scopes.get(ownerKey(input.target));
            operation.handle = null;
            operation.controller = null;
            stopOperation(scope!, operation);
          }
        }
        commit(prepareFrame(prepare(state, input)));
      }
    } catch (error) { fail(error); }
    finally { processing = false; }
    if (queue.length && status === "running" && !scheduled) {
      scheduled = true;
      try { schedule(() => { scheduled = false; drain(); }); } catch (error) { scheduled = false; fail(error); }
    }
  }

  function dispatch<NativeEvent extends EventLike, Snapshot>(target: Owner | null | undefined, event: NativeEvent, description: EventDescription<State, Message, NativeEvent, Snapshot>): boolean {
    target ??= rootOwner;
    if (!isLive(target)) return false;
    dispatchDepth++;
    let accepted = false;
    try {
      const snapshot = snapshotValue(invoke(description.snapshot, event)) as Snapshot;
      const message = invoke(description.message, snapshot, state) as Message | null | undefined;
      const policy = (typeof description.policy === "function"
        ? invoke(description.policy, snapshot, state) : description.policy ?? {}) as EventPolicy;
      if (policy.preventDefault) {
        if (policy.passive) throw new Error("passive event cannot prevent default");
        if (event.cancelable) event.preventDefault!();
      }
      if (policy.stopImmediatePropagation || policy.propagation === "stopImmediate") event.stopImmediatePropagation!();
      else if (policy.stopPropagation || policy.propagation === "stop") event.stopPropagation!();
      accepted = message == null ? true : enqueue({ target, message });
      if (accepted && description.immediate && isLive(target)) {
        const deliver = (outcome: Outcome): void => {
          if (!isLive(target)) return;
          try {
            if (!description.outcome) {
              if (!outcome.ok) throw outcome.error;
              return;
            }
            const message = invoke(description.outcome, outcome, snapshot) as Message | null | undefined;
            if (message !== null && message !== undefined) enqueue({ target, message });
          } catch (error) { fail(error); }
        };
        let result;
        try { result = invoke(description.immediate, snapshot, state); }
        catch (error) { deliver({ ok: false, error }); return accepted; }
        if (result && typeof (result as PromiseLike<unknown>).then === "function") {
          Promise.resolve(result).then(value => deliver({ ok: true, value }), error => deliver({ ok: false, error }));
        } else deliver({ ok: true, value: result });
      }
    } catch (error) { fail(error); accepted = false; }
    finally { dispatchDepth--; requestDrain(); }
    return accepted && status === "running";
  }

  const context: SchedulerContext<State, Message> = Object.freeze({
    isLive, acquire, dispatch, enqueue, fail, cleanupBatch,
    get state() { return state; },
    get root() { return rootOwner; },
  });

  return Object.freeze({
    start(frame: PreparedFrame<State, Message, View, Operation>) {
      if (status !== "idle") throw new Error("scheduler can only start once");
      status = "running";
      processing = true;
      try { commit(prepareFrame(frame)); } catch (error) { fail(error); }
      finally { processing = false; }
      requestDrain();
      return status === "running";
    },
    enqueue, dispatch, acquire, isLive,
    dispose() {
      if (status === "disposed" || status === "failed") return;
      status = "disposed";
      queue.length = 0;
      disposeScopes(scopes.values());
      cleanupBatch(() => cleanup(() => dom.dispose?.()));
    },
    get state() { return state; },
    get status() { return status; },
    get pending() { return queue.length; },
    get context() { return context; },
    inspect() {
      return { status, pending: queue.length, nextSequence: sequence,
        scopes: [...scopes.values()].map(scope => ({ owner: scope.owner, parent: scope.parent,
          resources: scope.resources.size, operations: [...scope.operations.values()].map(operation => operation.token) })),
        trace: [...trace] };
    },
  });
}
