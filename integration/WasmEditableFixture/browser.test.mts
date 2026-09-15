import assert from "node:assert/strict";
import test from "node:test";
import {browserTools} from "../../runtime/Test/browser.mjs";
import {serveStatic} from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  for (const directory of ["dist", "dist_main"] as const) {
    test(`${engine} ${directory}: Lean plain and rich editing adopts native content and preserves selection`, {timeout: 90000}, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url));
      t.after(() => server.close());
      const browser = await tools[engine].launch({headless: true});
      t.after(() => browser.close());
      const page = await browser.newPage();
      page.setDefaultTimeout(10000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      let release!: () => void, requested!: () => void;
      const delayed = new Promise<void>(resolve => { release = resolve; });
      const loading = new Promise<void>(resolve => { requested = resolve; });
      t.after(() => release());
      await page.route(/\.wasm(?:\?|$)/, async route => {
        requested(); await delayed; await route.continue();
      });
      await page.goto(server.url + "/", {waitUntil: "commit"});
      await loading;
      assert.equal(await page.locator("#rich").innerHTML(), "<strong>rich</strong> start");
      assert.equal(await page.locator("#plain").innerText(), "\nplain  start\nsecond\n");
      await page.locator("#plain").fill("early plain");
      await page.locator("#rich").focus();
      await page.evaluate(() => {
        document.execCommand("selectAll");
        document.execCommand("insertHTML", false, "<b>early</b> rich");
      });
      const earlyMarkup = await page.locator("#rich").innerHTML();
      release();
      const output = async (id: string, value: string) => {
        await page.waitForFunction(({id, value}) => document.getElementById(id)?.textContent === value, {id, value});
      };
      await output("plain-adopted", "yes");
      await output("rich-adopted", "yes");
      await output("plain-value", "early plain");
      await output("rich-value", earlyMarkup);
      const plain = page.locator("#plain"), rich = page.locator("#rich");
      await plain.focus();
      await page.keyboard.press("End");
      await page.keyboard.type(" typed");
      await output("plain-value", "early plain typed");
      await rich.focus();
      await page.evaluate(() => {
        const node = document.getElementById("rich")!;
        const selection = document.getSelection()!;
        selection.selectAllChildren(node); selection.collapseToEnd();
        document.execCommand("insertHTML", false, "<i> pasted</i>");
      });
      const markup = await rich.innerHTML();
      assert.ok(markup.includes("<i> pasted</i>"));
      await output("rich-value", markup);
      const selected = await page.evaluate(() => {
        const node = document.getElementById("rich")!;
        const text = node.firstChild!.firstChild!;
        document.getSelection()!.setBaseAndExtent(text, 1, text, 3);
        return document.getSelection()!.toString();
      });
      await page.evaluate(() => { (document.getElementById("tick") as HTMLButtonElement).click(); });
      await output("ticks", "1");
      assert.equal(await rich.innerHTML(), markup);
      assert.equal(await page.evaluate(() => document.getSelection()!.toString()), selected);
      await page.locator("#submit").click();
      await output("submitted", `plain:early plain typed|rich:${markup}`);
      await output("owners", "children");
      await rich.focus();
      await page.evaluate(() => {
        document.getElementById("rich")!.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
      });
      await output("rich-composition", "active");
      await page.evaluate(() => { (document.getElementById("replace") as HTMLButtonElement).click(); });
      await output("plain-revision", "1");
      await output("rich-pending", "yes");
      assert.equal(await rich.innerHTML(), markup, "An external replacement must wait for composition");
      assert.equal(await plain.innerText(), "reset 🦀");
      await page.evaluate(() => {
        document.getElementById("rich")!.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true}));
      });
      await output("rich-composition", "inactive");
      await output("rich-pending", "no");
      await output("rich-value", "<em>reset 🦀</em>");
      assert.equal(await rich.innerHTML(), "<em>reset 🦀</em>");
      assert.deepEqual(await page.evaluate(() => {
        const selection = document.getSelection()!;
        return [selection.anchorNode?.textContent, selection.anchorOffset, selection.focusOffset];
      }), ["reset 🦀", 2, 2]);
      await page.locator("#reset").click();
      await output("plain-value", "\nplain  start\nsecond\n");
      await output("rich-value", "<strong>rich</strong> start");
      assert.equal(await plain.innerText(), "\nplain  start\nsecond\n");
      assert.equal(await rich.innerHTML(), "<strong>rich</strong> start");
      assert.deepEqual(errors, []);
    });
  }
}
