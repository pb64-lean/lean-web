import { runOperation } from "./operations.mjs";

export function createInterpreter(_api, configuration) {
  if (!configuration || typeof configuration.offset !== "bigint") throw new TypeError("The provider requires a bigint offset");
  return {
    run(encoded) {
      configuration.calls?.push(encoded);
      if (Object.hasOwn(configuration, "outcome")) return configuration.outcome;
      return runOperation(encoded, configuration.offset);
    },
  };
}
