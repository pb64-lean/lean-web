import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as generated from "./program.mjs";
import { lean_string_memcmp, listToArray, LeanRuntimeError } from "../../runtime/lean.mjs";

const cases: [string, string, bigint, bigint, bigint][] = [
  ["onclick", "on", 0n, 0n, 2n],
  ["on", "onclick", 0n, 0n, 3n],
  ["a🦀éz", "x🦀éy", 1n, 1n, 7n],
  ["🦀", "😀", 0n, 0n, 2n],
  ["🦀", "😀", 0n, 0n, 3n],
  ["🦀", "😀", 3n, 3n, 1n],
  ["é", "ê", 1n, 1n, 1n],
  ["é", "é", 0n, 0n, 2n],
  ["a\0b", "x\0b", 1n, 1n, 2n],
  ["a\0b", "a\0c", 0n, 0n, 3n],
  ["🦀", "é", 4n, 2n, 0n],
  ["", "", 0n, 0n, 0n],
  ["", "x", 1n, 0n, 0n],
  ["a", "a", 0n, 0n, 2n],
  ["abc", "xyz", 9007199254740993n, 0n, 0n],
  ["abc", "xyz", 0n, 0n, 18446744073709551616n],
];

test("compiled byte-array copies agree with native clamping and overlapping input", async () => {
  const native = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  const source = [1, 2, 3, 4];
  const destination = [9, 8, 7, 6, 5];
  const copies: [number[], number[], bigint, bigint, bigint, number][] = [
    [source, destination, 1n, 2n, 2n, 1],
    [source, destination, 3n, 1n, 100n, 0],
    [source, destination, 100n, 0n, 2n, 1],
    [source, destination, 1n, 100n, 2n, 1],
    [source, source, 0n, 1n, 3n, 1],
    [source, destination, 4n, 100n, 10n, 0],
    [[], destination, 0n, 2n, 10n, 1],
    [source, [], 1n, 0n, 10n, 0],
  ];
  assert.deepEqual(listToArray(generated.copyResults()), native.copies);
  assert.deepEqual(copies.map(args => generated.copyBytes(...args)), native.copies);
  assert.deepEqual(source, [1, 2, 3, 4]);
  assert.deepEqual(destination, [9, 8, 7, 6, 5]);
});

test("compiled byte comparisons agree with native ranges including split UTF-8 scalars", async () => {
  const native = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  assert.deepEqual(listToArray(generated.byteResults()).map(Number), native.bytes);
  assert.deepEqual(cases.map(values => Number(generated.compareBytes(...values))), native.bytes);
  assert.deepEqual(native.bytes, [1, 2, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 2, 2, 2, 2]);
});

test("compiled slice predicates apply byte offsets from sliced source strings", async () => {
  const native = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  assert.deepEqual(listToArray(generated.sliceResults()).map(Number), native.slices);
  assert.deepEqual(native.slices, [3, 1, 2, 2, 0, 1, 3, 3, 0]);
  assert.equal(generated.slicedPredicates("🐈onclick🌿", "aonb", 1n, 7n, 1n, 2n), 1n);
  assert.equal(generated.slicedPredicates("🐈onclick🌿", "aclickb", 1n, 7n, 1n, 5n), 2n);
});

test("checked host byte spans reject invalid ranges without truncating large indices", () => {
  for (const values of cases) {
    const expected = generated.compareBytes(...values);
    if (expected === 2n) assert.throws(() => lean_string_memcmp(...values), LeanRuntimeError);
    else assert.equal(lean_string_memcmp(...values), Number(expected));
  }
  assert.throws(() => lean_string_memcmp("a", "a", -1n, 0n, 1n), LeanRuntimeError);
  assert.throws(() => lean_string_memcmp("a", "a", 0 as unknown as bigint, 0n, 1n), LeanRuntimeError);
});

test("all valid spans compare their exact UTF-8 bytes", () => {
  const encoder = new TextEncoder();
  const strings = ["", "a\0b", "🦀", "😀", "é", "é", "a🦀é"];
  for (const left of strings) for (const right of strings) {
    const a = encoder.encode(left);
    const b = encoder.encode(right);
    for (let first = 0; first <= a.length; first++) for (let second = 0; second <= b.length; second++) {
      for (let size = 0; size <= Math.min(a.length - first, b.length - second); size++) {
        const expected = a.subarray(first, first + size).every((value, index) => value === b[second + index]);
        assert.equal(lean_string_memcmp(left, right, BigInt(first), BigInt(second), BigInt(size)), expected ? 1 : 0);
      }
    }
  }
});

test("compiled string hashing matches native Lean across UTF-8 and block boundaries", async () => {
  const native = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  assert.deepEqual(native.hashInputs.map((value: string) => String(generated.hashText(value))), native.hashes);
  assert.deepEqual(listToArray(generated.hashResults()), native.hashes);
});

test("compiled raw and checked extraction agree with native UTF-8 positions", async () => {
  const native = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  const inputs = native.extractionInputs as [string, string, string][];
  assert.deepEqual(inputs.map(([text, start, stop]) => generated.extractRaw(text, BigInt(start), BigInt(stop))), native.rawExtractions);
  assert.deepEqual(inputs.map(([text, start, stop]) => generated.extractChecked(text, BigInt(start), BigInt(stop))), native.checkedExtractions);
  assert.deepEqual(listToArray(generated.rawExtractionResults()), native.rawExtractions);
  assert.deepEqual(listToArray(generated.checkedExtractionResults()), native.checkedExtractions);
});
