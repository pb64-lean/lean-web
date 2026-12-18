import type {} from "./main.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

declare global { var savedInput: HTMLInputElement; }

const tools = await browserTools();

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: compiled sparse updates preserve fields, handlers, keyed rows, and static content`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const failures: string[] = [];
      page.on("pageerror", error => failures.push(error.message));
      await page.goto(server.url + "/integration/OptimizedFixture/");
      assert.deepEqual(await page.evaluate(() => {
        const work = fixture.app.renderer.inspectWork();
        return [work.templateClones, work.templateBuilds];
      }), [2, 1]);
      await page.locator("#input-3").fill("user draft 🦀");
      await page.locator("#input-3").evaluate((node: HTMLInputElement) => { node.setSelectionRange(2, 6); globalThis.savedInput = node; });
      await page.evaluate(() => fixture.app.send(fixture.api.reverse()));
      assert.equal(await page.locator("li").first().getAttribute("id"), "row-29");
      assert.deepEqual(await page.locator("#input-3").evaluate((node: HTMLInputElement) => [node === savedInput, node.value, document.activeElement === node, node.selectionStart, node.selectionEnd]),
        [true, "user draft 🦀", true, 2, 6]);
      await page.locator("#add").click();
      assert.equal(await page.locator("#count").textContent(), "1");
      assert.equal(await page.locator("#input-3").inputValue(), "user draft 🦀");
      await page.evaluate(() => fixture.app.updateProps("B"));
      assert.equal(await page.locator("#helper").textContent(), "helper:B");
      await page.locator("#pick-3").click();
      assert.deepEqual(await page.evaluate(() => fixture.outputs), ["B:3"]);
      const reused = await page.evaluate(async () => {
        const before = fixture.app.renderer.inspectWork();
        const mutations: MutationRecord[] = [];
        const observer = new MutationObserver(items => mutations.push(...items));
        observer.observe(document.getElementById("app")!, { subtree: true, childList: true, characterData: true, attributes: true });
        fixture.app.send(fixture.api.noise());
        await new Promise(resolve => setTimeout(resolve, 0));
        observer.disconnect();
        const after = fixture.app.renderer.inspectWork();
        return { mutations: mutations.length, patches: after.patches - before.patches, fields: after.fields - before.fields, kept: after.kept - before.kept };
      });
      assert.deepEqual(reused, { mutations: 0, patches: 0, fields: 0, kept: 1 });
      await page.evaluate(() => fixture.app.send(fixture.api.add(9n)));
      assert.equal(await page.locator("#add").isDisabled(), true);
      assert.equal(await page.locator("#count").textContent(), "10");
      assert.equal(await page.evaluate(() => {
        const host = document.createElement("div");
        const renderer = fixture.createRenderer(host);
        try {
          renderer.commit(renderer.prepare(fixture.bridge.common.html(fixture.api.appView(fixture.app.state))));
          return host.textContent === document.getElementById("app")!.textContent;
        } finally { renderer.dispose(); }
      }), true);
      await page.evaluate(() => fixture.rendererChecks());
      await page.evaluate(async path => {
        const {testCompiledInputs} = await import(path);
        testCompiledInputs(fixture.api, fixture.bridge);
      }, "../../runtime/dom.test.mjs");
      assert.deepEqual(await page.evaluate(() => fixture.semanticChecks()), ["control:new", "form:new"]);
      assert.deepEqual(await page.evaluate(() => fixture.errors), []);
      assert.deepEqual(failures, []);
      await page.evaluate(() => fixture.app.dispose());
      assert.equal(await page.locator("#app").textContent(), "");
    } finally { await browser.close(); await server.close(); }
  });
}
