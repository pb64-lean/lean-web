import type { EffectContext } from "../../runtime/effects.mjs";
export type Outcome = { ok: true; value: bigint } | { ok: false; error: string };
interface PendingOutcome { promise: Promise<Outcome>; cancel?: () => void }
export type Registry = (operation: bigint) => { run(operation: bigint, context: EffectContext): unknown };

export function createInterpreter(_api: unknown, configuration?: { registry?: Registry }) {
  if (typeof configuration?.registry !== "function") throw new TypeError("The state provider requires an outcome source");
  const encode = (value: Outcome) => value.ok ? { ok: true, value: String(value.value) } : { ok: false, error: String(value.error) };
  return { run(operation: string, context: EffectContext) {
    if (!/^(0|[1-9][0-9]*)$/.test(operation)) throw new TypeError("Invalid state operation");
    const value = BigInt(operation);
    const handler = configuration.registry!(value);
    if (typeof handler?.run !== "function") throw new TypeError("The state outcome source has no task handler");
    const result = handler.run(value, context);
    if (result && Object.hasOwn(result, "promise")) {
      const pending = result as PendingOutcome;
      return {
        get promise() { return pending.promise.then(encode); },
        ...(pending.cancel ? { cancel: () => pending.cancel!() } : {}),
      };
    }
    return encode(result as Outcome);
  } };
}
