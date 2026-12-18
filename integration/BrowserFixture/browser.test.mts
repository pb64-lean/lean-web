import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

import type {} from "./bundle.mjs";

declare global {
  var retainedInput: HTMLInputElement;
  var clickSubmit: (selector: string) => Promise<void>;
}

const tools = await browserTools();

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: compiled Lean application`, async t => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const failures: string[] = [];
    page.on("pageerror", error => failures.push(error.message));
    await page.goto(server.url + "/integration/BrowserFixture/");
    try { await page.locator("#count").waitFor(); }
    catch (error) { throw new Error(`application startup: ${failures.join("; ")} ${await page.locator("body").textContent()}`, { cause: error }); }
    assert.equal(await page.locator("#count").textContent(), "0");
    await page.locator("#increment").click();
    await page.locator("#increment").click();
    assert.equal(await page.locator("#count").textContent(), "2");
    await page.evaluate(() => example.app.updateProps(1n));
    assert.equal(await page.locator("#count").textContent(), "1");
    await page.locator("#increment").click();
    assert.equal(await page.locator("#count").textContent(), "1");
    await page.locator("#decrement").click();
    await page.locator("#decrement").click();
    assert.equal(await page.locator("#count").textContent(), "0");

    await page.locator("#row-2").fill("draft 🦀é");
    await page.evaluate(() => {
      globalThis.retainedInput = document.getElementById("row-2") as HTMLInputElement;
      retainedInput.focus();
      retainedInput.setSelectionRange(2, 8, "backward");
      document.getElementById("reverse")!.click();
    });
    assert.deepEqual(await page.locator("#rows li").evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.key)), ["3", "2", "1"]);
    assert.equal(await page.locator("#row-2").inputValue(), "draft 🦀é");
    assert.deepEqual(await page.evaluate(() => ({
      same: retainedInput === document.getElementById("row-2"),
      focused: document.activeElement === retainedInput,
      selection: [retainedInput.selectionStart, retainedInput.selectionEnd, retainedInput.selectionDirection],
    })), { same: true, focused: true, selection: [2, 8, "backward"] });
    await page.locator("#remove-2").click();
    assert.equal(await page.locator("#row-2").count(), 0);
    await page.locator("#add").click();
    assert.equal(await page.locator("#row-4").inputValue(), "");
    await page.locator("#row-4").fill("new draft");

    await page.evaluate(() => {
      const search = document.getElementById("search") as HTMLInputElement;
      search.value = "old";
      search.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
      search.value = "new";
      search.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
      const [old, latest] = example.searches.slice(-2);
      latest.finish("new result");
      old.finish("obsolete result");
    });
    await page.locator("#result").filter({ hasText: /^new result$/ }).waitFor();
    assert.equal(await page.evaluate(() => example.searches[0].cancelled), true);
    assert.equal(await page.evaluate(() => example.app.status), "running");
    assert.deepEqual(failures, []);
    assert.equal(server.requests.some(path => /\.(olean|lean|c)$/.test(path)), false);
    assert.equal(server.requests.some(path => path.startsWith("/api/")), false);
    await page.evaluate(() => example.app.dispose());
    assert.equal(await page.locator("#app").textContent(), "");
    assert.equal(await page.evaluate(() => example.app.inspect().scopes.length), 0);
  });

  test(`${engine}: DOM behavior`, async t => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(server.url + "/integration/BrowserFixture/dom.html");
    await page.exposeFunction("clickSubmit", (selector: string) => page.locator(selector).click());
    const cases = await page.evaluate(async path => (await import(path)).runDomTests(clickSubmit), "./dom-tests.mjs");
    assert.ok(cases.length > 0);
    assert.ok(cases.includes("trusted submit click"));
    cases.push(...await page.evaluate(async path => (await import(path)).runMountTests(), "./mount-tests.mjs"));
    console.log(`${engine} ${browser.version()}: ${cases.join(", ")}`);
  });

  test(`${engine}: bundled static output`, async t => {
    const server = await serveStatic(new URL("./dist/", import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const failures: string[] = [];
    const requests: string[] = [];
    page.on("pageerror", error => failures.push(error.message));
    page.on("request", request => requests.push(new URL(request.url()).pathname));
    const navigationResponse = await page.goto(server.url + "/projects/42");
    assert.equal(navigationResponse!.status(), 200, await navigationResponse!.text());
    await page.locator("#increment").click();
    assert.equal(await page.locator("#count").textContent(), "1");
    assert.equal(await page.locator("#count").evaluate(node => getComputedStyle(node).color), "rgb(30, 70, 110)");
    assert.equal(await page.evaluate(() => loadBuildFixture()), "Deferred module loaded");
    const manifest = JSON.parse(await readFile(new URL("./dist/manifests/assets.json", import.meta.url), "utf8"));
    assert.ok(requests.includes("/" + manifest.css[0]));
    assert.ok(requests.includes("/" + manifest.lazyChunks[0]));
    assert.equal(await page.locator('link[rel="icon"]').getAttribute("href"), "/assets/favicon.svg");
    assert.equal((await page.request.get(server.url + "/assets/favicon.svg")).status(), 200);
    assert.deepEqual(failures, []);
  });
}
