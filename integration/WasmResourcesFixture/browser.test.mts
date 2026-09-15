import assert from "node:assert/strict";
import test from "node:test";
import {readFile} from "node:fs/promises";
import {browserTools} from "../../runtime/Test/browser.mjs";
import {serveStatic} from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  for (const directory of ["dist", "dist_main"] as const) {
    test(`${engine} ${directory}: Lean images and downloads follow component lifetime`, {timeout: 90000}, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url), {args: ["--max-response-bytes", "16777216"]});
      t.after(() => server.close());
      const browser = await tools[engine].launch({headless: true});
      t.after(() => browser.close());
      const page = await browser.newPage();
      page.setDefaultTimeout(10000);
      await page.addInitScript(() => {
        Object.defineProperty(crypto, "randomUUID", {value: undefined, configurable: true});
      });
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
      await page.locator("#status").filter({hasText: /^ready$/}).waitFor();
      const select = () => page.locator("#file").setInputFiles({name: "pixel.png", mimeType: "image/png", buffer: png});
      await select();
      await page.locator("#preview").click();
      release();
      const image = async () => {
        await page.waitForFunction(() => {
          const image = document.querySelector<HTMLImageElement>("#image");
          return image?.complete && image.naturalWidth === 1;
        });
        const url = await page.locator("#image").getAttribute("src");
        assert.match(url!, /^blob:/);
        const bytes = await page.evaluate(async url => [...new Uint8Array(await (await fetch(url!)).arrayBuffer())], url);
        assert.deepEqual(bytes, [...png]);
        return url!;
      };
      const firstImage = await image();
      await page.locator("#generate").click();
      await page.locator("#download").waitFor();
      const firstDownload = (await page.locator("#download").getAttribute("href"))!;
      const downloaded = page.waitForEvent("download");
      await page.locator("#download").click();
      const download = await downloaded;
      assert.equal(download.suggestedFilename(), "generated.txt");
      assert.equal(await readFile((await download.path())!, "utf8"), "Generated in Lean 🦀\n");
      const unavailable = async (urls: string[]) => {
        for (const url of urls) assert.equal(await page.evaluate(async url => {
          try { await fetch(url); return false; } catch { return true; }
        }, url), true, "Released resource bytes remained readable");
      };
      await page.locator("#release").click();
      await page.locator("#status").filter({hasText: /^released$/}).waitFor();
      assert.equal(await page.locator("#image, #download").count(), 0);
      await unavailable([firstImage, firstDownload]);
      await select();
      await page.locator("#preview").click();
      const secondImage = await image();
      await page.locator("#generate").click();
      await page.locator("#download").waitFor();
      const secondDownload = (await page.locator("#download").getAttribute("href"))!;
      await page.locator("#remove").click();
      await page.locator("#upload").waitFor({state: "detached"});
      await unavailable([secondImage, secondDownload]);
      await page.locator("#restore").click();
      await page.locator("#status").filter({hasText: /^ready$/}).waitFor();
      assert.equal(await page.locator("#image, #download").count(), 0);
      assert.deepEqual(errors, []);
    });
  }
}
