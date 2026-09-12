import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import * as api from "./browser.mjs";
const { renderCount, wireCount } = api;

test("a downstream module compiles the public HTML API", () => {
  assert.equal(renderCount(0n), "count:zero");
  assert.equal(renderCount(3n), "count:positive");
});

test("a downstream schema preserves exact integers", () => {
  for (const value of [0n, 2n ** 53n + 1n, -(10n ** 100n)]) {
    assert.equal(wireCount(value), String(value));
  }
});

test("an SDK provider links its declared external repository sources", async () => {
  const [provider] = api.__leanWebEffects;
  assert.equal(provider.name, "Web.Policy.Timer.provider");
  assert.ok(provider.entries.includes("timerTask"));
  const operation = api.timerOperation(9n);
  assert.deepEqual(provider.encodeValues(operation), ["9"]);
  let elapsed = 0;
  let callback;
  const handler = provider.create(api, {});
  const handle = handler.run("9", { clock: {
    now: () => elapsed,
    setTimeout(run, milliseconds) { callback = run; assert.equal(milliseconds, 9); return 1; },
    clearTimeout() {},
  } });
  elapsed = 9;
  callback();
  const outcome = await handle.promise;
  assert.deepEqual(outcome, { ok: true, value: "unit" });
  assert.deepEqual(provider.successValues(operation, outcome.value), [0]);
});

test("the public stylesheet API emits CSS and resolves declared assets", async () => {
  assert.equal(await readFile(new URL("./styles.css", import.meta.url), "utf8"),
    '.downstream{display:grid;width:240px;color:rgba(12, 34, 56, 1);background-image:url("styles.assets/asset-0.svg");}\n');
  assert.match(await readFile(new URL("./styles.assets/asset-0.svg", import.meta.url), "utf8"),
    /<path fill="#25816d"/);
});
