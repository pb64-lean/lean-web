import assert from "node:assert/strict";
import test from "node:test";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"]) {
  test(`${engine}: inspector with a compiled component`, async t => {
    const directory = await mkdtemp(join(tmpdir(), "lean-web-inspector-"));
    await cp(new URL("./dist/", import.meta.url), directory, { recursive: true, dereference: true });
    const server = await serveStatic(directory);
    t.after(() => server.close());
    const files = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url);
      await page.locator("#increment").click();
      assert.equal(await page.locator("#count").textContent(), "1");
      const history = await page.evaluate(() => developmentFixture.inspector.snapshot());
      assert.deepEqual(history.entries.map(value => value.kind), ["render", "input", "render"]);
      assert.deepEqual(history.entries.at(-1).invalidated, ["counter"]);
      await page.locator("#later").click();
      assert.equal(await page.evaluate(() => developmentFixture.inspector.snapshot().current.scopes[0].operations[0].key), "timer");
      await page.locator("#count").filter({ hasText: /^2$/ }).waitFor();
      assert.equal(await page.evaluate(() => developmentFixture.inspector.snapshot().entries.filter(value => value.kind === "input").at(-1).input), "arrived");
      await page.getByRole("button", { name: "Pause capture" }).click();
      const count = await page.evaluate(() => developmentFixture.inspector.snapshot().entries.length);
      await page.locator("#increment").click();
      assert.equal(await page.evaluate(() => developmentFixture.inspector.snapshot().entries.length), count);
      await page.evaluate(() => { developmentFixture.app.dispose(); developmentFixture.panel.dispose(); developmentFixture.inspector.dispose(); });
      assert.equal(await page.locator("[data-web-inspector]").count(), 0);
      await page.goto(files.url + "/integration/DevFixture/inspector.html");
      const cases = await page.evaluate(async () => (await import("/runtime/inspector.test.mjs")).runInspectorDomTests());
      assert.equal(cases.length, 4);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); await server.close(); await files.close(); await rm(directory, { recursive: true, force: true }); }
  });
}
