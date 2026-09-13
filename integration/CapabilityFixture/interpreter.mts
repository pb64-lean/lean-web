import { runOperation } from "./operations.mjs";

export interface InterpreterConfiguration {
  offset: bigint;
  calls?: string[];
  outcome?: unknown;
}

export function createInterpreter(_api: unknown, configuration?: InterpreterConfiguration) {
  if (!configuration || typeof configuration.offset !== "bigint") throw new TypeError("The provider requires a bigint offset");
  return {
    run(encoded: string) {
      configuration.calls?.push(encoded);
      if (Object.hasOwn(configuration, "outcome")) return configuration.outcome;
      return runOperation(encoded, configuration.offset);
    },
  };
}
