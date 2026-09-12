export function createInterpreter(_api, configuration) {
  if (!configuration || typeof configuration.offset !== "bigint") throw new TypeError("The provider requires a bigint offset");
  return {
    run(encoded) {
      configuration.calls?.push(encoded);
      if (Object.hasOwn(configuration, "outcome")) return configuration.outcome;
      if (encoded.startsWith("add:")) return { ok: true, value: String(BigInt(encoded.slice(4)) + configuration.offset) };
      if (encoded.startsWith("reject:")) return { ok: false, error: encoded.slice(7) };
      throw new TypeError("Unknown encoded operation");
    },
  };
}
