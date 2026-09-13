import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as api from "./program.mjs";

test("compiled JSON parsing agrees with native Lean", async () => {
  const cases = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8")) as { input: string; result: string[] }[];
  for (const { input, result } of cases) assert.deepEqual(api.inspect(input), result, input);
  assert.equal(cases.length, 47);
});

test("Unicode boundary scalars round trip through escaped and literal JSON", () => {
  const scalars = [0, 1, 8, 9, 10, 12, 13, 31, 32, 34, 47, 60, 92, 127, 128, 255,
    0x7ff, 0x800, 0x2028, 0x2029, 0xd7ff, 0xe000, 0xffff, 0x10000, 0x1f980, 0x10ffff];
  for (const scalar of scalars) {
    const value = String.fromCodePoint(scalar);
    const literal = JSON.stringify(value);
    const result = api.inspect(literal);
    assert.equal(result[0], "ok", literal);
    assert.equal(JSON.parse(result[1]), value);
    assert.equal(result[1].includes("<"), false);
    const units = [...Array(value.length)].map((_, index) => `\\u${value.charCodeAt(index).toString(16).padStart(4, "0")}`).join("");
    assert.deepEqual(api.inspect('"' + units + '"'), result);
  }
});

test("wire limits precede decoding and include UTF-8 bytes", () => {
  const limited = (input: string, changes: Partial<{ bytes: number; depth: number; collection: number; nodes: number; string: number; number: number }> = {}) => {
    const limits = { bytes: 1024, depth: 8, collection: 8, nodes: 32, string: 64, number: 32, ...changes };
    return api.inspectLimited(input, ...Object.values(limits).map(BigInt));
  };
  for (const [input, limits, expected] of [
    ['"🦀"', { bytes: 5 }, "byte-limit"], ['[[0]]', { depth: 1 }, "depth-limit"],
    ['[0,1]', { collection: 1 }, "collection-limit"], ['[0,1]', { nodes: 2 }, "node-limit"],
    ['"\\ud83e\\udd80"', { string: 3 }, "string-limit"], ['123', { number: 2 }, "number-limit"],
  ] as const) assert.equal(limited(input, limits)[1], expected);
  assert.equal(limited('"🦀"', { bytes: 6 })[0], "ok");
  assert.equal(api.inspectUtf8(new Uint8Array([0xc0, 0xaf]))[1], "invalid-unicode");
  assert.equal(api.inspectUtf8(new TextEncoder().encode('"🦀"'))[0], "ok");
});

test("large integer wire values retain exact precision", () => {
  for (const value of [0n, 1n, -1n, 2n ** 32n, 2n ** 53n + 1n, 2n ** 64n, -(10n ** 100n)]) {
    const encoded = api.encodeInteger(value);
    assert.deepEqual(JSON.parse(encoded[1]), { $int: String(value) });
    assert.deepEqual(api.decodeInteger(encoded[1]), ["ok", String(value)]);
  }
  assert.equal(api.decodeInteger('9007199254740993')[0], "error");
  assert.equal(api.decodeInteger('{"$int":"-0"}')[0], "error");
});

test("versioned decoding validates refined values", () => {
  const payload = (count: string, version = "1") => JSON.stringify({ schema: "counter", version, value: { $nat: count } });
  assert.deepEqual(api.validateCount(payload("100")), ["ok", "100"]);
  assert.equal(api.validateCount(payload("101"))[1], "invalid:count-limit");
  assert.equal(api.validateCount(payload("100", "2"))[1], "schema-mismatch");
  assert.equal(api.validateCount('{"schema":"counter","schema":"counter","version":"1","value":{"$nat":"0"}}')[1], "duplicate:schema");
});
