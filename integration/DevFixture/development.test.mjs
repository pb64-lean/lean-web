import assert from "node:assert/strict";
import test from "node:test";
import { chmod, cp, lstat, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { arch, cpus, platform, release, tmpdir, totalmem } from "node:os";
import { createDevelopmentServer, spawnManaged } from "../../build/dev.mjs";
import { browserTools } from "../../runtime/Test/browser.mjs";

const tools = await browserTools();
const waitState = (server, predicate) => {
  if (predicate(server.state)) return Promise.resolve(server.state);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { stop(); reject(new Error(`development state timeout: ${JSON.stringify(server.state)}`)); }, 180000);
    const stop = server.subscribe(value => { if (predicate(value)) { clearTimeout(timer); stop(); resolve(value); } });
  });
};

async function theoremTimes(workspace) {
  const values = [];
  for (const configuration of await readdir(join(workspace, "bazel-out"))) {
    const path = join(workspace, "bazel-out", configuration, "bin/lean/Web/Core/Core.lib/Core/TaskTheorems.olean");
    try { const value = await stat(path, { bigint: true }); values.push([configuration, String(value.mtimeNs)]); }
    catch (error) { if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error; }
  }
  return values.sort();
}

async function writableDirectories(directory) {
  await chmod(directory, (await lstat(directory)).mode | 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) await writableDirectories(join(directory, entry.name));
  }
}

test("real incremental Bazel development, errors, fresh reload and server lifetime", { timeout: 300000 }, async () => {
  const sdk = new URL("../../", import.meta.url);
  const directory = await mkdtemp(join(tmpdir(), "lean-web-dev-integration-"));
  const workspace = join(directory, "workspace");
  const outputBase = join(directory, "bazel-output");
  await mkdir(join(workspace, "integration/DevFixture"), { recursive: true });
  for (const file of ["MODULE.bazel", "MODULE.bazel.lock", "BUILD.bazel", ".bazelversion", "lean-toolchain", "LICENSE", "README.md"]) await cp(new URL(file, sdk), join(workspace, file), { dereference: true });
  for (const folder of ["lean", "runtime", "build", "third_party"]) await cp(new URL(folder, sdk), join(workspace, folder), { recursive: true, dereference: true });
  for (const file of ["Program.lean", "Provider.lean", "provider.mjs", "main.mjs", "page.html", "style.css", "BUILD.bazel"]) await cp(new URL(file, import.meta.url), join(workspace, "integration/DevFixture", file), { dereference: true });
  assert.equal((await lstat(join(workspace, "integration/DevFixture/Program.lean"))).isSymbolicLink(), false);
  const moduleSources = JSON.parse(await readFile(new URL("development_modules.json", import.meta.url), "utf8"));
  const runfiles = process.env.RUNFILES_DIR || process.env.TEST_SRCDIR;
  assert.ok(runfiles, "source archives are declared Bazel test inputs");
  const overrides = [];
  for (const module of moduleSources.modules) {
    const destination = join(directory, "modules", module.name);
    await mkdir(destination, { recursive: true });
    const unpack = spawnManaged([join(runfiles, moduleSources.extractor), "-xf", join(runfiles, module.archive), "-C", destination]);
    await unpack.started;
    const result = await unpack.closed;
    assert.equal(result.code, 0, `extract ${module.name}: ${JSON.stringify(result)}`);
    overrides.push(`common --override_module=${module.name}=${destination}`);
  }
  await writeFile(join(workspace, ".bazelrc"), ["common --enable_bzlmod", "common --lockfile_mode=error", "build --jobs=4", ...overrides, ""].join("\n"));
  const eventsFile = join(workspace, "server-events.jsonl");
  await writeFile(join(workspace, "server.mjs"), `import { appendFileSync } from 'node:fs';
const append = kind => appendFileSync(${JSON.stringify(eventsFile)}, JSON.stringify({kind,pid:process.pid,artifact:process.env.LEAN_WEB_DEV_ARTIFACT})+'\\n');
append('start');
process.on('SIGTERM',()=>{append('stop');process.exit(0)});
console.log('SERVER_READY');setInterval(()=>{},1000);
`);
  const startup = ["--output_base=" + outputBase, "--host_jvm_args=-Xmx1024m"];
  const browsers = [];
  const versions = {};
  const durations = {};
  let server;
  try {
    const initialStart = performance.now();
    server = await createDevelopmentServer({ workspace, target: "//integration/DevFixture:dist", startupArguments: startup,
      watch: ["integration/DevFixture/Program.lean", "integration/DevFixture/style.css"], debounceMs: 30,
      application: { command: [process.execPath, "server.mjs"], readyPattern: "SERVER_READY" },
    });
    const pages = [];
    for (const engine of ["chromium", "firefox", "webkit"]) {
      const browser = await tools[engine].launch({ headless: true });
      browsers.push(browser);
      versions[engine] = browser.version();
      const page = await browser.newPage(); page.setDefaultTimeout(180000);
      pages.push(page);
      await page.goto(server.url);
    }
    const initial = await waitState(server, value => value.status === "ready" || value.status === "error");
    assert.equal(initial.status, "ready", JSON.stringify(initial.diagnostics));
    durations.initialBuildMs = performance.now() - initialStart;
    for (const page of pages) await page.locator("#label").filter({ hasText: /^Development fixture$/ }).waitFor();
    const before = await theoremTimes(workspace);
    assert.ok(before.length > 0, "checked theorem module was built");
    const html = await (await fetch(server.url)).text();
    const entry = /src="(\/assets\/[^" ]+\.mjs)"/.exec(html)[1];
    const module = await fetch(server.url + entry);
    const mapPath = module.headers.get("sourcemap");
    assert.ok(mapPath.startsWith("/__lean_web_dev/maps/"));
    const sourceMap = await (await fetch(server.url + mapPath)).json();
    assert.ok(sourceMap.sources.includes("lean:///DevFixture/Program.lean"));
    assert.equal((await fetch(server.url + entry + ".map")).status, 404);
    const programPath = join(workspace, "integration/DevFixture/Program.lean");
    const source = await readFile(programPath, "utf8");
    const sessions = await Promise.all(pages.map(page => page.evaluate(() => developmentFixture.session)));
    const rebuildStart = performance.now();
    await Promise.all([
      writeFile(programPath, source.replace('"Development fixture"', '"Updated label"')),
      writeFile(join(workspace, "integration/DevFixture/style.css"), "#label { color: rgb(80, 100, 120); }\n"),
    ]);
    await waitState(server, value => value.status === "ready" && value.revision > initial.revision || value.status === "error");
    assert.equal(server.state.status, "ready", JSON.stringify(server.state));
    durations.sourceAndAssetRebuildMs = performance.now() - rebuildStart;
    for (const [index, page] of pages.entries()) {
      await page.locator("#label").filter({ hasText: /^Updated label$/ }).waitFor();
      assert.notEqual(await page.evaluate(() => developmentFixture.session), sessions[index]);
      assert.equal(await page.locator("#label").evaluate(node => getComputedStyle(node).color), "rgb(80, 100, 120)");
      await page.locator("#increment").click();
    }
    assert.deepEqual(await theoremTimes(workspace), before, "label and asset changes leave unrelated theorem outputs cached");
    const successfulRevision = server.state.revision;
    const retainedSessions = await Promise.all(pages.map(page => page.evaluate(() => developmentFixture.session)));
    const failureStart = performance.now();
    await writeFile(programPath, source.replace('"Development fixture"', "missingDevelopmentLabel"));
    const failed = await waitState(server, value => value.status === "error");
    durations.failedBuildMs = performance.now() - failureStart;
    assert.equal(failed.revision, successfulRevision);
    assert.ok(failed.diagnostics.some(value => value.source === "lean:///DevFixture/Program.lean" && value.line === 6));
    for (const [index, page] of pages.entries()) {
      await page.locator('#lean-web-development[data-status="error"]').waitFor();
      assert.equal(await page.locator("#label").textContent(), "Updated label");
      assert.equal(await page.locator("#count").textContent(), "1");
      assert.equal(await page.evaluate(() => developmentFixture.session), retainedSessions[index]);
    }
    const recoveryStart = performance.now();
    await writeFile(programPath, source.replace('"Development fixture"', '"Recovered label"'));
    await waitState(server, value => value.status === "ready" && value.revision > successfulRevision);
    durations.recoveryBuildMs = performance.now() - recoveryStart;
    for (const [index, page] of pages.entries()) {
      await page.locator("#label").filter({ hasText: /^Recovered label$/ }).waitFor();
      assert.equal(await page.locator("#count").textContent(), "0");
      assert.notEqual(await page.evaluate(() => developmentFixture.session), retainedSessions[index]);
    }
    const url = server.url;
    await server.close();
    assert.equal(server.state.status, "stopped");
    await assert.rejects(fetch(url));
    const events = (await readFile(eventsFile, "utf8")).trim().split("\n").map(line => JSON.parse(line));
    assert.equal(events.filter(value => value.kind === "start").length, 3);
    assert.equal(events.filter(value => value.kind === "stop").length, 3);
    assert.equal(new Set(events.filter(value => value.kind === "start").map(value => value.pid)).size, 3);
    if (process.env.TEST_UNDECLARED_OUTPUTS_DIR) {
      const profile = JSON.parse(await readFile(join(workspace, "bazel-bin/integration/DevFixture/dist/manifests/build.json"), "utf8"));
      await mkdir(process.env.TEST_UNDECLARED_OUTPUTS_DIR, { recursive: true });
      await writeFile(join(process.env.TEST_UNDECLARED_OUTPUTS_DIR, "development-performance.json"), JSON.stringify({
        workload: "incremental-development-fixture", measuredAt: new Date().toISOString(),
        host: { os: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model, logicalCpus: cpus().length, memoryBytes: totalmem() },
        tools: { node: process.version, bazel: (await readFile(join(workspace, ".bazelversion"), "utf8")).trim(),
          playwright: tools.configuration.playwright, browsers: versions, compiler: profile },
        conditions: { initialActionCache: "Fresh isolated Bazel output base; Git module sources are declared test inputs; Nix store and public repository downloads may be reused",
          sourceIsolation: "SDK sources copied before startup; edits apply only to temporary fixture files",
          workload: "Three browsers open during initial build; timings include debounce, static snapshot, and application process startup",
          hostIsolation: "Other host workloads are not excluded", unchangedTheoremOutputs: true },
        durations,
      }, null, 2) + "\n");
    }
  } finally {
    try { await server?.close(); }
    finally {
      await Promise.allSettled(browsers.map(browser => browser.close()));
      const shutdown = spawnManaged(["bazel", ...startup, "shutdown"], { cwd: workspace });
      try { await shutdown.started; await shutdown.closed; } catch {}
      await writableDirectories(directory);
      await rm(directory, { recursive: true, force: true });
    }
  }
});
