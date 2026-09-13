import { createTimerInterpreter } from "./effects.mjs";

export function createTimerProvider() {
  return createTimerInterpreter<string, string>(value => {
    if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) throw new TypeError("Invalid timer operation");
    return BigInt(value);
  }, () => "unit");
}
