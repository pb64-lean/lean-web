import assert from "node:assert/strict";
import test from "node:test";
import type { ConsoleMessage, Page } from "playwright-core";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();

async function value(page: Page, selector: string): Promise<number> {
  return Number(await page.locator(selector).textContent());
}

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
  test(`${engine}: generic Wasm effects and subscriptions on ${execution}`, { timeout: 90000 }, async t => {
    const server = await serveStatic(new URL(directory, import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    page.setDefaultTimeout(10000);
    const pageErrors: string[] = [];
    const consoleErrors: Promise<string>[] = [];
    const requestFailures: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("console", message => { if (message.type() === "error") consoleErrors.push(consoleDiagnostic(message)); });
    page.on("requestfailed", request => requestFailures.push(`${request.url()}: ${request.failure()?.errorText ?? "failed"}`));

    await page.goto(server.url + "/");
    await page.locator("#clock-ready").filter({ hasText: /^true$/ }).waitFor();
    assert.equal(await page.locator("#fixture").getAttribute("data-runtime"), execution);
    assert.equal(await page.evaluate(() => localStorage.getItem("lean-web.configuration-boundary")), "ready");

    await page.locator("#draft").fill("draft 🦀é");
    await page.locator("#draft-value").filter({ hasText: /^draft 🦀é$/ }).waitFor();
    await page.locator("#draft").evaluate((node: HTMLInputElement) => {
      node.focus();
      node.setSelectionRange(2, 8, "backward");
      node.dispatchEvent(new Event("select", { bubbles: true }));
    });
    await page.locator("#draft-selection").filter({ hasText: /^2:8:backward$/ }).waitFor();

    await page.locator("#observed").evaluate(node =>
      node.dispatchEvent(new Event("fixture", { bubbles: true })));
    await page.locator("#element-events").filter({ hasText: /^1$/ }).waitFor();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.locator("#document-events").filter({ hasText: /^1$/ }).waitFor();
    const beforeResize = await value(page, "#window-events");
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.locator("#window-events").filter({ hasText: new RegExp(`^${beforeResize + 1}$`) }).waitFor();

    await page.locator("#rapid-increment").evaluate((node: HTMLButtonElement) => {
      node.click();
      node.click();
    });
    await page.locator("#rapid-count").filter({ hasText: /^2$/ }).waitFor();
    await page.locator("#person-alice").evaluate((node: HTMLButtonElement) => {
      node.click();
      node.click();
    });
    await page.locator("#chosen-people").filter({ hasText: /^Alice,Alice$/ }).waitFor();
    assert.equal(await page.locator("#people button").first().textContent(), "Bob");
    await page.locator("#confirm-person").evaluate((node: HTMLButtonElement) => {
      node.click();
      node.click();
    });
    await page.locator("#confirmed-people").filter({ hasText: /^Alice,Alice$/ }).waitFor();
    await page.locator("#confirmation-label").filter({ hasText: /^Confirm Bob$/ }).waitFor();

    await page.locator("#replace-timer").evaluate((node: HTMLButtonElement) => node.click());
    await page.locator("#cancellations").filter({ hasText: /^1$/ }).waitFor();
    assert.deepEqual(await page.locator("#draft").evaluate((node: HTMLInputElement) => ({
      value: node.value,
      focused: document.activeElement === node,
      selection: [node.selectionStart, node.selectionEnd, node.selectionDirection],
    })), { value: "draft 🦀é", focused: true, selection: [2, 8, "backward"] });
    await page.locator("#cancel-timer").click();
    await page.locator("#cancellations").filter({ hasText: /^2$/ }).waitFor();

    await page.locator("#start-race").click();
    await page.locator("#replace-race").click();
    await page.locator("#cancellations").filter({ hasText: /^3$/ }).waitFor();
    await page.locator("#race-observed").filter({ hasText: /^true$/ }).waitFor();
    await page.locator("#cancellations").filter({ hasText: /^4$/ }).waitFor();
    assert.equal(await value(page, "#stale-completions"), 0);

    await page.locator("#remove-subscriptions").click();
    await page.locator("#subscriptions-active").filter({ hasText: /^false$/ }).waitFor();
    const removedCounts = await Promise.all([
      value(page, "#element-events"), value(page, "#document-events"), value(page, "#window-events"),
    ]);
    await page.locator("#observed").evaluate(node =>
      node.dispatchEvent(new Event("fixture", { bubbles: true })));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.locator("#rapid-increment").click();
    await page.locator("#rapid-count").filter({ hasText: /^3$/ }).waitFor();
    assert.deepEqual(await Promise.all([
      value(page, "#element-events"), value(page, "#document-events"), value(page, "#window-events"),
    ]), removedCounts);

    await page.locator("#supported-route").click();
    await page.locator("#path").filter({ hasText: /^\/next$/ }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/next");
    const blockedRoute = page.waitForEvent("console", message => message.type() === "error");
    await page.locator("#unsupported-route").click();
    assert.match(await consoleDiagnostic(await blockedRoute), /Unsupported application route \/blocked/);
    const externalRoute = page.waitForEvent("console", message => message.type() === "error");
    await page.locator("#external-route").click();
    assert.match(await consoleDiagnostic(await externalRoute), /same-origin HTTP URL/);
    assert.equal(new URL(page.url()).pathname, "/next");
    const observedConsoleErrors = await Promise.all(consoleErrors);
    assert.equal(observedConsoleErrors.length, 2);
    assert.match(observedConsoleErrors[0], /Unsupported application route \/blocked/);
    assert.match(observedConsoleErrors[1], /same-origin HTTP URL/);

    await page.locator("#replace-timer").click();
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })));
    await page.locator("#fixture").waitFor({ state: "detached" });
    assert.equal(await page.locator("#wasm-effects-root").textContent(), "");
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(requestFailures, []);
  });
}
