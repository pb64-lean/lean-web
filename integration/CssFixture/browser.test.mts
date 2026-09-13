import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

const tools = await browserTools();

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(engine + " consumes typed Lean styles, cascade rules, selectors, and assets", async () => {
    const server = await serveFiles(new URL("./dist/public/", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 800, height: 600 }, reducedMotion: "no-preference" });
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url);
      await page.getByText("Styles loaded").waitFor();
      const values = await page.evaluate(() => {
        const css = (selector: string) => getComputedStyle(document.querySelector(selector)!);
        const first = document.querySelector("[data-state]");
        return {
          grid: [css("#grid").display, css("#grid").gridTemplateColumns, css("#grid").minHeight],
          first: [getComputedStyle(first!).color, getComputedStyle(first!).padding, getComputedStyle(first!).backgroundColor],
          secondWeight: css("#grid > :last-child").fontWeight,
          order: [css("#ordering").color, css("#ordering").paddingTop, css("#ordering").paddingRight, css("#ordering").paddingLeft],
          compound: [css("#compound").borderTopWidth, css("#compound span").color],
          generated: getComputedStyle(document.querySelector("#generated")!, "::before").content,
          image: css("#image").backgroundImage,
          font: css("#font").fontFamily,
          duration: css("#motion").animationDuration,
          rules: [...document.styleSheets].flatMap(sheet => [...sheet.cssRules].map(rule => rule.constructor.name)),
        };
      });
      assert.deepEqual(values.grid, ["grid", "155px 155px", "40px"]);
      assert.deepEqual(values.first, ["rgb(37, 129, 109)", "4px", "rgb(232, 240, 229)"]);
      assert.equal(values.secondWeight, "700");
      assert.deepEqual(values.order, ["rgb(255, 0, 0)", "12px", "14px", "7px"]);
      assert.deepEqual(values.compound, ["2px", "rgb(0, 0, 255)"]);
      assert.equal(values.generated, '"hello\\";color:red"');
      assert.match(values.font, /Fixture Sans/);
      assert.equal(values.duration, "2s");
      assert.ok(values.rules.includes("CSSFontFaceRule"));
      assert.ok(values.rules.includes("CSSKeyframesRule"));
      const imageUrl = values.image.match(/^url\(["']?(.*?)["']?\)$/)?.[1];
      assert.ok(imageUrl);
      const asset = await page.request.get(imageUrl);
      assert.equal(asset.status(), 200);
      assert.match(await asset.text(), /<svg/);
      await page.setViewportSize({ width: 390, height: 600 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      assert.equal(await page.locator("#grid").evaluate(node => getComputedStyle(node).gridTemplateColumns), "320px");
      assert.equal(await page.locator("#motion").evaluate(node => parseFloat(getComputedStyle(node).animationDuration)), 0.001);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); await server.close(); }
  });
}

test("stylesheet output retains fallback declarations and escapes CSS tokens", async () => {
  const css = await readFile(new URL("./styles.css", import.meta.url), "utf8");
  assert.match(css, /display:block;display:grid;display:unsupported-layout-value;/);
  assert.match(css, /\.\\31 \\:card/);
  assert.match(css, /hello\\";color:red/);
  const nested = await readFile(new URL("./nested/styles.css", import.meta.url), "utf8");
  assert.ok(css.includes('url("styles.assets/asset-0.svg")'));
  assert.ok(nested.includes('url("styles.assets/asset-0.svg")'));
});
