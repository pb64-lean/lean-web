import { LeanRuntimeError, panic } from "./errors.mjs";
import { listFromArray, listToArray } from "./values.mjs";

function indexIn(array, index) {
  return typeof index === "bigint" && index >= 0n && index < BigInt(array.length);
}

function checkedIndex(array, index) {
  if (!indexIn(array, index)) throw new LeanRuntimeError("primitive", "invalid checked array index");
  return Number(index);
}

function allocationSize(size) {
  if (typeof size !== "bigint" || size < 0n || size > 0xffffffffn) {
    throw new LeanRuntimeError("resource", "array size exceeds the JavaScript allocation profile");
  }
  return Number(size);
}

export const lean_mk_empty_array = () => [];
export function lean_mk_empty_array_with_capacity(capacity) {
  allocationSize(capacity);
  return [];
}
export const lean_mk_array = (size, value) => new Array(allocationSize(size)).fill(value);
export const lean_array_mk = listToArray;
export const lean_array_to_list = listFromArray;
export const lean_array_size = value => BigInt(value.length);
export const lean_array_get_size = lean_array_size;
export const lean_array_sz = lean_array_size;
export const lean_array_push = (array, value) => [...array, value];
export const lean_array_pop = array => array.slice(0, Math.max(0, array.length - 1));
export const lean_array_uget = (array, index) => array[checkedIndex(array, index)];
export const lean_array_fget = lean_array_uget;
export const lean_array_uget_borrowed = lean_array_uget;
export const lean_array_fget_borrowed = lean_array_uget;

export function lean_array_get(defaultValue, array, index) {
  return indexIn(array, index) ? array[Number(index)] : panic(defaultValue, "Error: index out of bounds");
}

export const lean_array_get_borrowed = lean_array_get;

export function lean_array_uset(array, index, value) {
  const offset = checkedIndex(array, index);
  const result = array.slice();
  result[offset] = value;
  return result;
}

export const lean_array_fset = lean_array_uset;

export function lean_array_set(array, index, value) {
  return indexIn(array, index) ? lean_array_uset(array, index, value) : panic(array, "Error: index out of bounds");
}

export function lean_array_uswap(array, left, right) {
  const x = checkedIndex(array, left);
  const y = checkedIndex(array, right);
  const result = array.slice();
  [result[x], result[y]] = [result[y], result[x]];
  return result;
}

export const lean_array_fswap = lean_array_uswap;
export const lean_array_swap = (array, left, right) =>
  indexIn(array, left) && indexIn(array, right) ? lean_array_uswap(array, left, right) : array;

export const lean_byte_array_mk = array => Uint8Array.from(array);
export const lean_byte_array_data = bytes => [...bytes];
export const lean_copy_byte_array = bytes => new Uint8Array(bytes);
export function lean_mk_empty_byte_array(capacity) {
  allocationSize(capacity);
  return new Uint8Array();
}
export const lean_byte_array_size = bytes => BigInt(bytes.length);
export const lean_byte_array_uget = (bytes, index) => bytes[checkedIndex(bytes, index)];
export const lean_byte_array_fget = lean_byte_array_uget;
export const lean_byte_array_get = (bytes, index) => indexIn(bytes, index) ? bytes[Number(index)] : 0;

export function lean_byte_array_push(bytes, value) {
  const result = new Uint8Array(bytes.length + 1);
  result.set(bytes);
  result[bytes.length] = value;
  return result;
}

export function lean_byte_array_uset(bytes, index, value) {
  const offset = checkedIndex(bytes, index);
  const result = new Uint8Array(bytes);
  result[offset] = value;
  return result;
}

export const lean_byte_array_fset = lean_byte_array_uset;
export const lean_byte_array_set = (bytes, index, value) =>
  indexIn(bytes, index) ? lean_byte_array_uset(bytes, index, value) : bytes;
export const lean_sarray_dec_eq = (left, right) =>
  left.length === right.length && left.every((value, index) => value === right[index]) ? 1 : 0;

export function lean_byte_array_copy_slice(source, sourceOffset, destination, destinationOffset, length, _exact) {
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
