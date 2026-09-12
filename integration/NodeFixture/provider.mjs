export function createStorageProvider(_api, configuration) {
  const storage = configuration?.storage;
  if (!storage || typeof storage.save !== "function") throw new TypeError("Storage save implementation is required");
  const encodeOutcome = outcome => {
    if (!outcome || typeof outcome.ok !== "boolean") throw new TypeError("Invalid storage outcome");
    if (outcome.ok) {
      if (typeof outcome.value !== "bigint" || outcome.value < 0n) throw new TypeError("Storage success must be a natural bigint");
      return { ok: true, value: String(outcome.value) };
    }
    if (typeof outcome.error !== "string") throw new TypeError("Storage failure must be a string");
    return { ok: false, error: outcome.error };
  };
  return { run(encoded, context) {
    const [subject, [key, decimal]] = JSON.parse(encoded);
    const pending = storage.save(subject, key, BigInt(decimal), context);
    if (pending && !Object.hasOwn(pending, "promise") && typeof pending.ok === "boolean") return encodeOutcome(pending);
    if (!pending || typeof pending.cancel !== "function") throw new TypeError("Storage save must return a cancellable promise");
    return {
      get promise() {
        const promise = pending.promise;
        if (!promise || typeof promise.then !== "function") throw new TypeError("Storage save must return a cancellable promise");
        return promise.then(encodeOutcome);
      },
      cancel: () => pending.cancel(),
    };
  } };
}
