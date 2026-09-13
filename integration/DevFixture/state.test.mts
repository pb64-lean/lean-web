import test from "node:test";
import assert from "node:assert/strict";
import { runStateCases } from "./state-cases.mjs";

test("compiled dependent state restoration, migration, reset and typed task replay", async () => {
  assert.deepEqual(await runStateCases(), { restores: 1, migrations: 1, resets: 3, replayWrites: 0, count: "3" });
});
