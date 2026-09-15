import assert from "node:assert/strict";
import test from "node:test";
import {browserTools} from "../../runtime/Test/browser.mjs";
import {serveStatic} from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  for (const directory of ["dist", "dist_main"] as const) {
    test(`${engine} ${directory}: Lean tasks run and cancel independently`, {timeout: 60000}, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url));
      t.after(() => server.close());
      const browser = await tools[engine].launch({headless: true});
      t.after(() => browser.close());
      const page = await browser.newPage();
      page.setDefaultTimeout(15000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => {if (message.type() === "error") errors.push(message.text());});
      await page.goto(server.url + "/");
      await page.locator("#status").filter({hasText: /^ready$/}).waitFor();
      const loaded = page.waitForResponse(response => response.url().includes("/computations/") && response.url().endsWith(".wasm"));
      await page.locator("#long").click();
      assert.equal((await loaded).status(), 200);
      await page.locator("#increment").click();
      await page.locator("#count").filter({hasText: /^6$/}).waitFor();
      await page.locator("#cancel").click();
      await page.locator("#status").filter({hasText: /^cancelled$/}).waitFor();
      await page.locator("#quick").click();
      await page.locator("#status").filter({hasText: /^42$/}).waitFor();
      assert.equal(await page.locator("#count").textContent(), "6");
      assert.deepEqual(errors, []);
    });
  }
}
