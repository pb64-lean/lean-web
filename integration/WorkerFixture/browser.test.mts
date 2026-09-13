import type { Page } from "playwright-core";
import type {} from "./main.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

async function waitFor(page: Page, predicate: () => boolean) {
  const deadline = Date.now() + 10000;
  while (!await page.evaluate(predicate)) {
    assert.ok(Date.now() < deadline, "browser condition timed out");
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

test("generated worker computation, cancellation, overload, restart, transfer, and CSP in three engines", { timeout: 120000 }, async () => {
  const expected = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  const assets = JSON.parse(await readFile(new URL("./dist/manifests/assets.json", import.meta.url), "utf8")) as {workers: {[name: string]: string}; assets: {path: string; immutable: boolean}[]};
  assert.match(assets.workers.compute, /^\/assets\/worker\.compute\.[A-Z0-9]+\.mjs$/);
  assert.ok(assets.assets.some(asset => "/" + asset.path === assets.workers.compute && asset.immutable));
  const server = await serveFiles(new URL("./dist/public/", import.meta.url), {
    csp: "default-src 'self'; script-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'",
  });
  const blocked = await serveFiles(new URL("./dist/public/", import.meta.url), {
    csp: "default-src 'self'; script-src 'self'; worker-src 'none'; object-src 'none'; base-uri 'none'",
  });
  const tools = await browserTools();
  try {
    for (const name of ["chromium", "firefox", "webkit"] as const) {
      const browser = await tools[name].launch({ headless: true });
      try {
        const page = await browser.newPage();
        await page.goto(server.url);
        await waitFor(page, () => Boolean(globalThis.workerFixture));
        assert.deepEqual(await page.evaluate(() => Object.keys(workerFixture.urls).sort()), ["__proto__", "compute", "constructor"]);
        await page.getByRole("button", { name: "Compute" }).click();
        await waitFor(page, () => document.querySelector("output")!.textContent === "42:clicked");
        const values = await page.evaluate(async () => {
          const app = workerFixture.create();
          const wait = async (size: number) => {
            const deadline = Date.now() + 10000;
            while (app.results.length < size) {
              if (Date.now() >= deadline) throw new Error(JSON.stringify({ results: app.results, errors: app.errors, counts: app.inspect() }));
              await new Promise(resolve => setTimeout(resolve, 5));
            }
          };
          for (const [index, [number, text]] of ([[0n, ""], [9007199254740993123456789n, "A🦀é"], [3n, "reject"]] as const).entries()) {
            app.submit("calculate", number, text, index === 1); await wait(index + 1);
          }
          const results = app.results; const errors = app.errors;
          app.dispose(); return { results, errors, counts: app.inspect() };
        });
        assert.deepEqual(values.results, expected, name);
        assert.deepEqual(values.errors, []);
        assert.equal(values.counts.workers, 0);
        const lifecycle = await page.evaluate(async () => {
          const app = workerFixture.create();
          const deadline = Date.now() + 15000;
          const pause = () => {
            if (Date.now() >= deadline) throw new Error(JSON.stringify({ results: app.results, errors: app.errors, counts: app.inspect() }));
            return new Promise(resolve => setTimeout(resolve, 5));
          };
          app.submit("slow", 1000000000n, "obsolete", false, 10000, "slow");
          while (!app.inspect().executing) await pause();
          const oldSession = app.inspect().sessions[0];
          let ticks = 0; const ticking = setInterval(() => ticks++, 5);
          app.submit("calculate", 1n, "queued", false, 10000, "next");
          app.submit("calculate", 2n, "overflow", false, 10000, "overflow");
          await new Promise(resolve => setTimeout(resolve, 50));
          app.cancel("slow");
          while (app.results.length < 3) await pause();
          clearInterval(ticking);
          const nextSession = app.inspect().sessions[0];
          app.submit("crash", 0n, "", false, 10000, "crash");
          while (app.results.length < 4) await pause();
          app.submit("calculate", 7n, "restarted", false, 10000, "after-crash");
          while (app.results.length < 5) await pause();
          const results = app.results;
          app.submit("slow", 1000000000n, "dispose", false, 10000, "dispose");
          while (!app.inspect().executing) await pause();
          app.dispose();
          return { results, errors: app.errors, ticks, oldSession, nextSession, counts: app.inspect() };
        });
        assert.deepEqual(lifecycle.results, ["transport:overflow", "cancelled:slow", "2:queued", "transport:crashed", "8:restarted"], name);
        assert.deepEqual(lifecycle.errors, []);
        assert.ok(lifecycle.ticks > 0, "worker computation must leave main thread responsive");
        assert.notEqual(lifecycle.oldSession, lifecycle.nextSession);
        assert.equal(lifecycle.counts.workers, 0);
        assert.equal(lifecycle.counts.started, lifecycle.counts.terminated);
        const transport = await page.evaluate(async () => {
          const worker = new Worker(workerFixture.url, { type: "module" });
          const pending: {status: string; body: Uint8Array}[] = [];
          worker.addEventListener("message", event => pending.push(event.data));
          const wait = async (length: number) => {
            const deadline = Date.now() + 10000;
            while (pending.length < length) {
              if (Date.now() >= deadline) throw new Error("Worker transfer response timed out");
              await new Promise(resolve => setTimeout(resolve, 5));
            }
          };
          worker.postMessage({ version: 1, kind: "hello", session: "transfer-session" }); await wait(1);
          const id = { session: "transfer-session", ownerSession: "root", ownerGeneration: 1n, operation: "op", revision: 1n, request: 1n };
          const input = new TextEncoder().encode(JSON.stringify({ schema: "input", version: "1", value: [{ $nat: "41" }, "transferred"] }));
          const owned = workerFixture.copyOwnedBuffer(input);
          workerFixture.sendOwnedBuffer(worker, { version: 1, kind: "request", id, name: "calculate", transfer: "move" }, owned, true);
          await wait(2);
          let rejected = false; try { owned.copy(); } catch { rejected = true; }
          let cloneRejected = false; try { workerFixture.sendOwnedBuffer(worker, { bad() {} }, workerFixture.copyOwnedBuffer(input), true); } catch { cloneRejected = true; }
          worker.postMessage({ version: 1, kind: "request", id: { ...id, session: "old-session", request: 2n }, name: "calculate", transfer: "copy", body: input });
          worker.postMessage({ version: 1, kind: "request", id, name: "calculate", transfer: "copy", body: input });
          await new Promise(resolve => setTimeout(resolve, 50));
          const result = { rejected, cloneRejected, inputBytes: input.length, messages: pending.length,
            kind: pending[1].status, body: new TextDecoder().decode(pending[1].body) };
          worker.terminate(); return result;
        });
        assert.equal(transport.rejected, true);
        assert.equal(transport.cloneRejected, true);
        assert.ok(transport.inputBytes > 0);
        assert.equal(transport.messages, 2, "old-session and repeated requests must be rejected inside the worker");
        assert.equal(transport.kind, "success");
        assert.match(transport.body, /transferred/);
        await page.goto(blocked.url);
        await waitFor(page, () => Boolean(globalThis.workerFixture));
        await page.getByRole("button", { name: "Compute" }).click();
        await waitFor(page, () => document.querySelector("output")!.textContent === "transport:startup");
        await page.close();
      } finally { await browser.close(); }
    }
  } finally { await server.close(); await blocked.close(); }
});
