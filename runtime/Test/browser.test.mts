import assert from "node:assert/strict";
import test from "node:test";
import { browserTools } from "./browser.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine} toolchain starts`, async () => {
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent('<input value="a🦀b">');
      assert.equal(await page.locator("input").inputValue(), "a🦀b");
      console.log(`${process.platform}/${process.arch} ${engine} ${browser.version()} Playwright ${tools.configuration.playwright}`);
    } finally {
      await browser.close();
    }
  });
}
