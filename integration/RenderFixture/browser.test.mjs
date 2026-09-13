import assert from "node:assert/strict";
import test from "node:test";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";
import { copyArtifact } from "./test-utils.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"]) {
  test(`${engine}: static direct navigation and optional hydrated island`, async t => {
    const staticArtifact = await copyArtifact(new URL("static", import.meta.url));
    const interactiveArtifact = await copyArtifact(new URL("interactive", import.meta.url));
    const staticSite = await serveStatic(staticArtifact.directory);
    t.after(() => staticSite.close());
    const interactive = await serveStatic(interactiveArtifact.directory);
    t.after(() => interactive.close());
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const errors = [];
      const requests = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("request", request => requests.push(request.url()));
      await page.goto(staticSite.url + "/guide");
      assert.equal(page.url(), staticSite.url + "/guide/");
      assert.equal(await page.locator("#title").textContent(), "Guide");
      await page.locator('a[href="/"]').click();
      assert.equal(await page.locator("#message").textContent(), "Public <&> content 🦊");
      assert.equal(await page.locator("script").count(), 0);
      assert.ok(requests.every(url => !url.endsWith(".mjs")));
      const response = await page.goto(staticSite.url + "/api/missing");
      assert.equal(response.status(), 404);

      const noScript = await browser.newContext({ javaScriptEnabled: false });
      const initial = await noScript.newPage();
      await initial.goto(interactive.url + "/caf%C3%A9/");
      assert.equal(await initial.locator("#count").textContent(), "42");
      assert.equal(await initial.locator("#activations").textContent(), "0");
      await noScript.close();
      await page.goto(interactive.url + "/caf%c3%a9");
      await page.locator("#activations").filter({ hasText: /^1$/ }).waitFor();
      assert.equal(await page.evaluate(() => staticPage.handle.status), "running");
      assert.equal(page.url(), interactive.url + "/caf%C3%A9/");
      assert.equal(await page.evaluate(() => staticPage.before === document.getElementById("increment")), true);
      await page.locator("#increment").click();
      assert.equal(await page.locator("#count").textContent(), "43");
      assert.deepEqual(await page.evaluate(() => staticPage.errors), []);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close(); await staticSite.close(); await interactive.close();
      await staticArtifact.close(); await interactiveArtifact.close();
    }
  });
}
