import assert from "node:assert/strict";
import test from "node:test";
import { api, runCases, checkCases } from "./cases.mjs";

test("the shared HTTP provider runs compiled HttpLean and Std.Http requests", async () => {
  assert.equal(api.__leanWebEffects.length, 1);
  assert.equal(api.__leanWebEffects[0].name, "Web.Http.provider");
  checkCases(assert, await runCases());
});
