import assert from "node:assert/strict";
import test from "node:test";
import { renderCount, wireCount } from "./browser.mjs";

test("a downstream module compiles the public HTML API", () => {
  assert.equal(renderCount(0n), "count:zero");
  assert.equal(renderCount(3n), "count:positive");
});

test("a downstream schema preserves exact integers", () => {
  for (const value of [0n, 2n ** 53n + 1n, -(10n ** 100n)]) {
    assert.equal(wireCount(value), String(value));
  }
});
