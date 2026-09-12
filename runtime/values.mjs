import { LeanRuntimeError } from "./errors.mjs";
import { ABI_VERSION } from "./version.mjs";

export { ABI_VERSION, WORD_BITS } from "./version.mjs";

export function assertAbi(expected) {
  if (expected !== ABI_VERSION) {
    throw new LeanRuntimeError("initialization", `runtime ABI mismatch: expected ${expected}, received ${ABI_VERSION}`);
  }
}

export function ctor(constructorTag, fields = [], usizes = [], scalars = {}) {
  if (!Number.isSafeInteger(constructorTag) || constructorTag < 0) {
    throw new LeanRuntimeError("representation", "invalid constructor tag");
  }
  if (fields.length === 0 && usizes.length === 0 && Object.keys(scalars).length === 0) return constructorTag;
  return { tag: constructorTag, fields: [...fields], usizes: [...usizes], scalars: { ...scalars } };
}

export function tag(value) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return value;
  if (value !== null && typeof value === "object" && Number.isSafeInteger(value.tag)) return value.tag;
  throw new LeanRuntimeError("representation", "constructor expected");
}

export function cloneCtor(value) {
  if (typeof value === "number") return value;
  return { tag: tag(value), fields: [...value.fields], usizes: [...value.usizes], scalars: { ...value.scalars } };
}

export const isShared = () => 1;

const closureKind = Symbol("Lean closure");
const callKind = Symbol("Lean tail call");

export function pap(fn, arity, args = []) {
  if (typeof fn !== "function" || !Number.isSafeInteger(arity) || arity < 0 || args.length > arity) {
    throw new LeanRuntimeError("application", "invalid partial application");
  }
  return Object.freeze({ [closureKind]: true, fn, arity, args: Object.freeze([...args]) });
}

export function tailCall(fn, args) {
  return { [callKind]: true, fn, args, remaining: [] };
}

export function applyStep(closure, args) {
  if (closure === null || typeof closure !== "object" || closure[closureKind] !== true) {
    throw new LeanRuntimeError("application", "Lean closure expected");
  }
  const supplied = [...closure.args, ...args];
  if (supplied.length < closure.arity) return pap(closure.fn, closure.arity, supplied);
  const call = tailCall(closure.fn, supplied.slice(0, closure.arity));
  call.remaining = supplied.slice(closure.arity);
  return call;
}

function drive(value) {
  const pending = [];
  for (;;) {
    if (value !== null && typeof value === "object" && value[callKind] === true) {
      if (value.remaining.length !== 0) pending.push(value.remaining);
      value = value.fn(...value.args);
    } else if (pending.length !== 0) {
      value = applyStep(value, pending.pop());
    } else {
      return value;
    }
  }
}

export function run(fn, args = []) {
  return drive(tailCall(fn, args));
}

export function apply(closure, args) {
  return drive(applyStep(closure, args));
}

export function listFromArray(values) {
  let result = 0;
  for (let index = values.length - 1; index >= 0; index--) result = ctor(1, [values[index], result]);
  return result;
}

export function listToArray(list) {
  const result = [];
  while (tag(list) === 1) {
    result.push(list.fields[0]);
    list = list.fields[1];
  }
  if (tag(list) !== 0) throw new LeanRuntimeError("representation", "invalid list constructor");
  return result;
}

export const none = 0;
export const some = value => ctor(1, [value]);
