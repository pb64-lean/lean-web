import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { cpus, platform, release, totalmem } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { publicRoot, released, serve, summarize } from "./ssr-support.mjs";

import type {} from "./ssr-main.mjs";
import type { Profile, AssetManifest } from "./measurements.mjs";

const profile = JSON.parse(await readFile(new URL("./profile.json", import.meta.url), "utf8")) as Profile;
const manifest = JSON.parse(await readFile(new URL("./ssr_dist/manifests/assets.json", import.meta.url), "utf8")) as AssetManifest;
const tools = await browserTools();

test("SSR islands startup, interaction paint latency, and scoped disposal", { timeout: 300000 }, async () => {
  assert.equal(cpus()[0].model, profile.cpuModel, "The SSR workload uses the designated release-profile CPU");
  let executableGzipBytes = 0;
  for (const asset of manifest.assets) {
    if (asset.path.endsWith(".mjs")) executableGzipBytes += gzipSync(await readFile(join(publicRoot, asset.path))).length;
  }
  const html = await readFile(join(publicRoot, "index.html"));
  const result = {
    measuredAt: new Date().toISOString(), profile,
    environment: { cpu: cpus()[0].model, logicalCpus: cpus().length, os: platform(), kernel: release(),
      physicalMemoryBytes: totalmem(), node: process.version, playwright: tools.configuration.playwright,
      softwareGraphics: Boolean(tools.configuration.mesa), compression: "gzip", browser: "", headless: true },
    method: {
      startup: "HTML responseEnd to all three independent island activation promises completing, cold browser contexts with cache disabled",
      hydration: "Shared compiled-module readiness to all island activation promises completing; each island decodes its envelope and commits adoption",
      perIsland: "Activation request to completion, including shared lazy-module loading and other startup work on the same thread",
      interactions: "Trusted text editing Event Timing through next paint, plus 4 ms for its 8 ms rounding; events below the 16 ms threshold use a conservative 20 ms upper bound",
      frameCheck: "Input capture to the second animation frame, including the completed model/view change",
      memory: "CDP JS heap samples through startup and editing; forced collection before and after scoped island disposal",
      lifecycle: "One disposal of each independently hydrated root; the aggregate benchmark supplies the 1000-cycle retained-growth test",
      lifecycleCpuSlowdown: 1,
      aggregateSuite: "//integration/BenchmarkFixture:benchmark_test",
      interpretation: "Simulated desktop configuration; not a physical low-end-device measurement",
      integration: ["Render shared Lean HTML and typed envelopes natively", "Bundle island bootstrap and lazy compiled module",
        "Serve the public output with gzip", "Decode and hydrate each root through createIslands"],
    },
    islandCount: 3, executableGzipBytes, htmlBytes: html.length, htmlGzipBytes: gzipSync(html).length,
    startup: {} as { milliseconds?: ReturnType<typeof summarize>; hydrationMilliseconds?: ReturnType<typeof summarize>; [name: string]: unknown },
    editing: {} as { eventToPaintMilliseconds?: ReturnType<typeof summarize>; [name: string]: unknown },
    lifetime: {} as { [name: string]: unknown }, failures: [] as string[],
  };
  const output = join(process.env.TEST_UNDECLARED_OUTPUTS_DIR ?? dirname(fileURLToPath(import.meta.url)), "ssr-measurements.json");
  const save = async () => { await mkdir(dirname(output), { recursive: true }); await writeFile(output, JSON.stringify(result, null, 2) + "\n"); };
  const server = await serve(), browser = await tools.chromium.launch({ headless: true });
  result.environment.browser = browser.version();
  let active: Awaited<ReturnType<typeof pageFor>> | null = null;
  const pageFor = async (network: boolean) => {
    const context = await browser.newContext({ viewport: profile.viewport });
    const page = await context.newPage();
    page.setDefaultTimeout(60000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setCPUThrottlingRate", { rate: profile.cpuSlowdown });
    await session.send("Network.enable");
    await session.send("Network.setCacheDisabled", { cacheDisabled: true });
    if (network) await session.send("Network.emulateNetworkConditions", { offline: false,
      latency: profile.roundTripMilliseconds, downloadThroughput: profile.networkBitsPerSecond / 8,
      uploadThroughput: profile.networkBitsPerSecond / 8, connectionType: "cellular4g" });
    await page.goto(server.url);
    await page.locator('body[data-ready="true"]').waitFor();
    assert.deepEqual(await page.evaluate(() => ({ statuses: ssrBenchmark.roots.map(root => root.status),
      initial: ssrBenchmark.initialSummaries, activations: [...ssrBenchmark.activations].sort(),
      preserved: ssrBenchmark.preserved(), errors: ssrBenchmark.errors })),
    { statuses: ["running", "running", "running"], initial: ["0:0:0", "0:0:0", "0:0:0"],
      activations: ["island-a", "island-b", "island-c"], preserved: true, errors: [] });
    assert.deepEqual(errors, []);
    return { context, page, session, errors };
  };
  try {
    const startup: number[] = [], hydration: number[] = [], perIsland: { [name: string]: number[] } = {}, javascriptTransfers: number[] = [], htmlTransfers: number[] = [], startupHeap: number[] = [], startupMutations: unknown[] = [];
    for (let repetition = 0; repetition < profile.startupRepetitions; repetition++) {
      active = await pageFor(true);
      const timing = await active.page.evaluate(() => {
        const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming;
        return { startup: ssrBenchmark.readyAt - navigation.responseEnd,
          hydration: ssrBenchmark.readyAt - ssrBenchmark.moduleReadyAt,
          perIsland: ssrBenchmark.hydration, mutations: ssrBenchmark.mutations,
          javascriptBytes: performance.getEntriesByType("resource").filter(entry => entry.name.endsWith(".mjs"))
            .reduce((sum, entry) => sum + (entry as PerformanceResourceTiming).encodedBodySize, 0), htmlBytes: navigation.encodedBodySize };
      });
      startup.push(timing.startup); hydration.push(timing.hydration); startupMutations.push(timing.mutations);
      javascriptTransfers.push(timing.javascriptBytes); htmlTransfers.push(timing.htmlBytes);
      for (const sample of timing.perIsland) (perIsland[sample.id] ??= []).push(sample.milliseconds);
      startupHeap.push((await active.session.send("Runtime.getHeapUsage")).usedSize);
      assert.equal(timing.javascriptBytes, executableGzipBytes, "The cold sample counts every required executable asset");
      assert.equal(timing.htmlBytes, result.htmlGzipBytes);
      await active.context.close(); active = null;
    }
    result.startup = { milliseconds: summarize(startup), hydrationMilliseconds: summarize(hydration),
      perIslandMilliseconds: Object.fromEntries(Object.entries(perIsland).map(([id, samples]) => [id, summarize(samples)])),
      javascriptCompressedTransferBytes: summarize(javascriptTransfers), htmlCompressedTransferBytes: summarize(htmlTransfers),
      sampledPeakHeapBytes: Math.max(...startupHeap), heapSamples: startupHeap, mutations: startupMutations };
    await save();
    active = await pageFor(false);
    const { page, session } = active;
    assert.equal(await page.evaluate(() => PerformanceObserver.supportedEntryTypes.includes("event")), true);
    await page.evaluate(() => ssrBenchmark.resetMutations());
    const eventDurations: number[] = [], frameDurations: number[] = [], heap: number[] = [], perRoot: { [name: number]: number[] } = {};
    for (let index = 0; index < profile.warmupInteractions + profile.interactionRepetitions; index++) {
      const root = index % 3;
      const before = await page.evaluate(() => ssrBenchmark.events.length);
      await page.locator(`#island-${["a", "b", "c"][root]} textarea`).press("a");
      const timing = await page.evaluate(async ({ before, root }) => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const frame = performance.now() - ssrBenchmark.inputAt;
        await new Promise(done => setTimeout(done, 0));
        const field = document.querySelector(`#${ssrBenchmark.ids[root]} textarea`) as HTMLTextAreaElement;
        return { frame, event: Math.max(20, ...ssrBenchmark.events.slice(before).map(event => event.duration + 4)),
          errors: ssrBenchmark.errors, preserved: ssrBenchmark.preserved(),
          value: field.value, model: ssrBenchmark.api.draftText(ssrBenchmark.roots[root].application!.state) };
      }, { before, root });
      assert.equal(timing.preserved, true); assert.deepEqual(timing.errors, []); assert.equal(timing.value, timing.model);
      if (index >= profile.warmupInteractions) {
        eventDurations.push(timing.event); frameDurations.push(timing.frame);
        (perRoot[root] ??= []).push(timing.event);
      }
      if (index % 10 === 0) heap.push((await session.send("Runtime.getHeapUsage")).usedSize);
    }
    result.editing = { eventToPaintMilliseconds: summarize(eventDurations), inputToSecondFrameMilliseconds: summarize(frameDurations),
      perRootEventToPaintMilliseconds: Object.fromEntries(Object.entries(perRoot).map(([id, samples]) => [id, summarize(samples)])),
      sampledPeakHeapBytes: Math.max(...heap), heapSamples: heap,
      mutations: await page.evaluate(() => ssrBenchmark.mutations), resources: await page.evaluate(() => ssrBenchmark.resources()) };
    if (result.editing.eventToPaintMilliseconds!.p95 > 100) result.failures.push("SSR local editing p95 exceeds100ms");
    await session.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await session.send("HeapProfiler.collectGarbage");
    const beforeDispose = { heapBytes: (await session.send("Runtime.getHeapUsage")).usedSize, dom: await session.send("Memory.getDOMCounters") };
    await page.evaluate(() => ssrBenchmark.dispose(0));
    await page.locator("#island-b [data-click]").click();
    assert.equal(await page.locator("#island-b [data-summary]").textContent(), "1:1:1");
    const partial = await page.evaluate(() => ssrBenchmark.resources());
    assert.deepEqual(partial.roots.map(root => root.status), ["disposed", "running", "running"]);
    assert.equal(partial.roots[0].scopes, 0); assert.equal(partial.roots[0].scopeResources, 0);
    assert.ok(Object.values(partial.roots[0].renderer).every(value => value === 0));
    await page.evaluate(() => ssrBenchmark.disposeAll());
    const after = await page.evaluate(() => ssrBenchmark.resources());
    assert.equal(released(after), true, JSON.stringify(after));
    await page.evaluate(() => new Promise(done => setTimeout(done, 0)));
    await session.send("HeapProfiler.collectGarbage");
    result.lifetime = { cycles: 1, rootsDisposed: 3, beforeDispose, partialDispose: partial, resourcesAfterDispose: after,
      collectedHeapAfterDisposeBytes: (await session.send("Runtime.getHeapUsage")).usedSize,
      domAfterDispose: await session.send("Memory.getDOMCounters"), continuingGrowthCheckedBy: result.method.aggregateSuite };
    assert.deepEqual(active.errors, []);
    await save();
    console.log("SSR islands", JSON.stringify({ executableGzipBytes, htmlGzipBytes: result.htmlGzipBytes,
      startupMedian: result.startup.milliseconds!.median, hydrationMedian: result.startup.hydrationMilliseconds!.median,
      editingPaintP95: result.editing.eventToPaintMilliseconds!.p95, resourcesAfterDispose: 0 }));
    assert.deepEqual(result.failures, []);
  } finally { await save(); await active?.context.close(); await browser.close(); await server.close(); }
});
