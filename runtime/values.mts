import { LeanRuntimeError } from "./errors.mjs";
import { ABI_VERSION } from "./version.mjs";

export { ABI_VERSION, WORD_BITS } from "./version.mjs";

export type LeanValue = unknown;
export interface LeanConstructor<Fields extends unknown[] = unknown[]> {
  tag: number;
  fields: Fields;
  usizes: bigint[];
  scalars: { [offset: string]: number | bigint };
}
export type LeanList<T = unknown> = 0 | LeanConstructor<[T, LeanList<T>]>;

export function assertAbi(expected: number): void {
  if (expected !== ABI_VERSION) {
    throw new LeanRuntimeError("initialization", `runtime ABI mismatch: expected ${expected}, received ${ABI_VERSION}`);
  }
}

export function ctor(constructorTag: number): number;
export function ctor<Fields extends [unknown, ...unknown[]]>(constructorTag: number, fields: Fields, usizes?: bigint[], scalars?: LeanConstructor["scalars"]): LeanConstructor<Fields>;
export function ctor<Fields extends unknown[]>(constructorTag: number, fields: Fields, usizes?: bigint[], scalars?: LeanConstructor["scalars"]): number | LeanConstructor<Fields>;
export function ctor(constructorTag: number, fields: unknown[] = [], usizes: bigint[] = [], scalars: LeanConstructor["scalars"] = {}): number | LeanConstructor {
  if (!Number.isSafeInteger(constructorTag) || constructorTag < 0) {
    throw new LeanRuntimeError("representation", "invalid constructor tag");
  }
  if (fields.length === 0 && usizes.length === 0 && Object.keys(scalars).length === 0) return constructorTag;
  return { tag: constructorTag, fields: [...fields], usizes: [...usizes], scalars: { ...scalars } };
}

export function tag(value: unknown): number {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  if (value !== null && typeof value === "object" && Number.isSafeInteger((value as LeanConstructor).tag)) return (value as LeanConstructor).tag;
  throw new LeanRuntimeError("representation", "constructor expected");
}

export function cloneCtor<Fields extends unknown[]>(value: LeanConstructor<Fields>): LeanConstructor<Fields>;
export function cloneCtor(value: number): number;
export function cloneCtor(value: number | LeanConstructor): number | LeanConstructor {
  if (typeof value === "number") return value;
  return { tag: tag(value), fields: [...value.fields], usizes: [...value.usizes], scalars: { ...value.scalars } };
}

export const isShared: (_value?: unknown) => number = () => 1;

const closureKind = Symbol("Lean closure");
const callKind = Symbol("Lean tail call");

export interface LeanClosure<Result = unknown> {
  readonly [closureKind]: true;
  readonly fn: (...args: never[]) => Result;
  readonly arity: number;
  readonly args: readonly unknown[];
}
interface TailCall<Result = unknown> {
  [callKind]: true;
  fn: (...args: never[]) => Result;
  args: readonly unknown[];
  remaining: readonly unknown[];
}

export function pap<Result>(fn: (...args: never[]) => Result, arity: number, args: readonly unknown[] = []): LeanClosure<Result> {
  if (typeof fn !== "function" || !Number.isSafeInteger(arity) || arity < 0 || args.length > arity) {
    throw new LeanRuntimeError("application", "invalid partial application");
  }
  return Object.freeze({ [closureKind]: true as const, fn, arity, args: Object.freeze([...args]) });
}

export function tailCall<Result>(fn: (...args: never[]) => Result, args: readonly unknown[]): TailCall<Result> {
  return { [callKind]: true, fn, args, remaining: [] };
}

export function applyStep(closure: unknown, args: readonly unknown[]): LeanClosure | TailCall {
  if (closure === null || typeof closure !== "object" || (closure as LeanClosure)[closureKind] !== true) {
    throw new LeanRuntimeError("application", "Lean closure expected");
  }
  const value = closure as LeanClosure;
  const supplied = [...value.args, ...args];
  if (supplied.length < value.arity) return pap(value.fn, value.arity, supplied);
  const call = tailCall(value.fn, supplied.slice(0, value.arity));
  call.remaining = supplied.slice(value.arity);
  return call;
}

function drive(value: unknown): unknown {
  const pending: (readonly unknown[])[] = [];
  for (;;) {
    if (value !== null && typeof value === "object" && (value as TailCall)[callKind] === true) {
      const call = value as TailCall;
      if (call.remaining.length !== 0) pending.push(call.remaining);
      value = (call.fn as (...args: unknown[]) => unknown)(...call.args);
    } else if (pending.length !== 0) {
      value = applyStep(value, pending.pop()!);
    } else {
      return value;
    }
  }
}

export type Driven<Result> = Result extends TailCall<infer Value> ? Driven<Value> : Result;

export function run<Result>(fn: (...args: never[]) => Result, args: readonly unknown[] = []): Driven<Result> {
  return drive(tailCall(fn, args)) as Driven<Result>;
}

export function apply<Result>(closure: LeanClosure<Result>, args: readonly unknown[]): Result;
export function apply(closure: unknown, args: readonly unknown[]): unknown;
export function apply(closure: unknown, args: readonly unknown[]): unknown {
  return drive(applyStep(closure, args));
}

export function listFromArray<T>(values: readonly T[]): LeanList<T> {
  let result: LeanList<T> = 0;
  for (let index = values.length - 1; index >= 0; index--) result = ctor(1, [values[index], result]);
  return result;
}

export function listToArray<T>(list: LeanList<T>): T[] {
  const result: T[] = [];
  while (tag(list) === 1) {
    const cell = list as LeanConstructor<[T, LeanList<T>]>;
    result.push(cell.fields[0]);
    list = cell.fields[1];
  }
  if (tag(list) !== 0) throw new LeanRuntimeError("representation", "invalid list constructor");
  return result;
}

export const none = 0;
export const some = <T,>(value: T) => ctor(1, [value]);
