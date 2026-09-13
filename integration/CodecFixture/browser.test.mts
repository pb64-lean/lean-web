import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

const tools = await browserTools();
const cases = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8")) as { input: string; result: string[] }[];
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: bounded wire decoding agrees with native Lean`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(server.url + "/integration/CodecFixture/");
      const results = await page.evaluate(async inputs => {
        const api = await import("./program.mjs");
        const integer = -(10n ** 100n);
        const encoded = api.encodeInteger(integer);
        return {
          corpus: inputs.map(input => api.inspect(input)),
          integer: api.decodeInteger(encoded[1]),
          limited: api.inspectLimited('"🦀"', 5n, 64n, 1024n, 1024n, 64n, 64n),
          refined: api.validateCount('{"schema":"counter","version":"1","value":{"$nat":"101"}}'),
        };
      }, cases.map(value => value.input));
      assert.deepEqual(results.corpus, cases.map(value => value.result));
      assert.deepEqual(results.integer, ["ok", String(-(10n ** 100n))]);
      assert.equal(results.limited[1], "byte-limit");
      assert.equal(results.refined[1], "invalid:count-limit");
    } finally {
      await browser.close();
      await server.close();
    }
  });
}
