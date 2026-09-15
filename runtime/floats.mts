const bool = (value: boolean) => value ? 1 : 0;

export const lean_float_add = (a: number, b: number) => a + b;
export const lean_float_sub = (a: number, b: number) => a - b;
export const lean_float_mul = (a: number, b: number) => a * b;
export const lean_float_div = (a: number, b: number) => a / b;
export const lean_float_negate = (a: number) => -a;
export const lean_float_beq = (a: number, b: number) => bool(a === b);
export const lean_float_decLe = (a: number, b: number) => bool(a <= b);
export const lean_float_decLt = (a: number, b: number) => bool(a < b);
export const lean_float_isnan = (a: number) => bool(Number.isNaN(a));
export const lean_float_isfinite = (a: number) => bool(Number.isFinite(a));
export const lean_float_isinf = (a: number) => bool(a === Infinity || a === -Infinity);

export function lean_float_to_bits(value: number) {
  if (Number.isNaN(value)) return 0x7ff8000000000000n;
  const bytes = new DataView(new ArrayBuffer(8));
  bytes.setFloat64(0, value, true);
  return bytes.getBigUint64(0, true);
}

export function lean_float_of_bits(value: bigint) {
  const bytes = new DataView(new ArrayBuffer(8));
  bytes.setBigUint64(0, value, true);
  const result = bytes.getFloat64(0, true);
  return Number.isNaN(result) ? NaN : result;
}

function scaleBits(bits: bigint, scale: bigint, fractionBits: number, exponentBits: number): bigint {
  const fractionWidth = BigInt(fractionBits);
  const hidden = 1n << fractionWidth;
  const exponentMask = (1n << BigInt(exponentBits)) - 1n;
  const sign = bits & (1n << BigInt(fractionBits + exponentBits));
  const exponent = (bits >> fractionWidth) & exponentMask;
  const fraction = bits & (hidden - 1n);
  if (exponent === exponentMask || (exponent === 0n && fraction === 0n)) return bits;
  const bias = (1n << BigInt(exponentBits - 1)) - 1n;
  const minimum = 1n - bias;
  let power = exponent === 0n ? minimum : exponent - bias;
  let significand = exponent === 0n ? fraction : hidden | fraction;
  while (significand < hidden) { significand <<= 1n; power--; }
  power += scale;
  if (power > bias) return sign | (exponentMask << fractionWidth);
  if (power >= minimum) return sign | ((power + bias) << fractionWidth) | (significand & (hidden - 1n));
  const shift = minimum - power;
  if (shift > fractionWidth + 1n) return sign;
  let rounded = significand >> shift;
  const remainder = significand & ((1n << shift) - 1n);
  const half = 1n << (shift - 1n);
  if (remainder > half || (remainder === half && (rounded & 1n) !== 0n)) rounded++;
  return sign | rounded;
}

export function lean_float_scaleb(value: number, scale: bigint): number {
  return lean_float_of_bits(scaleBits(lean_float_to_bits(value), scale, 52, 11));
}

export function lean_float32_scaleb(value: number, scale: bigint): number {
  return lean_float32_of_bits(Number(scaleBits(BigInt(lean_float32_to_bits(value)), scale, 23, 8)));
}

function toUnsigned(value: number, bits: 64): bigint;
function toUnsigned(value: number, bits: 8 | 16 | 32): number;
function toUnsigned(value: number, bits: number): number | bigint {
  if (!(value >= 0)) return bits === 64 ? 0n : 0;
  const maximum = (1n << BigInt(bits)) - 1n;
  const result = value >= 2 ** bits ? maximum : BigInt(Math.trunc(value));
  return bits === 64 ? result : Number(result);
}

function toSigned(value: number, bits: 64): bigint;
function toSigned(value: number, bits: 8 | 16 | 32): number;
function toSigned(value: number, bits: number): number | bigint {
  const upper = 1n << BigInt(bits - 1);
  let result;
  if (Number.isNaN(value)) result = 0n;
  else if (value >= Number(upper)) result = upper - 1n;
  else if (value <= -Number(upper)) result = -upper;
  else result = BigInt(Math.trunc(value));
  const wrapped = BigInt.asUintN(bits, result);
  return bits === 64 ? wrapped : Number(wrapped);
}

export function bigIntToFloat32(value: bigint) {
  const negative = value < 0n;
  if (negative) value = -value;
  const shift = value === 0n ? 0 : Math.max(0, value.toString(2).length - 24);
  let significand = value >> BigInt(shift);
  if (shift !== 0) {
    const remainder = value - (significand << BigInt(shift));
    const half = 1n << BigInt(shift - 1);
    if (remainder > half || (remainder === half && (significand & 1n) === 1n)) significand++;
  }
  const result = Math.fround(Number(significand) * 2 ** shift);
  return negative ? -result : result;
}

export const lean_float32_add = (a: number, b: number) => Math.fround(Math.fround(a) + Math.fround(b));
export const lean_float32_sub = (a: number, b: number) => Math.fround(Math.fround(a) - Math.fround(b));
export const lean_float32_mul = (a: number, b: number) => Math.fround(Math.fround(a) * Math.fround(b));
export const lean_float32_div = (a: number, b: number) => Math.fround(Math.fround(a) / Math.fround(b));
export const lean_float32_negate = (a: number) => -Math.fround(a);
export const lean_float32_beq = (a: number, b: number) => bool(Math.fround(a) === Math.fround(b));
export const lean_float32_decLe = (a: number, b: number) => bool(Math.fround(a) <= Math.fround(b));
export const lean_float32_decLt = (a: number, b: number) => bool(Math.fround(a) < Math.fround(b));
export const lean_float32_isnan = lean_float_isnan;
export const lean_float32_isfinite = (a: number) => lean_float_isfinite(Math.fround(a));
export const lean_float32_isinf = (a: number) => lean_float_isinf(Math.fround(a));
export const lean_float_to_float32 = Math.fround;
export const lean_float32_to_float = Math.fround;

export function lean_float32_to_bits(value: number) {
  if (Number.isNaN(value)) return 0x7fc00000;
  const bytes = new DataView(new ArrayBuffer(4));
  bytes.setFloat32(0, value, true);
  return bytes.getUint32(0, true);
}

export function lean_float32_of_bits(value: number) {
  const bytes = new DataView(new ArrayBuffer(4));
  bytes.setUint32(0, value, true);
  const result = bytes.getFloat32(0, true);
  return Number.isNaN(result) ? NaN : result;
}

export function lean_float_to_string(value: number) {
  if (Number.isNaN(value)) return "NaN";
  if (value === Infinity) return "inf";
  if (value === -Infinity) return "-inf";
  const bits = lean_float_to_bits(value);
  const negative = (bits >> 63n) === 1n;
  const exponent = Number((bits >> 52n) & 0x7ffn);
  const fraction = bits & 0xfffffffffffffn;
  const mantissa = exponent === 0 ? fraction : (1n << 52n) | fraction;
  const power = (exponent === 0 ? -1022 : exponent - 1023) - 52;
  let scaled = mantissa * 1000000n;
  if (power >= 0) scaled <<= BigInt(power);
  else {
    const shift = BigInt(-power);
    const remainder = scaled & ((1n << shift) - 1n);
    scaled >>= shift;
    const half = 1n << (shift - 1n);
    if (remainder > half || (remainder === half && (scaled & 1n) === 1n)) scaled++;
  }
  const whole = scaled / 1000000n;
  const decimal = (scaled % 1000000n).toString().padStart(6, "0");
  return `${negative ? "-" : ""}${whole}.${decimal}`;
}

export const lean_float32_to_string = (value: number) => lean_float_to_string(Math.fround(value));
export const ceil = Math.ceil;
export const floor = Math.floor;
export const fabs = Math.abs;

export function round(value: number) {
  if (!Number.isFinite(value)) return value;
  const integral = Math.trunc(value);
  return Math.abs(value - integral) >= 0.5 ? integral + (value < 0 ? -1 : 1) : integral;
}

export const ceilf = (value: number) => Math.fround(Math.ceil(Math.fround(value)));
export const floorf = (value: number) => Math.fround(Math.floor(Math.fround(value)));
export const fabsf = (value: number) => Math.abs(Math.fround(value));
export const roundf = (value: number) => Math.fround(round(Math.fround(value)));

export const lean_float_to_uint8 = (value: number) => toUnsigned(value, 8);
export const lean_float32_to_uint8 = (value: number) => toUnsigned(Math.fround(value), 8);
export const lean_uint8_to_float = (value: number) => Number(BigInt(value));
export const lean_uint8_to_float32 = (value: number) => bigIntToFloat32(BigInt(value));
export const lean_float_to_uint16 = (value: number) => toUnsigned(value, 16);
export const lean_float32_to_uint16 = (value: number) => toUnsigned(Math.fround(value), 16);
export const lean_uint16_to_float = (value: number) => Number(BigInt(value));
export const lean_uint16_to_float32 = (value: number) => bigIntToFloat32(BigInt(value));
export const lean_float_to_uint32 = (value: number) => toUnsigned(value, 32);
export const lean_float32_to_uint32 = (value: number) => toUnsigned(Math.fround(value), 32);
export const lean_uint32_to_float = (value: number) => Number(BigInt(value));
export const lean_uint32_to_float32 = (value: number) => bigIntToFloat32(BigInt(value));
export const lean_float_to_uint64 = (value: number) => toUnsigned(value, 64);
export const lean_float32_to_uint64 = (value: number) => toUnsigned(Math.fround(value), 64);
export const lean_uint64_to_float = (value: bigint) => Number(BigInt(value));
export const lean_uint64_to_float32 = (value: bigint) => bigIntToFloat32(BigInt(value));
export const lean_float_to_usize = (value: number) => toUnsigned(value, 64);
export const lean_float32_to_usize = (value: number) => toUnsigned(Math.fround(value), 64);
export const lean_usize_to_float = (value: bigint) => Number(BigInt(value));
export const lean_usize_to_float32 = (value: bigint) => bigIntToFloat32(BigInt(value));
export const lean_float_to_int8 = (value: number) => toSigned(value, 8);
export const lean_float32_to_int8 = (value: number) => toSigned(Math.fround(value), 8);
export const lean_int8_to_float = (value: number) => Number(BigInt.asIntN(8, BigInt(value)));
export const lean_int8_to_float32 = (value: number) => bigIntToFloat32(BigInt.asIntN(8, BigInt(value)));
export const lean_float_to_int16 = (value: number) => toSigned(value, 16);
export const lean_float32_to_int16 = (value: number) => toSigned(Math.fround(value), 16);
export const lean_int16_to_float = (value: number) => Number(BigInt.asIntN(16, BigInt(value)));
export const lean_int16_to_float32 = (value: number) => bigIntToFloat32(BigInt.asIntN(16, BigInt(value)));
export const lean_float_to_int32 = (value: number) => toSigned(value, 32);
export const lean_float32_to_int32 = (value: number) => toSigned(Math.fround(value), 32);
export const lean_int32_to_float = (value: number) => Number(BigInt.asIntN(32, BigInt(value)));
export const lean_int32_to_float32 = (value: number) => bigIntToFloat32(BigInt.asIntN(32, BigInt(value)));
export const lean_float_to_int64 = (value: number) => toSigned(value, 64);
export const lean_float32_to_int64 = (value: number) => toSigned(Math.fround(value), 64);
export const lean_int64_to_float = (value: bigint) => Number(BigInt.asIntN(64, BigInt(value)));
export const lean_int64_to_float32 = (value: bigint) => bigIntToFloat32(BigInt.asIntN(64, BigInt(value)));
export const lean_float_to_isize = (value: number) => toSigned(value, 64);
export const lean_float32_to_isize = (value: number) => toSigned(Math.fround(value), 64);
export const lean_isize_to_float = (value: bigint) => Number(BigInt.asIntN(64, BigInt(value)));
export const lean_isize_to_float32 = (value: bigint) => bigIntToFloat32(BigInt.asIntN(64, BigInt(value)));
