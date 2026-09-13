import type { EffectContext, Owner, Outcome } from "../../runtime/effects.mjs";

export interface Search { owner: Owner; key: string; query: string; cancelled: boolean; finish(value: string): void; }

export function createProvider(_api: unknown, configuration: { searches?: unknown }) {
  const searches = configuration?.searches;
  if (!Array.isArray(searches)) throw new TypeError("Search provider requires its result array");
  return { run(encoded: string, context: EffectContext) {
    const values = JSON.parse(encoded);
    if (!Array.isArray(values) || values.length !== 2 || values.some(value => typeof value !== "string")) {
      throw new TypeError("Invalid search operation");
    }
    let finish!: (value: string) => void;
    const promise = new Promise<Outcome<string>>(resolve => { finish = value => resolve({ ok: true, value }); });
    const search = { owner: context.owner!, key: values[0], query: values[1], cancelled: false, finish };
    searches.push(search);
    return { promise, cancel() { search.cancelled = true; } };
  } };
}
