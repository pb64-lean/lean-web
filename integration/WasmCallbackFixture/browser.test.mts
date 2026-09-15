import assert from "node:assert/strict";
import test from "node:test";
import {browserTools} from "../../runtime/Test/browser.mjs";
import {serveStatic} from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: arbitrary Lean selectors execute during main-thread events`, {timeout: 90000}, async t => {
    const server = await serveStatic(new URL("dist_main", import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({headless: true});
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      const state = window as unknown as {copyText: string; finishCopy: () => void};
      Object.defineProperty(navigator, "clipboard", {configurable: true, value: {
        writeText(text: string) {
          state.copyText = text;
          return new Promise<void>(resolve => { state.finishCopy = resolve; });
        },
      }});
    });
    await page.goto(server.url + "/");
    await page.locator("#numbers").pressSequentially("1x03");
    assert.equal(await page.locator("#numbers").inputValue(), "10");
    await page.locator("#messages").filter({hasText: /rejected:36/}).waitFor();
    await page.locator("#narrow").click();
    await page.locator("#limit").filter({hasText: /^6$/}).waitFor();
    await page.locator("#numbers").press("ControlOrMeta+A");
    await page.locator("#numbers").press("Backspace");
    await page.locator("#numbers").pressSequentially("60");
    assert.equal(await page.locator("#numbers").inputValue(), "6");
    await page.locator("#messages").filter({hasText: /rejected:6/}).waitFor();

    const dragged = await page.locator("#drag").evaluate(node => {
      const transfer = new DataTransfer();
      const event = new DragEvent("dragstart", {bubbles: true, cancelable: true, shiftKey: true, dataTransfer: transfer});
      node.dispatchEvent(event);
      return event.dataTransfer!.getData("text/plain");
    });
    assert.equal(dragged, "version-0:SHIFT");
    await page.locator("#version").filter({hasText: /^1$/}).waitFor();
    await page.locator("#messages").filter({hasText: /drag:version-0/}).waitFor();
    const copied = await page.locator("#copy").evaluate(node => {
      const transfer = new DataTransfer();
      const event = new ClipboardEvent("copy", {bubbles: true, cancelable: true, clipboardData: transfer});
      event.clipboardData!.setData("text/plain", "A🦀B");
      const accepted = node.dispatchEvent(event);
      return {accepted, value: event.clipboardData!.getData("text/plain")};
    });
    assert.deepEqual(copied, {accepted: false, value: "version-1:B🦀A"});
    await page.locator("#version").filter({hasText: /^2$/}).waitFor();
    await page.locator("#messages").filter({hasText: /copy:version-1/}).waitFor();

    await page.locator("#async").click();
    await page.locator("#version").filter({hasText: /^3$/}).waitFor();
    assert.equal(await page.evaluate(() => (window as unknown as {copyText: string}).copyText), "version-2");
    await page.evaluate(() => (window as unknown as {finishCopy: () => void}).finishCopy());
    await page.locator("#messages").filter({hasText: /clipboard:version-2/}).waitFor();
    assert.deepEqual(errors, []);
  });
}

test("worker startup reports the unsupported callback profile", {timeout: 90000}, async t => {
  const server = await serveStatic(new URL("dist", import.meta.url));
  t.after(() => server.close());
  const browser = await tools.chromium.launch({headless: true});
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(server.url + "/");
  await page.getByRole("alert").filter({hasText: /Immediate Lean callbacks require main-thread Wasm execution/}).waitFor();
});
