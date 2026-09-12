import assert from "node:assert/strict";
import test from "node:test";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"]) {
  test(`${engine}: typed component trees own drafts, asynchronous work, and foreign widgets`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url + "/integration/TreeBrowserFixture/");
      try { await page.locator("#first-draft-a").waitFor(); }
      catch (error) { throw new Error(`tree startup: ${errors.join("; ")} ${await page.locator("body").textContent()}`, { cause: error }); }
      assert.deepEqual(await page.evaluate(() => [treeExample.first.status, treeExample.second.status]), ["running", "running"]);
      const original = await page.evaluate(() => treeExample.first.inspect().scopes.map(scope => String(scope.owner.generation)));
      assert.deepEqual(original, ["0", "1", "2"]);
      await page.locator("#first-draft-a").fill("private 🦊draft");
      assert.equal(await page.locator("#first-receives-b").textContent(), "0");
      assert.equal(await page.locator("#second-draft-a").inputValue(), "");
      await page.evaluate(() => {
        globalThis.retainedTreeInput = document.getElementById("first-draft-a");
        retainedTreeInput.focus();
        retainedTreeInput.setSelectionRange(1, 8, "backward");
        document.getElementById("first-reverse").click();
      });
      assert.deepEqual(await page.locator("#first-rows section").evaluateAll(nodes => nodes.map(node => node.dataset.key)), ["b", "a"]);
      assert.deepEqual(await page.evaluate(() => ({ same: retainedTreeInput === document.getElementById("first-draft-a"),
        focused: document.activeElement === retainedTreeInput,
        selection: [retainedTreeInput.selectionStart, retainedTreeInput.selectionEnd, retainedTreeInput.selectionDirection] })),
      { same: true, focused: true, selection: [1, 8, "backward"] });
      assert.equal(await page.locator("#first-draft-a").inputValue(), "private 🦊draft");
      assert.deepEqual(await page.evaluate(() => treeExample.first.inspect().scopes.map(scope => String(scope.owner.generation))), original);
      assert.equal(await page.evaluate(() => treeExample.widgets.filter(widget => widget.id.startsWith("first-")).length), 2);
      await page.locator("#first-save-a").click();
      assert.equal(await page.locator("#first-saved").textContent(), "a:private 🦊draft");
      assert.deepEqual(await page.evaluate(() => treeExample.outputs),
        [{ rootId: "first", value: "a:private 🦊draft", displayed: "a:private 🦊draft" }]);
      await page.locator("#first-widget-a button").click();
      assert.equal(await page.locator("#first-widget-value-a").textContent(), "clicked");
      assert.equal(await page.locator("#second-widget-value-a").textContent(), "");

      await page.locator("#first-draft-a").fill("old");
      await page.locator("#first-draft-a").fill("new");
      await page.evaluate(() => {
        const searches = treeExample.searches.filter(search => search.owner.session === 0n && search.key === "a");
        searches.at(-1).finish("latest");
        searches.at(-2).finish("obsolete");
      });
      await page.waitForFunction(() => document.getElementById("first-result-a").textContent === "latest");
      assert.equal(await page.evaluate(() => treeExample.searches.filter(search => search.owner.session === 0n && search.key === "a").at(-2).cancelled), true);
      await page.locator("#first-draft-a").fill("removed");
      await page.evaluate(() => {
        globalThis.removedWidget = treeExample.widgets.find(widget => widget.id === "first-widget-a");
        globalThis.removedSearch = treeExample.searches.at(-1);
      });
      await page.locator("#first-toggle").click();
      assert.equal(await page.locator("#first-draft-a").count(), 0);
      assert.deepEqual(await page.evaluate(() => [removedWidget.disposed, removedWidget.cleanups, removedSearch.cancelled]), [true, 1, true]);
      await page.locator("#first-toggle").click();
      assert.equal(await page.locator("#first-draft-a").inputValue(), "");
      assert.equal(await page.locator("#first-result-a").textContent(), "");
      const replacement = await page.evaluate(() => {
        const widget = treeExample.widgets.filter(widget => widget.id === "first-widget-a").at(-1);
        removedSearch.finish("stale search");
        retainedTreeInput.value = "stale event";
        retainedTreeInput.dispatchEvent(new InputEvent("input", { bubbles: true }));
        return { fresh: widget.owner.generation > removedWidget.owner.generation,
          accepted: removedWidget.emit("stale widget") };
      });
      assert.deepEqual(replacement, { fresh: true, accepted: false });
      await page.waitForTimeout(30);
      assert.equal(await page.locator("#first-widget-value-a").textContent(), "");
      assert.equal(await page.locator("#first-result-a").textContent(), "");
      assert.equal(await page.locator("#first-draft-a").inputValue(), "");
      const props = await page.evaluate(() => {
        try { treeExample.first.updateProps({ rootId: "first", limit: -1 }); return "accepted"; }
        catch (error) { return error.code; }
      });
      assert.equal(props, "invalid-props");
      assert.equal(await page.evaluate(() => treeExample.first.status), "running");
      await page.evaluate(() => treeExample.first.updateProps({ rootId: "first", limit: 7 }));
      assert.equal(await page.locator("#first-limit").textContent(), "7");
      await page.evaluate(() => treeExample.first.dispose());
      assert.equal(await page.locator("#first").textContent(), "");
      assert.equal(await page.evaluate(() => treeExample.first.inspect().scopes.length), 0);
      assert.equal(await page.evaluate(() => treeExample.second.status), "running");
      await page.locator("#second-draft-a").fill("other root");
      await page.locator("#second-save-a").click();
      assert.equal(await page.locator("#second-saved").textContent(), "a:other root");
      assert.deepEqual(await page.evaluate(() => treeExample.failures), []);
      assert.deepEqual(errors, []);
      await page.evaluate(() => {
        treeExample.rejectOutputs();
        document.getElementById("second-save-a").click();
      });
      assert.equal(await page.evaluate(() => treeExample.second.status), "failed");
      assert.equal(await page.evaluate(() => treeExample.outputs.length), 2);
      assert.equal(await page.evaluate(() => treeExample.failures.at(-1).code), "invalid-output");
      assert.equal(await page.evaluate(() => treeExample.widgets.every(widget => widget.disposed && widget.cleanups === 1)), true);
      await page.reload();
      await page.locator("#first-widget-a button").waitFor();
      await page.evaluate(() => treeExample.widgets.find(widget => widget.id === "first-widget-a").emit({ untyped: true }));
      assert.equal(await page.evaluate(() => treeExample.first.status), "failed");
      assert.equal(await page.evaluate(() => treeExample.failures.at(-1).code), "invalid-foreign-message");
      assert.equal(await page.evaluate(() => treeExample.second.status), "running");
      assert.equal(await page.evaluate(() => treeExample.outputs.length), 0);
      console.log(`${engine} ${browser.version()}: typed tree generations, outputs, effects, foreign disposal`);
    } finally {
      await browser.close();
      await server.close();
    }
  });
}
