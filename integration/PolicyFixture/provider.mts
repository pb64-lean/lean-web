import { createTimerInterpreter, type EffectContext, type Outcome, type createScriptedInterpreter } from "../../runtime/effects.mjs";

export interface Job { kind: "job"; value: bigint; attempt: bigint; mode: "readOnly" | "idempotent"; key: string; }
interface Timer { kind: "timer"; milliseconds: bigint; }
type Scripted = ReturnType<typeof createScriptedInterpreter<Job, Outcome<bigint, string>>>;

const natural = (value: unknown) => {
  if (typeof value !== "string" || !/^(?:0|[1-9][0-9]*)$/.test(value)) throw new TypeError("Invalid policy natural value");
  return BigInt(value);
};
function operation(text: string): Job | Timer {
  const value = JSON.parse(text);
  if (!Array.isArray(value)) throw new TypeError("Invalid policy operation");
  if (value.length === 2 && value[0] === "timer") return { kind: "timer", milliseconds: natural(value[1]) };
  if (value.length === 5 && value[0] === "job" && ["readOnly", "idempotent"].includes(value[3]) && typeof value[4] === "string") {
    return { kind: "job", value: natural(value[1]), attempt: natural(value[2]), mode: value[3], key: value[4] };
  }
  throw new TypeError("Invalid policy operation");
}

export function createProvider(_api: unknown, configuration: { scripted?: {registry(operation: Job): ReturnType<Scripted["registry"]>} }) {
  const scripted = configuration?.scripted;
  if (typeof scripted?.registry !== "function") throw new TypeError("Policy fixture requires a scripted interpreter");
  const timer = createTimerInterpreter<Timer, null>(value => value.milliseconds, () => null);
  return Object.freeze({ run(encoded: string, context: EffectContext) {
    const value = operation(encoded);
    const pending = value.kind === "timer" ? timer.run(value, context) : scripted.registry(value).run(value, context);
    return { promise: pending.promise.then(outcome => {
      if (!outcome || typeof outcome.ok !== "boolean") throw new TypeError("Invalid policy outcome");
      if (!outcome.ok) {
        if (typeof outcome.error !== "string") throw new TypeError("Invalid policy error");
        return { ok: false, error: JSON.stringify(outcome.error) };
      }
      if (value.kind === "timer") {
        if (outcome.value !== null) throw new TypeError("Invalid timer outcome");
        return { ok: true, value: "null" };
      }
      if (typeof outcome.value !== "bigint" || outcome.value < 0n) throw new TypeError("Invalid policy result");
      return { ok: true, value: JSON.stringify(String(outcome.value)) };
    }), cancel: () => pending.cancel() };
  } });
}
