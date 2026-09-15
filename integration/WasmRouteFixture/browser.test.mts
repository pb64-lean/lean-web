import assert from "node:assert/strict";
import test from "node:test";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
const configurations = [
  {engine: "chromium", directory: "dist"},
  {engine: "firefox", directory: "dist"},
  {engine: "webkit", directory: "dist"},
  {engine: "chromium", directory: "dist_main"},
] as const;

for (const {engine, directory} of configurations) {
  test(`${engine}: shared navigation effects on ${directory}`, {timeout: 90000}, async t => {
    const server = await serveStatic(new URL(directory, import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({headless: true});
    t.after(() => browser.close());
    const page = await browser.newPage({viewport: {width: 900, height: 700}});
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    await page.goto(server.url + "/#initial%20%F0%9F%A6%80");
    await page.waitForFunction(() => document.querySelector("#changes")?.textContent === "1" &&
      document.querySelector("#current-fragment")?.textContent === "initial 🦀");
    assert.equal(await page.locator("#fragment").textContent(), "initial 🦀");
    const initialLength = await page.evaluate(() => history.length);
    const initialSequence = Number(await page.locator("#sequence").textContent());

    await page.locator("#push").click();
    await page.waitForFunction(() => location.pathname === "/projects/9" &&
      document.querySelector("#fragment")?.textContent === "section 🦀");
    assert.equal(await page.evaluate(() => history.length), initialLength + 1);
    assert.equal(await page.locator("#target").textContent(), "/projects/9?tag=one&tag=two");
    assert.equal(await page.locator("#props-path").textContent(), "/projects/9?tag=one&tag=two");
    assert(Number(await page.locator("#sequence").textContent()) > initialSequence);
    await page.waitForFunction(() => scrollY > 500);
    assert.equal(await page.evaluate(() => document.activeElement?.id), "title");

    await page.locator("#replace").click();
    await page.waitForFunction(() => location.pathname === "/projects/7");
    assert.equal(await page.evaluate(() => history.length), initialLength + 1);
    assert.equal(await page.locator("#target").textContent(), "/projects/7?tab=replaced");
    await page.locator("#read").click();
    await page.waitForFunction(() => document.querySelector("#current-target")?.textContent === "/projects/7?tab=replaced");
    assert.equal(await page.locator("#current-fragment").textContent(), "section 🦀");

    await page.locator("#clear-fragment").click();
    await page.waitForFunction(() => location.hash === "" && document.querySelector("#fragment")?.textContent === "<none>");
    assert.equal(await page.evaluate(() => history.length), initialLength + 1);
    await page.evaluate(() => history.back());
    await page.waitForFunction(() => location.pathname === "/" && document.querySelector("#fragment")?.textContent === "initial 🦀");
    await page.evaluate(() => history.forward());
    await page.waitForFunction(() => location.pathname === "/projects/7" && document.querySelector("#fragment")?.textContent === "<none>");

    await page.locator("#link").click();
    await page.waitForFunction(() => location.pathname === "/projects/42" && document.querySelector("#fragment")?.textContent === "section 🦀");
    await page.evaluate(() => { location.hash = "changed"; });
    await page.waitForFunction(() => document.querySelector("#fragment")?.textContent === "changed");

    await page.locator("#stop").click();
    await page.waitForFunction(() => document.querySelector("#subscribed")?.textContent === "false");
    const changes = await page.locator("#changes").textContent();
    await page.locator("#push").click();
    await page.waitForFunction(() => location.pathname === "/projects/9" && document.querySelector("#props-path")?.textContent === "/projects/9?tag=one&tag=two");
    await page.locator("#read").click();
    await page.waitForFunction(() => document.querySelector("#current-target")?.textContent === "/projects/9?tag=one&tag=two");
    assert.equal(await page.locator("#changes").textContent(), changes);
    await page.locator("#start").click();
    await page.waitForFunction(previous => Number(document.querySelector("#changes")?.textContent) === previous + 1, Number(changes));
    assert.equal(await page.locator("#fragment").textContent(), "section 🦀");

    const previousUrl = page.url();
    const previousLength = await page.evaluate(() => history.length);
    await page.locator("#invalid").click();
    await page.waitForFunction(() => document.querySelector("#error")?.textContent?.includes("Unsupported application route"));
    assert.equal(page.url(), previousUrl);
    assert.equal(await page.evaluate(() => history.length), previousLength);
    await page.goto(server.url + "/projects/0");
    await page.waitForFunction(() => location.pathname === "/projects/7" && location.search === "?tab=startup" &&
      document.querySelector("#fragment")?.textContent === "section 🦀");
    assert.equal(await page.locator("#props-path").textContent(), "/projects/7?tab=startup");
    assert.equal(await page.locator("#error").textContent(), "");
    assert.deepEqual(errors, []);
  });
}
