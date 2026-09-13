import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { publicRoot, released, serve } from "./ssr-support.mjs";

import type {} from "./ssr-main.mjs";

test("server markup hydrates as independent measured islands", async () => {
  const html = await readFile(join(publicRoot, "index.html"), "utf8");
  assert.equal((html.match(/data-web-root=/g) ?? []).length, 3);
  assert.match(html, /restored snapshot/);
  assert.match(html, /web:keyed/);
  const tools = await browserTools(), server = await serve();
  const browser = await tools.chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(server.url);
    await page.locator('body[data-ready="true"]').waitFor();
    assert.deepEqual(await page.evaluate(() => ({ initial: ssrBenchmark.initialSummaries, preserved: ssrBenchmark.preserved(),
      statuses: ssrBenchmark.roots.map(root => root.status), activations: [...ssrBenchmark.activations].sort(), errors: ssrBenchmark.errors })),
    { initial: ["0:0:0", "0:0:0", "0:0:0"], preserved: true, statuses: ["running", "running", "running"],
      activations: ["island-a", "island-b", "island-c"], errors: [] });
    await page.locator("#island-a textarea").fill("SSR draft");
    assert.equal(await page.evaluate(() => ssrBenchmark.api.draftText(ssrBenchmark.roots[0].application!.state)), "SSR draft");
    await page.evaluate(() => ssrBenchmark.dispose(0));
    await page.locator("#island-b [data-click]").click();
    assert.equal(await page.locator("#island-b [data-summary]").textContent(), "1:1:1");
    await page.evaluate(() => ssrBenchmark.disposeAll());
    assert.equal(released(await page.evaluate(() => ssrBenchmark.resources())), true);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await server.close(); }
});
