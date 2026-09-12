import assert from "node:assert/strict";
import test from "node:test";
import { renderCount } from "./browser.mjs";

test("a downstream module compiles the public HTML API", () => {
  assert.equal(renderCount(0n), "count:zero");
  assert.equal(renderCount(3n), "count:positive");
});
