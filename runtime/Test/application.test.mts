import assert from "node:assert/strict";
import test from "node:test";
import { browserTools, serveFiles } from "./browser.mjs";

declare global { var applicationTests: typeof import("./application-host.mjs"); }

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: application navigation and modal focus`, async t => {
    const server = await serveFiles(new URL("./", import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(server.url + "/application.html");
    await page.evaluate(async () => {
      const path = "./application-host.bundle.mjs";
      globalThis.applicationTests = await import(path);
    });
    assert.deepEqual(await page.evaluate(() => applicationTests.navigationTest()), {
      paths: ["/a", "/b"], unrelated: [], first: [], final: [{ title: "Page B", path: "/b" }],
    });

    await page.evaluate(() => applicationTests.dialogTest("editable"));
    assert.equal(await page.evaluate(() => document.activeElement?.id), "editor");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "editor");
    await page.keyboard.press("Shift+Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "editor");
    await page.evaluate(() => applicationTests.nestedDialog());
    assert.equal(await page.evaluate(() => document.activeElement?.id), "nested-input");
    assert.equal(await page.locator("#dialog").getAttribute("inert"), null);
    await page.evaluate(() => applicationTests.closeNested());
    assert.equal(await page.evaluate(() => document.activeElement?.id), "editor");
    await page.evaluate(() => applicationTests.closeDialogs());
    assert.equal(await page.evaluate(() => document.activeElement?.id), "opener");
    assert.equal(await page.locator("#dialog").getAttribute("tabindex"), null);
    assert.equal(await page.locator("#opener").getAttribute("inert"), null);

    await page.evaluate(() => applicationTests.dialogTest("native"));
    assert.equal(await page.evaluate(() => document.activeElement?.id), "positive-first");
    for (const id of ["positive-later", "summary", "radio-b", "last", "positive-first"]) {
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.activeElement?.id), id,
        await page.evaluate(() => document.activeElement?.outerHTML));
    }
    await page.keyboard.press("Shift+Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "last");

    await page.evaluate(() => applicationTests.dialogTest("empty"));
    assert.equal(await page.evaluate(() => document.activeElement?.id), "dialog");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement?.id), "dialog");

    await page.evaluate(() => applicationTests.dialogTest("shadow"));
    assert.equal(await page.evaluate(() => document.querySelector("#shadow")?.shadowRoot?.activeElement?.id), "shadow-editor");
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.querySelector("#shadow")?.shadowRoot?.activeElement?.id), "shadow-editor");
    const plaintext = await page.evaluate(() => {
      const node = document.createElement("div");
      node.setAttribute("contenteditable", "plaintext-only");
      return node.isContentEditable;
    });
    if (plaintext) {
      await page.evaluate(() => applicationTests.dialogTest("shadowPlaintext"));
      assert.equal(await page.evaluate(() => document.querySelector("#shadow")?.shadowRoot?.activeElement?.id), "shadow-editor");
      await page.keyboard.press("Tab");
      assert.equal(await page.evaluate(() => document.querySelector("#shadow")?.shadowRoot?.activeElement?.id), "shadow-editor");
    } else t.diagnostic("This browser does not implement contenteditable=plaintext-only");
    await page.evaluate(() => applicationTests.disposeDialogs());
    assert.equal(await page.locator("body").getAttribute("class"), "");
    assert.deepEqual(errors, []);
  });
}
