import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import * as browser from "./program.mjs";
import * as worker from "./program_worker.mjs";
import * as runtime from "../../runtime/lean.mjs";

const { ctor, listToArray } = runtime;

function tuple<T = unknown>(value: unknown, length: number): T[] {
  const result = [];
  for (let index = 1; index < length; index++) {
    const pair = value as { fields: [unknown, unknown] };
    result.push(pair.fields[0]);
    value = pair.fields[1];
  }
  result.push(value);
  return result as T[];
}

for (const [target, generated] of [["browser", browser], ["worker", worker]] as const) {
  test(`${target}: generated Lean agrees with native Lean`, async () => {
    const expected = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8")) as { referenceValues: string[]; predecessors: [string, string][]; runtimeSymbols: string[] };
    const actual = listToArray(generated.referenceValues()).map(String);
    assert.deepEqual(actual, expected.referenceValues);
    for (const [input, output] of expected.predecessors) {
      assert.equal(generated.predecessor(BigInt(input)), BigInt(output), `Nat.pred at ${input}`);
    }
    for (const symbol of expected.runtimeSymbols) {
      assert.equal(typeof (runtime as { [name: string]: unknown })[symbol], "function", `missing runtime primitive ${symbol}`);
    }
  });

  test(`${target}: constructors, projections, branches, and captured closures`, () => {
    assert.equal(generated.sumChoice(0), 0n);
    assert.equal(generated.sumChoice(ctor(1, [99n])), 99n);
    assert.equal(generated.sumChoice(ctor(2, [23n, 19n])), 42n);
    assert.equal(generated.choose(23n, 19n), 42n);
    assert.equal(generated.captured(9007199254740993n, 7n), 9007199254741000n);
  });

  test(`${target}: tail recursion has bounded JavaScript stack use`, () => {
    assert.equal(generated.countdown(1000000n, 7n), 1000007n);
  });

  test(`${target}: natural arithmetic remains exact beyond Number precision`, () => {
    const left = 9007199254740993123456789n;
    const right = 1234567n;
    assert.deepEqual(tuple(generated.arithmetic(left, right), 5),
      [left + right, left - right, left * right, left / right, left % right]);
    assert.deepEqual(tuple(generated.arithmetic(3n, 10n), 5), [13n, 0n, 30n, 0n, 3n]);
    assert.deepEqual(tuple(generated.arithmetic(3n, 0n), 5), [3n, 3n, 0n, 0n, 3n]);
  });

  test(`${target}: signed division uses nonnegative Euclidean remainders`, () => {
    assert.deepEqual(tuple(generated.signedDivision(-7n, 3n), 2), [-3n, 2n]);
    assert.deepEqual(tuple(generated.signedDivision(-7n, -3n), 2), [3n, 2n]);
    assert.deepEqual(tuple(generated.signedDivision(7n, -3n), 2), [-2n, 1n]);
    assert.deepEqual(tuple(generated.signedDivision(-7n, 0n), 2), [0n, -7n]);
  });

  test(`${target}: 64-bit arithmetic wraps and masks shift counts`, () => {
    const maximum = (1n << 64n) - 1n;
    assert.deepEqual(tuple(generated.wordArithmetic(maximum, 2n), 3),
      [1n, maximum - 1n, maximum - 3n]);
    assert.deepEqual(tuple(generated.wordArithmetic(7n, 64n), 3), [71n, 448n, 7n]);
  });

  test(`${target}: strings preserve scalar counts, UTF-8 lengths, and embedded nulls`, () => {
    assert.deepEqual(tuple(generated.unicodeSummary("A🦀é"), 2), [4n, 8n]);
    assert.equal(generated.appendText("a\0🦀", "é"), "a\0🦀é");
  });

  test(`${target}: array updates preserve aliases`, () => {
    const [original, changed] = tuple(generated.arrayExample(99n), 2);
    assert.deepEqual(original, [1n, 2n, 3n]);
    assert.deepEqual(changed, [1n, 99n, 3n, 4n]);
  });

  test(`${target}: join points select their typed arguments`, () => {
    assert.equal(generated.joinedChoice(1, 40n, 9n), 41n);
    assert.equal(generated.joinedChoice(0, 40n, 9n), 10n);
  });

  test(`${target}: mixed object, word, integer, and floating fields preserve layout`, () => {
    const expected = [9007199254740993123456789n, (1n << 64n) - 1n, 0xffffffff, -0];
    assert.deepEqual(tuple(generated.mixedFields(...expected), 4), expected);
    assert.deepEqual(tuple(generated.mixedFields(3n, 7n, 19, Infinity), 4), [3n, 7n, 19, Infinity]);
  });

  test(`${target}: constructor reuse preserves shared values`, () => {
    const input = ctor(2, [10n, 20n]);
    const changed = generated.replaceChoice(input, 99n);
    assert.deepEqual(input.fields, [10n, 20n]);
    assert.deepEqual(changed.fields, [99n, 20n]);
    const [original, replacement] = tuple<ReturnType<typeof ctor>>(generated.aliasedChoice(10n, 20n, 99n), 2);
    assert.ok(typeof original === "object" && typeof replacement === "object");
    assert.deepEqual(original.fields, [10n, 20n]);
    assert.deepEqual(replacement.fields, [99n, 20n]);
  });
}

test("generated modules retain their selected target profiles", () => {
  for (const [target, generated] of [["browser", browser], ["worker", worker]] as const) {
    assert.deepEqual(generated.__leanWebProfile, {
      target, leanRevision: "293d5d0c0c3f3dded4688b3ccd6a33939ac5102b", wordBits: 64, runtimeAbi: 1,
    });
    assert.ok(Object.isFrozen(generated.__leanWebProfile));
  }
});
