import assert from "node:assert/strict";
import test from "node:test";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
const native = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));

for (const engine of ["chromium", "firefox", "webkit"]) {
  test(`${engine}: browser router and native route agreement`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const failures = [];
      page.on("pageerror", error => failures.push(error.message));
      await page.goto(server.url + "/integration/RouteFixture/router.html");
      const values = await page.evaluate(async () => (await import("/integration/RouteFixture/program.mjs")).corpusResults());
      assert.deepEqual(values, native);
      const cases = await page.evaluate(async () => (await import("/runtime/router.test.mjs")).runRouterTests());
      assert.equal(cases.length, 5);
      assert.deepEqual(failures, []);
      console.log(`${engine} ${browser.version()}: ${cases.join(", ")}`);
    } finally { await browser.close(); await server.close(); }
  });

  test(`${engine}: compiled routes and navigation tasks in a static deployment`, async t => {
    const deployment = await mkdtemp(join(tmpdir(), "lean-web-routes-"));
    await cp(new URL("./dist/", import.meta.url), deployment, { recursive: true, dereference: true });
    const server = await serveStatic(deployment);
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const failures = [];
      page.on("pageerror", error => failures.push(error.message));
      const response = await page.goto(server.url + "/projects/9007199254740993?tab=initial&tag=a&tag=b");
      assert.equal(response.status(), 200);
      try { await page.locator("#title").waitFor(); }
      catch (cause) {
        const details = await page.evaluate(() => ({ failures: globalThis.routeExample?.failures, status: globalThis.routeExample?.app.status, html: document.body.innerHTML }));
        throw new Error(`route startup: ${failures.join("; ")} ${JSON.stringify(details)}`, { cause });
      }
      assert.equal(await page.locator("#title").textContent(), "Project 9007199254740993; tab=initial; tags=a,b");
      assert.equal(await page.evaluate(() => routeExample.router.active), true);
      const title = text => page.locator("#title").filter({ hasText: text }).waitFor();
      await page.locator("#project").click();
      await title(/^Project 42; tab=build log; tags=a\+b,🦀$/);
      assert.equal(new URL(page.url()).search, "?tab=build+log&tag=a%2Bb&tag=%F0%9F%A6%80");
      assert.equal(await page.evaluate(() => document.activeElement.id), "title");
      assert.equal(await page.evaluate(() => scrollY), 0);
      await page.locator("#push").click();
      await title(/^Project 9; tab=; tags=one,two$/);
      const length = await page.evaluate(() => history.length);
      await page.locator("#replace").click();
      await title(/^Project 7; tab=replaced; tags=$/);
      assert.equal(await page.evaluate(() => history.length), length);
      await page.goBack();
      await title(/^Project 42; tab=build log; tags=a\+b,🦀$/);
      await page.goForward();
      await title(/^Project 7; tab=replaced; tags=$/);
      await page.locator("#anchor").click();
      await title(/^Project 42; tab=; tags=$/);
      assert.equal(await page.locator("#fragment").textContent(), "section");
      assert.ok(await page.evaluate(() => scrollY > 1000));
      await page.evaluate(() => { location.hash = "title"; });
      await page.locator("#fragment").filter({ hasText: /^title$/ }).waitFor();
      assert.ok(await page.locator("#title").evaluate(node => Math.abs(node.getBoundingClientRect().top) < 1));
      const popupPromise = page.waitForEvent("popup");
      await page.locator("#popup").click();
      const popup = await popupPromise;
      await popup.locator("#title").waitFor();
      assert.equal(await popup.locator("#title").textContent(), "Project 5; tab=; tags=");
      await popup.close();
      assert.equal(await page.locator("#title").textContent(), "Project 42; tab=; tags=");
      assert.equal(await page.evaluate(() => routeExample.app.status), "running");
      assert.deepEqual(await page.evaluate(() => routeExample.failures), []);
      assert.deepEqual(failures, []);
      assert.deepEqual(await page.evaluate(() => {
        const old = routeExample.router.current().sequence;
        routeExample.app.dispose();
        return { active: routeExample.router.active, commit: routeExample.router.commit(old), navigate: routeExample.router.navigate("/projects/1").error.code };
      }), { active: false, commit: false, navigate: "inactive-router" });
      assert.equal(await page.locator("#app").textContent(), "");
    } finally { await browser.close(); await server.close(); await rm(deployment, { recursive: true, force: true }); }
  });
}
