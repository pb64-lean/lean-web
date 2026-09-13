import assert from "node:assert/strict";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"]) {
  test(`${engine}: bundled diagnostics preserve their Lean source span under CSP`, async t => {
    const directory = await mkdtemp(join(tmpdir(), "lean-web-mapped-"));
    await cp(new URL("./dist/", import.meta.url), directory, { recursive: true, dereference: true });
    const server = await serveStatic(directory);
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      const response = await page.goto(server.url);
      assert.ok(response.headers()["content-security-policy"].includes("script-src 'self'"));
      const result = await page.evaluate(() => {
        try { mappedExample.selectValue({}); }
        catch (error) { return { source: error.source, message: error.message }; }
      });
      assert.equal(result.source.name, "Web.Integration.SourceMapFixture.selectValue");
      assert.equal(result.source.module, "SourceMapFixture.Program");
      assert.equal(result.source.line, 3);
      assert.equal(result.message, "constructor expected");
      assert.deepEqual(errors, []);
    } finally { await browser.close(); await server.close(); await rm(directory, { recursive: true, force: true }); }
  });
}
