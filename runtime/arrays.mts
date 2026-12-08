import { LeanRuntimeError, panic } from "./errors.mjs";
import { listFromArray, listToArray } from "./values.mjs";

function indexIn(array: { readonly length: number }, index: unknown): index is bigint {
  return typeof index === "bigint" && index >= 0n && index < BigInt(array.length);
}

function checkedIndex(array: { readonly length: number }, index: bigint) {
  if (!indexIn(array, index)) throw new LeanRuntimeError("primitive", "invalid checked array index");
  return Number(index);
}

function allocationSize(size: bigint) {
  if (typeof size !== "bigint" || size < 0n || size > 0xffffffffn) {
    throw new LeanRuntimeError("resource", "array size exceeds the JavaScript allocation profile");
  }
  return Number(size);
}

export const lean_mk_empty_array = <T,>(): T[] => [];
export function lean_mk_empty_array_with_capacity<T>(capacity: bigint): T[] {
  allocationSize(capacity);
  return [];
}
export const lean_mk_array = <T,>(size: bigint, value: T): T[] => new Array(allocationSize(size)).fill(value);
export const lean_array_mk = listToArray;
export const lean_array_to_list = listFromArray;
// JavaScript updates create fresh arrays, so the native linearity marker has no effect.
export const lean_array_propagate_mark = <T extends readonly unknown[]>(_source: readonly unknown[], destination: T) => destination;
export const lean_array_size = (value: readonly unknown[]) => BigInt(value.length);
export const lean_array_get_size = lean_array_size;
export const lean_array_sz = lean_array_size;
export const lean_array_push = <T,>(array: readonly T[], value: T) => [...array, value];
export const lean_array_pop = <T,>(array: readonly T[]) => array.slice(0, Math.max(0, array.length - 1));
export const lean_array_uget = <T,>(array: readonly T[], index: bigint) => array[checkedIndex(array, index)];
export const lean_array_fget = lean_array_uget;
export const lean_array_uget_borrowed = lean_array_uget;
export const lean_array_fget_borrowed = lean_array_uget;

export function lean_array_get<T>(defaultValue: T, array: readonly T[], index: bigint): T {
  return indexIn(array, index) ? array[Number(index)] : panic(defaultValue, "Error: index out of bounds");
}

export const lean_array_get_borrowed = lean_array_get;

export function lean_array_uset<T>(array: readonly T[], index: bigint, value: T) {
  const offset = checkedIndex(array, index);
  const result = array.slice();
  result[offset] = value;
  return result;
}

export const lean_array_fset = lean_array_uset;

export function lean_array_set<T>(array: readonly T[], index: bigint, value: T) {
  return indexIn(array, index) ? lean_array_uset(array, index, value) : panic(array, "Error: index out of bounds");
}

export function lean_array_uswap<T>(array: readonly T[], left: bigint, right: bigint) {
  const x = checkedIndex(array, left);
  const y = checkedIndex(array, right);
  const result = array.slice();
  [result[x], result[y]] = [result[y], result[x]];
  return result;
}

export const lean_array_fswap = lean_array_uswap;
export const lean_array_swap = <T,>(array: readonly T[], left: bigint, right: bigint) =>
  indexIn(array, left) && indexIn(array, right) ? lean_array_uswap(array, left, right) : array;

export const lean_byte_array_mk = (array: readonly number[]) => Uint8Array.from(array);
export const lean_byte_array_data = (bytes: Uint8Array) => [...bytes];
export const lean_copy_byte_array = (bytes: Uint8Array) => new Uint8Array(bytes);
export function lean_mk_empty_byte_array(capacity: bigint) {
  allocationSize(capacity);
  return new Uint8Array();
}
export const lean_byte_array_size = (bytes: Uint8Array) => BigInt(bytes.length);
export const lean_byte_array_uget = (bytes: Uint8Array, index: bigint) => bytes[checkedIndex(bytes, index)];
export const lean_byte_array_fget = lean_byte_array_uget;
export const lean_byte_array_get = (bytes: Uint8Array, index: bigint) => indexIn(bytes, index) ? bytes[Number(index)] : 0;

export function lean_byte_array_push(bytes: Uint8Array, value: number) {
  const result = new Uint8Array(bytes.length + 1);
  result.set(bytes);
  result[bytes.length] = value;
  return result;
}

export function lean_byte_array_uset(bytes: Uint8Array, index: bigint, value: number) {
  const offset = checkedIndex(bytes, index);
  const result = new Uint8Array(bytes);
  result[offset] = value;
  return result;
}

export const lean_byte_array_fset = lean_byte_array_uset;
export const lean_byte_array_set = (bytes: Uint8Array, index: bigint, value: number) =>
  indexIn(bytes, index) ? lean_byte_array_uset(bytes, index, value) : bytes;
export const lean_sarray_dec_eq = (left: Uint8Array, right: Uint8Array) =>
  left.length === right.length && left.every((value, index) => value === right[index]) ? 1 : 0;

export function lean_byte_array_copy_slice(source: Uint8Array, sourceOffset: bigint, destination: Uint8Array, destinationOffset: bigint, length: bigint, _exact: number) {
  for (const value of [sourceOffset, destinationOffset, length]) {
    if (typeof value !== "bigint" || value < 0n) throw new LeanRuntimeError("primitive", "invalid byte-array slice index");
    if (value > 0xffffffffffffffffn) throw new LeanRuntimeError("resource", "byte-array slice index exceeds the 64-bit allocation profile");
  }
  const start = sourceOffset < BigInt(source.length) ? Number(sourceOffset) : source.length;
  const available = BigInt(source.length - start);
  const count = Number(length < available ? length : available);
  const prefix = destinationOffset < BigInt(destination.length) ? Number(destinationOffset) : destination.length;
  const end = destinationOffset + BigInt(count);
  const suffix = end < BigInt(destination.length) ? Number(end) : destination.length;
  const result = new Uint8Array(allocationSize(BigInt(prefix + count + destination.length - suffix)));
  result.set(destination.subarray(0, prefix));
  result.set(source.subarray(start, start + count), prefix);
  result.set(destination.subarray(suffix), prefix + count);
  return result;
}
