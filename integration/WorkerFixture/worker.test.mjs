import test from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { readFile } from "node:fs/promises";
import { createClient } from "./client.mjs";
import { listToArray } from "../../runtime/values.mjs";
import { api } from "./client.mjs";

function createWorker() {
  const worker = new Worker(new URL("./worker-node.mjs", import.meta.url));
  const handlers = new Map();
  return {
    addEventListener(type, handler) {
      const callback = data => handler(type === "message" ? { data } : data);
      handlers.set(handler, callback); worker.on(type, callback);
    },
    removeEventListener(type, handler) { worker.off(type, handlers.get(handler)); handlers.delete(handler); },
    postMessage: (value, transfer) => worker.postMessage(value, transfer),
    terminate: () => { void worker.terminate(); },
  };
}

test("compiled typed tasks cross a real worker and agree with native values", async () => {
  const expected = JSON.parse(await readFile(new URL("./native.json", import.meta.url)));
  assert.deepEqual(listToArray(api.referenceValues()), expected);
  const client = createClient("https://example.test/worker.mjs", { createWorker });
  try {
    for (const [index, [number, text]] of [[0n, ""], [9007199254740993123456789n, "A🦀é"], [3n, "reject"]].entries()) {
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
