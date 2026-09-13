import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { cpus, platform, release, totalmem } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import test from "node:test";
import { browserTools } from "../../runtime/Test/browser.mjs";

import type {} from "./main.mjs";
import type { Profile, AssetManifest } from "./measurements.mjs";

const profile = JSON.parse(await readFile(new URL("./profile.json", import.meta.url), "utf8")) as Profile;
const publicRoot = fileURLToPath(new URL("./dist/public/", import.meta.url));
const manifest = JSON.parse(await readFile(new URL("./dist/manifests/assets.json", import.meta.url), "utf8")) as AssetManifest;
const tools = await browserTools();

const summarize = (samples: number[]) => {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  const quantile = (value: number) => sorted[Math.max(0, Math.ceil(sorted.length * value) - 1)];
  return { count: samples.length, minimum: sorted[0], median: quantile(0.5), p95: quantile(0.95),
    maximum: sorted.at(-1), mean, standardDeviation: Math.sqrt(samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / samples.length), samples };
};

function trend(samples: { cycle: number; bytes: number }[]) {
  const n = samples.length;
  const mx = samples.reduce((sum, value) => sum + value.cycle, 0) / n;
  const my = samples.reduce((sum, value) => sum + value.bytes, 0) / n;
  const xx = samples.reduce((sum, value) => sum + (value.cycle - mx) ** 2, 0);
  const slope = samples.reduce((sum, value) => sum + (value.cycle - mx) * (value.bytes - my), 0) / xx;
  const residual = samples.reduce((sum, value) => sum + (value.bytes - my - slope * (value.cycle - mx)) ** 2, 0);
  const error = Math.sqrt(residual / (n - 2) / xx);
  return { bytesPerCycle: slope, standardError: error, lower95: slope - 2.447 * error, upper95: slope + 2.447 * error };
}

async function serve() {
  const server = createServer(async (request, response) => {
    try {
      const path = new URL(request.url!, "http://localhost").pathname;
      const file = resolve(publicRoot, "." + (path === "/" ? "/index.html" : path));
      if (!file.startsWith(resolve(publicRoot) + sep)) { response.writeHead(404).end(); return; }
      const bytes = gzipSync(await readFile(file));
      response.writeHead(200, { "Content-Type": file.endsWith(".mjs") ? "text/javascript" : "text/html",
        "Content-Encoding": "gzip", "Content-Length": bytes.length, "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'" });
      response.end(bytes);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`, close: () => new Promise<void>(done => {
    server.close(() => done()); server.closeAllConnections();
  }) };
}

test("browser release workloads and resource lifetime", { timeout: 900000 }, async () => {
  assert.equal(cpus()[0].model, profile.cpuModel, "the release profile requires its designated host CPU");
  let executableGzipBytes = 0;
  for (const asset of manifest.assets) {
    if (asset.path.endsWith(".mjs")) executableGzipBytes += gzipSync(await readFile(join(publicRoot, asset.path))).length;
  }
  const result = {
    measuredAt: new Date().toISOString(), profile,
    environment: { cpu: cpus()[0].model, logicalCpus: cpus().length, os: platform(), kernel: release(),
      physicalMemoryBytes: totalmem(), node: process.version, playwright: tools.configuration.playwright,
      softwareGraphics: Boolean(tools.configuration.mesa), compression: "gzip", browser: "", headless: true },
    method: {
      startup: "HTML responseEnd to completed synchronous mount, cold browser contexts with cache disabled",
      interactions: "Trusted keyboard/click Event Timing duration through next paint, plus 4 ms for its 8 ms rounding; events below the 16 ms observation threshold use a conservative 20 ms upper bound",
      frameCheck: "Input capture to the second animation frame, including the completed view change",
      memory: "CDP sampled JS heap and DOM counts; static lifetime helper yields after every disposal and drains queued cleanup, forced collection every 100 cycles, CPU simulation disabled for lifetime counts",
      interpretation: "Simulated desktop configuration; not a physical low-end-device measurement",
      integration: ["Declare Lean entry and browser exports", "Mount generated component and required interpreters", "Build static_site", "Publish public/ with SPA rewrite behavior"],
    },
    executableGzipBytes,
    startup: {} as { [mode: string]: { milliseconds: ReturnType<typeof summarize>; compressedTransferBytes: ReturnType<typeof summarize> } },
    workloads: {} as { [mode: string]: { eventToPaintMilliseconds: ReturnType<typeof summarize>; inputToSecondFrameMilliseconds: ReturnType<typeof summarize>; sampledPeakHeapBytes: number; heapSamples: number[]; [name: string]: unknown } },
    lifetime: {} as { retainedHeapTrend?: ReturnType<typeof trend>; [name: string]: unknown }, failures: [] as string[],
  };
  const output = join(process.env.TEST_UNDECLARED_OUTPUTS_DIR ?? dirname(fileURLToPath(import.meta.url)), "measurements.json");
  const save = async () => { await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(result, null, 2) + "\n"); };
  const server = await serve();
  const browser = await tools.chromium.launch({ headless: true });
  result.environment.browser = browser.version();
  let active: Awaited<ReturnType<typeof pageFor>> | null = null;
  const pageFor = async (mode: string, network = true) => {
    const context = await browser.newContext({ viewport: profile.viewport });
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setCPUThrottlingRate", { rate: profile.cpuSlowdown });
    await session.send("Network.enable");
    await session.send("Network.setCacheDisabled", { cacheDisabled: true });
    if (network) await session.send("Network.emulateNetworkConditions", { offline: false,
      latency: profile.roundTripMilliseconds, downloadThroughput: profile.networkBitsPerSecond / 8,
      uploadThroughput: profile.networkBitsPerSecond / 8, connectionType: "cellular4g" });
    await page.goto(server.url + "?mode=" + mode);
    assert.deepEqual(await page.evaluate(() => ({ status: globalThis.benchmark?.app.status,
      errors: globalThis.benchmark?.errors })), { status: "running", errors: [] });
    assert.equal(await page.evaluate(() => PerformanceObserver.supportedEntryTypes.includes("event")), true);
    return { context, page, session };
  };
  try {
    for (const mode of ["counter", "list", "search", "widget"] as const) {
      const startups = [];
      const transferred = [];
      for (let repetition = 0; repetition < profile.startupRepetitions; repetition++) {
        active = await pageFor(mode);
        const timing = await active.page.evaluate(() => ({
          milliseconds: benchmark.readyAt - (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).responseEnd,
          bytes: performance.getEntriesByType("resource").filter(entry => entry.name.endsWith(".mjs")).reduce((sum, entry) => sum + (entry as PerformanceResourceTiming).encodedBodySize, 0),
        }));
        startups.push(timing.milliseconds); transferred.push(timing.bytes);
        await active.context.close(); active = null;
      }
      result.startup[mode] = { milliseconds: summarize(startups), compressedTransferBytes: summarize(transferred) };
      active = await pageFor(mode, false);
      const { page, session } = active;
      const selector = { counter: "#increment", list: "#row-0", search: "#search", widget: "#foreign-input" }[mode];
      await page.locator(selector).focus();
      await page.evaluate(() => {
        benchmark.rowNodes = [...document.querySelectorAll("#rows input")];
        benchmark.mutations = { text: 0, attributes: 0, additions: 0, removals: 0 };
        benchmark.observer = new MutationObserver(changes => {
          for (const change of changes) {
            if (change.type === "characterData") benchmark.mutations.text++;
            if (change.type === "attributes") benchmark.mutations.attributes++;
            benchmark.mutations.additions += change.addedNodes.length;
            benchmark.mutations.removals += change.removedNodes.length;
          }
        });
        benchmark.observer.observe(document.getElementById("app")!, { subtree: true, childList: true, attributes: true, characterData: true });
        document.addEventListener("input", () => { benchmark.inputAt = performance.now(); }, true);
        document.addEventListener("click", () => { benchmark.inputAt = performance.now(); }, true);
      });
      const eventDurations = [], frameDurations = [], heapSamples = [];
      for (let index = 0; index < profile.warmupInteractions + profile.interactionRepetitions; index++) {
        const before = await page.evaluate(() => benchmark.events.length);
        if (mode === "counter") await page.locator(selector).click();
        else await page.locator(selector).press("a");
        const timing = await page.evaluate(async ({ before, mode, count }) => {
          await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
          const frame = performance.now() - benchmark.inputAt;
          await new Promise(done => setTimeout(done, 0));
          const currentRows = document.querySelectorAll("#rows input");
          const modelMatches = mode === "list" ? (document.getElementById("row-0") as HTMLInputElement).value === benchmark.api.rowValue(benchmark.app.state, 0n)
            : mode === "counter" ? document.getElementById("count")!.textContent === String(count)
            : mode === "widget" ? document.getElementById("widget-value")!.textContent === (document.getElementById("foreign-input") as HTMLInputElement).value : true;
          return { frame, event: Math.max(20, ...benchmark.events.slice(before).map(event => event.duration + 4)),
            errors: benchmark.errors, modelMatches, nodesPreserved: benchmark.rowNodes.every((node, index) => currentRows[index] === node) };
        }, { before, mode, count: index + 1 });
        assert.deepEqual(timing.errors, []);
        assert.equal(timing.modelMatches, true);
        assert.equal(timing.nodesPreserved, true);
        if (index >= profile.warmupInteractions) { eventDurations.push(timing.event); frameDurations.push(timing.frame); }
        if (index % 10 === 0) heapSamples.push((await session.send("Runtime.getHeapUsage")).usedSize);
      }
      if (mode === "search") {
        const expected = "Found " + await page.locator("#search").inputValue();
        const deadline = Date.now() + 60000;
        while (await page.locator("#result").textContent() !== expected && Date.now() < deadline)
          await new Promise(done => setTimeout(done, 20));
        assert.equal(await page.locator("#result").textContent(), expected);
      }
      const counts = await page.evaluate(() => ({ mutations: benchmark.mutations, work: benchmark.app.renderer.inspectWork(), resources: benchmark.resources() }));
      result.workloads[mode] = { eventToPaintMilliseconds: summarize(eventDurations), inputToSecondFrameMilliseconds: summarize(frameDurations),
        sampledPeakHeapBytes: Math.max(...heapSamples), heapSamples, ...counts };
      console.log(mode, JSON.stringify({ startupMedian: result.startup[mode].milliseconds.median, paintP95: summarize(eventDurations).p95, heap: Math.max(...heapSamples) }));
      await save();
      await active.context.close(); active = null;
    }
    active = await pageFor("counter", false);
    await active.session.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    const heap = [], dom = [];
    for (let cycle = 100; cycle <= profile.lifetimeWarmupCycles + profile.lifetimeCycles; cycle += 100) {
      const failure: Awaited<ReturnType<typeof benchmark.lifetime>> = await active.page.evaluate(() => benchmark.lifetime(100));
      assert.equal(failure, null, JSON.stringify(failure));
      await active.session.send("HeapProfiler.collectGarbage");
      heap.push({ cycle, phase: cycle <= profile.lifetimeWarmupCycles ? "warmup" : "measured",
        bytes: (await active.session.send("Runtime.getHeapUsage")).usedSize });
      dom.push({ cycle, ...await active.session.send("Memory.getDOMCounters") });
      console.log("lifetime", cycle, heap.at(-1)!.bytes);
    }
    const retained = heap.filter(sample => sample.cycle > profile.lifetimeWarmupCycles);
    result.lifetime = { cycles: profile.lifetimeCycles, warmupCycles: profile.lifetimeWarmupCycles,
      ownedResourcesAfterEveryDispose: 0, collectedHeap: heap, dom,
      retainedHeapTrend: trend(retained) };
    if (executableGzipBytes > 100 * 1024) result.failures.push("counter executable exceeds100KiB gzip");
    if (result.startup.counter.milliseconds.median > 1000) result.failures.push("counter startup median exceeds1000ms");
    for (const mode of ["list", "search", "widget"]) if (result.workloads[mode].eventToPaintMilliseconds.p95 > 100) result.failures.push(mode + " editing p95 exceeds100ms");
    if (result.lifetime.retainedHeapTrend!.lower95 > 0) result.failures.push("collected heap has a positive continuing trend");
    await save();
    assert.deepEqual(result.failures, []);
  } finally {
    await save(); await active?.context.close(); await browser.close(); await server.close();
  }
});
