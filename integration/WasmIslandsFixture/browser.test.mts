import assert from "node:assert/strict";
import test from "node:test";
import {browserTools} from "../../runtime/Test/browser.mjs";
import {serveStatic} from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  for (const directory of ["dist", "dist_main"] as const) {
    test(`${engine} ${directory}: independent Lean islands`, {timeout: 90000}, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url));
      t.after(() => server.close());
      const browser = await tools[engine].launch();
      t.after(() => browser.close());
      const page = await browser.newPage();
      page.setDefaultTimeout(10000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      let release!: () => void, requested!: () => void;
      const delayed = new Promise<void>(resolve => { release = resolve; });
      const loading = new Promise<void>(resolve => { requested = resolve; });
      t.after(() => release());
      await page.route(/\.wasm(?:\?|$)/, async route => {
        requested(); await delayed; await route.continue();
      });
      await page.goto(server.url, {waitUntil: "commit"});
      await loading;
      await page.evaluate(async () => {
        const script = document.querySelector<HTMLScriptElement>('script[type="module"][src]')!;
        const entry = await import(script.src);
        const root = document.createElement("div");
        root.id = "cancelled"; root.className = "lean-island";
        document.body.append(root);
        const handle = entry.application.register(root);
        const pending = handle.activate();
        await new Promise(resolve => setTimeout(resolve, 20));
        root.remove();
        const first = handle.dispose();
        if (first !== handle.dispose()) throw new Error("Concurrent disposals must share cleanup");
        await Promise.race([first, new Promise((_, reject) => setTimeout(() => reject(new Error("Cancelled load did not stop")), 5000))]);
        if (await pending !== null || await handle.activate() !== null) throw new Error("A removed island activated");
      });
      await page.locator("#manual input").fill("Typed before activation 🦀");
      await page.locator("#manual button").click();
      await page.evaluate(() => {
        (window as unknown as {originalInput: Element}).originalInput = document.querySelector("#manual input")!;
      });
      assert.equal(await page.locator("#manual .activated").textContent(), "false");
      release();
      for (const root of ["eager", "idle"]) await page.locator(`#${root} .activated`).filter({hasText: /^true$/}).waitFor();
      assert.equal(await page.locator("#manual .activated").textContent(), "false");
      await page.locator("#manual").dispatchEvent("web:activate");
      await page.locator("#manual .activated").filter({hasText: /^true$/}).waitFor();
      assert.equal(await page.locator("#manual .draft").textContent(), "Typed before activation 🦀");
      assert.equal(await page.locator("#manual .count").textContent(), "1");
      assert.equal(await page.evaluate(() => document.querySelector("#manual input") ===
        (window as unknown as {originalInput: Element}).originalInput), true);
      assert.equal(await page.title(), "Shared page");
      await page.locator("#manual button").click();
      await page.locator("#manual .count").filter({hasText: /^2$/}).waitFor();
      assert.equal(await page.locator("#eager .count").textContent(), "0");
      await page.locator("#outside").press("F2");
      await page.locator("#eager input").press("F2");
      await page.locator("#eager .count").filter({hasText: /^1$/}).waitFor();
      assert.equal(await page.locator("#manual .count").textContent(), "2");
      assert.equal(await page.locator("#idle .count").textContent(), "0");
      await page.evaluate(() => {
        const root = document.createElement("div");
        root.id = "visible"; root.className = "lean-island";
        root.setAttribute("data-web-activation", "visible");
        root.hidden = true;
        document.body.append(root);
      });
      await page.waitForTimeout(100);
      assert.equal(await page.locator("#visible").textContent(), "");
      await page.evaluate(() => { document.getElementById("visible")!.hidden = false; });
      await page.locator("#visible .activated").filter({hasText: /^true$/}).waitFor();
      await page.locator("#visible button").click();
      await page.locator("#visible .count").filter({hasText: /^1$/}).waitFor();
      await page.evaluate(() => document.getElementById("eager")!.remove());
      await page.locator("#manual button").click();
      await page.locator("#manual .count").filter({hasText: /^3$/}).waitFor();
      await page.evaluate(() => {
        const root = document.createElement("div");
        root.id = "replacement"; root.className = "lean-island";
        root.setAttribute("data-web-activation", "eager");
        document.body.append(root);
      });
      await page.locator("#replacement .activated").filter({hasText: /^true$/}).waitFor();
      assert.equal(await page.locator("#replacement .count").textContent(), "0");
      assert.equal(await page.title(), "Shared page");
      assert.deepEqual(errors, []);
      await page.evaluate(() => {
        const root = document.createElement("div");
        root.id = "invalid"; root.className = "lean-island";
        root.setAttribute("data-web-root", "invalid");
        root.textContent = "Server content";
        document.body.append(root);
      });
      await page.getByRole("alert").filter({hasText: "Unable to start application"}).waitFor();
      await page.locator("#manual button").click();
      await page.locator("#manual .count").filter({hasText: /^4$/}).waitFor();
      assert.equal(await page.locator("#invalid").textContent(), "Server content");
      assert.equal(await page.getByRole("alert").count(), 1);
      assert.equal(errors.length, 1);
      await page.evaluate(async () => {
        document.getElementById("invalid")!.remove();
        document.querySelector('[role="alert"]')!.remove();
        await new Promise(resolve => requestAnimationFrame(resolve));
        const root = document.createElement("div");
        root.id = "invalid"; root.className = "lean-island";
        root.setAttribute("data-web-activation", "eager");
        document.body.append(root);
      });
      await page.locator("#invalid .activated").filter({hasText: /^true$/}).waitFor();
      assert.equal(errors.length, 1);
    });
  }
}
