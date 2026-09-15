import type {} from "./main.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

declare global { var retainedImmediate: HTMLElement; }

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: typed immediate actions use native dispatch and scoped outcomes`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url + "/integration/ImmediateFixture/");
      await page.locator("#first-focus").waitFor();
      await page.locator("#first-focus").click();
      assert.equal(await page.locator("#first-log").textContent(), "trigger:focus|nested:focus|focus:ok");
      assert.equal(await page.evaluate(() => document.activeElement!.id), "first-target");
      assert.equal(new URL(page.url()).hash, "", "Synchronous policy prevents the native link default");
      await page.locator("#first-ordered").click();
      assert.equal(await page.locator("#first-log").textContent(), "trigger:focus|nested:focus|focus:ok|trigger:ordered|nested:click|ordered:42");
      assert.deepEqual(await page.evaluate(() => immediateExample.calls.map(({ args, displayed, active }) => ({ args, displayed, active }))),
        [{ args: "1:true", displayed: "trigger:focus|nested:focus|focus:ok", active: true }],
        "Action selection uses committed capture and starts before reducers run");
      await page.locator("#first-domain").click();
      await page.locator("#first-malformed").click();
      await page.locator("#first-denied").click();
      await page.locator("#first-log").filter({ hasText: /denied:denied$/ }).waitFor();
      assert.match((await page.locator("#first-log").textContent())!, /trigger:domain\|domain:domain:7\|trigger:malformed\|malformed:invalid\|trigger:denied\|denied:denied$/);
      await page.locator("#first-missing").click();
      assert.match((await page.locator("#first-log").textContent())!, /missing:unsupported$/);
      await page.locator("#first-invalid-url").click();
      assert.match((await page.locator("#first-log").textContent())!, /invalid-url:invalidArgument$/);
      const popupPromise = page.waitForEvent("popup");
      await page.locator("#first-open").click();
      const popup = await popupPromise;
      await popup.waitForURL(server.url + "/integration/ImmediateFixture/opened.html");
      assert.equal(await popup.evaluate(() => window.opener), null);
      const activationAfterOpen = await page.evaluate(() => immediateExample.activationStates[0]);
      assert.ok((await page.locator("#first-log").textContent())!.endsWith(`open:ok|trigger:activation|activation:${activationAfterOpen ? 1 : 0}`),
        "A follow-up typed action observes the browser's remaining activation");
      if (engine === "chromium") assert.equal(activationAfterOpen, false);
      console.log(`${engine}: activation after opening ${activationAfterOpen ? "retained" : "consumed"}`);
      await popup.close();
      await page.locator("#first-clipboard").click();
      await page.locator("#first-log").filter({ hasText: /clipboard:(ok|denied|unsupported)$/ }).waitFor();
      console.log(`${engine}: ${await page.locator("#first-log").textContent().then(value => value!.split("|").at(-1))}`);
      await page.locator("#first-expired").click();
      // Polling through automation can refresh activation; allow the native duration to elapse without it.
      await page.waitForTimeout(7000);
      await page.locator("#first-log").filter({ hasText: /expired:[01]$/ }).waitFor();
      assert.match((await page.locator("#first-log").textContent())!, /expired:0$/, "Delayed completion does not retain transient activation");
      await page.locator("#first-passive").click();
      assert.equal(new URL(page.url()).hash, "#passive", "A passive binding leaves the native default available");
      await page.locator("#first-pending").click();
      assert.equal(await page.evaluate(() => immediateExample.pending.length), 1);
      await page.locator("#first-ordered").click();
      await page.evaluate(() => immediateExample.pending[0].resolve({ ok: true, value: "19" }));
      await page.locator("#first-log").filter({ hasText: /pending:19$/ }).waitFor();
      await page.locator("#first-pending").click();
      await page.evaluate(() => {
        globalThis.retainedImmediate = document.getElementById("first-ordered")!;
        immediateExample.roots.first.dispose();
        immediateExample.pending[1].resolve({ ok: true, value: "99" });
        retainedImmediate.click();
      });
      assert.equal(await page.evaluate(() => immediateExample.roots.first.status), "disposed");
      assert.equal(await page.evaluate(() => immediateExample.cleanups), 2);
      assert.equal(await page.evaluate(() => immediateExample.pending.every(value => !value.context.isLive())), true);
      const calls = await page.evaluate(() => immediateExample.calls.length);
      await page.waitForTimeout(20);
      assert.equal(await page.evaluate(() => immediateExample.calls.length), calls, "A detached listener cannot initiate another action");
      await page.locator("#second-ordered").click();
      assert.equal(await page.locator("#second-log").textContent(), "trigger:ordered|nested:click|ordered:42");
      await page.locator("#second-dispose").click();
      assert.equal(await page.evaluate(() => immediateExample.roots.second.status), "disposed");
      assert.equal(await page.evaluate(() => immediateExample.cleanups), 3, "Synchronous disposal releases immediate resources once");
      assert.deepEqual(await page.evaluate(() => immediateExample.errors), []);
      assert.deepEqual(errors, []);
      const standalone = await page.evaluate(async () => {
        const { runImmediateDomTests } = await (import("/runtime/immediate.test.mjs" as string) as Promise<typeof import("../../runtime/immediate.test.mjs")>);
        return runImmediateDomTests();
      });
      assert.equal(standalone.length, 4);

      const blocked = await browser.newPage();
      blocked.setDefaultTimeout(5000);
      await blocked.goto(server.url + "/integration/ImmediateFixture/");
      await blocked.evaluate(() => {
        const iframe = document.createElement("iframe");
        iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
        iframe.src = "/integration/ImmediateFixture/index.html";
        document.body.append(iframe);
      });
      const frame = blocked.frameLocator("iframe");
      await frame.locator("#first-open").click();
      await frame.locator("#first-log").filter({ hasText: /open:denied$/ }).waitFor();
      assert.equal(await frame.locator("#first-log").textContent(), "trigger:open|open:denied", "Native popup denial becomes a typed result");
      await blocked.close();
    } finally {
      await browser.close();
      await server.close();
    }
  });
}
