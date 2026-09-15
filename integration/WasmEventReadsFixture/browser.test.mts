import assert from "node:assert/strict";
import test from "node:test";
import {browserTools} from "../../runtime/Test/browser.mjs";
import {serveStatic} from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  for (const directory of ["dist", "dist_main"] as const) {
    test(`${engine} ${directory}: Lean handlers receive declared browser properties`, {timeout: 90000}, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url));
      t.after(() => server.close());
      const browser = await tools[engine].launch({headless: true});
      t.after(() => browser.close());
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url + "/");
      await page.locator("#scroller").waitFor();
      await page.locator("#scroller").evaluate(element => { element.scrollTop = 180; element.scrollLeft = 75; });
      await page.waitForFunction(() => {
        const result = JSON.parse(document.querySelector("#scroll-result")?.textContent ?? "null");
        return result?.top === 180 && result?.left === 75;
      });
      await page.locator("#media").evaluate(element => {
        const video = element as HTMLVideoElement;
        video.volume = 0.25; video.muted = true;
      });
      await page.waitForFunction(() => {
        const result = JSON.parse(document.querySelector("#media-result")?.textContent ?? "null");
        return result?.volume === 0.25 && result?.muted === true && result?.paused === true;
      });
      await page.locator("#custom").evaluate(element => {
        const detail = {item: {id: "item 🦀"}, enabled: true, tags: ["first", 7, false]};
        element.dispatchEvent(new CustomEvent("inventory-change", {detail}));
        detail.item.id = "changed after dispatch";
        detail.tags[0] = "changed after dispatch";
      });
      await page.waitForFunction(() => document.querySelector("#custom-result")?.textContent !== "null");
      assert.deepEqual(JSON.parse((await page.locator("#custom-result").textContent())!), {
        id: "item 🦀", enabled: true, tags: ["first", 7, false], missing: null, token: "component",
      });
      assert.deepEqual(errors, []);
    });
  }
}
