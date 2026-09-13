import type {} from "./main.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

declare global {
  var retainedTreeInput: HTMLInputElement;
  var removedWidget: (typeof treeExample.widgets)[number];
  var removedSearch: (typeof treeExample.searches)[number];
}

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: typed component trees own drafts, asynchronous work, and foreign widgets`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url + "/integration/TreeBrowserFixture/");
      try { await page.locator("#first-draft-a").waitFor(); }
      catch (error) { throw new Error(`tree startup: ${errors.join("; ")} ${await page.locator("body").textContent()}`, { cause: error }); }
      assert.deepEqual(await page.evaluate(() => [treeExample.first.status, treeExample.second.status]), ["running", "running"]);
      const original = await page.evaluate(() => treeExample.first.inspect().scopes.map(scope => String(scope.owner.generation)));
      assert.deepEqual(original, ["0", "1", "2"]);
      await page.locator("#first-draft-a").evaluate((input: HTMLInputElement) => {
        input.value = "private 🦊draft";
        input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: false, inputType: "insertText" }));
      });
      assert.equal(await page.locator("#first-receives-b").textContent(), "0");
      assert.equal(await page.locator("#second-draft-a").inputValue(), "");
      await page.evaluate(() => {
        globalThis.retainedTreeInput = (document.getElementById("first-draft-a") as HTMLInputElement);
        retainedTreeInput.focus();
        retainedTreeInput.setSelectionRange(1, 8, "backward");
        document.getElementById("first-reverse")!.click();
      });
      assert.deepEqual(await page.locator("#first-rows section").evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.key)), ["b", "a"]);
      assert.deepEqual(await page.evaluate(() => ({ same: retainedTreeInput === (document.getElementById("first-draft-a") as HTMLInputElement),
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
      await page.locator("#first-draft-a").fill("x".repeat(21));
      await page.locator("#first-save-a").click();
      assert.equal(await page.locator("#first-draft-a").inputValue(), "x".repeat(21));
      assert.equal(await page.locator("#first-draft-a").getAttribute("aria-invalid"), "true");
      assert.match((await page.locator("#first-error-a").textContent())!, /at most 20 characters; entered 21/);
      assert.equal(await page.evaluate(() => treeExample.outputs.length), 1);
      await page.evaluate(() => treeExample.first.updateProps({ rootId: "first", limit: 25 }));
      assert.equal(await page.locator("#first-error-a").textContent(), "");
      assert.equal(await page.locator("#first-draft-a").inputValue(), "x".repeat(21));
      await page.evaluate(() => treeExample.first.updateProps({ rootId: "first", limit: 20 }));
      assert.match((await page.locator("#first-error-a").textContent())!, /at most 20/);
      await page.locator("#first-reset-a").click();
      await page.locator("#first-error-a:empty").waitFor({ state: "attached" });
      assert.equal(await page.locator("#first-draft-a").inputValue(), "");
      await page.evaluate(() => {
        const input = (document.getElementById("first-draft-a") as HTMLInputElement);
        input.focus();
        input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
        input.value = "候補";
        input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, inputType: "insertCompositionText" }));
        document.getElementById("first-reverse")!.click();
      });
      assert.deepEqual(await page.locator("#first-rows section").evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.key)), ["b", "a"]);
      assert.equal(await page.locator("#first-draft-a").inputValue(), "候補");
      await page.evaluate(() => (document.getElementById("first-draft-a") as HTMLInputElement).dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "候補" })));
      assert.deepEqual(await page.locator("#first-rows section").evaluateAll(nodes => nodes.map(node => (node as HTMLElement).dataset.key)), ["a", "b"]);
      assert.equal(await page.locator("#first-draft-a").inputValue(), "候補");
      const equalEdits = await page.evaluate(() => {
        const before = treeExample.searches.length;
        const input = (document.getElementById("first-draft-a") as HTMLInputElement);
        input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText" }));
        input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText" }));
        return treeExample.searches.length - before;
      });
      assert.equal(equalEdits, 2, "Two accepted same-value inputs reach the compiled reducer separately");
      await page.evaluate(() => {
        const input = document.createElement("input");
        input.id = "native-history";
        document.body.append(input);
      });
      const history = async (selector: string) => {
        const input = page.locator(selector);
        await input.pressSequentially("abc");
        await input.press("Control+z");
        const undone = await input.inputValue();
        await input.press("Control+Shift+z");
        return { undone, redone: await input.inputValue() };
      };
      const nativeHistory = await history("#native-history");
      assert.deepEqual(await history("#second-draft-b"), nativeHistory, "Controlled commits retain the engine's native undo and redo behavior");
      if (engine !== "webkit") assert.deepEqual(nativeHistory, { undone: "", redone: "abc" });
      console.log(`${engine}: native undo ${nativeHistory.undone === "" ? "exercised" : "unavailable in this headless engine"}`);
      await page.locator("#native-history").evaluate(input => input.remove());
      await page.locator("#first-widget-a button").click();
      assert.equal(await page.locator("#first-widget-value-a").textContent(), "clicked");
      assert.equal(await page.locator("#second-widget-value-a").textContent(), "");

      await page.locator("#first-draft-a").fill("old");
      await page.locator("#first-draft-a").fill("new");
      await page.evaluate(() => {
        const searches = treeExample.searches.filter(search => search.owner.session === 0n && search.key === "a");
        searches.at(-1)!.finish("latest");
        searches.at(-2)!.finish("obsolete");
      });
      await page.locator("#first-result-a").filter({ hasText: /^latest$/ }).waitFor();
      assert.equal(await page.evaluate(() => treeExample.searches.filter(search => search.owner.session === 0n && search.key === "a").at(-2)!.cancelled), true);
      await page.locator("#first-draft-a").fill("removed");
      await page.evaluate(() => {
        globalThis.removedWidget = treeExample.widgets.find(widget => widget.id === "first-widget-a")!;
        globalThis.removedSearch = treeExample.searches.at(-1)!;
      });
      await page.locator("#first-toggle").click();
      assert.equal(await page.locator("#first-draft-a").count(), 0);
      assert.deepEqual(await page.evaluate(() => [removedWidget.disposed, removedWidget.cleanups, removedSearch.cancelled]), [true, 1, true]);
      await page.locator("#first-toggle").click();
      assert.equal(await page.locator("#first-draft-a").inputValue(), "");
      assert.equal(await page.locator("#first-result-a").textContent(), "");
      const replacement = await page.evaluate(() => {
        const widget = treeExample.widgets.filter(widget => widget.id === "first-widget-a").at(-1)!;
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
        catch (error) { return (error as {code: string}).code; }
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
        document.getElementById("second-save-a")!.click();
      });
      assert.equal(await page.evaluate(() => treeExample.second.status), "failed");
      assert.equal(await page.evaluate(() => treeExample.outputs.length), 2);
      assert.equal(await page.evaluate(() => treeExample.failures.at(-1)!.code), "invalid-output");
      assert.equal(await page.evaluate(() => treeExample.widgets.every(widget => widget.disposed && widget.cleanups === 1)), true);
      await page.reload();
      await page.locator("#first-widget-a button").waitFor();
      await page.evaluate(() => treeExample.widgets.find(widget => widget.id === "first-widget-a")!.emit({ untyped: true }));
      assert.equal(await page.evaluate(() => treeExample.first.status), "failed");
      assert.equal(await page.evaluate(() => treeExample.failures.at(-1)!.code), "invalid-foreign-message");
      assert.equal(await page.evaluate(() => treeExample.second.status), "running");
      assert.equal(await page.evaluate(() => treeExample.outputs.length), 0);
      console.log(`${engine} ${browser.version()}: typed tree generations, outputs, effects, foreign disposal`);
    } finally {
      await browser.close();
      await server.close();
    }
  });
}
