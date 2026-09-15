import assert from "node:assert/strict";
import test from "node:test";
import type { ConsoleMessage } from "playwright-core";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();

async function consoleDiagnostic(message: ConsoleMessage): Promise<string> {
  const values = await Promise.all(message.args().map(argument => argument.evaluate(value =>
    value instanceof Error ? `${value.name}: ${value.message}` : String(value))));
  return values.length > 0 ? values.join(" ") : message.text();
}

const configurations = [
  { engine: "chromium", directory: "dist", execution: "worker" },
  { engine: "firefox", directory: "dist", execution: "worker" },
  { engine: "webkit", directory: "dist", execution: "worker" },
  { engine: "chromium", directory: "dist_main", execution: "main" },
] as const;

for (const { engine, directory, execution } of configurations) {
  for (const failure of ["mount", "update"]) {
    test(`${engine}: Lean recovers ${failure} failure on ${execution}`, { timeout: 90000 }, async t => {
      const server = await serveStatic(new URL(directory, import.meta.url));
      t.after(() => server.close());
      const browser = await tools[engine].launch({ headless: true });
      t.after(() => browser.close());
      const page = await browser.newPage();
      page.setDefaultTimeout(20000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      await page.goto(`${server.url}/?failure=${failure}`);
      if (failure === "update") {
        await page.locator("#adapter-title").filter({ hasText: /^Picker 0$/ }).waitFor();
        await page.locator("#advance").click();
      }
      await page.locator("#failure").filter({ hasText: new RegExp(`^Picker ${failure} failed$`) }).waitFor();
      await page.locator("#removed").waitFor();
      await page.locator("#advance").click();
      await page.locator("#version").filter({ hasText: failure === "mount" ? /^1$/ : /^2$/ }).waitFor();
      assert.deepEqual(errors, []);
    });
  }
  test(`${engine}: typed foreign callbacks on ${execution}`, { timeout: 90000 }, async t => {
    const server = await serveStatic(new URL(directory, import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const pageErrors: string[] = [];
    const consoleErrors: Promise<string>[] = [];
    const requestFailures: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("console", message => { if (message.type() === "error") consoleErrors.push(consoleDiagnostic(message)); });
    page.on("requestfailed", request => requestFailures.push(`${request.url()}: ${request.failure()?.errorText ?? "failed"}`));

    await page.goto(server.url + "/");
    await page.locator("#adapter-title").filter({ hasText: /^Picker 0$/ }).waitFor();
    await page.locator("#adapter-sync").click();
    await page.locator("#messages").filter({ hasText: /^0:sync:0$/ }).waitFor();

    await page.locator("#adapter-delay").click();
    await page.locator("body[data-delayed-accepted=true]").waitFor();
    await page.locator("#messages").filter({ hasText: /0:delay:0$/ }).waitFor();

    await page.locator("#adapter-stale").click();
    await page.locator("#advance").click();
    await page.locator("#version").filter({ hasText: /^1$/ }).waitFor();
    await page.locator("#adapter-title").filter({ hasText: /^Picker 1$/ }).waitFor();
    await page.locator("body[data-stale-accepted=false]").waitFor();
    assert.doesNotMatch((await page.locator("#messages").textContent())!, /stale/);

    await page.locator("#adapter-sync").click();
    await page.locator("#messages").filter({ hasText: /1:sync:1$/ }).waitFor();
    await page.locator("#adapter-hide").click();
    await page.locator("#removed").waitFor();
    await page.locator("#messages").filter({ hasText: /1:hide:1$/ }).waitFor();
    await page.locator("body[data-removed-accepted=false]").waitFor();
    assert.doesNotMatch((await page.locator("#messages").textContent())!, /late/);

    assert.deepEqual(pageErrors, []);
    assert.deepEqual(await Promise.all(consoleErrors), []);
    assert.deepEqual(requestFailures, []);
  });
}
