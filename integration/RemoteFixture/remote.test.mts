import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { api, client } from "./client.mjs";
import { remoteServer } from "./server.mjs";
import { runHttpTests } from "../../runtime/http.test.mjs";
import { createBridge } from "../../runtime/bridge.mjs";

const pause = () => new Promise(resolve => setTimeout(resolve, 5));

test("the selected HTTP provider preserves bytes and rejects invalid typed outcomes", () => {
  const [provider] = api.__leanWebEffects;
  assert.equal(provider.name, "Web.Remote.provider");
  const adapter = createBridge(api).taskAdapter;
  const pending = adapter.inspect(api.task("echo", 7n, ""));
  assert.equal(pending.kind, "request");
  const encoded = (provider.encodeValues as (operation: unknown) => string[])(pending.operation);
  assert.equal(encoded.length, 1);
  assert.deepEqual((provider.encodeErrors as (operation: unknown) => string[])(pending.operation), []);
  const operation = JSON.parse(encoded[0]);
  assert.deepEqual(new Uint8Array(Buffer.from(operation.body, "hex")), api.remoteBody(pending.operation));
  for (const [status, body] of [["0200", ""], ["199", ""], ["200", "0"], ["200", "gg"], ["200", "00".repeat(513)]]) {
    const text = JSON.stringify(["response", status, "application/json", body]);
    assert.deepEqual(provider.successValues(pending.operation, text), []);
    assert.equal(provider.successErrors(pending.operation, text).length, 1);
  }
  const binary = provider.successValues(pending.operation, '["response","200","application/json","c0af"]');
  assert.equal(binary.length, 1);
  const decoded = adapter.inspect(pending.resume({ ok: true, value: binary[0] }));
  assert.equal(decoded.kind, "pure");
  assert.match((decoded.value as string[])[1], /^decode:response:/);
  assert.equal(provider.failureErrors(pending.operation, '["responseLimit","513"]').length, 1);
  assert.equal(provider.failureErrors(pending.operation, '["unknown"]').length, 1);
  const cancelled = provider.failureValues(pending.operation, '["cancelled"]');
  assert.equal(cancelled.length, 1);
  assert.deepEqual(adapter.inspect(pending.resume({ ok: false, error: cancelled[0] })).value, ["error", "cancelled"]);
});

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
