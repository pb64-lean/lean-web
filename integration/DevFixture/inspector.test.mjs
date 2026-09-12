import assert from "node:assert/strict";
import test from "node:test";
import { runInspectorTests } from "../../runtime/inspector.test.mjs";
import { runDevelopmentTests } from "../../build/dev.test.mjs";

test("inspector uses explicit projections and isolates failures", () => assert.equal(runInspectorTests().length, 3));
test("development diagnostics and child lifecycle", async () => assert.equal((await runDevelopmentTests()).length, 3));
