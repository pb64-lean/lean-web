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
      await page.locator("#part-host").evaluate(host => {
        const root = host.attachShadow({ mode: "open" });
        const label = document.createElement("span");
        label.part.add("label");
        label.tabIndex = 0;
        label.textContent = "Part label";
        root.append(label);
      });
      await page.locator("#starting-parent").evaluate(parent => {
        const child = document.createElement("div");
        child.id = "starting-style";
        parent.append(child);
      });
      const values = await page.evaluate(() => {
        const css = (selector: string) => getComputedStyle(document.querySelector(selector)!);
        const placement = (parent: string, child: string) => {
          const outer = document.querySelector(parent)!.getBoundingClientRect();
          const inner = document.querySelector(child)!.getBoundingClientRect();
          return [inner.left - outer.left, inner.width];
        };
        const first = document.querySelector("[data-state]");
        return {
          grid: [css("#grid").display, css("#grid").gridTemplateColumns, css("#grid").minHeight],
          namedGrid: placement("#named-grid", "#named-grid-child"),
          namedSubgrid: placement("#named-grid", "#named-subgrid-child"),
          subgridColumns: css("#named-subgrid").gridTemplateColumns,
          namedRepeat: placement("#named-repeat", "#named-repeat-child"),
          first: [getComputedStyle(first!).color, getComputedStyle(first!).padding, getComputedStyle(first!).backgroundColor],
          secondWeight: css("#grid > :last-child").fontWeight,
          order: [css("#ordering").color, css("#ordering").paddingTop, css("#ordering").paddingRight, css("#ordering").paddingLeft],
          compound: [css("#compound").borderTopWidth, css("#compound span").color],
          generated: getComputedStyle(document.querySelector("#generated")!, "::before").content,
          image: css("#image").backgroundImage,
          font: css("#font").fontFamily,
          duration: css("#motion").animationDuration,
          container: css("#container-child").color,
          scope: [css("#scope-inside").color, css("#scope-outside").color],
          registered: css("#registered").color,
          registeredLength: css("#registered-length").width,
          registeredNamed: css("#registered-length").getPropertyValue("--registered-named").trim(),
          registeredOklch: css("#registered-length").getPropertyValue("--registered-oklch").trim(),
          registeredMix: css("#registered-length").getPropertyValue("--registered-mix").trim(),
          registeredGradient: css("#registered-length").getPropertyValue("--registered-gradient").trim(),
          registeredIdentifier: css("#registered-length").getPropertyValue("--registered-identifier").trim(),
          registeredKeyword: css("#registered-length").getPropertyValue("--registered-keyword").trim(),
          registeredRound: css("#registered-length").getPropertyValue("--registered-round").trim(),
          registeredMod: css("#registered-length").getPropertyValue("--registered-mod").trim(),
          registeredRem: css("#registered-length").getPropertyValue("--registered-rem").trim(),
          registeredPi: css("#registered-length").getPropertyValue("--registered-pi").trim(),
          registeredHypot: css("#registered-length").getPropertyValue("--registered-hypot").trim(),
          registeredSin: css("#registered-length").getPropertyValue("--registered-sin").trim(),
          registeredRelative: css("#registered-length").getPropertyValue("--registered-relative").trim(),
          registeredTime: css("#registered-length").getPropertyValue("--registered-time").trim(),
          registeredTransform: css("#registered-length").getPropertyValue("--registered-transform").trim(),
          insets: [css("#inset-child").top, css("#inset-child").right,
            css("#inset-child").bottom, css("#inset-child").left],
          scrollMargin: css("#insets").scrollMarginTop,
          part: getComputedStyle(document.querySelector("#part-host")!.shadowRoot!.querySelector("span")!).color,
          startingAnimations: document.querySelector("#starting-style")!.getAnimations().length,
          pages: [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]
            .filter(rule => rule instanceof CSSPageRule).map(rule => ({
              selector: (rule as CSSPageRule).selectorText,
              top: (rule as CSSPageRule).style.marginTop,
              left: (rule as CSSPageRule).style.marginLeft,
            }))),
          rules: [...document.styleSheets].flatMap(sheet => [...sheet.cssRules].map(rule => rule.constructor.name)),
        };
      });
      assert.deepEqual(values.pages, [
        { selector: ":first", top: "12px", left: "" },
        { selector: "chapter:left", top: "", left: "24px" },
      ]);
      assert.deepEqual(values.grid, ["grid", "155px 155px", "40px"]);
      assert.deepEqual(values.namedGrid, [90, 230]);
      assert.deepEqual(values.namedSubgrid, [90, 230]);
      assert.match(values.subgridColumns, /^subgrid \[local-start\] \[\] \[local-end\]$/);
      assert.deepEqual(values.namedRepeat, [165, 155]);
      assert.deepEqual(values.first, ["rgb(37, 129, 109)", "4px", "rgb(232, 240, 229)"]);
      assert.equal(values.secondWeight, "700");
      assert.deepEqual(values.order, ["rgb(255, 0, 0)", "12px", "14px", "7px"]);
      assert.deepEqual(values.compound, ["2px", "rgb(0, 0, 255)"]);
      assert.equal(values.generated, '"hello\\";color:red"');
      assert.match(values.font, /Fixture Sans/);
      assert.equal(values.duration, "2s");
      assert.equal(values.container, "rgb(0, 128, 0)");
      assert.deepEqual(values.scope, ["rgb(0, 0, 255)", "rgb(0, 0, 0)"]);
      assert.equal(values.registered, "rgb(255, 0, 0)");
      assert.equal(values.part, "rgb(123, 44, 191)");
      assert.equal(values.registeredLength, "12px");
      assert.equal(values.registeredNamed, "rgb(102, 51, 153)");
      assert.equal(values.registeredOklch, "oklch(0.7 0.1 40)");
      assert.equal(values.registeredMix, "color(srgb 0.5 0 0.5)");
      assert.match(values.registeredGradient,
        /^linear-gradient\((?:red|rgb\(255, 0, 0\)), (?:blue|rgb\(0, 0, 255\))\)$/);
      assert.equal(values.registeredIdentifier, "--brand");
      assert.equal(values.registeredKeyword, "Brand");
      assert.equal(values.registeredRound, "20px");
      assert.equal(values.registeredMod, "2px");
      assert.equal(values.registeredRem, "-3px");
      assert.equal(values.registeredPi, "3");
      assert.equal(values.registeredHypot, "5px");
      assert.equal(values.registeredSin, "1");
      assert.equal(values.registeredRelative, "color(srgb 1 0 0)");
      assert.equal(values.registeredTime, "0.5s");
      assert.equal(values.registeredTransform, "rotate(90deg)");
      assert.deepEqual(values.insets, ["12px", "13px", "14px", "15px"]);
      assert.equal(values.scrollMargin, "16px");
      await page.locator("#part-host span").hover();
      assert.equal(await page.locator("#part-host span").evaluate(node => getComputedStyle(node).color), "rgb(0, 0, 255)");
      await page.locator("#part-host span").focus();
      assert.equal(await page.locator("#part-host span").evaluate(node => getComputedStyle(node).color), "rgb(0, 128, 0)");
      assert.ok(values.startingAnimations > 0);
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
  assert.ok(css.includes("grid-template-columns:[content-start] 80px [middle] 1fr [content-end];"));
  assert.ok(css.includes("grid-template-columns:subgrid [local-start] [] [local-end];"));
  assert.ok(css.includes("grid-template-columns:repeat(2, [column] 1fr [column-end]);"));
  const nested = await readFile(new URL("./nested/styles.css", import.meta.url), "utf8");
  assert.ok(css.includes('url("styles.assets/asset-0.svg")'));
  assert.ok(nested.includes('url("styles.assets/asset-0.svg")'));
});
