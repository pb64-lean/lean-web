import assert from "node:assert/strict";
import test from "node:test";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  for (const directory of ["dist", "dist_main"] as const) {
    test(`${engine} ${directory}: local updates in a large component list`, {timeout: 120000}, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url), {args: ["--max-response-bytes", "16777216"]});
      t.after(() => server.close());
      const browser = await tools[engine].launch({headless: true});
      t.after(() => browser.close());
      const page = await browser.newPage();
      page.setDefaultTimeout(30000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      await page.goto(server.url + "/");
      await page.locator("#increment-1999").waitFor({state: "attached"});
      const sibling = await page.locator("#increment-1999").elementHandle();
      assert(sibling);
      const elapsed = await page.evaluate(async () => {
        const button = document.querySelector<HTMLButtonElement>("#increment-1000")!;
        const counter = document.querySelector("#count-1000")!;
        const last = document.querySelector("#last")!;
        const durations: number[] = [];
        for (let value = 1; value <= 20; value++) {
          const start = performance.now();
          const settled = new Promise<void>(resolve => {
            const observer = new MutationObserver(() => {
              if (counter.textContent === String(value) && last.textContent === String(value)) {
                observer.disconnect(); resolve();
              }
            });
            observer.observe(document.querySelector("main")!, {subtree: true, characterData: true, childList: true});
          });
          button.click();
          await settled;
          durations.push(performance.now() - start);
        }
        return durations;
      });
      assert.equal(await page.locator("#count-1000").textContent(), "20");
      assert.equal(await page.locator("#last").textContent(), "20");
      assert.equal(await sibling.evaluate(node => node === document.querySelector("#increment-1999")), true);
      const median = elapsed.slice().sort((a, b) => a - b)[Math.floor(elapsed.length / 2)]!;
      console.log(`${engine} ${directory}: 2000 rows, median local update ${median.toFixed(2)}ms`);
      await page.locator("#reverse").click();
      await page.waitForFunction(() => document.querySelector("article")?.getAttribute("data-row") === "1999");
      await page.locator("#increment-1000").click();
      await page.locator("#count-1000").filter({hasText: /^21$/}).waitFor({state: "attached"});
      await page.locator("#increment-0").click();
      await page.locator("#count-0").filter({hasText: /^1$/}).waitFor({state: "attached"});
      await page.locator("#remove").click();
      await page.locator("#increment-0").waitFor({state: "detached"});
      await page.locator("#restore").click();
      await page.locator("#count-0").filter({hasText: /^0$/}).waitFor({state: "attached"});
      assert.equal(await page.locator("#count-1000").textContent(), "21");
      assert.deepEqual(errors, []);
    });
  }
}
