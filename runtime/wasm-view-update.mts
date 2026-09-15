export type WireValue = null | boolean | number | string | readonly WireValue[] |
  { readonly [name: string]: WireValue };

type Segment = string | number;
interface ChangeNode {
  replacement?: WireValue;
  children: Map<Segment, ChangeNode>;
}

export interface PreparedWasmView<View> {
  readonly source: WireValue;
  readonly view: View;
  readonly previous?: View;
  commit(): void;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError(`${label} must be an object`);
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(`${label} must be a plain object`);
  return value as Record<string, unknown>;
}

function fields(value: Record<string, unknown>, expected: readonly string[], label: string): void {
  const keys = Object.keys(value);
  if (keys.length !== expected.length || expected.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`${label} has invalid fields`);
  }
}

function generation(value: unknown): string {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) {
    throw new TypeError("View generation must be a natural number encoded as text");
  }
  return value;
}

function immutable(value: unknown, ancestors = new Set<object>()): WireValue {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "object") throw new TypeError("View data must contain JSON values");
  if (ancestors.has(value)) throw new TypeError("View data must not contain cycles");
  ancestors.add(value);
  try {
    if (Array.isArray(value)) {
      const result: WireValue[] = [];
      for (let index = 0; index < value.length; index += 1) {
        if (!Object.hasOwn(value, index)) throw new TypeError("View arrays must not contain holes");
        result.push(immutable(value[index], ancestors));
      }
      return Object.freeze(result);
    }
    const input = object(value, "View data");
    return Object.freeze(Object.fromEntries(Object.entries(input).map(([key, entry]) => [key, immutable(entry, ancestors)])));
  } finally {
    ancestors.delete(value);
  }
}

function changes(input: unknown): ChangeNode {
  if (!Array.isArray(input)) throw new TypeError("View patch changes must be an array");
  const root: ChangeNode = { children: new Map() };
  for (const item of input) {
    const change = object(item, "View change");
    fields(change, ["path", "value"], "View change");
    if (!Array.isArray(change.path)) throw new TypeError("View change path must be an array");
    let node = root;
    for (const segment of change.path) {
      if (node.replacement !== undefined) throw new TypeError("View change paths must not overlap");
      if (typeof segment !== "string" &&
          !(typeof segment === "number" && Number.isSafeInteger(segment) && segment >= 0)) {
        throw new TypeError("View change path segments must be text or nonnegative integer indices");
      }
      let child = node.children.get(segment);
      if (child === undefined) {
        child = { children: new Map() };
        node.children.set(segment, child);
      }
      node = child;
    }
    if (node.replacement !== undefined || node.children.size !== 0) {
      throw new TypeError("View change paths must not overlap");
    }
    node.replacement = immutable(change.value);
  }
  return root;
}

function apply(source: WireValue, change: ChangeNode): WireValue {
  if (change.replacement !== undefined) return change.replacement;
  if (change.children.size === 0) return source;
  if (Array.isArray(source)) {
    const result = source.slice();
    for (const [segment, child] of change.children) {
      if (typeof segment !== "number" || segment >= source.length) throw new TypeError("View change array index is out of bounds");
      result[segment] = apply(source[segment], child);
    }
    return Object.freeze(result);
  }
  const input = object(source, "View change parent");
  const result = { ...input };
  for (const [segment, child] of change.children) {
    if (typeof segment !== "string" || !Object.hasOwn(input, segment)) throw new TypeError("View change field does not exist");
    Object.defineProperty(result, segment, {
      value: apply(input[segment] as WireValue, child), enumerable: true, configurable: true, writable: true,
    });
  }
  return Object.freeze(result) as WireValue;
}

export class WasmViewBaseError extends Error {
  constructor(message: string) {super(message); this.name = "WasmViewBaseError";}
}

export class WasmViewStore<View> {
  readonly #decode: (source: WireValue) => View;
  #current?: { generation: string; source: WireValue; view: View };
  #epoch = 0;

  constructor(decode: (source: WireValue) => View) {
    this.#decode = decode;
  }

  prepare(input: unknown, nextGeneration: string): PreparedWasmView<View> {
    const epoch = this.#epoch;
    const next = generation(nextGeneration);
    const value: unknown = typeof input === "string" ? JSON.parse(input) : input;
    const envelope = object(value, "Wasm view");
    const current = this.#current;
    let source: WireValue;
    if (envelope.kind === "viewPatch") {
      fields(envelope, ["kind", "baseGeneration", "changes"], "View patch");
      const base = generation(envelope.baseGeneration);
      if (current === undefined) throw new WasmViewBaseError("View patch requires an initial full view");
      if (base !== current.generation) throw new WasmViewBaseError("View patch base generation does not match the presented view");
      source = apply(current.source, changes(envelope.changes));
    } else {
      source = immutable(envelope);
    }
    const view = current !== undefined && source === current.source ? current.view : this.#decode(source);
    return {
      source,
      view,
      previous: current?.view,
      commit: () => {
        if (epoch !== this.#epoch) throw new Error("Prepared view is no longer current");
        this.#current = { generation: next, source, view };
        this.#epoch += 1;
      },
    };
  }
}
