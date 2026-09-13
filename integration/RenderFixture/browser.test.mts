import type {} from "./main.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: static direct navigation and optional hydrated island`, async t => {
    const staticSite = await serveStatic(new URL("static", import.meta.url));
    t.after(async () => { await staticSite.close(); });
    const interactive = await serveStatic(new URL("interactive", import.meta.url));
    t.after(async () => { await interactive.close(); });
    const escapedFragment = await serveStatic(new URL("escaped_fragment", import.meta.url));
    t.after(async () => { await escapedFragment.close(); });
    const browser = await tools[engine].launch({ headless: true });
    t.after(async () => { await browser.close(); });
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    const requests: string[] = [];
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
    assert.equal(response!.status(), 404);

    const escapedResponse = await page.goto(escapedFragment.url + "/a%23b/");
    assert.equal(escapedResponse!.status(), 200);
    assert.equal(await page.locator("#title").textContent(), "Static home");

    const noScript = await browser.newContext({ javaScriptEnabled: false });
    const initial = await noScript.newPage();
    await initial.goto(interactive.url + "/caf%C3%A9/");
    assert.equal(await initial.locator("#count").textContent(), "42");
    assert.equal(await initial.locator("#activations").textContent(), "0");
    await page.goto(interactive.url + "/caf%c3%a9");
    await page.locator("#activations").filter({ hasText: /^1$/ }).waitFor();
    assert.equal(await page.evaluate(() => staticPage.handle.status), "running");
    assert.equal(page.url(), interactive.url + "/caf%C3%A9/");
    assert.equal(await page.evaluate(() => staticPage.before === document.getElementById("increment")!), true);
    await page.locator("#increment").click();
    assert.equal(await page.locator("#count").textContent(), "43");
    assert.deepEqual(await page.evaluate(() => staticPage.errors), []);
    assert.deepEqual(errors, []);
  });
}
