import assert from "node:assert/strict";
import test from "node:test";
import { runHttpClientTests, runHttpTests } from "./http.test.mjs";

test("generic HTTP client providers preserve requests, responses and browser policies", async () => {
  assert.equal((await runHttpClientTests()).length, 6);
});

test("endpoint HTTP operations preserve existing behavior", async () => {
  assert.equal((await runHttpTests()).length, 5);
});
