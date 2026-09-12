export function createInterpreter(_api, configuration) {
  if (typeof configuration?.registry !== "function") throw new TypeError("The state provider requires an outcome source");
  const encode = value => value.ok ? { ok: true, value: String(value.value) } : { ok: false, error: String(value.error) };
  return { run(operation, context) {
    if (!/^(0|[1-9][0-9]*)$/.test(operation)) throw new TypeError("Invalid state operation");
    const value = BigInt(operation);
    const handler = configuration.registry(value);
    if (typeof handler?.run !== "function") throw new TypeError("The state outcome source has no task handler");
    const result = handler.run(value, context);
    if (result && Object.hasOwn(result, "promise")) return {
      get promise() { return result.promise.then(encode); },
      ...(result.cancel ? { cancel: () => result.cancel() } : {}),
    };
    return encode(result);
  } };
}
