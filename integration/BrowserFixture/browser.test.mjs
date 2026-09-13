import assert from "node:assert/strict";
import test from "node:test";
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";
import { ABI_VERSION, VIEW_FORMAT, WORD_BITS } from "../../runtime/version.mjs";

const tools = await browserTools();
const profileTool = fileURLToPath(new URL("../../lean/Web/Compiler/Tool/profile", import.meta.url));
const compilerProfile = JSON.parse(execFileSync(profileTool, [], { encoding: "utf8" }));

async function writableDirectories(directory) {
  await chmod(directory, 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true }))
    if (entry.isDirectory()) await writableDirectories(join(directory, entry.name));
}

test("static assembly rejects compiler and JavaScript version disagreement", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-site-version-"));
  try {
    await mkdir(join(directory, "bazel/lean_web/private"), { recursive: true });
    await mkdir(join(directory, "runtime"));
    await cp(new URL("../../bazel/lean_web/private/site.mjs", import.meta.url), join(directory, "bazel/lean_web/private/site.mjs"), { dereference: true });
    await cp(new URL("../../bazel/lean_web/private/formats.mjs", import.meta.url), join(directory, "bazel/lean_web/private/formats.mjs"), { dereference: true });
    const version = await readFile(new URL("../../runtime/version.mjs", import.meta.url), "utf8");
    const declaration = `export const ABI_VERSION = ${ABI_VERSION};`;
    assert.ok(version.includes(declaration));
    await writeFile(join(directory, "runtime/version.mjs"),
      version.replace(declaration, `export const ABI_VERSION = ${ABI_VERSION + 1};`));
    const configuration = join(directory, "inputs.json");
    await writeFile(configuration, JSON.stringify({ profile: profileTool, output: join(directory, "output") }));
    assert.throws(() => execFileSync(process.execPath, [join(directory, "bazel/lean_web/private/site.mjs"), configuration], { stdio: "pipe" }),
      error => error.status !== 0 && /Compiler and browser runtime profiles disagree/.test(String(error.stderr)));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

for (const engine of ["chromium", "firefox", "webkit"]) {
  test(`${engine}: compiled Lean application`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const failures = [];
      page.on("pageerror", error => failures.push(error.message));
      await page.goto(server.url + "/integration/BrowserFixture/");
      try { await page.locator("#count").waitFor(); }
      catch (error) { throw new Error(`application startup: ${failures.join("; ")} ${await page.locator("body").textContent()}`, { cause: error }); }
      assert.equal(await page.locator("#count").textContent(), "0");
      await page.locator("#increment").click();
      await page.locator("#increment").click();
      assert.equal(await page.locator("#count").textContent(), "2");
      await page.evaluate(() => example.app.updateProps(1n));
      assert.equal(await page.locator("#count").textContent(), "1");
      await page.locator("#increment").click();
      assert.equal(await page.locator("#count").textContent(), "1");
      await page.locator("#decrement").click();
      await page.locator("#decrement").click();
      assert.equal(await page.locator("#count").textContent(), "0");

      await page.locator("#row-2").fill("draft 🦀é");
      await page.evaluate(() => {
        globalThis.retainedInput = document.getElementById("row-2");
        retainedInput.focus();
        retainedInput.setSelectionRange(2, 8, "backward");
        document.getElementById("reverse").click();
      });
      assert.deepEqual(await page.locator("#rows li").evaluateAll(nodes => nodes.map(node => node.dataset.key)), ["3", "2", "1"]);
      assert.equal(await page.locator("#row-2").inputValue(), "draft 🦀é");
      assert.deepEqual(await page.evaluate(() => ({
        same: retainedInput === document.getElementById("row-2"),
        focused: document.activeElement === retainedInput,
        selection: [retainedInput.selectionStart, retainedInput.selectionEnd, retainedInput.selectionDirection],
      })), { same: true, focused: true, selection: [2, 8, "backward"] });
      await page.locator("#remove-2").click();
      assert.equal(await page.locator("#row-2").count(), 0);
      await page.locator("#add").click();
      assert.equal(await page.locator("#row-4").inputValue(), "");
      await page.locator("#row-4").fill("new draft");

      await page.evaluate(() => {
        const search = document.getElementById("search");
        search.value = "old";
        search.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
        search.value = "new";
        search.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
        const [old, latest] = example.searches.slice(-2);
        latest.finish("new result");
        old.finish("obsolete result");
      });
      await page.locator("#result").filter({ hasText: /^new result$/ }).waitFor();
      assert.equal(await page.evaluate(() => example.searches[0].cancelled), true);
      assert.equal(await page.evaluate(() => example.app.status), "running");
      assert.deepEqual(failures, []);
      assert.equal(server.requests.some(path => /\.(olean|lean|c)$/.test(path)), false);
      assert.equal(server.requests.some(path => path.startsWith("/api/")), false);
      await page.evaluate(() => example.app.dispose());
      assert.equal(await page.locator("#app").textContent(), "");
      assert.equal(await page.evaluate(() => example.app.inspect().scopes.length), 0);
    } finally {
      await browser.close();
      await server.close();
    }
  });

  test(`${engine}: DOM behavior`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(server.url + "/integration/BrowserFixture/dom.html");
      const cases = await page.evaluate(async () => (await import("/runtime/dom.test.mjs")).runDomTests());
      assert.ok(cases.length > 0);
      cases.push(...await page.evaluate(async () => (await import("/runtime/mount.test.mjs")).runMountTests()));
      console.log(`${engine} ${browser.version()}: ${cases.join(", ")}`);
    } finally {
      await browser.close();
      await server.close();
    }
  });

  test(`${engine}: bundled static output`, async t => {
    const deployment = await mkdtemp(join(tmpdir(), "lean-web-deployment-"));
    await cp(new URL("./dist/", import.meta.url), deployment, { recursive: true, dereference: true });
    await writableDirectories(deployment);
    const requests = [];
    const server = await serveStatic(deployment);
    t.after(() => server.close());
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const failures = [];
      page.on("pageerror", error => failures.push(error.message));
      page.on("request", request => requests.push(new URL(request.url()).pathname));
      const navigationResponse = await page.goto(server.url + "/projects/42");
      assert.equal(navigationResponse.status(), 200, await navigationResponse.text());
      await page.locator("#increment").click();
      assert.equal(await page.locator("#count").textContent(), "1");
      assert.equal(await page.locator("#count").evaluate(node => getComputedStyle(node).color), "rgb(30, 70, 110)");
      assert.equal(await page.evaluate(() => loadBuildFixture()), "Deferred module loaded");
      assert.deepEqual(failures, []);
      assert.equal((await page.request.get(server.url + "/manifests/build.json")).status(), 404);
      assert.deepEqual(await readdir(join(deployment, "public")), ["assets", "index.html"]);
      const manifest = JSON.parse(await readFile(join(deployment, "manifests/assets.json")));
      const build = JSON.parse(await readFile(join(deployment, "manifests/build.json")));
      assert.deepEqual(build, { ...compilerProfile, hydrationSchemas: [], sourceMaps: [], workers: {}, esbuild: "0.24.0" });
      assert.equal(build.target, "browser");
      assert.match(build.leanRevision, /^[a-f0-9]{40}$/);
      assert.match(build.leanVersion, /^4\./);
      assert.deepEqual([build.runtimeAbi, build.viewFormat, build.wordBits], [ABI_VERSION, VIEW_FORMAT, WORD_BITS]);
      assert.equal(manifest.css.length, 1);
      assert.equal(manifest.lazyChunks.length, 1);
      assert.ok(requests.includes("/" + manifest.css[0]));
      assert.ok(requests.includes("/" + manifest.lazyChunks[0]));
      assert.ok(manifest.assets.some(asset => asset.path.endsWith(".svg")));
      assert.equal(await page.locator('link[rel="icon"]').getAttribute("href"), "/assets/favicon.svg");
      const icon = await page.request.get(server.url + "/assets/favicon.svg");
      assert.equal(icon.status(), 200);
      assert.equal(icon.headers()["content-type"], "image/svg+xml");
      assert.equal(icon.headers()["cache-control"], "no-cache");
      assert.equal(manifest.assets.find(asset => asset.path === "assets/favicon.svg").immutable, false);
      assert.equal(manifest.assets.find(asset => asset.path === manifest.entry).immutable, true);
      const navigation = { headers: { Accept: "text/html" } };
      assert.equal((await page.request.get(server.url + "/assets/missing.mjs", navigation)).status(), 404);
      assert.equal((await page.request.get(server.url + "/api/missing", navigation)).status(), 404);
      assert.equal((await page.request.get(server.url + "/api", navigation)).status(), 404);
      assert.equal((await page.request.get(server.url + "/missing", { headers: { Accept: "text/html;q=0" } })).status(), 404);
      assert.equal((await page.request.post(server.url + "/projects/42", navigation)).status(), 405);
      const head = await page.request.head(server.url + "/projects/42", navigation);
      assert.equal(head.status(), 200);
      assert.equal((await head.body()).length, 0);
      assert.equal(head.headers()["cache-control"], "no-cache");
      const module = await page.request.get(server.url + "/" + manifest.entry);
      assert.match(module.headers()["cache-control"], /immutable/);
      assert.match(module.headers()["content-type"], /^text\/javascript/);
      const stylesheet = await page.request.get(server.url + "/" + manifest.css[0]);
      assert.match(stylesheet.headers()["cache-control"], /immutable/);
      assert.match(stylesheet.headers()["content-type"], /^text\/css/);
      await symlink(join(deployment, "manifests/build.json"), join(deployment, "public/private-link.json"));
      assert.equal((await page.request.get(server.url + "/private-link.json")).status(), 404);
      assert.equal((await page.request.get(server.url + "/%2e%2e%2fmanifests/build.json")).status(), 400);
      for (const asset of manifest.assets) {
        const bytes = await readFile(join(deployment, "public", asset.path));
        assert.equal(createHash("sha256").update(bytes).digest("hex"), asset.sha256);
        assert.equal(bytes.length, asset.bytes);
      }
      assert.match(manifest.entry, /^assets\/app\.[A-Z0-9]+\.mjs$/);
      console.log(`${engine} bundle gzip bytes: ${manifest.assets.find(asset => asset.path === manifest.entry).gzipBytes}`);
    } finally {
      await browser.close();
      await server.close();
      await rm(deployment, { recursive: true, force: true });
    }
  });
}
