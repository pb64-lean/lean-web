import assert from "node:assert/strict";
import test from "node:test";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const [engine, directory] of [
  ["chromium", "dist"], ["firefox", "dist"], ["webkit", "dist"], ["chromium", "dist_main"],
  ["firefox", "dist_main"], ["webkit", "dist_main"],
] as const) {
  test(`${engine} ${directory}: submit-only managed files use scoped Lean tasks`, { timeout: 90000 }, async t => {
    const server = await serveStatic(new URL(directory, import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    let release!: () => void;
    let requested!: () => void;
    const delayed = new Promise<void>(resolve => { release = resolve; });
    const loading = new Promise<void>(resolve => { requested = resolve; });
    t.after(() => release());
    await page.route(/\.wasm(?:\?|$)/, async route => {
      requested();
      await delayed;
      await route.continue();
    });
    await page.goto(server.url + "/", {waitUntil: "commit"});
    await loading;
    await page.locator("#ready").filter({ hasText: /^ready$/ }).waitFor();
    await page.locator("#files").setInputFiles([
      { name: "one.txt", mimeType: "text/plain", buffer: Buffer.from("Hello 🦀") },
      { name: "two.txt", mimeType: "text/plain", buffer: Buffer.from("second") },
    ]);
    await page.locator("#submit").click();
    release();
    await page.locator("#contents").filter({ hasText: /^Hello 🦀\|second$/ }).waitFor();
    assert.equal(await page.locator("#names").textContent(), "one.txt|two.txt");
    assert.equal(await page.locator("#files").evaluate((node: HTMLInputElement) => node.files?.length), 2);
    await page.locator("#submit").click();
    await page.locator("#clear").click();
    await page.locator("#files").evaluate((node: HTMLInputElement) => new Promise<void>((resolve, reject) => {
      const deadline = performance.now() + 10000;
      const check = () => {
        if (node.files?.length === 0) resolve();
        else if (performance.now() >= deadline) reject(new Error("File selection was not cleared"));
        else requestAnimationFrame(check);
      };
      check();
    }));
    await page.locator("#submit").click();
    await page.waitForFunction(() => document.querySelector("#names")?.textContent === "");
    assert.equal(await page.locator("#contents").textContent(), "");
    assert.equal(await page.locator("#error").textContent(), "");
    assert.deepEqual(errors, []);
  });
}
