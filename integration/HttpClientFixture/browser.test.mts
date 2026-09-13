import assert from "node:assert/strict";
import test from "node:test";
import { checkCases } from "./cases.mjs";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

const tools = await browserTools();

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: compiled HTTP requests preserve bytes, headers and typed failures`, async () => {
    const files = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(files.url + "/integration/HttpClientFixture/");
      const result = await page.evaluate(async () => (await import("./cases.mjs")).runCases());
      checkCases(assert, result);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      await files.close();
    }
  });
}
