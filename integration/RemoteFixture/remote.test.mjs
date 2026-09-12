import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { api, client } from "./client.mjs";
import { remoteServer } from "./server.mjs";
import { runHttpTests } from "../../runtime/http.test.mjs";

const pause = () => new Promise(resolve => setTimeout(resolve, 5));

test("native endpoint and codec classifications match generated JavaScript", async () => {
  const native = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  assert.deepEqual(api.corpusResults(), native);
  assert.equal(native.length, 16);
  assert.deepEqual(native[0], ["ok", "9007199254740993123456789"]);
  assert.deepEqual(native[2], ["error", "status:500"]);
  assert.deepEqual(native[3], ["error", "application:422:denied 🦀"]);
  assert.deepEqual(native[5], ["error", "version:response"]);
  assert.deepEqual(native[6], ["error", "version:application"]);
  assert.deepEqual(native[13], ["error", "version:request"]);
  assert.match(native[14][1], /^decode:request:/);
  assert.deepEqual(native[15], ["error", "application:409:conflict"]);
});

test("HTTP adapter policies, resource lifetime and scoped replacement", async () => {
  assert.equal((await runHttpTests()).length, 5);
});

test("compiled typed calls use the checked server-neutral request foundation", async () => {
  const server = await remoteServer();
  const call = client(server.url);
  try {
    for (const mode of ["echo", "get", "auth", "read-retry"]) assert.deepEqual(await call(mode), ["ok", "9007199254740993"], mode);
    for (const [mode, expected] of [["application", "application:422:denied"], ["application-version", "version:application"],
      ["status", "status:500"], ["version", "version:response"], ["request-version", "version:request"], ["media", "media-type:200"], ["large", "response-limit"],
      ["compressed", "response-limit"], ["no-retry", "transport"], ["redirect", "transport"], ["timeout", "timeout"]]) {
      assert.deepEqual(await call(mode), ["error", expected], mode);
    }
    for (const mode of ["malformed", "duplicate", "unicode", "refined"]) {
      const result = await call(mode);
      assert.equal(result[0], "error", mode);
      assert.match(result[1], /^decode:response:/, mode);
    }
    assert.deepEqual(await call("retry", 7n, "order-42"), ["ok", "7"]);
    assert.equal(server.calls.filter(value => value.mode === "retry").length, 2);
    assert.equal(server.writes.get("order-42"), 7n);
    assert.equal(server.calls.filter(value => value.mode === "no-retry").length, 1);
    assert.deepEqual(await client(server.url, { authentication: () => [["Authorization", "Bearer rejected"]] })("auth"), ["error", "status:401"]);
    assert.deepEqual(await client(server.url, { authentication: undefined })("auth"), ["error", "policy"]);
    const controller = new AbortController();
    const pending = call("cancel", 19n, "", { signal: controller.signal });
    for (let wait = 0; !server.writes.has("cancel") && wait < 100; wait++) await pause();
    assert.equal(server.writes.get("cancel"), 19n);
    controller.abort();
    assert.deepEqual(await pending, ["error", "cancelled"]);
    assert.equal(server.writes.get("cancel"), 19n, "cancellation does not undo an accepted server mutation");
  } finally { await server.close(); }
});
