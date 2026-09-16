import assert from "node:assert/strict";
import test from "node:test";
import type { Page } from "playwright-core";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
async function content(page: Page, selector: string, text: string) {
  const exact = new RegExp("^" + text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$");
  await page.locator(selector).filter({ hasText: exact }).waitFor({ state: "attached" });
}

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  for (const directory of ["dist", "dist_main"] as const) {
    test(`${engine} ${directory}: foreign failures reach the nearest Lean boundary`, { timeout: 90000 }, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url), {args: ["--max-response-bytes", "16777216"]});
      t.after(() => server.close());
      const browser = await tools[engine].launch({ headless: true });
      t.after(() => browser.close());
      const page = await browser.newPage();
      page.setDefaultTimeout(20000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      await page.goto(server.url + "/");
      await content(page, "#activated-b", "b");
      await page.locator("#input-b").fill("Sibling stays live");
      await content(page, "#draft-b", "Sibling stays live");
      const sibling = await page.locator("#input-b").elementHandle();
      assert(sibling);
      await page.locator("#break-a").click();
      await page.locator("#failure-a").filter({ hasText: /Widget update failed/ }).waitFor();
      await page.locator("body[data-releaseda=true][data-failed-widget-live=false]").waitFor();
      assert.equal(await sibling.evaluate(node => node === document.querySelector("#input-b")), true);
      assert.equal(await page.locator("#input-b").inputValue(), "Sibling stays live");
      await page.locator("#add-failed").click();
      await page.locator("#failure-bad").filter({ hasText: /Widget mount failed/ }).waitFor();
      await page.locator("body[data-releasedbad=true]").waitFor();
      await page.locator("#input-b").fill("Still interactive");
      await content(page, "#draft-b", "Still interactive");
      assert.equal(await sibling.evaluate(node => node === document.querySelector("#input-b")), true);
      assert.deepEqual(errors, []);
    });
    test(`${engine} ${directory}: hydrates independent children and adopts their drafts before activation`, { timeout: 90000 }, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url), {args: ["--max-response-bytes", "16777216"]});
      t.after(() => server.close());
      const browser = await tools[engine].launch({ headless: true });
      t.after(() => browser.close());
      const context = await browser.newContext();
      const page = await context.newPage();
      page.setDefaultTimeout(20000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      let release!: () => void;
      let requested!: () => void;
      const delayed = new Promise<void>(resolve => { release = resolve; });
      const loading = new Promise<void>(resolve => { requested = resolve; });
      t.after(() => release());
      await context.route(/\.wasm(?:\?|$)/, async route => { requested(); await delayed; await route.continue(); });
      await page.goto(server.url + "/", { waitUntil: "commit" });
      await page.locator("#input-a").waitFor();
      await loading;
      assert.equal(await page.locator("#input-a").inputValue(), "server A");
      assert.equal(await page.locator("#input-b").inputValue(), "b");
      const originalA = await page.locator("#input-a").elementHandle();
      const originalB = await page.locator("#input-b").elementHandle();
      assert(originalA && originalB);
      await page.locator("#input-a").fill("submitted A");
      await page.locator("#input-b").fill("early B");
      await page.locator("#submit").click();
      await page.locator("#reverse").click();
      await page.locator("#input-a").fill("early A 🦊");
      release();
      await content(page, "#draft-a", "early A 🦊");
      await content(page, "#draft-b", "early B");
      await content(page, "#activated-a", "early A 🦊");
      await content(page, "#activated-b", "early B");
      await content(page, "#ticks-a", "1");
      await content(page, "#ticks-b", "1");
      assert.equal(await originalA.evaluate(node => node === document.querySelector("#input-a")), true);
      assert.equal(await originalB.evaluate(node => node === document.querySelector("#input-b")), true);
      await content(page, "#submitted", "submitted A|early B");
      await page.locator('#editors > [data-editor="b"]:first-child').waitFor();
      await page.locator("#submit").click();
      await content(page, "#submitted", "early B|early A 🦊");
      await page.locator("#reverse").click();
      await page.locator('#editors > [data-editor="a"]:first-child').waitFor();
      assert.equal(await originalA.evaluate(node => node === document.querySelector("#input-a")), true);
      assert.deepEqual(errors, []);
    });
    test(`${engine} ${directory}: owned child controls submit, reorder, reset, and remount`, { timeout: 90000 }, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url), {args: ["--max-response-bytes", "16777216"]});
      t.after(() => server.close());
      const browser = await tools[engine].launch({ headless: true });
      t.after(() => browser.close());
      const page = await browser.newPage();
      page.setDefaultTimeout(20000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      page.on("requestfailed", request => errors.push(`${request.url()}: ${request.failure()?.errorText}`));
      await page.goto(server.url + "/");
      await page.locator("#input-a").waitFor();
      const original = await page.locator("#input-a").elementHandle();
      assert(original);
      await page.locator("#input-a").fill("edited A 🦊");
      await content(page, "#draft-a", "edited A 🦊");
      await content(page, "#draft-b", "b");
      await page.locator("#reverse").click();
      await page.locator('#editors > [data-editor="b"]:first-child').waitFor();
      assert.equal(await original.evaluate(node => node === document.querySelector("#input-a")), true);
      assert.equal(await page.locator("#input-a").inputValue(), "edited A 🦊");

      // Submission must adopt browser drafts even when no input event delivered them first.
      await page.evaluate(() => {
        (document.querySelector("#input-a") as HTMLInputElement).value = "submitted A";
        (document.querySelector("#input-b") as HTMLInputElement).value = "submitted B";
        (document.querySelector("#editors") as HTMLFormElement).requestSubmit();
      });
      await content(page, "#submitted", "submitted B|submitted A");
      await content(page, "#draft-a", "submitted A");
      await content(page, "#draft-b", "submitted B");
      await page.locator("#reset").click();
      await content(page, "#draft-a", "a");
      await content(page, "#draft-b", "b");
      assert.equal(await page.locator("#input-a").inputValue(), "a");
      await page.locator("#remove").click();
      await page.locator("#input-a").waitFor({ state: "detached" });
      await page.locator("#restore").click();
      await content(page, "#draft-a", "a");
      await content(page, "#draft-b", "b");
      assert.equal(await original.evaluate(node => node === document.querySelector("#input-a")), false);
      await content(page, "#ticks-a", "1");
      await content(page, "#ticks-b", "1");
      const url = page.url();
      const historyLength = await page.evaluate(() => history.length);
      const rejected = page.waitForEvent("console", { predicate: async message => {
        const values = await Promise.all(message.args().map(argument => argument.evaluate(value =>
          value instanceof Error ? value.message : String(value))));
        return values.some(value => value.includes("The requested editor cannot be loaded"));
      } });
      await page.locator("#rejected-route").click();
      const rejectedText = (await rejected).text();
      assert.equal(page.url(), url);
      assert.equal(await page.evaluate(() => history.length), historyLength);
      await page.locator("#input-a").fill("after rejected route");
      await content(page, "#draft-a", "after rejected route");
      const rejectedErrors = errors.filter(error => error === rejectedText);
      assert.equal(rejectedErrors.length, 1);
      errors.splice(0, errors.length, ...errors.filter(error => !rejectedErrors.includes(error)));
      assert.deepEqual(errors, []);
    });
  }
}
