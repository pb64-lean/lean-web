import { stringFromJs } from "./strings.mjs";

function checked(values, errors, label) {
  if (!Array.isArray(errors) || errors.length || !Array.isArray(values) || values.length !== 1) {
    throw new TypeError(`${label}: ${errors?.[0] ?? "invalid typed value"}`);
  }
  return values[0];
}

export function createEffectRegistry(api, options = {}, entries = options.effectEntries) {
  const all = api?.__leanWebEffects;
  if (all === undefined) return options.registry;
  if (!Array.isArray(all)) throw new TypeError("Compiled effect requirements are invalid");
  if (entries !== undefined && (!Array.isArray(entries) || entries.some(value => typeof value !== "string"))) {
    throw new TypeError("Effect entry selection must be an array of export names");
  }
  const required = entries === undefined ? all : all.filter(provider => provider.entries.some(entry => entries.includes(entry)));
  if (!all.length) return options.registry;
  if (!required.length) throw new TypeError("Effect entry selection omitted every required provider");
  if (required.length !== 1) throw new TypeError("Select an entry with one complete effect signature");
  if (options.registry !== undefined) throw new TypeError("Compiled effects require their declared provider configuration");
  const provider = required[0];
  if (typeof provider.create !== "function") throw new TypeError(`Effect provider ${provider.name} has no factory`);
  const configuration = options.effects instanceof Map ? options.effects.get(provider.name) : options.effects?.[provider.name];
  const implementation = provider.create(api, configuration);
  if (!implementation || typeof implementation.run !== "function" || typeof implementation.then === "function") {
    throw new TypeError(`Effect provider ${provider.name} must resolve its task handler synchronously`);
  }
  for (const method of ["subscribe", "equals"]) {
    if (implementation[method] !== undefined && typeof implementation[method] !== "function") {
      throw new TypeError(`Effect provider ${provider.name} has an invalid ${method} handler`);
    }
  }
  const encode = operation => {
    const value = checked(provider.encodeValues(operation), provider.encodeErrors(operation), "Effect encoding failed");
    if (typeof value !== "string") throw new TypeError("Effect encoding must return a string");
    return value;
  };
  const decode = (operation, outcome) => {
    if (!outcome || typeof outcome.ok !== "boolean" || typeof (outcome.ok ? outcome.value : outcome.error) !== "string") {
      throw new TypeError("Effect provider must return a string outcome");
    }
    const value = stringFromJs(outcome.ok ? outcome.value : outcome.error);
    return outcome.ok
      ? { ok: true, value: checked(provider.successValues(operation, value), provider.successErrors(operation, value), "Effect success decoding failed") }
      : { ok: false, error: checked(provider.failureValues(operation, value), provider.failureErrors(operation, value), "Effect failure decoding failed") };
  };
  const handler = Object.freeze({
    prepare: encode,
    run(operation, context) {
      const result = implementation.run(encode(operation), context);
      if (result && Object.hasOwn(result, "promise")) {
        if (result.cancel !== undefined && typeof result.cancel !== "function") throw new TypeError("Effect cancellation must be callable");
        return { get promise() {
          const pending = result.promise;
          if (!pending || typeof pending.then !== "function") throw new TypeError("Effect handle requires a promise");
          return Promise.resolve(pending).then(outcome => decode(operation, outcome));
        },
          ...(result.cancel ? { cancel: () => result.cancel() } : {}) };
      }
      if (result && typeof result.then === "function") {
        throw new TypeError("Asynchronous effect providers must return an owned promise handle");
      }
      return decode(operation, result);
    },
    ...(implementation.subscribe ? { subscribe(operation, emit, context) {
      return implementation.subscribe(encode(operation), outcome => {
        try { return emit(decode(operation, outcome)); }
        catch (error) { context.fail(error); return false; }
      }, context);
    } } : {}),
    ...(implementation.equals ? { equals: (left, right) => implementation.equals(encode(left), encode(right)) } : {}),
  });
  return Object.assign(() => handler, { resolve: () => handler });
}
