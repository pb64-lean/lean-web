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
  test(`${engine}: declarative immediate actions on ${execution}`, { timeout: 90000 }, async t => {
    const server = await serveStatic(new URL(directory, import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    const context = await browser.newContext();
    if (engine === "chromium") await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: server.url });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const pageErrors: string[] = [];
    const consoleErrors: Promise<string>[] = [];
    const requestFailures: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("console", message => { if (message.type() === "error") consoleErrors.push(consoleDiagnostic(message)); });
    page.on("requestfailed", request => requestFailures.push(`${request.url()}: ${request.failure()?.errorText ?? "failed"}`));

    await page.goto(server.url + "/");
    await page.locator("#focus").waitFor();
    await page.locator("#focus").click();
    await page.locator("#messages").filter({ hasText: /^trigger:focus\|focused\|focus:ok$/ }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), "focus-0");
    assert.equal(new URL(page.url()).hash, "");

    const pagesBeforeSynthetic = context.pages().length;
    await page.locator("#popup").evaluate((node: HTMLButtonElement) => node.click());
    await page.locator("#messages").filter({ hasText: /trigger:popup$/ }).waitFor();
    assert.equal(context.pages().length, pagesBeforeSynthetic, "An untrusted event must not select a trusted-only action");

    const popupPromise = page.waitForEvent("popup");
    await page.locator("#popup").click();
    const popup = await popupPromise;
    await popup.waitForURL(url => url.searchParams.get("popup") === "true" && url.searchParams.get("button") === "0");
    await popup.waitForLoadState("domcontentloaded");
    const popupUrl = new URL(popup.url());
    assert.equal(popupUrl.searchParams.get("popup"), "true");
    assert.equal(popupUrl.searchParams.get("button"), "0");
    assert.equal(await popup.evaluate(() => window.opener), null);
    await page.locator("#messages").filter({ hasText: /trigger:popup\|popup:ok$/ }).waitFor();
    await popup.close();

    await page.locator("#invalid-popup").click();
    await page.locator("#messages").filter({ hasText: /invalid:invalidArgument$/ }).waitFor();

    await page.locator("#clipboard").click();
    await page.locator("#messages").filter({ hasText: /clipboard:(ok|denied|unsupported|failed)$/ }).waitFor();
    if (engine === "chromium") {
      assert.match((await page.locator("#messages").textContent())!, /clipboard:ok$/);
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "copied:true:0");
    }

    await page.locator("#digits").pressSequentially("1a2");
    await page.locator("#messages").filter({ hasText: /rejected:ok/ }).waitFor();
    assert.equal(await page.locator("#digits").inputValue(), "12");
    await page.locator("#digits").press("Backspace");
    assert.equal(await page.locator("#digits").inputValue(), "1", "Deletion with no inserted data remains available");
    const compositionDefault = await page.locator("#digits").evaluate(node => {
      const event = new InputEvent("beforeinput", { bubbles: true, cancelable: false,
        inputType: "insertCompositionText", data: "🦀", isComposing: true });
      return node.dispatchEvent(event) && !event.defaultPrevented;
    });
    assert.equal(compositionDefault, true, "Noncancelable composition input is not rejected by the insertion filter");

    await page.locator("#capture").click();
    await page.locator("#messages").filter({ hasText: /pointer-captured/ }).waitFor();

    await page.locator("#drag-source").dragTo(page.locator("#drop-target"));
    await page.locator("#messages").filter({ hasText: /dropped:resource\/42/ }).waitFor();
    assert.match((await page.locator("#messages").textContent())!, /drag:ok/);

    if (engine === "chromium") {
      await page.locator("#copy-event").selectText();
      await page.locator("#copy-event").press("Control+c");
      await page.locator("#messages").filter({ hasText: /copy-event:ok/ }).waitFor();
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), "custom clipboard");
    }

    await page.locator("#checkbox").check();
    await page.locator("#messages").filter({ hasText: /checked:true$/ }).waitFor();
    await page.locator("#checkbox").uncheck();
    await page.locator("#messages").filter({ hasText: /checked:false$/ }).waitFor();

    assert.deepEqual(pageErrors, []);
    assert.deepEqual(await Promise.all(consoleErrors), []);
    assert.deepEqual(requestFailures, []);
  });
}
