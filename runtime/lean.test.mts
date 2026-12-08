import test from "node:test";
import assert from "node:assert/strict";
import * as rt from "./lean.mjs";

test("platform word size follows the browser ABI", () => {
  assert.equal(rt.lean_system_platform_nbits(), 64n);
  assert.equal(rt.lean_usize_of_nat(1n << rt.lean_system_platform_nbits()), 0n);
});

test("string emptiness includes embedded NUL and non-BMP scalars", () => {
  assert.equal(rt.lean_string_isempty(""), 1);
  assert.equal(rt.lean_string_isempty("\0"), 0);
  assert.equal(rt.lean_string_isempty("🦊"), 0);
});

test("string folding invokes Lean closures once per Unicode scalar", () => {
  const suffix = rt.pap((initial: string, scalar: number) => initial + `${scalar},`, 2);
  assert.equal(rt.lean_string_foldl(suffix, "start:", "A🦊\0"), "start:65,129418,0,");
  assert.equal(rt.lean_string_foldl(suffix, "unchanged", ""), "unchanged");
});

test("string repetition preserves scalar boundaries and rejects impossible host sizes", () => {
  assert.equal(rt.lean_string_pushn("a", 0x1f98a, 3n), "a🦊🦊🦊");
  assert.equal(rt.lean_string_pushn("a", 0, 0n), "a");
  assert.throws(() => rt.lean_string_pushn("", 0x41, 1n << 100n), rt.LeanRuntimeError);
});

test("string position search and scalar counts follow raw UTF-8 offsets", () => {
  assert.equal(rt.lean_string_posof("a🦊x", 0x78), 5n);
  assert.equal(rt.lean_string_posof("a🦊x", 0x79), 6n);
  assert.equal(rt.lean_string_posof("", 0x79), 0n);
  assert.deepEqual([0n, 1n, 2n, 4n, 5n, 50n].map(byte => rt.lean_string_offsetofpos("L∃∀N", byte)),
    [0n, 1n, 2n, 2n, 3n, 4n]);
});

test("arbitrary precision natural arithmetic and zero divisors", () => {
  const large = (1n << 100n) + 17n;
  assert.equal(rt.lean_nat_add(large, 9n), (1n << 100n) + 26n);
  assert.equal(rt.lean_nat_sub(3n, large), 0n);
  assert.equal(rt.lean_nat_mul((1n << 53n) + 1n, 3n), 27021597764222979n);
  assert.equal(rt.lean_nat_div(large, 0n), 0n);
  assert.equal(rt.lean_nat_mod(large, 0n), large);
  assert.equal(rt.lean_nat_div(large, 7n) * 7n + rt.lean_nat_mod(large, 7n), large);
  assert.equal(rt.lean_nat_shiftl(1n, 80n), 1n << 80n);
  assert.equal(rt.lean_nat_shiftr(large, 101n), 0n);
  assert.equal(rt.lean_nat_pow(7n, 20n), 79792266297612001n);
  assert.equal(rt.lean_nat_gcd(48n, 18n), 6n);
  assert.equal(rt.lean_nat_gcd(0n, 0n), 0n);
  assert.equal(rt.lean_nat_log2(0n), 0n);
  assert.equal(rt.lean_nat_log2(large), 100n);
  assert.equal(rt.lean_nat_lxor(0b1100n, 0b1010n), 0b0110n);
  assert.equal(rt.lean_nat_dec_lt(large, large + 1n), 1);
});

test("signed division follows pinned native results for every sign", () => {
  for (const [a, b, quotient, remainder] of [
    [-7n, 3n, -3n, 2n], [-7n, -3n, 3n, 2n],
    [7n, -3n, -2n, 1n], [7n, 3n, 2n, 1n], [-7n, 0n, 0n, -7n],
  ]) {
    assert.equal(rt.lean_int_ediv(a, b), quotient);
    assert.equal(rt.lean_int_emod(a, b), remainder);
    assert.equal(b * quotient + remainder, a);
  }
  assert.equal(rt.lean_int_div(-7n, 3n), -2n);
  assert.equal(rt.lean_int_mod(-7n, 3n), -1n);
  assert.equal(rt.lean_int_neg_succ_of_nat(0n), -1n);
  assert.equal(rt.lean_nat_abs(-(1n << 100n)), 1n << 100n);
  assert.equal(rt.lean_int_dec_nonneg(-1n), 0);
  assert.throws(() => rt.lean_int_to_nat(-1n), rt.LeanRuntimeError);
  const large = -((1n << 200n) + 9n);
  for (const divisor of [-73n, 73n]) {
    const remainder = rt.lean_int_emod(large, divisor);
    assert.equal(divisor * rt.lean_int_ediv(large, divisor) + remainder, large);
    assert.ok(remainder >= 0n && remainder < 73n);
  }
});

test("unsigned widths wrap exactly and shifts reduce by width", () => {
  for (const [stem, width] of [["uint8", 8], ["uint16", 16], ["uint32", 32], ["uint64", 64], ["usize", 64]] as const) {
    const symbol = (operation: string) => rt[`lean_${stem}_${operation}` as keyof typeof rt] as (...values: (number | bigint)[]) => number | bigint;
    const from = symbol("of_nat");
    const modulus = 1n << BigInt(width);
    const maximum = from(modulus - 1n);
    const zero = from(0n);
    const one = from(1n);
    assert.equal(symbol("add")(maximum, one), zero);
    assert.equal(symbol("sub")(zero, one), maximum);
    assert.equal(symbol("mul")(maximum, maximum), one);
    assert.equal(symbol("div")(maximum, zero), zero);
    assert.equal(symbol("mod")(maximum, zero), maximum);
    assert.equal(symbol("shift_left")(one, from(BigInt(width))), one);
    assert.equal(symbol("shift_right")(maximum, from(BigInt(width - 1))), one);
    assert.equal(symbol("complement")(zero), maximum);
    assert.equal(symbol("dec_lt")(zero, maximum), 1);
    assert.equal(from(modulus + 3n), from(3n));
  }
  assert.equal(rt.lean_uint64_to_nat(9007199254740993n), 9007199254740993n);
  assert.equal(rt.lean_uint64_to_uint32(0x12345678ffffffffn), 0xffffffff);
  assert.equal(rt.lean_uint8_to_uint64(255), 255n);
  assert.equal(rt.lean_bool_to_usize(1), 1n);
});

test("signed fixed widths use two's-complement payloads and signed comparisons", () => {
  for (const [stem, width] of [["int8", 8], ["int16", 16], ["int32", 32], ["int64", 64], ["isize", 64]] as const) {
    const symbol = (operation: string) => rt[`lean_${stem}_${operation}` as keyof typeof rt] as (...values: (number | bigint)[]) => number | bigint;
    const from = symbol("of_int");
    const minimum = -(1n << BigInt(width - 1));
    assert.equal(symbol("to_int")(from(-7n)), -7n);
    assert.equal(symbol("to_int")(symbol("div")(from(-7n), from(3n))), -2n);
    assert.equal(symbol("to_int")(symbol("mod")(from(-7n), from(3n))), -1n);
    assert.equal(symbol("to_int")(symbol("div")(from(minimum), from(-1n))), minimum);
    assert.equal(symbol("dec_lt")(from(-1n), from(1n)), 1);
    assert.equal(symbol("to_int")(symbol("shift_right")(from(-2n), from(1n))), -1n);
  }
  assert.equal(rt.lean_int8_to_int64(255), 0xffffffffffffffffn);
});

test("floating arithmetic, canonical NaNs and signed zero", () => {
  assert.ok(Object.is(rt.lean_float_negate(0), -0));
  assert.equal(rt.lean_float_div(1, -0), -Infinity);
  assert.ok(Number.isNaN(rt.lean_float_div(0, 0)));
  assert.equal(rt.lean_float_beq(NaN, NaN), 0);
  assert.equal(rt.lean_float_beq(-0, 0), 1);
  assert.equal(rt.lean_float_to_bits(-0), 0x8000000000000000n);
  assert.equal(rt.lean_float_to_bits(rt.lean_float_of_bits(0xfff0000000000001n)), 0x7ff8000000000000n);
  assert.equal(rt.lean_float32_to_bits(rt.lean_float32_of_bits(0xff800001)), 0x7fc00000);
  assert.equal(rt.lean_float32_add(16777216, 1), 16777216);
  assert.equal(rt.lean_float32_mul(1.5, 2.5), 3.75);
  assert.equal(rt.lean_float_isfinite(Infinity), 0);
  assert.equal(rt.lean_float_isinf(NaN), 0);
});

test("floating integer conversions saturate and avoid binary32 double rounding", () => {
  assert.equal(rt.lean_float_to_uint8(NaN), 0);
  assert.equal(rt.lean_float_to_uint8(-12.5), 0);
  assert.equal(rt.lean_float_to_uint8(900), 255);
  assert.equal(rt.lean_float_to_uint64(Infinity), 0xffffffffffffffffn);
  assert.equal(rt.lean_float_to_uint64(9007199254740992), 9007199254740992n);
  assert.equal(rt.lean_float_to_int8(-128.9), 128);
  assert.equal(rt.lean_float_to_int8(999), 127);
  assert.equal(rt.lean_float_to_int64(-Infinity), 0x8000000000000000n);
  const value = 9223372586610589697n;
  assert.equal(rt.lean_float32_to_bits(rt.lean_uint64_to_float32(value)), 1593835521);
  assert.notEqual(rt.lean_uint64_to_float32(value), Math.fround(Number(value)));
});

test("binary exponent scaling handles overflow, subnormal rounding and arbitrary Lean integers", () => {
  assert.equal(rt.lean_float_scaleb(0.5, 1024n), 2 ** 1023);
  assert.equal(rt.lean_float_scaleb(Number.MIN_VALUE, 1074n), 1);
  assert.equal(rt.lean_float_scaleb(Number.MAX_VALUE, 1n), Infinity);
  assert.equal(rt.lean_float_scaleb(2 ** -1022, -52n), Number.MIN_VALUE);
  assert.equal(rt.lean_float_to_bits(rt.lean_float_scaleb(rt.lean_float_of_bits(3n), -1n)), 2n);
  assert.equal(rt.lean_float_to_bits(rt.lean_float_scaleb(rt.lean_float_of_bits(5n), -1n)), 2n);
  assert.equal(rt.lean_float_to_bits(rt.lean_float_scaleb(rt.lean_float_of_bits(0x1fffffffffffffn), -1n)), 0x10000000000000n);
  assert.equal(rt.lean_float_scaleb(1, 1n << 100n), Infinity);
  assert.ok(Object.is(rt.lean_float_scaleb(-1, -(1n << 100n)), -0));
  assert.ok(Object.is(rt.lean_float_scaleb(-0, 1n << 100n), -0));
  assert.equal(rt.lean_float_scaleb(Infinity, -(1n << 100n)), Infinity);
  assert.ok(Number.isNaN(rt.lean_float_scaleb(NaN, 2000n)));
  assert.equal(rt.lean_float32_scaleb(0.5, 128n), 2 ** 127);
  assert.equal(rt.lean_float32_scaleb(rt.lean_float32_of_bits(1), 149n), 1);
  assert.equal(rt.lean_float32_scaleb(rt.lean_float32_of_bits(0x7f7fffff), 1n), Infinity);
  assert.equal(rt.lean_float32_to_bits(rt.lean_float32_scaleb(rt.lean_float32_of_bits(3), -1n)), 2);
  assert.equal(rt.lean_float32_to_bits(rt.lean_float32_scaleb(rt.lean_float32_of_bits(5), -1n)), 2);
  assert.equal(rt.lean_float32_to_bits(rt.lean_float32_scaleb(rt.lean_float32_of_bits(0xffffff), -1n)), 0x800000);
  assert.equal(rt.lean_float32_to_bits(rt.lean_float32_scaleb(-1, -100000000000000000000n)), 0x80000000);
});

test("floating formatting and round match pinned native behavior", () => {
  assert.equal(rt.lean_float_to_string(0.0078125), "0.007812");
  assert.equal(rt.lean_float_to_string(-0), "-0.000000");
  assert.equal(rt.lean_float_to_string(Infinity), "inf");
  assert.equal(rt.lean_float_to_string(-Infinity), "-inf");
  assert.equal(rt.lean_float_to_string(NaN), "NaN");
  assert.equal(rt.lean_float_to_string(1e21), "1000000000000000000000.000000");
  assert.equal(rt.round(-2.5), -3);
  assert.equal(rt.round(0.49999999999999994), 0);
  assert.ok(Object.is(rt.round(-0.25), -0));
});

test("strings distinguish scalar, UTF-8 and UTF-16 positions", () => {
  const value = rt.stringFromJs("a😀e\u0301");
  assert.equal(rt.lean_string_length(value), 4n);
  assert.equal(rt.lean_string_utf8_byte_size(value), 8n);
  assert.deepEqual(rt.utf8ToUtf16(value, rt.utf8Offset(5n)), rt.utf16Offset(3n));
  assert.deepEqual(rt.utf16ToUtf8(value, rt.utf16Offset(3n)), rt.utf8Offset(5n));
  assert.deepEqual(rt.scalarToUtf8(value, rt.scalarOffset(2n)), rt.utf8Offset(5n));
  assert.deepEqual(rt.utf8ToScalar(value, rt.utf8Offset(8n)), rt.scalarOffset(4n));
  assert.throws(() => rt.utf16ToUtf8(value, rt.utf16Offset(2n)), rt.LeanRuntimeError);
  assert.throws(() => rt.utf8ToUtf16(value, rt.scalarOffset(1n) as unknown as rt.StringOffset<"utf8">), rt.LeanRuntimeError);
  assert.equal(rt.lean_string_dec_lt("\ue000", "\u{10000}"), 1);
  assert.equal(rt.lean_string_dec_eq("é", "e\u0301"), 0);
});

test("checked text boundaries reject invalid encodings and preserve BOM", () => {
  assert.throws(() => rt.stringFromJs("\ud800"), rt.LeanRuntimeError);
  assert.throws(() => rt.stringFromJs("x\udfff"), rt.LeanRuntimeError);
  assert.equal(rt.stringFromJsLossy("a\ud800b"), "a�b");
  assert.throws(() => rt.stringFromUtf8(Uint8Array.of(0xc0, 0xaf)), rt.LeanRuntimeError);
  assert.throws(() => rt.stringFromUtf8(Uint8Array.of(0xed, 0xa0, 0x80)), rt.LeanRuntimeError);
  assert.equal(rt.lean_string_validate_utf8(Uint8Array.of(0xf0, 0x9f, 0x98, 0x80)), 1);
  assert.equal(rt.lean_string_validate_utf8(Uint8Array.of(0xf4, 0x90, 0x80, 0x80)), 0);
  const value = "\ufeffa\0😀";
  assert.equal(rt.stringFromUtf8(rt.lean_string_to_utf8(value)), value);
  assert.equal(rt.lean_string_mk(rt.lean_string_data(value)), value);
});

test("raw byte positions follow pinned string defaults and extraction", () => {
  const value = "a😀b";
  assert.equal(rt.lean_string_utf8_get(value, 1n), 0x1f600);
  assert.equal(rt.lean_string_utf8_get(value, 2n), 65);
  assert.equal(rt.lean_string_utf8_get_opt(value, 2n), 0);
  assert.deepEqual(rt.lean_string_utf8_get_opt(value, 1n), rt.some(0x1f600));
  assert.equal(rt.lean_string_utf8_next(value, 1n), 5n);
  assert.equal(rt.lean_string_utf8_next(value, 6n), 7n);
  assert.equal(rt.lean_string_utf8_prev(value, 3n), 1n);
  assert.equal(rt.lean_string_utf8_prev(value, 0n), 0n);
  assert.equal(rt.lean_string_utf8_extract(value, 1n, 3n), "😀b");
  assert.equal(rt.lean_string_utf8_extract(value, 2n, 5n), "");
  assert.equal(rt.lean_string_utf8_extract(value, 1n << 80n, 2n << 80n), "");
  assert.equal(rt.lean_string_utf8_set(value, 1n, 0x20ac), "a€b");
  assert.equal(rt.lean_string_utf8_set(value, 2n, 0x20ac), value);
  assert.equal(rt.lean_string_is_valid_pos(value, 6n), 1);
  assert.equal(rt.lean_string_is_valid_pos(value, 2n), 0);
});

test("constructor copies preserve all retained aliases", () => {
  const shared = rt.ctor(2, [[1n, 2n]], [9n], { "2_0": 255 });
  const changed = rt.cloneCtor(shared);
  changed.fields[0] = [3n];
  changed.usizes[0] = 10n;
  changed.scalars["2_0"] = 0;
  assert.deepEqual(shared, { tag: 2, fields: [[1n, 2n]], usizes: [9n], scalars: { "2_0": 255 } });
  assert.equal(rt.tag(shared), 2);
  assert.equal(rt.tag(rt.ctor(7)), 7);
  assert.equal(rt.isShared(shared), 1);
  assert.throws(() => rt.tag(2n), rt.LeanRuntimeError);
});

test("partial, curried and excess application preserve captures", () => {
  const addition = rt.pap((a: bigint, b: bigint) => a + b, 2);
  const five = rt.apply(addition, [5n]);
  assert.equal(rt.apply(five, [7n]), 12n);
  assert.equal(rt.apply(five, [9n]), 14n);
  const curried = rt.pap((a: bigint) => rt.pap((b: bigint) => a * b, 1), 1);
  assert.equal(rt.apply(curried, [6n, 7n]), 42n);
  assert.equal(rt.apply(rt.pap(() => 17n, 0), []), 17n);
  assert.throws(() => rt.apply(1n, []), rt.LeanRuntimeError);
});

test("self, mutual and indirect tail calls use bounded stack", () => {
  const loop = (n: bigint, sum: bigint): unknown => n === 0n ? sum : rt.tailCall(loop, [n - 1n, sum + n]);
  assert.equal(rt.run(loop, [100000n, 0n]), 5000050000n);
  const even = (n: bigint): unknown => n === 0n ? 1 : rt.tailCall(odd, [n - 1n]);
  const odd = (n: bigint): unknown => n === 0n ? 0 : rt.tailCall(even, [n - 1n]);
  assert.equal(rt.run(even, [100001n]), 0);
  let indirect: rt.LeanClosure;
  indirect = rt.pap((n: bigint) => n === 0n ? 23n : rt.applyStep(indirect, [n - 1n]), 1);
  assert.equal(rt.apply(indirect, [100000n]), 23n);
  assert.equal(rt.run(rt.lean_nat_add, [4n, 8n]), 12n);
});

test("array and byte-array updates leave captured and nested aliases unchanged", () => {
  const nested = [1n, 2n];
  const array = [nested, [3n]];
  const changed = rt.lean_array_uset(array, 0n, rt.lean_array_push(nested, 4n));
  assert.deepEqual(array, [[1n, 2n], [3n]]);
  assert.deepEqual(changed, [[1n, 2n, 4n], [3n]]);
  assert.deepEqual(rt.lean_array_uswap(array, 0n, 1n), [[3n], [1n, 2n]]);
  assert.equal(rt.lean_array_swap(array, 0n, 99n), array);
  assert.equal(rt.lean_array_propagate_mark(array, changed), changed);
  assert.deepEqual(rt.lean_array_mk(rt.lean_array_to_list(array)), array);
  assert.deepEqual(rt.lean_array_pop([]), []);
  const bytes = rt.lean_byte_array_mk([1, 2, 255]);
  const replaced = rt.lean_byte_array_set(bytes, 1n, 7);
  assert.deepEqual([...bytes], [1, 2, 255]);
  assert.deepEqual([...replaced], [1, 7, 255]);
  assert.equal(rt.lean_byte_array_set(bytes, 8n, 0), bytes);
  assert.equal(rt.lean_byte_array_get(bytes, 1n << 80n), 0);
  assert.deepEqual([...rt.lean_byte_array_push(bytes, 42)], [1, 2, 255, 42]);
  assert.throws(() => rt.lean_array_uget([], 0n), rt.LeanRuntimeError);
});

test("panic diagnostics preserve defaults and source context", () => {
  const messages: rt.Diagnostic[] = [];
  const restore = rt.setDiagnosticSink(message => messages.push(message));
  try {
    const source = { definition: "Example.index", line: 12, column: 4 };
    const fallback = { value: "default" };
    assert.equal(rt.withSource(source, () => rt.lean_array_get(fallback, [], 0n)), fallback);
    assert.deepEqual(messages, [{ phase: "panic", message: "Error: index out of bounds", source }]);
    assert.equal(rt.lean_string_utf8_get_bang("a", 2n), 65);
    assert.equal(messages[1].source, null);
    assert.throws(() => rt.withSource(source, () => { throw new Error("foreign failure"); }),
      error => error instanceof rt.LeanRuntimeError && error.source === source && error.cause instanceof Error && error.cause.message === "foreign failure");
  } finally {
    restore();
  }
  assert.equal(rt.ABI_VERSION, 1);
  assert.equal(rt.WORD_BITS, 64);
  assert.doesNotThrow(() => rt.assertAbi(1));
  assert.throws(() => rt.assertAbi(2), rt.LeanRuntimeError);
});

test("byte-array slices preserve aliases, clamp source ranges, and retain destination suffixes", () => {
  const source = Uint8Array.of(1, 2, 3, 4);
  const destination = Uint8Array.of(9, 8, 7, 6, 5);
  assert.deepEqual([...rt.lean_byte_array_copy_slice(source, 1n, destination, 2n, 2n, 1)], [9, 8, 2, 3, 5]);
  assert.deepEqual([...rt.lean_byte_array_copy_slice(source, 3n, destination, 1n, 100n, 0)], [9, 4, 7, 6, 5]);
  assert.deepEqual([...rt.lean_byte_array_copy_slice(source, 100n, destination, 0n, 2n, 1)], [...destination]);
  assert.deepEqual([...rt.lean_byte_array_copy_slice(source, 1n, destination, 100n, 2n, 1)], [9, 8, 7, 6, 5, 2, 3]);
  assert.throws(() => rt.lean_byte_array_copy_slice(source, 1n << 80n, destination, 0n, 2n, 1), rt.LeanRuntimeError);
  assert.throws(() => rt.lean_byte_array_copy_slice(source, 0n, destination, 1n << 80n, 2n, 1), rt.LeanRuntimeError);
  assert.deepEqual([...rt.lean_byte_array_copy_slice(source, 0n, source, 1n, 3n, 1)], [1, 1, 2, 3]);
  assert.deepEqual([...source], [1, 2, 3, 4]);
  assert.deepEqual([...destination], [9, 8, 7, 6, 5]);
});

test("string ordering compares Unicode scalars and embedded NUL bytes", () => {
  const values = ["", "a", "a\0", "a\0b", "é", "é", "\ue000", "𐀀", "🦀", "😀"];
  for (const left of values) for (const right of values) {
    const order = Buffer.compare(Buffer.from(left), Buffer.from(right));
    assert.equal(rt.lean_string_compare(left, right), order < 0 ? 0 : order > 0 ? 2 : 1);
  }
});
