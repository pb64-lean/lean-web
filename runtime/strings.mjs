import { LeanRuntimeError, panic } from "./errors.mjs";
import { apply, listFromArray, listToArray, none, some } from "./values.mjs";

const encoder = new TextEncoder();
const strictDecoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const lossyDecoder = new TextDecoder("utf-8", { ignoreBOM: true });
const maxSmallNat = (1n << 63n) - 1n;
const bool = value => value ? 1 : 0;

// Lean's pinned 64-bit runtime hashes UTF-8 bytes with MurmurHash64A and seed 11.
export function lean_string_hash(value) {
  const bytes = encoder.encode(value);
  const multiplier = 0xc6a4a7935bd1e995n;
  const multiply = number => BigInt.asUintN(64, number * multiplier);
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

export function stringFromJs(value) {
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

export function stringFromJsLossy(value) {
  if (typeof value !== "string") throw new LeanRuntimeError("conversion", "JavaScript string expected");
  return lossyDecoder.decode(encoder.encode(value));
}

export function stringFromUtf8(bytes) {
  try {
    return strictDecoder.decode(bytes);
  } catch (error) {
    throw new LeanRuntimeError("conversion", "invalid UTF-8 input", null, error);
  }
}

export const stringFromUtf8Lossy = bytes => lossyDecoder.decode(bytes);
export const lean_string_to_utf8 = value => encoder.encode(value);
export const lean_string_from_utf8_unchecked = stringFromUtf8;

export function lean_string_validate_utf8(bytes) {
  try {
    strictDecoder.decode(bytes);
    return 1;
  } catch {
    return 0;
  }
}

function scalarWidth(code) {
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
}

function charString(code) {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
    throw new LeanRuntimeError("conversion", "Unicode scalar expected");
  }
  return String.fromCodePoint(code);
}

function positions(value) {
  const result = [];
  let byte = 0n;
  let utf16 = 0n;
  let scalar = 0n;
  for (const char of value) {
    const code = char.codePointAt(0);
    result.push({ byte, utf16, scalar, code });
    byte += BigInt(scalarWidth(code));
    utf16 += BigInt(char.length);
    scalar++;
  }
  result.push({ byte, utf16, scalar, code: null });
  return result;
}

function atByte(value, byte) {
  return positions(value).find(position => position.byte === byte);
}

export const lean_string_length = value => BigInt([...value].length);
export const lean_string_isempty = value => bool(value.length === 0);
export function lean_string_foldl(callback, initial, value) {
  let result = initial;
  for (const char of value) result = apply(callback, [result, char.codePointAt(0)]);
  return result;
}
export const lean_string_utf8_byte_size = value => BigInt(encoder.encode(value).length);
export const lean_string_append = (left, right) => left + right;
export const lean_string_push = (value, code) => value + charString(code);
export function lean_string_pushn(value, code, count) {
  if (count > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new LeanRuntimeError("primitive", "string repeat count exceeds host capacity");
  }
  return value + charString(code).repeat(Number(count));
}
export const lean_string_mk = chars => listToArray(chars).map(charString).join("");
export const lean_string_data = value => listFromArray([...value].map(char => char.codePointAt(0)));
export const lean_string_eq = (left, right) => bool(left === right);
export const lean_string_dec_eq = lean_string_eq;
export const lean_string_ne = (left, right) => bool(left !== right);

export function lean_string_memcmp(left, right, leftStart, rightStart, length) {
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
export const lean_string_of_usize = value => value.toString();
export const lean_char_default_value = () => 65;

export function lean_string_lt(left, right) {
  const a = [...left];
  const b = [...right];
  for (let index = 0; index < Math.min(a.length, b.length); index++) {
    const x = a[index].codePointAt(0);
    const y = b[index].codePointAt(0);
    if (x !== y) return bool(x < y);
  }
  return bool(a.length < b.length);
}

export const lean_string_dec_lt = lean_string_lt;

export function lean_string_posof(value, code) {
  const offsets = positions(value);
  return offsets.find(position => position.code === code)?.byte ?? offsets.at(-1).byte;
}

export function lean_string_offsetofpos(value, byte) {
  let count = 0n;
  for (const position of positions(value)) {
    if (position.byte >= byte || position.code === null) return count;
    count++;
  }
  return count;
}

export function lean_string_is_valid_pos(value, byte) {
  return bool(atByte(value, byte) !== undefined);
}

export function lean_string_utf8_get(value, byte) {
  return atByte(value, byte)?.code ?? 65;
}

export function lean_string_utf8_get_opt(value, byte) {
  const code = atByte(value, byte)?.code;
  return code === null || code === undefined ? none : some(code);
}

export function lean_string_utf8_get_bang(value, byte) {
  const code = atByte(value, byte)?.code;
  return code === null || code === undefined ? panic(65, "Error: invalid `String.Pos` at `String.get!`") : code;
}

export function lean_string_utf8_get_fast(value, byte) {
  const code = atByte(value, byte)?.code;
  if (code === null || code === undefined) throw new LeanRuntimeError("primitive", "invalid checked string position");
  return code;
}

export function lean_string_get_byte_fast(value, byte) {
  const bytes = encoder.encode(value);
  if (byte < 0n || byte >= BigInt(bytes.length)) throw new LeanRuntimeError("primitive", "invalid checked byte position");
  return bytes[Number(byte)];
}

export function lean_string_utf8_next(value, byte) {
  const code = atByte(value, byte)?.code;
  return byte + BigInt(code === null || code === undefined ? 1 : scalarWidth(code));
}

export const lean_string_utf8_next_fast = lean_string_utf8_next;

export function lean_string_utf8_prev(value, byte) {
  if (byte === 0n) return 0n;
  const offsets = positions(value);
  if (byte > offsets.at(-1).byte) return byte - 1n;
  let previous = 0n;
  for (const position of offsets) {
    if (position.byte >= byte) return previous;
    previous = position.byte;
  }
  return previous;
}

export const lean_string_utf8_at_end = (value, byte) => bool(byte >= lean_string_utf8_byte_size(value));

export function lean_string_utf8_extract(value, start, stop) {
  // The pinned 64-bit Lean primitive returns its input for indices outside the small-Nat range.
  if (start > maxSmallNat || stop > maxSmallNat) return value;
  if (start >= stop) return "";
  const first = atByte(value, start);
  if (first === undefined || first.code === null) return "";
  const last = atByte(value, stop);
  return value.slice(Number(first.utf16), last === undefined ? value.length : Number(last.utf16));
}

export function lean_string_utf8_set(value, byte, code) {
  const position = atByte(value, byte);
  if (position === undefined || position.code === null) return value;
  const index = Number(position.utf16);
  const width = position.code >= 0x10000 ? 2 : 1;
  return value.slice(0, index) + charString(code) + value.slice(index + width);
}

function offset(unit, value) {
  if (typeof value !== "bigint" || value < 0n) throw new LeanRuntimeError("conversion", "nonnegative BigInt offset expected");
  return Object.freeze({ unit, value });
}

export const utf8Offset = value => offset("utf8", value);
export const utf16Offset = value => offset("utf16", value);
export const scalarOffset = value => offset("scalar", value);

function convertOffset(value, input, sourceUnit, targetUnit, sourceField, targetField) {
  if (input?.unit !== sourceUnit) throw new LeanRuntimeError("conversion", `expected ${sourceUnit} offset`);
  const position = positions(value).find(item => item[sourceField] === input.value);
  if (position === undefined) throw new LeanRuntimeError("conversion", "offset is not a scalar boundary");
  return offset(targetUnit, position[targetField]);
}

export const utf8ToUtf16 = (value, input) => convertOffset(value, input, "utf8", "utf16", "byte", "utf16");
export const utf16ToUtf8 = (value, input) => convertOffset(value, input, "utf16", "utf8", "utf16", "byte");
export const scalarToUtf8 = (value, input) => convertOffset(value, input, "scalar", "utf8", "scalar", "byte");
export const utf8ToScalar = (value, input) => convertOffset(value, input, "utf8", "scalar", "byte", "scalar");
