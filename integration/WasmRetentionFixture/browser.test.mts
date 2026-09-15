import assert from "node:assert/strict";
import test from "node:test";
import {browserTools} from "../../runtime/Test/browser.mjs";
import {serveStatic} from "../../runtime/Test/preview.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) for (const mode of ["dist", "dist_main"]) {
  test(`${engine}/${mode}: delayed clipboard captures survive retention and end with their owner`, {timeout: 90000}, async t => {
    const server = await serveStatic(new URL(mode, import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({headless: true});
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {if (message.type() === "error") errors.push(message.text());});
    await page.addInitScript(() => {
      const error = console.error.bind(console);
      console.error = (...values) => error(...values.map(value => value instanceof Error ? `${value.name}: ${value.message}` : value));
      const state = window as unknown as {clipboard: {value: string; resolve: () => void}[]};
      state.clipboard = [];
      Object.defineProperty(navigator, "clipboard", {configurable: true, value: {writeText(value: string) {
        return new Promise<void>(resolve => {state.clipboard.push({value, resolve});});
      }}});
    });
    await page.goto(server.url);
    await page.locator("#copy").waitFor();
    await page.evaluate(async () => {
      const entry = await import(document.querySelector<HTMLScriptElement>('script[type="module"][src]')!.src);
      (window as unknown as {application: unknown}).application = entry.application;
    });
    const metrics = () => page.evaluate(async () => {
      const app = (window as unknown as {application: {client: {control(value: unknown): Promise<{captures: string; views: string}>}}}).application;
      return app.client.control({kind: "inspectCaptures"});
    });
    await page.locator("#copy").click();
    assert.equal(await page.evaluate(() => (window as unknown as {clipboard: {value: string}[]}).clipboard[0].value), "A");
    assert.equal((await metrics()).captures, "1");
    await page.locator("#rename").click();
    await page.locator("#label").filter({hasText: /^B$/}).waitFor();
    for (let index = 1; index <= 40; index++) {
      await page.locator("#tick").click();
      await page.locator("#count").filter({hasText: new RegExp(`^${index}$`)}).waitFor();
    }
    assert.equal((await metrics()).captures, "1");
    await page.evaluate(() => (window as unknown as {clipboard: {resolve: () => void}[]}).clipboard[0].resolve());
    await page.locator("#received").filter({hasText: /^A$/}).waitFor();
    assert.equal(await page.locator("#outputs").textContent(), "A");
    assert.equal((await metrics()).captures, "0");
    await page.locator("#copy").click();
    assert.equal((await metrics()).captures, "1");
    await page.locator("#toggle").click();
    await page.locator("#editor").waitFor({state: "detached"});
    assert.equal((await metrics()).captures, "0");
    await page.locator("#toggle").click();
    await page.locator("#label").filter({hasText: /^A$/}).waitFor();
    await page.evaluate(() => (window as unknown as {clipboard: {resolve: () => void}[]}).clipboard[1].resolve());
    for (let index = 41; index <= 45; index++) {
      await page.locator("#tick").click();
      await page.locator("#count").filter({hasText: new RegExp(`^${index}$`)}).waitFor();
    }
    assert.equal(await page.locator("#received").textContent(), "");
    assert.equal(await page.locator("#outputs").textContent(), "A");
    const beforeRemoval = await page.evaluate(() => (window as unknown as {timerMetrics: {started: number[]; cancelled: number; disposed: number}}).timerMetrics);
    await page.locator("#copy-remove").click();
    await page.locator("#editor").waitFor({state: "detached"});
    assert.equal((await metrics()).captures, "0");
    const afterRemoval = await page.evaluate(() => (window as unknown as {timerMetrics: {started: number[]; cancelled: number; disposed: number}}).timerMetrics);
    assert.deepEqual(afterRemoval.started, beforeRemoval.started);
    assert(afterRemoval.started.every(value => value === 600000));
    assert.equal(afterRemoval.cancelled, beforeRemoval.cancelled + 1);
    assert.equal(afterRemoval.disposed, beforeRemoval.disposed + 1);
    await page.locator("#toggle").click();
    await page.locator("#label").filter({hasText: /^A$/}).waitFor();
    await page.evaluate(() => (window as unknown as {clipboard: {resolve: () => void}[]}).clipboard[2].resolve());
    await metrics();
    assert.equal(await page.locator("#outputs").textContent(), "A");
    await page.evaluate(() => (window as unknown as {captureForeign: () => void}).captureForeign());
    assert.equal((await metrics()).captures, "1");
    for (let index = 46; index <= 85; index++) {
      await page.locator("#tick").click();
      await page.locator("#count").filter({hasText: new RegExp(`^${index}$`)}).waitFor();
    }
    assert.equal(await page.evaluate(() => (window as unknown as {emitForeign: (value: string) => boolean}).emitForeign("x")), true);
    await page.locator("#received").filter({hasText: /^foreign:A:x$/}).waitFor();
    await page.locator("#rename").click();
    await page.locator("#label").filter({hasText: /^B$/}).waitFor();
    assert.equal((await metrics()).captures, "0");
    assert.equal(await page.evaluate(() => (window as unknown as {emitForeign: (value: string) => boolean}).emitForeign("late")), false);
    const beforeBudgetOutputs = await page.locator("#outputs").textContent();
    for (let index = 0; index < 4; index++) await page.locator("#copy").click();
    assert.equal((await metrics()).captures, "4");
    const pending = await page.evaluate(() => (window as unknown as {clipboard: unknown[]}).clipboard.length);
    await page.locator("#copy").click();
    assert.equal(await page.evaluate(() => (window as unknown as {clipboard: unknown[]}).clipboard.length), pending);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /binding capture limit/);
    errors.length = 0;
    for (let index = pending - 4; index < pending; index++) {
      await page.evaluate(index => (window as unknown as {clipboard: {resolve: () => void}[]}).clipboard[index].resolve(), index);
      await page.waitForFunction(async expected => {
        const app = (window as unknown as {application: {client: {control(value: unknown): Promise<{captures: string}>}}}).application;
        return Number((await app.client.control({kind: "inspectCaptures"})).captures) === expected;
      }, pending - index - 1);
      await metrics();
    }
    await page.locator("#copy").click();
    assert.equal(await page.evaluate(() => (window as unknown as {clipboard: unknown[]}).clipboard.length), pending + 1);
    await page.evaluate(index => (window as unknown as {clipboard: {resolve: () => void}[]}).clipboard[index].resolve(), pending);
    await page.waitForFunction(expected => document.querySelector("#outputs")?.textContent === expected, beforeBudgetOutputs + "|B|B|B|B|B");
    await page.waitForFunction(async () => {
      const app = (window as unknown as {application: {client: {control(value: unknown): Promise<{captures: string; views: string}>}}}).application;
      const metrics = await app.client.control({kind: "inspectCaptures"});
      return metrics.captures === "0" && metrics.views === "1";
    });
    const final = await metrics();
    assert.equal(final.captures, "0");
    assert.equal(final.views, "1");
    assert.deepEqual(errors, []);
  });
}


for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: a rejected patch recovers the current full view once`, {timeout: 60000}, async t => {
    const server = await serveStatic(new URL("dist_main", import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({headless: true});
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => {if (message.type() === "error") errors.push(message.text());});
    await page.route("**/assets/app.*.mjs", async route => {
      const response = await route.fetch();
      const original = await response.text();
      const wrapped = original.replace(/invokeBytes:([$\w]+)=>([$\w]+)\.runtime\.invokeBytes\(\1\)/g,
        "invokeBytes:$1=>window.retentionPacket($1,$2.runtime.invokeBytes($1))");
      assert.notEqual(wrapped, original, "The main transport was not wrapped");
      await route.fulfill({response, body: wrapped});
    });
    await page.addInitScript(() => {
      const error = console.error.bind(console);
      console.error = (...values) => error(...values.map(value => value instanceof Error ? `${value.name}: ${value.message}` : value));
      const state = window as unknown as {
        retentionTransport: {mode: string; corrupted: number; resyncs: number};
        retentionPacket(request: Uint8Array, response: Uint8Array): Uint8Array;
      };
      state.retentionTransport = {mode: "base", corrupted: 0, resyncs: 0};
      const decode = (bytes: Uint8Array) => {
        const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (header.getUint32(8, true) !== 0) throw new Error("Unexpected binary retention fixture packet");
        return JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + header.getUint32(4, true))));
      };
      state.retentionPacket = (request, response) => {
        const command = decode(request);
        if (command.kind === "control" && command.payload.kind === "resync") state.retentionTransport.resyncs++;
        const value = decode(response);
        if (value.kind !== "frame" || value.view.html.kind !== "viewPatch" || state.retentionTransport.mode === "") return response;
        if (state.retentionTransport.mode === "base") value.view.html.baseGeneration = "999999";
        else value.view.html = {kind: "unknown"};
        state.retentionTransport.mode = "";
        state.retentionTransport.corrupted++;
        const metadata = new TextEncoder().encode(JSON.stringify(value));
        const result = new Uint8Array(12 + metadata.length);
        result.set(response.subarray(0, 12));
        new DataView(result.buffer).setUint32(4, metadata.length, true);
        result.set(metadata, 12);
        return result;
      };
    });
    await page.goto(server.url);
    await page.locator("#copy").waitFor();
    await page.waitForFunction(() => (window as unknown as {timerMetrics: {started: number[]}}).timerMetrics.started.length === 1);
    const transport = () => page.evaluate(() => (window as unknown as {retentionTransport: {corrupted: number; resyncs: number}}).retentionTransport);
    assert.deepEqual(await transport(), {mode: "", corrupted: 1, resyncs: 1});
    await page.locator("#tick").click();
    await page.locator("#count").filter({hasText: /^1$/}).waitFor();
    assert.equal((await transport()).resyncs, 1);
    assert.deepEqual(await page.evaluate(() => (window as unknown as {timerMetrics: {started: number[]}}).timerMetrics.started), [600000]);
    assert.deepEqual(errors, []);
    await page.evaluate(() => {(window as unknown as {retentionTransport: {mode: string}}).retentionTransport.mode = "semantic";});
    await page.locator("#tick").click();
    await page.waitForFunction(() => (window as unknown as {retentionTransport: {corrupted: number}}).retentionTransport.corrupted === 2);
    assert.equal((await transport()).resyncs, 1);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /Unknown Wasm view kind/);
    assert.equal(await page.locator("#count").textContent(), "1");
    await page.locator("#tick").click();
    await page.locator("#count").filter({hasText: /^3$/}).waitFor();
    assert.equal((await transport()).resyncs, 2);
    assert.deepEqual(await page.evaluate(() => (window as unknown as {timerMetrics: {started: number[]}}).timerMetrics.started), [600000]);
    assert.equal(errors.length, 1);
  });
}
