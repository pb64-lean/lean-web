import type {} from "./main.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

type StaticServer = Awaited<ReturnType<typeof serveStatic>>;

async function withStatic<T>(directory: string, run: (server: StaticServer) => Promise<T>): Promise<T> {
  const server = await serveStatic(new URL(directory, import.meta.url));
  const exited = server.exited.then(exit => {
    const status = `Native preview exited ${exit.code ?? exit.signal}`;
    throw new Error(exit.stderr ? `${status}: ${exit.stderr}` : status);
  });
  try { return await Promise.race([run(server), exited]); }
  finally { await server.close(); }
}

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: static direct navigation and optional hydrated island`, async t => {
    const browser = await tools[engine].launch({ headless: true });
    t.after(async () => { await browser.close(); });
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    const requests: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => requests.push(request.url()));
    await withStatic("static", async staticSite => {
      await page.goto(staticSite.url + "/guide");
      assert.equal(page.url(), staticSite.url + "/guide/");
      assert.equal(await page.locator("#title").textContent(), "Guide");
      assert.equal(await page.locator("#nested-list > li > ul > li").textContent(), "Child");
      assert.equal(await page.locator("#nested-definitions > dd > dl > dd").textContent(), "Meaning");
      assert.equal(await page.locator("#static-pre").textContent(), "\nline");
      await page.locator('a[href="/"]').click();
      assert.equal(await page.locator("#message").textContent(), "Public <&> content 🦊");
      assert.equal(await page.locator("script").count(), 0);
      assert.ok(requests.every(url => !url.endsWith(".mjs")));
      const response = await page.goto(staticSite.url + "/api/missing");
      assert.equal(response!.status(), 404);
      assert.equal(await response!.text(), "Not found\n");
    });

    await withStatic("escaped_fragment", async escapedFragment => {
      const escapedResponse = await page.goto(escapedFragment.url + "/a%23b/");
      assert.equal(escapedResponse!.status(), 200);
      assert.equal(await page.locator("#title").textContent(), "Static home");
    });

    await withStatic("interactive", async interactive => {
      const noScript = await browser.newContext({ javaScriptEnabled: false });
      try {
        const initial = await noScript.newPage();
        await initial.goto(interactive.url + "/caf%C3%A9/");
        assert.equal(await initial.locator("#count").textContent(), "42");
        assert.equal(await initial.locator("#activations").textContent(), "0");
      } finally { await noScript.close(); }
      await page.goto(interactive.url + "/caf%c3%a9");
      await page.locator("#activations").filter({ hasText: /^1$/ }).waitFor();
      assert.equal(await page.evaluate(() => staticPage.handle.status), "running");
      assert.equal(page.url(), interactive.url + "/caf%C3%A9/");
      assert.equal(await page.evaluate(() => staticPage.before === document.getElementById("increment")!), true);
      await page.locator("#increment").click();
      assert.equal(await page.locator("#count").textContent(), "43");
      assert.deepEqual(await page.evaluate(() => staticPage.errors), []);
    });
    assert.deepEqual(errors, []);
  });
}
