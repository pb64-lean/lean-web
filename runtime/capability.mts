import { stringFromJs } from "./strings.mjs";
import type { EffectContext, EffectHandle, Outcome } from "./effects.mjs";

export interface EffectHandler<Operation = unknown> {
  prepare?(operation: Operation): unknown;
  run?(operation: Operation, context: EffectContext): unknown;
  subscribe?(operation: Operation, emit: (outcome: Outcome) => boolean, context: EffectContext): unknown;
  equals?(left: Operation, right: Operation): boolean;
}
export type EffectRunner<Operation = unknown> = (operation: Operation, context: EffectContext) => unknown;
export type EffectRegistry<Operation = unknown> =
  | ((operation: Operation) => EffectHandler<Operation> | EffectRunner<Operation> | undefined)
  | { resolve(operation: Operation): EffectHandler<Operation> | EffectRunner<Operation> | undefined }
  | Map<unknown, EffectHandler<Operation> | EffectRunner<Operation>>
  | { [name: string]: EffectHandler<Operation> | EffectRunner<Operation> | undefined };

interface EffectProvider {
  name: string;
  entries: readonly string[];
  create(api: EffectApi, configuration: unknown): unknown;
  encodeValues(...args: unknown[]): unknown;
  encodeErrors(...args: unknown[]): unknown;
  successValues(operation: unknown, value: string): unknown;
  successErrors(operation: unknown, value: string): unknown;
  failureValues(operation: unknown, value: string): unknown;
  failureErrors(operation: unknown, value: string): unknown;
}
export interface EffectApi { __leanWebEffects?: readonly EffectProvider[] }
export interface EffectOptions<Operation = unknown> {
  effectEntries?: string[];
  effects?: Map<string, unknown> | { [name: string]: unknown };
  registry?: EffectRegistry<Operation>;
}

interface ProviderImplementation extends EffectHandler<string> {
  run(operation: string, context: EffectContext): unknown;
  then?: unknown;
}

function checked(values: unknown, errors: unknown, label: string): unknown {
  if (!Array.isArray(errors) || errors.length || !Array.isArray(values) || values.length !== 1) {
    throw new TypeError(`${label}: ${(errors as unknown[] | null | undefined)?.[0] ?? "invalid typed value"}`);
  }
  return values[0];
}

export function createEffectRegistry<Operation = unknown>(api: EffectApi | undefined, options: EffectOptions<Operation> = {}, entries = options.effectEntries): EffectRegistry<Operation> | undefined {
  const all = api?.__leanWebEffects;
  if (all === undefined) return options.registry;
  if (!Array.isArray(all)) throw new TypeError("Compiled effect requirements are invalid");
  if (entries !== undefined && (!Array.isArray(entries) || entries.some(value => typeof value !== "string"))) {
    throw new TypeError("Effect entry selection must be an array of export names");
  }
  const providers: readonly EffectProvider[] = all;
  const required = entries === undefined ? providers : providers.filter(provider => provider.entries.some(entry => entries.includes(entry)));
  if (!all.length) return options.registry;
  if (!required.length) throw new TypeError("Effect entry selection omitted every required provider");
  if (required.length !== 1) throw new TypeError("Select an entry with one complete effect signature");
  if (options.registry !== undefined) throw new TypeError("Compiled effects require their declared provider configuration");
  const provider = required[0];
  if (typeof provider.create !== "function") throw new TypeError(`Effect provider ${provider.name} has no factory`);
  const configuration = options.effects instanceof Map ? options.effects.get(provider.name) : options.effects?.[provider.name];
  const implementation = provider.create(api!, configuration) as ProviderImplementation | null;
  if (!implementation || typeof implementation.run !== "function" || typeof implementation.then === "function") {
    throw new TypeError(`Effect provider ${provider.name} must resolve its task handler synchronously`);
  }
  for (const method of ["subscribe", "equals"] as const) {
    if (implementation[method] !== undefined && typeof implementation[method] !== "function") {
      throw new TypeError(`Effect provider ${provider.name} has an invalid ${method} handler`);
    }
  }
  const encode = (operation: Operation): string => {
    const value = checked(provider.encodeValues(operation), provider.encodeErrors(operation), "Effect encoding failed");
    if (typeof value !== "string") throw new TypeError("Effect encoding must return a string");
    return value;
  };
  const decode = (operation: Operation, value: unknown): Outcome => {
    const outcome = value as Outcome<string, string> | null;
    if (!outcome || typeof outcome.ok !== "boolean" || typeof (outcome.ok ? outcome.value : outcome.error) !== "string") {
      throw new TypeError("Effect provider must return a string outcome");
    }
    const text = stringFromJs(outcome.ok ? outcome.value : outcome.error);
    return outcome.ok
      ? { ok: true, value: checked(provider.successValues(operation, text), provider.successErrors(operation, text), "Effect success decoding failed") }
      : { ok: false, error: checked(provider.failureValues(operation, text), provider.failureErrors(operation, text), "Effect failure decoding failed") };
  };
  const handler = Object.freeze({
    prepare: encode,
    run(operation: Operation, context: EffectContext): Outcome | EffectHandle<Outcome> {
      const result = implementation.run(encode(operation), context);
      if (result && Object.hasOwn(result, "promise")) {
        const handle = result as EffectHandle;
        if (handle.cancel !== undefined && typeof handle.cancel !== "function") throw new TypeError("Effect cancellation must be callable");
        return { get promise() {
          const pending = handle.promise;
          if (!pending || typeof pending.then !== "function") throw new TypeError("Effect handle requires a promise");
          return Promise.resolve(pending).then(outcome => decode(operation, outcome));
        },
          ...(handle.cancel ? { cancel: () => handle.cancel!() } : {}) };
      }
      if (result && typeof (result as PromiseLike<unknown>).then === "function") {
        throw new TypeError("Asynchronous effect providers must return an owned promise handle");
      }
      return decode(operation, result);
    },
    ...(implementation.subscribe ? { subscribe(operation: Operation, emit: (outcome: Outcome) => boolean, context: EffectContext) {
      return implementation.subscribe!(encode(operation), outcome => {
        try { return emit(decode(operation, outcome)); }
        catch (error) { context.fail!(error); return false; }
      }, context);
    } } : {}),
    ...(implementation.equals ? { equals: (left: Operation, right: Operation) => implementation.equals!(encode(left), encode(right)) } : {}),
  });
  return Object.assign(() => handler, { resolve: () => handler });
}
