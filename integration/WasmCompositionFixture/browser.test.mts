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
    test(`${engine} ${directory}: imported composite instances hydrate, emit, recover, and remount`, { timeout: 90000 }, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url));
      t.after(() => server.close());
      const browser = await tools[engine].launch({ headless: true });
      t.after(() => browser.close());
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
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
      await page.locator("#a-input").waitFor();
      await loading;
      const originalA = await page.locator("#a-input").elementHandle();
      const originalB = await page.locator("#b-input").elementHandle();
      assert(originalA && originalB);
      await page.locator("#a-input").fill("early A 🦊");
      await page.locator("#b-input").fill("early B");
      release();
      await content(page, "#a-draft", "early A 🦊");
      await content(page, "#b-draft", "early B");
      await content(page, "#a-ticks", "1");
      await content(page, "#b-ticks", "1");
      assert.equal(await originalA.evaluate(node => node === document.querySelector("#a-input")), true);
      await page.locator("#a-input").fill("edited A");
      await content(page, "#a-summary", "edited A");
      await content(page, "#b-draft", "early B");
      assert(Number(await page.locator("#outputs").textContent()) > 0);
      await page.locator("#reverse").click();
      await page.locator('#editors > [data-editor="b"]:first-child').waitFor();
      assert.equal(await originalB.evaluate(node => node === document.querySelector("#b-input")), true);
      await page.evaluate(() => {
        (document.querySelector("#a-input") as HTMLInputElement).value = "form A";
        (document.querySelector("#b-input") as HTMLInputElement).value = "form B";
        (document.querySelector("#editors") as HTMLFormElement).requestSubmit();
      });
      await content(page, "#submitted", "form B|form A");
      await content(page, "#a-draft", "form A");
      await content(page, "#b-draft", "form B");
      await page.locator("#a-fail").click();
      await page.locator("#a-recovered").waitFor();
      await page.locator("#a-input").waitFor({ state: "detached" });
      assert.equal(await originalB.evaluate(node => node === document.querySelector("#b-input")), true);
      await page.locator("#b-input").fill("healthy B");
      await content(page, "#b-summary", "healthy B");
      await page.locator("#remove").click();
      await page.locator("#a-recovered").waitFor({ state: "detached" });
      await page.locator("#restore").click();
      await content(page, "#a-draft", "a-initial");
      await content(page, "#a-ticks", "1");
      await content(page, "#b-draft", "healthy B");
      await content(page, "#b-ticks", "1");
      assert.equal(await originalA.evaluate(node => node === document.querySelector("#a-input")), false);
      assert.equal(await originalB.evaluate(node => node === document.querySelector("#b-input")), true);
      assert.deepEqual(errors, []);
    });
  }
}
