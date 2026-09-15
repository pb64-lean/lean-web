import type { Page } from "playwright-core";
import type {} from "./main.mjs";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { platform, release, arch } from "node:os";
import test from "node:test";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

const tools = await browserTools();
const viewports = [[80,80], [81,83], [320,568], [375,667], [800,600], [1920,1080], [8192,80], [80,8192]];

async function pixels(page: Page, box: {x: number; y: number; width: number; height: number}) {
  const png = await page.screenshot({ clip: box });
  return page.evaluate(async data => {
    const image = new Image();
    image.src = "data:image/png;base64," + data;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = 48; canvas.height = 48;
    const context = canvas.getContext("2d", { colorSpace: "srgb" })!;
    context.drawImage(image, 0, 0);
    const bytes = context.getImageData(0, 0, 48, 48).data;
    let mismatches = 0;
    for (let y = 0; y < 48; y++) for (let x = 0; x < 48; x++) {
      const value = x >= 16 && x < 32 && y >= 16 && y < 32 ? 255 : 0;
      const offset = 4 * (48 * y + x);
      if (bytes[offset] !== value || bytes[offset+1] !== value || bytes[offset+2] !== value || bytes[offset+3] !== 255) mismatches++;
    }
    return mismatches;
  }, png.toString("base64"));
}

test("generated Stop view has exact pixels and click targets in the restricted Chromium profile", async () => {
  const server = await serveFiles(new URL("../../", import.meta.url), {
    csp: "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'",
  });
  const browser = await tools.chromium.launch({ headless: true, args: ["--disable-gpu", "--force-color-profile=srgb"] });
  const result = { browser: browser.version(), platform: platform(), kernel: release(), arch: arch(),
    playwright: tools.configuration.playwright, deviceScaleFactor: 1, headless: true,
    gpu: false, colorSpace: "srgb", cases: [] as {width: number; height: number; pattern: boolean; pixelChecks: number; hitChecks: number}[], negativeCases: [] as string[] };
  try {
    for (const [width, height] of viewports) for (const pattern of [false, true]) {
      const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
      try {
        const page = await context.newPage();
        const errors: string[] = [];
        page.on("pageerror", error => errors.push(error.message));
        page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
        await page.goto(server.url + "/integration/VisualFixture/");
        await page.locator("button").waitFor();
        assert.equal(await page.locator("[style]").count(), 0);
        await page.evaluate(pattern => {
          if (pattern) document.getElementById("below")!.style.background = "repeating-linear-gradient(45deg,red 0px,red 4px,blue 4px,blue 8px)";
        }, pattern);
        const box = (await page.locator("button").boundingBox())!;
        assert.deepEqual(box, { x: width - 64, y: 16, width: 48, height: 48 });
        assert.deepEqual(await page.locator("button span").boundingBox(), { x: width - 48, y: 32, width: 16, height: 16 });
        assert.equal(await pixels(page, box), 0);
        assert.equal(await page.evaluate(({ x, y }) => {
          const button = document.querySelector("button")!;
          let mismatches = 0;
          for (let dy = 0; dy < 48; dy++) for (let dx = 0; dx < 48; dx++)
            if (document.elementFromPoint(x + dx + 0.5, y + dy + 0.5) !== button) mismatches++;
          return mismatches;
        }, box), 0);
        await page.mouse.click(box.x + 24, box.y + 24);
        assert.deepEqual(await page.evaluate(() => [fixture.state.running, fixture.messages, fixture.errors]), [false, [false], []]);
        assert.deepEqual(errors, []);
        result.cases.push({ width, height, pattern, pixelChecks: 2304, hitChecks: 2304 });
        if (width === 80 && height === 80 && !pattern) {
          await page.locator("button span").evaluate((node: HTMLElement) => node.style.background = "red");
          assert.equal(await pixels(page, box), 256);
          result.negativeCases.push("changed icon color fails pixel comparison");
          await page.evaluate(() => {
            const cover = document.createElement("div");
            cover.style.cssText = "position:fixed;inset:0;z-index:2;background:red";
            document.body.append(cover);
          });
          assert.equal(await pixels(page, box), 2304);
          assert.equal(await page.evaluate(() => document.elementFromPoint(40,40)!.tagName), "DIV");
          result.negativeCases.push("higher overlay fails pixels and hit comparison");
        }
      } finally { await context.close(); }
    }
    const output = process.env.TEST_UNDECLARED_OUTPUTS_DIR;
    if (output) { await mkdir(output, { recursive: true }); await writeFile(join(output, "visual-results.json"), JSON.stringify(result, null, 2) + "\n"); }
  } finally { await browser.close(); await server.close(); }
});

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: keyboard focus visibly decorates the generated button`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 320, height: 240 } });
      await page.goto(server.url + "/integration/VisualFixture/");
      const button = page.locator("button");
      await button.waitFor();
      const before = await page.screenshot();
      await page.keyboard.press("Tab");
      assert.deepEqual(await button.evaluate(node => {
        const style = getComputedStyle(node);
        return [document.activeElement === node, node.matches(":focus-visible"), style.outlineStyle,
          style.outlineWidth, style.outlineOffset, style.boxShadow !== "none"];
      }), [true, true, "solid", "2px", "2px", true]);
      assert.ok(!before.equals(await page.screenshot()));
      await page.keyboard.press("Enter");
      assert.deepEqual(await page.evaluate(() => [fixture.state.running, fixture.messages, fixture.errors]), [false, [false], []]);
    } finally { await browser.close(); await server.close(); }
  });
}
