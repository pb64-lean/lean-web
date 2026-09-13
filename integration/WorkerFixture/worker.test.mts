import type { WorkerEndpoint, WorkerEvent } from "../../runtime/worker.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import { createClient } from "./client.mjs";
import { listToArray } from "../../runtime/values.mjs";
import { api } from "./client.mjs";
import { createBridge } from "../../runtime/bridge.mjs";

test("the selected worker provider preserves transfer data and rejects malformed outcomes", () => {
  const [provider] = api.__leanWebEffects;
  assert.equal(provider.name, "Web.Worker.provider");
  assert.throws(() => provider.create(api, { url: "https://example.test/worker.mjs" }), /ownership/);
  const adapter = createBridge(api).taskAdapter;
  const pending = adapter.inspect(api.task("calculate", 9007199254740993123456789n, "A🦀é", 1, 30000n));
  assert.equal(pending.kind, "request");
  const before = api.workerBody(pending.operation).slice();
  const encoded = (provider.encodeValues as (operation: unknown) => string[])(pending.operation);
  assert.equal(encoded.length, 1);
  assert.deepEqual((provider.encodeErrors as (operation: unknown) => string[])(pending.operation), []);
  const operation = JSON.parse(encoded[0]);
  assert.equal(operation[4], "move");
  assert.deepEqual(new Uint8Array(Buffer.from(operation[1], "hex")), before);
  assert.deepEqual(api.workerBody(pending.operation), before);
  for (const value of ['["true","00"]', '[true,"0"]', '[true,"zz"]', '[true,"00",null]']) {
    assert.deepEqual(provider.successValues(pending.operation, value), []);
    assert.equal(provider.successErrors(pending.operation, value).length, 1);
  }
  assert.equal(provider.failureErrors(pending.operation, '["unknown",""]').length, 1);
  const cancelled = provider.failureValues(pending.operation, '["cancelled",""]');
  assert.equal(cancelled.length, 1);
  assert.equal(adapter.inspect(pending.resume({ ok: false, error: cancelled[0] })).value, "transport:cancelled");
});

function createWorker(): WorkerEndpoint {
  const worker = new Worker(new URL("./worker-node.mjs", import.meta.url));
  const handlers = new Map<(event: WorkerEvent) => void, (data: unknown) => void>();
  return {
    addEventListener(type, handler) {
      const callback = (data: unknown) => handler(type === "message" ? { data } : data as WorkerEvent);
      handlers.set(handler, callback); worker.on(type, callback);
    },
    removeEventListener(type, handler) { worker.off(type, handlers.get(handler)!); handlers.delete(handler); },
    postMessage: (value, transfer?: ArrayBuffer[]) => worker.postMessage(value, transfer),
    terminate: () => { void worker.terminate(); },
  };
}

test("compiled typed tasks cross a real worker and agree with native values", async () => {
  const expected = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  assert.deepEqual(listToArray(api.referenceValues()), expected);
  const client = createClient("https://example.test/worker.mjs", { createWorker });
  try {
    for (const [index, [number, text]] of ([[0n, ""], [9007199254740993123456789n, "A🦀é"], [3n, "reject"]] as const).entries()) {
      client.submit("calculate", number, text, index === 1);
      const until = Date.now() + 5000;
      while (client.results.length <= index && Date.now() < until) {
        assert.deepEqual(client.errors, []);
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      assert.equal(client.results[index], expected[index]);
    }
    assert.deepEqual(client.errors, []);
  } finally { client.dispose(); }
  assert.equal(client.inspect().workers, 0);
});
