import assert from "node:assert/strict";
import test from "node:test";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"]) {
  test(`${engine}: bundled diagnostics preserve their Lean source span under CSP`, async t => {
    const server = await serveStatic(new URL("./dist/", import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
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
  });
}
