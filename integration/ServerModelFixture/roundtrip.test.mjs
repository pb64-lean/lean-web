import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { values } from "./program.mjs";

test("server request, authorization, and response checks agree across native and JavaScript targets", async () => {
  const expected = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  assert.equal(expected.length, 30);
  assert.ok(expected.every(value => value.endsWith(":ok")));
  assert.deepEqual(values(), expected);
});
