import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { chmod, cp, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { browserTools } from "../../runtime/Test/browser.mjs";

import type {} from "./main.mjs";

interface FullStackOptions {
  name: string;
  command: string;
  argsPrefix?: string[];
  clientSource: URL;
  environment?: NodeJS.ProcessEnv;
  onStarted?: (process: { pid: number | undefined }) => Promise<void>;
}
interface ServerLine {
  port?: number;
  opened?: number;
  closed?: number;
  waiting?: number;
}
interface Exit { code: number | null; signal: NodeJS.Signals | null }

const tools = await browserTools();
const pause = (milliseconds: number) => new Promise(resolve => setTimeout(resolve, milliseconds));

async function writable(directory: string): Promise<void> {
  await chmod(directory, (await stat(directory)).mode | 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) if (entry.isDirectory()) await writable(join(directory, entry.name));
}

async function start({ command, argsPrefix = [], clientSource, environment, onStarted }: FullStackOptions) {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-full-stack-"));
  const client = join(directory, "client");
  await cp(clientSource, client, { recursive: true, dereference: true });
  await writable(client);
  const privateFile = join(directory, "private-token.txt");
  await writeFile(privateFile, "fixture-private-token");
  const child = spawn(command, [...argsPrefix, client, privateFile], { stdio: ["pipe", "pipe", "pipe"], env: environment });
  let error = "";
  child.stderr.on("data", chunk => error += chunk);
  const lines: ServerLine[] = [];
  const reader = createInterface({ input: child.stdout });
  let readyResolve!: (value: ServerLine) => void;
  let readyReject!: (reason: unknown) => void;
  const ready = new Promise<ServerLine>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  reader.on("line", line => {
    try { lines.push(JSON.parse(line)); if (lines.length === 1) readyResolve(lines[0]); }
    catch (error) { readyReject(error); }
  });
  child.on("error", readyReject);
  const exited = new Promise<Exit>(resolve => child.once("exit", (code, signal) => {
    if (!lines.length) readyReject(new Error(`Server startup failed ${code ?? signal}: ${error}`));
    resolve({ code, signal });
  }));
  let stopped: Promise<Exit> | undefined;
  const close = () => stopped ??= (async () => {
    if (child.exitCode === null && child.signalCode === null) child.stdin.end("\n");
    const timer = setTimeout(() => child.kill("SIGKILL"), 7000);
    try { return await exited; }
    finally { clearTimeout(timer); reader.close(); await rm(directory, { recursive: true, force: true }); }
  })();
  const timer = setTimeout(() => readyReject(new Error("Server startup timed out")), 10000);
  try {
    const info = await ready;
    await onStarted?.({ pid: child.pid });
    return { url: `http://127.0.0.1:${info.port}`, lines, error: () => error, close, client };
  } catch (error) { await close(); throw error; }
  finally { clearTimeout(timer); }
}

export function fullStackTests(options: FullStackOptions) {
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: ${options.name} SSR, same-origin typed API and hydration`, { timeout: 30000 }, async () => {
    const server = await start(options);
    const browser = await tools[engine].launch({ headless: true });
    try {
      const htmlResponse = await fetch(server.url + "/counter/7/");
      assert.equal(htmlResponse.status, 200);
      assert.equal(htmlResponse.headers.get("cache-control"), "no-store");
      const html = await htmlResponse.text();
      assert.ok(html.includes('id="activations"><!--web:text-->0</output>'));
      assert.ok(html.includes('data-web-envelope="counter"'));
      assert.ok(!html.includes("fixture-private-token"));
      const manifest = JSON.parse(await readFile(join(server.client, "manifests/assets.json"), "utf8"));
      assert.ok(!(await readFile(join(server.client, "public", manifest.entry), "utf8")).includes("fixture-private-token"));
      for (const path of ["/private-token.txt", "/manifests/assets.json", "/manifests/build.json", "/../private-token.txt", "/api/missing", "/assets/missing.mjs"]) {
        const response = await fetch(server.url + path);
        assert.equal(response.status, 404, path);
        assert.ok(!(await response.text()).includes("fixture-private-token"));
      }
      const page = await browser.newPage();
      page.setDefaultTimeout(5000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url + "/counter/7/");
      await page.locator('body[data-ready="true"]').waitFor();
      assert.equal(await page.locator("#activations").textContent(), "0");
      assert.equal(await page.locator("#next").getAttribute("href"), "/counter/8/");
      assert.equal(await page.evaluate(() => fullStack.api.pageHref(9n)), "/counter/9/");
      await page.locator("#draft").fill("23");
      await page.evaluate(async () => { await fullStack.activate(); });
      await page.locator("#activations").filter({ hasText: /^1$/ }).waitFor();
      assert.equal(await page.locator("#adoptions").textContent(), "1");
      assert.equal(await page.locator("#draft").inputValue(), "23");
      assert.equal(await page.evaluate(() => fullStack.initialInput === document.getElementById("draft")), true);
      await page.locator("#request").click();
      await page.locator("#result").filter({ hasText: /^status:401$/ }).waitFor();
      await page.evaluate(() => fullStack.setToken("fixture-private-token"));
      await page.locator("#request").click();
      await page.locator("#result").filter({ hasText: /^ok:24$/ }).waitFor();
      await page.locator("#draft").fill("1001");
      await page.locator("#request").click();
      await page.locator("#result").filter({ hasText: /^invalid-draft$/ }).waitFor();
      const wire = await page.evaluate(async () => {
        const results = [];
        const body = (count: number) => JSON.stringify({ schema: "full-stack.input", version: "1", value: String(count) });
        for (const [text, key] of [[body(40), "manual"], [body(40), "manual"], [body(41), "manual"],
          [body(1001), "invalid"], [body(999), "rejected"], [body(1).replace('"version":"1"', '"version":"2"'), "version"],
          [body(1).replace('"value":', '"extra":true,"value":'), "unknown"],
          [body(1).replace('"value":', '"value":"2","value":'), "duplicate"]]) {
          const response = await fetch("/api/increment", { method: "POST", headers: {
            "Content-Type": "application/json", Authorization: "Bearer fixture-private-token", "Idempotency-Key": key }, body: text });
          results.push({ status: response.status, value: await response.json() });
        }
        return results;
      });
      assert.deepEqual(wire.map(value => value.status), [200, 200, 422, 400, 422, 409, 400, 400]);
      assert.deepEqual(wire[0].value, { schema: "full-stack.output", version: "1", value: "41" });
      assert.deepEqual(wire[0].value, wire[1].value);
      assert.deepEqual(wire[5].value, { schema: "web.remote.failure", version: "1", value: "request-version" });
      const metrics = await (await fetch(server.url + "/__fixture/metrics")).json();
      assert.equal(metrics.writes, 2, "retry keys prevent duplicate application writes");
      assert.deepEqual(await page.evaluate(() => fullStack.errors), []);
      assert.deepEqual(errors, []);
      await page.locator("#draft").fill("777");
      await page.locator("#request").click();
      let waiting = false;
      for (let step = 0; step < 200; step++) {
        if ((await (await fetch(server.url + "/__fixture/metrics")).json()).waiting === 1) { waiting = true; break; }
        await pause(10);
      }
      assert.equal(waiting, true);
      assert.deepEqual(await server.close(), { code: 0, signal: null },
        JSON.stringify({lines: server.lines, stderr: server.error()}));
      const final = server.lines.at(-1)!;
      assert.equal(final.opened, final.closed, "shutdown releases every request scope, including the waiting typed request");
      assert.equal(final.waiting, 1);
      assert.equal(server.error(), "");
    } finally { await browser.close(); await server.close(); }
  });
}
}
