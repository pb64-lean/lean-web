import type {} from "./main.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

const tools = await browserTools();

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: generated authoring syntax mounts and handles typed events`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const failures: string[] = [];
      page.on("pageerror", error => failures.push(error.message));
      await page.goto(server.url + "/integration/SyntaxFixture/");
      await page.locator("#increment").click();
      assert.equal(await page.locator("#count").textContent(), "1");
      await page.locator("#edit").fill("a🦀é");
      assert.equal(await page.locator("#draft").textContent(), "a🦀é");
      await page.locator("#widget").dispatchEvent("ready");
      assert.equal(await page.locator("#count").textContent(), "2");
      assert.equal(await page.locator("svg circle").evaluate(node => node.namespaceURI), "http://www.w3.org/2000/svg");
      await page.evaluate(() => fixture.app.updateProps(1n));
      assert.equal(await page.locator("#count").textContent(), "1");
      assert.equal(await page.locator("#increment").isDisabled(), true);
      assert.deepEqual(await page.evaluate(() => fixture.outputs.map(String)), ["1", "2"]);
      assert.deepEqual(failures, []);
      await page.evaluate(() => fixture.app.dispose());
      assert.equal(await page.locator("#app").textContent(), "");
    } finally {
      await browser.close();
      await server.close();
    }
  });
}
