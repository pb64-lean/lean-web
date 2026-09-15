import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "playwright-core";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();

async function content(page: Page, selector: string, text: string) {
  const escaped = text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await page.locator(selector).filter({ hasText: new RegExp(`^${escaped}$`) }).waitFor();
}

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  for (const directory of ["dist", "dist_main"] as const) {
    test(`${engine} ${directory}: restores Lean state and adopts browser edits before activation`, { timeout: 90000 }, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url));
      t.after(() => server.close());
      const browser = await tools[engine].launch({ headless: true });
      t.after(() => browser.close());
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      page.on("requestfailed", request => errors.push(`${request.url()}: ${request.failure()?.errorText}`));
      let release!: () => void;
      let requested!: () => void;
      const delayed = new Promise<void>(resolve => { release = resolve; });
      const loading = new Promise<void>(resolve => { requested = resolve; });
      t.after(() => release());
      await context.route(/\.wasm(?:\?|$)/, async route => {
        requested();
        await delayed;
        await route.continue();
      });
      await page.goto(server.url + "/", { waitUntil: "commit" });
      await page.locator("#name").waitFor();
      await loading;
      const input = await page.locator("#name").elementHandle();
      assert(input);
      assert.equal(await page.locator("#name").inputValue(), "server snapshot");
      await content(page, "#activated", "waiting");
      assert.equal(await page.locator("#note").inputValue(), "\nserver note");
      assert.equal(await page.locator("#checked").isChecked(), true);
      assert.equal(await page.locator("#choice").inputValue(), "two");
      assert.equal(await page.locator("#choice option:checked").textContent(), "Two");
      assert.equal(await page.locator("#empty").inputValue(), "");
      assert.equal(await page.locator("#empty").evaluate(node => (node as HTMLSelectElement).selectedIndex), -1);
      await page.locator("#note").fill("early note");
      await page.locator("#checked").uncheck();
      await page.locator("#choice").selectOption("one");
      await page.locator("#name").fill("submitted before Wasm");
      await page.locator("#submit").click();
      await page.locator("#increment").click();
      await page.locator("#name").fill("edited before Wasm 🦊");
      await input.evaluate(node => (node as HTMLInputElement).setSelectionRange(3, 8));
      release();
      await content(page, "#activated", "edited before Wasm 🦊");
      await content(page, "#submitted", "submitted before Wasm");
      await content(page, "#clicks", "1");
      await content(page, "#draft", "edited before Wasm 🦊");
      await content(page, "#number", "900719925474099312345678901234567890");
      await content(page, "#activations", "1");
      await content(page, "#note-draft", "early note");
      await content(page, "#checked-draft", "false");
      await content(page, "#choice-draft", "one");
      assert.equal(await page.locator("#empty").evaluate(node => (node as HTMLSelectElement).selectedIndex), -1);
      assert.equal(await page.locator("[data-web-empty-selection]").count(), 0);
      assert.equal(await input.evaluate(node => node === document.querySelector("#name")), true);
      assert.deepEqual(await input.evaluate(node => {
        const field = node as HTMLInputElement;
        return [field.selectionStart, field.selectionEnd, document.activeElement === field];
      }), [3, 8, true]);
      await page.locator("#name").fill("after hydration");
      await content(page, "#draft", "after hydration");
      assert(BigInt((await page.locator("#serial").textContent())!) >= 2n);
      await page.locator("#submit").click();
      await content(page, "#submitted", "after hydration");
      await page.locator("#increment").click();
      await content(page, "#clicks", "2");
      await page.locator("#reset").click();
      await content(page, "#draft", "server snapshot");
      await content(page, "#note-draft", "reset note");
      await content(page, "#checked-draft", "false");
      await content(page, "#choice-draft", "one");
      assert.equal(await page.locator("#name").inputValue(), "server snapshot");
      assert.equal(await page.locator("#note").inputValue(), "reset note");
      assert.equal(await page.locator("#empty").evaluate(node => (node as HTMLSelectElement).selectedIndex), -1);
      assert.deepEqual(errors, []);
    });
  }

  test(`${engine}: server controls have native defaults before JavaScript`, async t => {
    const server = await serveStatic(new URL("dist", import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({headless: true});
    t.after(() => browser.close());
    const page = await browser.newPage({javaScriptEnabled: false});
    await page.goto(server.url + "/");
    assert.equal(await page.locator("#name").inputValue(), "server snapshot");
    assert.equal(await page.locator("#note").inputValue(), "\nserver note");
    assert.equal(await page.locator("#choice").inputValue(), "two");
    assert.equal(await page.locator("#checked").isChecked(), true);
    assert.equal(await page.locator("#empty").inputValue(), "");
    assert.equal(await page.locator("#empty option:checked").getAttribute("data-web-empty-selection"), "");
    assert.equal(await page.locator("#activated").textContent(), "waiting");
  });

  test(`${engine}: mismatched server state preserves the page without activation`, { timeout: 90000 }, async t => {
    const server = await serveStatic(new URL("dist", import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    for (const mismatch of ["identity", "markup"] as const) {
      const page = await browser.newPage();
      page.setDefaultTimeout(20000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      await page.route(server.url + "/", async route => {
        const response = await route.fetch();
        const html = await response.text();
        const changed = mismatch === "identity"
          ? html.replaceAll("wasm-hydration-fixture", "another-build")
          : html.replace(/(<h1\b[^>]*\bid="title"[^>]*>)([\s\S]*?)(<\/h1>)/,
            (_match, open: string, content: string, close: string) =>
              open + content.replace("Hydrated editor", "Different server markup") + close);
        assert.notEqual(changed, html);
        await route.fulfill({ response, body: changed });
      });
      await page.goto(server.url + "/", { waitUntil: "commit" });
      const input = await page.locator("#name").elementHandle();
      assert(input);
      await page.getByRole("alert").filter({ hasText: "Unable to start application" }).waitFor();
      assert.equal(await input.evaluate(node => node === document.querySelector("#name")), true);
      assert.equal(await page.locator("#name").inputValue(), "server snapshot");
      assert.equal(await page.locator("#activated").textContent(), "waiting");
      assert.equal(await page.locator("#activations").textContent(), "0");
      assert(errors.length > 0);
      await page.close();
    }
  });
}
