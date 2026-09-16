import { LeanRuntimeError, panic } from "./errors.mjs";
import { apply, listFromArray, listToArray, none, some } from "./values.mjs";
import type { LeanClosure, LeanList } from "./values.mjs";

const encoder = new TextEncoder();
const strictDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const lossyDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
const bool = (value: boolean) => value ? 1 : 0;

// Lean's pinned 64-bit runtime hashes UTF-8 bytes with MurmurHash64A and seed 11.
export function lean_string_hash(value: string) {
  const bytes = encoder.encode(value);
  const multiplier = 0xc6a4a7935bd1e995n;
  const multiply = (number: bigint) => BigInt.asUintN(64, number * multiplier);
  let result = 11n ^ multiply(BigInt(bytes.length));
  let offset = 0;
  while (offset + 8 <= bytes.length) {
    let block = 0n;
    for (let index = 0; index < 8; index++) block |= BigInt(bytes[offset + index]) << BigInt(index * 8);
    block = multiply(block);
    block ^= block >> 47n;
    result = multiply(result ^ multiply(block));
    offset += 8;
  }
  if (offset < bytes.length) {
    let tail = 0n;
    for (let index = offset; index < bytes.length; index++) tail |= BigInt(bytes[index]) << BigInt((index - offset) * 8);
    result = multiply(result ^ tail);
  }
  result = multiply(result ^ (result >> 47n));
  return result ^ (result >> 47n);
}

export function stringFromJs(value: unknown) {
  if (typeof value !== "string") throw new LeanRuntimeError("conversion", "JavaScript string expected");
  for (let index = 0; index < value.length; index++) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(++index);
      if (!(next >= 0xdc00 && next <= 0xdfff)) {
        throw new LeanRuntimeError("conversion", "unpaired UTF-16 high surrogate");
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new LeanRuntimeError("conversion", "unpaired UTF-16 low surrogate");
    }
  }
  return value;
}

export function stringFromJsLossy(value: unknown) {
  if (typeof value !== "string") throw new LeanRuntimeError("conversion", "JavaScript string expected");
  return lossyDecoder.decode(encoder.encode(value));
}

export function stringFromUtf8(bytes: Uint8Array) {
  try {
    return strictDecoder.decode(bytes);
  } catch (error) {
    throw new LeanRuntimeError("conversion", "invalid UTF-8 input", null, error);
  }
}

export const stringFromUtf8Lossy = (bytes: Uint8Array) => lossyDecoder.decode(bytes);
export const lean_string_to_utf8 = (value: string) => encoder.encode(value);
export const lean_string_from_utf8_unchecked = stringFromUtf8;

export function lean_string_validate_utf8(bytes: Uint8Array) {
  try {
    strictDecoder.decode(bytes);
    return 1;
  } catch {
    return 0;
  }
}

function scalarWidth(code: number) {
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

function charString(code: number) {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
    throw new LeanRuntimeError("conversion", "Unicode scalar expected");
  }
  return String.fromCodePoint(code);
}

interface Position { byte: bigint; utf16: bigint; scalar: bigint; code: number | null }

function positions(value: string) {
  const result: Position[] = [];
  let byte = 0n;
  let utf16 = 0n;
  let scalar = 0n;
  for (const char of value) {
    const code = char.codePointAt(0)!;
    result.push({ byte, utf16, scalar, code });
    byte += BigInt(scalarWidth(code));
    utf16 += BigInt(char.length);
    scalar++;
  }
  result.push({ byte, utf16, scalar, code: null });
  return result;
}

function atByte(value: string, byte: bigint) {
  return positions(value).find(position => position.byte === byte);
}

export const lean_string_length = (value: string) => BigInt([...value].length);
export const lean_string_isempty = (value: string) => bool(value.length === 0);
export function lean_string_foldl<T>(callback: LeanClosure<T>, initial: T, value: string) {
  let result = initial;
  for (const char of value) result = apply(callback, [result, char.codePointAt(0)!]);
  return result;
}
export const lean_string_utf8_byte_size = (value: string) => BigInt(encoder.encode(value).length);
export const lean_string_append = (left: string, right: string) => left + right;
export const lean_string_push = (value: string, code: number) => value + charString(code);
export function lean_string_pushn(value: string, code: number, count: bigint) {
  if (count > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new LeanRuntimeError("primitive", "string repeat count exceeds host capacity");
  }
  return value + charString(code).repeat(Number(count));
}
export const lean_string_mk = (chars: LeanList<number>) => listToArray(chars).map(charString).join("");
export const lean_string_data = (value: string) => listFromArray([...value].map(char => char.codePointAt(0)!));
export const lean_string_eq = (left: string, right: string) => bool(left === right);
export const lean_string_dec_eq = lean_string_eq;
export const lean_string_ne = (left: string, right: string) => bool(left !== right);

export function lean_string_memcmp(left: string, right: string, leftStart: bigint, rightStart: bigint, length: bigint) {
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  if ([leftStart, rightStart, length].some(value => typeof value !== "bigint" || value < 0n) ||
      leftStart + length > BigInt(leftBytes.length) || rightStart + length > BigInt(rightBytes.length)) {
    throw new LeanRuntimeError("primitive", "invalid checked string byte range");
  }
  const a = Number(leftStart);
  const b = Number(rightStart);
  const size = Number(length);
  for (let index = 0; index < size; index++) {
    if (leftBytes[a + index] !== rightBytes[b + index]) return 0;
  }
  return 1;
}
export const lean_string_of_usize = (value: bigint) => value.toString();
export const lean_char_default_value = () => 65;

export function lean_string_lt(left: string, right: string) {
  const a = [...left];
  const b = [...right];
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const x = a[index].codePointAt(0)!;
    const y = b[index].codePointAt(0)!;
    if (x !== y) return bool(x < y);
  }
  return bool(a.length < b.length);
}

export const lean_string_dec_lt = lean_string_lt;
export const lean_string_compare = (left: string, right: string) => left === right ? 1 : lean_string_lt(left, right) ? 0 : 2;

export function lean_string_posof(value: string, code: number) {
  const offsets = positions(value);
  return offsets.find(position => position.code === code)?.byte ?? offsets.at(-1)!.byte;
}

export function lean_string_offsetofpos(value: string, byte: bigint) {
  let count = 0n;
  for (const position of positions(value)) {
    if (position.byte >= byte || position.code === null) return count;
    count++;
  }
  return count;
}

export function lean_string_is_valid_pos(value: string, byte: bigint) {
  return bool(atByte(value, byte) !== undefined);
}

export function lean_string_utf8_get(value: string, byte: bigint) {
  return atByte(value, byte)?.code ?? 65;
}

export function lean_string_utf8_get_opt(value: string, byte: bigint) {
  const code = atByte(value, byte)?.code;
  return code === null || code === undefined ? none : some(code);
}

export function lean_string_utf8_get_bang(value: string, byte: bigint) {
  const code = atByte(value, byte)?.code;
  return code === null || code === undefined ? panic(65, "Error: invalid `String.Pos` at `String.get!`") : code;
}

export function lean_string_utf8_get_fast(value: string, byte: bigint) {
  const code = atByte(value, byte)?.code;
  if (code === null || code === undefined) throw new LeanRuntimeError("primitive", "invalid checked string position");
  return code;
}

export function lean_string_get_byte_fast(value: string, byte: bigint) {
  const bytes = encoder.encode(value);
  if (byte < 0n || byte >= BigInt(bytes.length)) throw new LeanRuntimeError("primitive", "invalid checked byte position");
  return bytes[Number(byte)];
}

export function lean_string_utf8_next(value: string, byte: bigint) {
  const code = atByte(value, byte)?.code;
  return byte + BigInt(code === null || code === undefined ? 1 : scalarWidth(code));
}

export const lean_string_utf8_next_fast = lean_string_utf8_next;

export function lean_string_utf8_prev(value: string, byte: bigint) {
  if (byte === 0n) return 0n;
  const offsets = positions(value);
  if (byte > offsets.at(-1)!.byte) return byte - 1n;
  let previous = 0n;
  for (const position of offsets) {
    if (position.byte >= byte) return previous;
    previous = position.byte;
  }
  return previous;
}

export const lean_string_utf8_at_end = (value: string, byte: bigint) => bool(byte >= lean_string_utf8_byte_size(value));

export function lean_string_utf8_extract(value: string, start: bigint, stop: bigint) {
  if (start >= stop) return "";
  const first = atByte(value, start);
  if (first === undefined || first.code === null) return "";
  const last = atByte(value, stop);
  return value.slice(Number(first.utf16), last === undefined ? value.length : Number(last.utf16));
}

export const lean_string_utf8_extract_fast = lean_string_utf8_extract;

export function lean_string_utf8_set(value: string, byte: bigint, code: number) {
  const position = atByte(value, byte);
  if (position === undefined || position.code === null) return value;
  const index = Number(position.utf16);
  const width = position.code >= 0x10000 ? 2 : 1;
  return value.slice(0, index) + charString(code) + value.slice(index + width);
}

export type OffsetUnit = "utf8" | "utf16" | "scalar";
export interface StringOffset<Unit extends OffsetUnit = OffsetUnit> { readonly unit: Unit; readonly value: bigint }

function offset<Unit extends OffsetUnit>(unit: Unit, value: bigint): StringOffset<Unit> {
  if (typeof value !== "bigint" || value < 0n) throw new LeanRuntimeError("conversion", "nonnegative BigInt offset expected");
  return Object.freeze({ unit, value });
}

export const utf8Offset = (value: bigint) => offset("utf8", value);
export const utf16Offset = (value: bigint) => offset("utf16", value);
export const scalarOffset = (value: bigint) => offset("scalar", value);

function convertOffset<Source extends OffsetUnit, Target extends OffsetUnit>(value: string, input: StringOffset<Source>, sourceUnit: Source, targetUnit: Target, sourceField: "byte" | "utf16" | "scalar", targetField: "byte" | "utf16" | "scalar") {
  if (input?.unit !== sourceUnit) throw new LeanRuntimeError("conversion", `expected ${sourceUnit} offset`);
  const position = positions(value).find(item => item[sourceField] === input.value);
  if (position === undefined) throw new LeanRuntimeError("conversion", "offset is not a scalar boundary");
  return offset(targetUnit, position[targetField]);
}

export const utf8ToUtf16 = (value: string, input: StringOffset<"utf8">) => convertOffset(value, input, "utf8", "utf16", "byte", "utf16");
export const utf16ToUtf8 = (value: string, input: StringOffset<"utf16">) => convertOffset(value, input, "utf16", "utf8", "utf16", "byte");
export const scalarToUtf8 = (value: string, input: StringOffset<"scalar">) => convertOffset(value, input, "scalar", "utf8", "scalar", "byte");
export const utf8ToScalar = (value: string, input: StringOffset<"utf8">) => convertOffset(value, input, "utf8", "scalar", "byte", "scalar");
