import test from "node:test";
import assert from "node:assert/strict";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

import type {} from "./state-main.mjs";

test("three browsers restore compiled dependent state and replay with no live writes", { timeout: 30000 }, async () => {
  const server = await serveFiles(new URL("../../", import.meta.url));
  const tools = await browserTools();
  try {
    for (const name of ["chromium", "firefox", "webkit"] as const) {
      const browser = await tools[name].launch({ headless: true });
      try {
        const page = await browser.newPage();
        await page.goto(server.url + "/integration/DevFixture/state.html");
        const result = await page.evaluate(() => runDevelopmentStateCases());
        assert.deepEqual(result, { restores: 1, migrations: 1, resets: 3, replayWrites: 0, count: "3" }, name);
        assert.match((await page.locator("#status").textContent())!, /^State reset:/);
        assert.equal(await page.locator("#state").textContent(), "");
      } finally { await browser.close(); }
    }
  } finally { await server.close(); }
});
