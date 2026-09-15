import type {} from "./main.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

declare global {
  var firstRaw: ReturnType<typeof rawFixture.hydrate>;
  var freshRaw: ReturnType<typeof rawFixture.mount>;
  var delayedRaw: ReturnType<typeof rawFixture.hydrate>;
}

const tools = await browserTools();
const csp = "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; require-trusted-types-for 'script'; trusted-types raw-fixture";

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: raw HTML trust, preparation, and opaque lifetime`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url), { csp });
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      const errors: string[] = [], dialogs: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      page.on("dialog", dialog => { dialogs.push(dialog.message()); dialog.dismiss(); });
      await page.goto(server.url + "/integration/RawHtmlFixture/");
      await page.locator('body[data-ready="true"]').waitFor();
      const cases = await page.evaluate(() => rawFixture.runCases());
      assert.ok(cases.length >= 7);
      assert.deepEqual(dialogs, []);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); await server.close(); }
  });

  test(`${engine}: compiled raw fallback, rendered SSR, and independent islands`, async () => {
    const html = await readFile(new URL("./index.html", import.meta.url), "utf8");
    assert.equal(html.includes("<em>Trusted formatting</em>"), true);
    assert.equal(html.includes("\\u003C/script>"), true);
    const server = await serveFiles(new URL("../../", import.meta.url), { csp });
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url + "/integration/RawHtmlFixture/");
      await page.locator('body[data-ready="true"]').waitFor();
      assert.equal(await page.locator("#first [data-article]").textContent(), "</script><img src=x onerror=alert(1)>");
      assert.equal(await page.locator("#first [data-trusted] em").textContent(), "Trusted formatting");
      const noScript = await browser.newContext({ javaScriptEnabled: false });
      try {
        const initial = await noScript.newPage();
        await initial.goto(server.url + "/integration/RawHtmlFixture/");
        assert.equal(await initial.locator("#first [data-content]").textContent(), "</script><img src=x onerror=alert(1)>");
        assert.equal(await initial.locator("#first [data-trusted] em").textContent(), "Trusted formatting");
        assert.equal(await initial.locator("#first img").count(), 0);
      } finally { await noScript.close(); }
      const mounted = await page.evaluate(() => {
        const original = document.querySelector("#first [data-article]")!;
        const strong = original.firstChild;
        const input = document.querySelector<HTMLInputElement>("#first [data-trusted] input")!;
        input.value = "before hydration";
        globalThis.firstRaw = rawFixture.hydrate("first");
        globalThis.freshRaw = rawFixture.mount();
        return { status: firstRaw.status, preserved: original === document.querySelector("#first [data-article]")! &&
          strong === original.firstChild && input === document.querySelector("#first [data-trusted] input") && input.value === "before hydration",
          resources: firstRaw.renderer.inspectResources(), activations: rawFixture.activations };
      });
      assert.equal(mounted.status, "running"); assert.equal(mounted.preserved, true);
      assert.equal(mounted.resources.rawRegions, 2); assert.equal(mounted.resources.drafts, 0); assert.equal(mounted.resources.forms, 0);
      assert.equal(mounted.activations, 2);
      assert.equal(await page.locator("#first [data-content]").textContent(), "</script><img src=x onerror=alert(1)>");
      assert.equal(await page.locator("#first img").count(), 0);
      const preserved = await page.evaluate(() => {
        const child = document.querySelector("#fresh [data-content]")!;
        freshRaw.send(rawFixture.api.replaceMessage("fresh"));
        const same = child === document.querySelector("#fresh [data-content]")!;
        freshRaw.send(rawFixture.api.replaceMessage("updated <text>"));
        return { same, changed: child !== document.querySelector("#fresh [data-content]")! };
      });
      assert.deepEqual(preserved, { same: true, changed: true });
      assert.equal(await page.locator("#fresh [data-content]").textContent(), "updated <text>");
      const delayed = await page.evaluate(async () => {
        const island = rawFixture.islands.register(document.getElementById("delayed")!, {
          strategy: "manual", load: () => rawFixture.api, envelope: () => rawFixture.text("delayed"),
        });
        const original = document.querySelector("#delayed [data-article]")!;
        const a = island.activate(), b = island.activate();
        globalThis.delayedRaw = (await a)!;
        return { samePromise: a === b, preserved: original === document.querySelector("#delayed [data-article]")!, status: delayedRaw.status };
      });
      assert.deepEqual(delayed, { samePromise: true, preserved: true, status: "running" });
      const failed = await page.evaluate(() => {
        const host = document.getElementById("failed")!, original = host.firstChild, before = host.innerHTML;
        const app = rawFixture.hydrate("failed", { renderer: { rawHtml: { trustedTypesPolicy: rawFixture.policy, sanitizers: {
          article() { throw new Error("rejected"); },
        } } } });
        return { status: app.status, preserved: host.firstChild === original && host.innerHTML === before,
          error: rawFixture.errors.at(-1), before: rawFixture.activations };
      });
      assert.equal(failed.status, "failed"); assert.equal(failed.preserved, true);
      assert.equal(failed.error!.code, "raw-html-rejected"); assert.equal(failed.error!.source!.file, "RawHtmlFixture/Program.lean");
      assert.equal(failed.before, 2);
      await page.evaluate(() => firstRaw.dispose());
      await page.locator("#delayed [data-increment]").click();
      assert.equal(await page.locator("#delayed [data-increment]").textContent(), "1");
      const resources = await page.evaluate(async () => {
        await Promise.all([freshRaw.dispose(), rawFixture.islands.dispose()]);
        return [firstRaw, freshRaw, delayedRaw].map(app => app.renderer.inspectResources());
      });
      assert.ok(resources.every(value => Object.values(value).every(count => count === 0)));
      assert.deepEqual(errors, []);
    } finally { await browser.close(); await server.close(); }
  });
}
