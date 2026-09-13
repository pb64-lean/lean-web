import { LeanRuntimeError } from "./errors.mjs";

const bool = (value: boolean) => value ? 1 : 0;
const abs = (value: bigint) => value < 0n ? -value : value;

export const lean_system_platform_nbits = () => 64n;

export const lean_nat_succ = (value: bigint) => value + 1n;
export const lean_nat_pred = (value: bigint) => value === 0n ? 0n : value - 1n;
export const lean_nat_add = (left: bigint, right: bigint) => left + right;
export const lean_nat_sub = (left: bigint, right: bigint) => left < right ? 0n : left - right;
export const lean_nat_mul = (left: bigint, right: bigint) => left * right;
export const lean_nat_div = (left: bigint, right: bigint) => right === 0n ? 0n : left / right;
export const lean_nat_mod = (left: bigint, right: bigint) => right === 0n ? left : left % right;
export const lean_nat_pow = (left: bigint, right: bigint) => left ** right;
export const lean_nat_land = (left: bigint, right: bigint) => left & right;
export const lean_nat_lor = (left: bigint, right: bigint) => left | right;
export const lean_nat_lxor = (left: bigint, right: bigint) => left ^ right;
export const lean_nat_shiftl = (left: bigint, right: bigint) => left << right;
export const lean_nat_shiftr = (left: bigint, right: bigint) => left >> right;
export const lean_nat_dec_eq = (left: bigint, right: bigint) => bool(left === right);
export const lean_nat_dec_le = (left: bigint, right: bigint) => bool(left <= right);
export const lean_nat_dec_lt = (left: bigint, right: bigint) => bool(left < right);
export const lean_nat_eq = lean_nat_dec_eq;
export const lean_nat_le = lean_nat_dec_le;
export const lean_nat_lt = lean_nat_dec_lt;

export function lean_nat_gcd(left: bigint, right: bigint) {
  while (right !== 0n) [left, right] = [right, left % right];
  return left;
}

export function lean_nat_log2(value: bigint) {
  return value === 0n ? 0n : BigInt(value.toString(2).length - 1);
}

export const lean_nat_to_int = (value: bigint) => value;
export const lean_int_neg_succ_of_nat = (value: bigint) => -value - 1n;
export const lean_int_add = (left: bigint, right: bigint) => left + right;
export const lean_int_sub = (left: bigint, right: bigint) => left - right;
export const lean_int_mul = (left: bigint, right: bigint) => left * right;
export const lean_int_neg = (value: bigint) => -value;
export const lean_int_div = lean_nat_div;
export const lean_int_div_exact = lean_nat_div;
export const lean_int_mod = lean_nat_mod;
export const lean_int_dec_eq = lean_nat_dec_eq;
export const lean_int_dec_le = lean_nat_dec_le;
export const lean_int_dec_lt = lean_nat_dec_lt;
export const lean_int_eq = lean_nat_dec_eq;
export const lean_int_le = lean_nat_dec_le;
export const lean_int_lt = lean_nat_dec_lt;
export const lean_int_dec_nonneg = (value: bigint) => bool(value >= 0n);
export const lean_nat_abs = abs;

export function lean_int_to_nat(value: bigint) {
  if (value < 0n) throw new LeanRuntimeError("primitive", "lean_int_to_nat requires a nonnegative integer");
  return value;
}

export function lean_int_ediv(left: bigint, right: bigint) {
  if (right === 0n) return 0n;
  const quotient = left / right;
  return left % right < 0n ? quotient + (right < 0n ? 1n : -1n) : quotient;
}

export function lean_int_emod(left: bigint, right: bigint) {
  if (right === 0n) return left;
  const remainder = left % right;
  return remainder < 0n ? remainder + abs(right) : remainder;
}

type Word = number | bigint;
interface FixedWidth<T extends Word> {
  ofNat(value: Word): T;
  ofInt(value: Word): T;
  toNat(value: Word): bigint;
  toInt(value: Word): bigint;
  add(a: Word, b: Word): T;
  sub(a: Word, b: Word): T;
  mul(a: Word, b: Word): T;
  div(a: Word, b: Word): T;
  mod(a: Word, b: Word): T;
  land(a: Word, b: Word): T;
  lor(a: Word, b: Word): T;
  xor(a: Word, b: Word): T;
  shiftLeft(a: Word, b: Word): T;
  shiftRight(a: Word, b: Word): T;
  complement(a: Word): T;
  neg(a: Word): T;
  abs(a: Word): T;
  log2(a: Word): T;
  eq(a: Word, b: Word): number;
  lt(a: Word, b: Word): number;
  le(a: Word, b: Word): number;
}

function fixedWidth(bits: 64, signed?: boolean): FixedWidth<bigint>;
function fixedWidth(bits: 8 | 16 | 32, signed?: boolean): FixedWidth<number>;
function fixedWidth(bits: number, signed = false): FixedWidth<Word> {
  const width = BigInt(bits);
  const wrapBig = (value: Word) => BigInt.asUintN(bits, BigInt(value));
  const wrap = bits === 64 ? wrapBig : (value: Word) => Number(wrapBig(value));
  const interpret = signed ? (value: Word) => BigInt.asIntN(bits, BigInt(value)) : (value: Word) => wrapBig(value);
  return Object.freeze<FixedWidth<Word>>({
    ofNat: wrap,
    ofInt: wrap,
    toNat: (value: Word) => wrapBig(value),
    toInt: interpret,
    add: (a, b) => wrap(BigInt(a) + BigInt(b)),
    sub: (a, b) => wrap(BigInt(a) - BigInt(b)),
    mul: (a, b) => wrap(BigInt(a) * BigInt(b)),
    div: (a, b) => wrap(lean_nat_div(interpret(a), interpret(b))),
    mod: (a, b) => wrap(lean_nat_mod(interpret(a), interpret(b))),
    land: (a, b) => wrap(BigInt(a) & BigInt(b)),
    lor: (a, b) => wrap(BigInt(a) | BigInt(b)),
    xor: (a, b) => wrap(BigInt(a) ^ BigInt(b)),
    shiftLeft: (a, b) => wrap(BigInt(a) << (wrapBig(b) % width)),
    shiftRight: (a, b) => wrap(interpret(a) >> (wrapBig(b) % width)),
    complement: a => wrap(~BigInt(a)),
    neg: a => wrap(-BigInt(a)),
    abs: a => wrap(abs(interpret(a))),
    log2: a => wrap(lean_nat_log2(wrapBig(a))),
    eq: (a, b) => bool(interpret(a) === interpret(b)),
    lt: (a, b) => bool(interpret(a) < interpret(b)),
    le: (a, b) => bool(interpret(a) <= interpret(b)),
  });
}

export const UInt8 = fixedWidth(8);
export const UInt16 = fixedWidth(16);
export const UInt32 = fixedWidth(32);
export const UInt64 = fixedWidth(64);
export const USize = UInt64;
export const Int8 = fixedWidth(8, true);
export const Int16 = fixedWidth(16, true);
export const Int32 = fixedWidth(32, true);
export const Int64 = fixedWidth(64, true);
export const ISize = Int64;

export const lean_uint8_of_nat = UInt8.ofNat;
export const lean_uint8_of_nat_mk = UInt8.ofNat;
export const lean_uint8_to_nat = UInt8.toNat;
export const lean_uint8_add = UInt8.add;
export const lean_uint8_sub = UInt8.sub;
export const lean_uint8_mul = UInt8.mul;
export const lean_uint8_div = UInt8.div;
export const lean_uint8_mod = UInt8.mod;
export const lean_uint8_land = UInt8.land;
export const lean_uint8_lor = UInt8.lor;
export const lean_uint8_xor = UInt8.xor;
export const lean_uint8_shift_left = UInt8.shiftLeft;
export const lean_uint8_shift_right = UInt8.shiftRight;
export const lean_uint8_complement = UInt8.complement;
export const lean_uint8_neg = UInt8.neg;
export const lean_uint8_log2 = UInt8.log2;
export const lean_uint8_dec_eq = UInt8.eq;
export const lean_uint8_dec_lt = UInt8.lt;
export const lean_uint8_dec_le = UInt8.le;
export const lean_uint16_of_nat = UInt16.ofNat;
export const lean_uint16_of_nat_mk = UInt16.ofNat;
export const lean_uint16_to_nat = UInt16.toNat;
export const lean_uint16_add = UInt16.add;
export const lean_uint16_sub = UInt16.sub;
export const lean_uint16_mul = UInt16.mul;
export const lean_uint16_div = UInt16.div;
export const lean_uint16_mod = UInt16.mod;
export const lean_uint16_land = UInt16.land;
export const lean_uint16_lor = UInt16.lor;
export const lean_uint16_xor = UInt16.xor;
export const lean_uint16_shift_left = UInt16.shiftLeft;
export const lean_uint16_shift_right = UInt16.shiftRight;
export const lean_uint16_complement = UInt16.complement;
export const lean_uint16_neg = UInt16.neg;
export const lean_uint16_log2 = UInt16.log2;
export const lean_uint16_dec_eq = UInt16.eq;
export const lean_uint16_dec_lt = UInt16.lt;
export const lean_uint16_dec_le = UInt16.le;
export const lean_uint32_of_nat = UInt32.ofNat;
export const lean_uint32_of_nat_mk = UInt32.ofNat;
export const lean_uint32_to_nat = UInt32.toNat;
export const lean_uint32_add = UInt32.add;
export const lean_uint32_sub = UInt32.sub;
export const lean_uint32_mul = UInt32.mul;
export const lean_uint32_div = UInt32.div;
export const lean_uint32_mod = UInt32.mod;
export const lean_uint32_land = UInt32.land;
export const lean_uint32_lor = UInt32.lor;
export const lean_uint32_xor = UInt32.xor;
export const lean_uint32_shift_left = UInt32.shiftLeft;
export const lean_uint32_shift_right = UInt32.shiftRight;
export const lean_uint32_complement = UInt32.complement;
export const lean_uint32_neg = UInt32.neg;
export const lean_uint32_log2 = UInt32.log2;
export const lean_uint32_dec_eq = UInt32.eq;
export const lean_uint32_dec_lt = UInt32.lt;
export const lean_uint32_dec_le = UInt32.le;
export const lean_uint64_of_nat = UInt64.ofNat;
export const lean_uint64_of_nat_mk = UInt64.ofNat;
export const lean_uint64_to_nat = UInt64.toNat;
export const lean_uint64_add = UInt64.add;
export const lean_uint64_sub = UInt64.sub;
export const lean_uint64_mul = UInt64.mul;
export const lean_uint64_div = UInt64.div;
export const lean_uint64_mod = UInt64.mod;
export const lean_uint64_land = UInt64.land;
export const lean_uint64_lor = UInt64.lor;
export const lean_uint64_xor = UInt64.xor;
export const lean_uint64_shift_left = UInt64.shiftLeft;
export const lean_uint64_shift_right = UInt64.shiftRight;
export const lean_uint64_complement = UInt64.complement;
export const lean_uint64_neg = UInt64.neg;
export const lean_uint64_log2 = UInt64.log2;
export const lean_uint64_dec_eq = UInt64.eq;
export const lean_uint64_dec_lt = UInt64.lt;
export const lean_uint64_dec_le = UInt64.le;
export const lean_usize_of_nat = USize.ofNat;
export const lean_usize_of_nat_mk = USize.ofNat;
export const lean_usize_to_nat = USize.toNat;
export const lean_usize_add = USize.add;
export const lean_usize_sub = USize.sub;
export const lean_usize_mul = USize.mul;
export const lean_usize_div = USize.div;
export const lean_usize_mod = USize.mod;
export const lean_usize_land = USize.land;
export const lean_usize_lor = USize.lor;
export const lean_usize_xor = USize.xor;
export const lean_usize_shift_left = USize.shiftLeft;
export const lean_usize_shift_right = USize.shiftRight;
export const lean_usize_complement = USize.complement;
export const lean_usize_neg = USize.neg;
export const lean_usize_log2 = USize.log2;
export const lean_usize_dec_eq = USize.eq;
export const lean_usize_dec_lt = USize.lt;
export const lean_usize_dec_le = USize.le;
export const lean_int8_of_nat = Int8.ofNat;
export const lean_int8_of_int = Int8.ofInt;
export const lean_int8_to_int = Int8.toInt;
export const lean_int8_add = Int8.add;
export const lean_int8_sub = Int8.sub;
export const lean_int8_mul = Int8.mul;
export const lean_int8_div = Int8.div;
export const lean_int8_mod = Int8.mod;
export const lean_int8_land = Int8.land;
export const lean_int8_lor = Int8.lor;
export const lean_int8_xor = Int8.xor;
export const lean_int8_shift_left = Int8.shiftLeft;
export const lean_int8_shift_right = Int8.shiftRight;
export const lean_int8_complement = Int8.complement;
export const lean_int8_neg = Int8.neg;
export const lean_int8_abs = Int8.abs;
export const lean_int8_dec_eq = Int8.eq;
export const lean_int8_dec_lt = Int8.lt;
export const lean_int8_dec_le = Int8.le;
export const lean_int16_of_nat = Int16.ofNat;
export const lean_int16_of_int = Int16.ofInt;
export const lean_int16_to_int = Int16.toInt;
export const lean_int16_add = Int16.add;
export const lean_int16_sub = Int16.sub;
export const lean_int16_mul = Int16.mul;
export const lean_int16_div = Int16.div;
export const lean_int16_mod = Int16.mod;
export const lean_int16_land = Int16.land;
export const lean_int16_lor = Int16.lor;
export const lean_int16_xor = Int16.xor;
export const lean_int16_shift_left = Int16.shiftLeft;
export const lean_int16_shift_right = Int16.shiftRight;
export const lean_int16_complement = Int16.complement;
export const lean_int16_neg = Int16.neg;
export const lean_int16_abs = Int16.abs;
export const lean_int16_dec_eq = Int16.eq;
export const lean_int16_dec_lt = Int16.lt;
export const lean_int16_dec_le = Int16.le;
export const lean_int32_of_nat = Int32.ofNat;
export const lean_int32_of_int = Int32.ofInt;
export const lean_int32_to_int = Int32.toInt;
export const lean_int32_add = Int32.add;
export const lean_int32_sub = Int32.sub;
export const lean_int32_mul = Int32.mul;
export const lean_int32_div = Int32.div;
export const lean_int32_mod = Int32.mod;
export const lean_int32_land = Int32.land;
export const lean_int32_lor = Int32.lor;
export const lean_int32_xor = Int32.xor;
export const lean_int32_shift_left = Int32.shiftLeft;
export const lean_int32_shift_right = Int32.shiftRight;
export const lean_int32_complement = Int32.complement;
export const lean_int32_neg = Int32.neg;
export const lean_int32_abs = Int32.abs;
export const lean_int32_dec_eq = Int32.eq;
export const lean_int32_dec_lt = Int32.lt;
export const lean_int32_dec_le = Int32.le;
export const lean_int64_of_nat = Int64.ofNat;
export const lean_int64_of_int = Int64.ofInt;
export const lean_int64_to_int = Int64.toInt;
export const lean_int64_add = Int64.add;
export const lean_int64_sub = Int64.sub;
export const lean_int64_mul = Int64.mul;
export const lean_int64_div = Int64.div;
export const lean_int64_mod = Int64.mod;
export const lean_int64_land = Int64.land;
export const lean_int64_lor = Int64.lor;
export const lean_int64_xor = Int64.xor;
export const lean_int64_shift_left = Int64.shiftLeft;
export const lean_int64_shift_right = Int64.shiftRight;
export const lean_int64_complement = Int64.complement;
export const lean_int64_neg = Int64.neg;
export const lean_int64_abs = Int64.abs;
export const lean_int64_dec_eq = Int64.eq;
export const lean_int64_dec_lt = Int64.lt;
export const lean_int64_dec_le = Int64.le;
export const lean_isize_of_nat = ISize.ofNat;
export const lean_isize_of_int = ISize.ofInt;
export const lean_isize_to_int = ISize.toInt;
export const lean_isize_add = ISize.add;
export const lean_isize_sub = ISize.sub;
export const lean_isize_mul = ISize.mul;
export const lean_isize_div = ISize.div;
export const lean_isize_mod = ISize.mod;
export const lean_isize_land = ISize.land;
export const lean_isize_lor = ISize.lor;
export const lean_isize_xor = ISize.xor;
export const lean_isize_shift_left = ISize.shiftLeft;
export const lean_isize_shift_right = ISize.shiftRight;
export const lean_isize_complement = ISize.complement;
export const lean_isize_neg = ISize.neg;
export const lean_isize_abs = ISize.abs;
export const lean_isize_dec_eq = ISize.eq;
export const lean_isize_dec_lt = ISize.lt;
export const lean_isize_dec_le = ISize.le;
export const lean_uint8_to_uint16 = (value: Word) => UInt16.ofNat(value);
export const lean_uint8_to_uint32 = (value: Word) => UInt32.ofNat(value);
export const lean_uint8_to_uint64 = (value: Word) => UInt64.ofNat(value);
export const lean_uint8_to_usize = (value: Word) => USize.ofNat(value);
export const lean_uint16_to_uint8 = (value: Word) => UInt8.ofNat(value);
export const lean_uint16_to_uint32 = (value: Word) => UInt32.ofNat(value);
export const lean_uint16_to_uint64 = (value: Word) => UInt64.ofNat(value);
export const lean_uint16_to_usize = (value: Word) => USize.ofNat(value);
export const lean_uint32_to_uint8 = (value: Word) => UInt8.ofNat(value);
export const lean_uint32_to_uint16 = (value: Word) => UInt16.ofNat(value);
export const lean_uint32_to_uint64 = (value: Word) => UInt64.ofNat(value);
export const lean_uint32_to_usize = (value: Word) => USize.ofNat(value);
export const lean_uint64_to_uint8 = (value: Word) => UInt8.ofNat(value);
export const lean_uint64_to_uint16 = (value: Word) => UInt16.ofNat(value);
export const lean_uint64_to_uint32 = (value: Word) => UInt32.ofNat(value);
export const lean_uint64_to_usize = (value: Word) => USize.ofNat(value);
export const lean_usize_to_uint8 = (value: Word) => UInt8.ofNat(value);
export const lean_usize_to_uint16 = (value: Word) => UInt16.ofNat(value);
export const lean_usize_to_uint32 = (value: Word) => UInt32.ofNat(value);
export const lean_usize_to_uint64 = (value: Word) => UInt64.ofNat(value);
export const lean_int8_to_int16 = (value: Word) => Int16.ofNat(Int8.toInt(value));
export const lean_int8_to_int32 = (value: Word) => Int32.ofNat(Int8.toInt(value));
export const lean_int8_to_int64 = (value: Word) => Int64.ofNat(Int8.toInt(value));
export const lean_int8_to_isize = (value: Word) => ISize.ofNat(Int8.toInt(value));
export const lean_int16_to_int8 = (value: Word) => Int8.ofNat(Int16.toInt(value));
export const lean_int16_to_int32 = (value: Word) => Int32.ofNat(Int16.toInt(value));
export const lean_int16_to_int64 = (value: Word) => Int64.ofNat(Int16.toInt(value));
export const lean_int16_to_isize = (value: Word) => ISize.ofNat(Int16.toInt(value));
export const lean_int32_to_int8 = (value: Word) => Int8.ofNat(Int32.toInt(value));
export const lean_int32_to_int16 = (value: Word) => Int16.ofNat(Int32.toInt(value));
export const lean_int32_to_int64 = (value: Word) => Int64.ofNat(Int32.toInt(value));
export const lean_int32_to_isize = (value: Word) => ISize.ofNat(Int32.toInt(value));
export const lean_int64_to_int8 = (value: Word) => Int8.ofNat(Int64.toInt(value));
export const lean_int64_to_int16 = (value: Word) => Int16.ofNat(Int64.toInt(value));
export const lean_int64_to_int32 = (value: Word) => Int32.ofNat(Int64.toInt(value));
export const lean_int64_to_isize = (value: Word) => ISize.ofNat(Int64.toInt(value));
export const lean_isize_to_int8 = (value: Word) => Int8.ofNat(ISize.toInt(value));
export const lean_isize_to_int16 = (value: Word) => Int16.ofNat(ISize.toInt(value));
export const lean_isize_to_int32 = (value: Word) => Int32.ofNat(ISize.toInt(value));
export const lean_isize_to_int64 = (value: Word) => Int64.ofNat(ISize.toInt(value));
export const lean_bool_to_uint8 = (value: Word) => UInt8.ofNat(value);
export const lean_bool_to_uint16 = (value: Word) => UInt16.ofNat(value);
export const lean_bool_to_uint32 = (value: Word) => UInt32.ofNat(value);
export const lean_bool_to_uint64 = (value: Word) => UInt64.ofNat(value);
export const lean_bool_to_usize = (value: Word) => USize.ofNat(value);
export const lean_bool_to_int8 = (value: Word) => Int8.ofNat(value);
export const lean_bool_to_int16 = (value: Word) => Int16.ofNat(value);
export const lean_bool_to_int32 = (value: Word) => Int32.ofNat(value);
export const lean_bool_to_int64 = (value: Word) => Int64.ofNat(value);
export const lean_bool_to_isize = (value: Word) => ISize.ofNat(value);
