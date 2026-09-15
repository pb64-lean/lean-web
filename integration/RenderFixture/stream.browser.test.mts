import type {} from "./main.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { get } from "node:http";
import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { browserTools } from "../../runtime/Test/browser.mjs";

async function startServer() {
  const child = spawn(fileURLToPath(new URL("stream_server", import.meta.url)),
    [fileURLToPath(new URL("client", import.meta.url))], { stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", data => { stderr += data; });
  const reader = createInterface({ input: child.stdout });
  const exited = new Promise<number | null>(resolve => child.once("close", resolve));
  const ready = new Promise<string>((resolve, reject) => {
    reader.once("line", line => {
      try { resolve(new URL(line).origin); } catch (error) { reject(error); }
    });
    child.once("error", reject);
    child.once("close", code => reject(new Error(`Server exited ${code}: ${stderr}`)));
  });
  const close = async () => {
    child.stdin.end("\n");
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    try { assert.equal(await exited, 0, stderr); } finally { clearTimeout(timer); reader.close(); }
  };
  const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
  try { return { url: await ready, close }; }
  catch (error) { await close(); throw error; }
  finally { clearTimeout(timer); }
}

async function eventually(condition: () => boolean | Promise<boolean>) {
  const until = Date.now() + 5000;
  while (!await condition()) {
    assert.ok(Date.now() < until, "Condition did not become true");
    await delay(10);
  }
}

async function openStream(url: string) {
  const request = get(url);
  const response = await new Promise<import("node:http").IncomingMessage>((resolve, reject) => {
    request.once("response", resolve);
    request.once("error", reject);
  });
  let source = "";
  response.setEncoding("utf8");
  response.on("data", chunk => { source += chunk; });
  response.on("error", () => {});
  const closed = new Promise<void>(resolve => response.once("close", resolve));
  return { response, closed, source: () => source, reset: () => request.socket!.resetAndDestroy() };
}

test("native document streaming preserves partial output and cancellation", async t => {
  const server = await startServer();
  t.after(server.close);
  const stream = await openStream(server.url + "/stream");
  await eventually(() => stream.source().includes("</header>"));
  assert.equal(stream.response.statusCode, 200);
  assert.equal(stream.response.complete, false);
  assert.ok(!stream.source().includes("data-web-root"));
  assert.ok(!stream.source().includes("</html>"));
  await fetch(server.url + "/release");
  await stream.closed;
  assert.equal(stream.response.complete, true);
  assert.ok(stream.source().includes('data-web-root="counter"'));
  assert.ok(stream.source().includes('data-web-envelope="counter"'));
  assert.ok(stream.source().endsWith("</body></html>\n"));
  const invalid = await fetch(server.url + "/invalid-head");
  assert.equal(invalid.status, 500);
  assert.ok(!(await invalid.text()).includes("The shell arrived"));
  const failed = await openStream(server.url + "/late-error");
  await failed.closed;
  assert.ok(failed.source().includes("</header>"));
  assert.equal(failed.response.complete, false, "Late renderer error must terminate the response");
  assert.ok(!failed.source().includes("</html>"));
});

test("connection reset cancels a deferred document loader", async t => {
  const server = await startServer();
  t.after(server.close);
  const pending = await openStream(server.url + "/cancel");
  await eventually(async () => (await (await fetch(server.url + "/metrics")).text()) === "1,0");
  pending.reset();
  await pending.closed;
  await eventually(async () => (await (await fetch(server.url + "/metrics")).text()) === "1,1");
});

test("request half-close preserves a deferred response", async t => {
  const server = await startServer();
  t.after(server.close);
  const url = new URL(server.url);
  const socket = createConnection({ host: url.hostname, port: Number(url.port), allowHalfOpen: true });
  let output = "";
  socket.setEncoding("utf8");
  socket.on("data", data => { output += data; });
  const ended = new Promise<void>((resolve, reject) => {
    socket.once("end", resolve);
    socket.once("error", reject);
  });
  socket.end("GET /cancel HTTP/1.1\r\nHost: " + url.host + "\r\nConnection: close\r\n\r\n");
  await eventually(() => output.includes("</header>"));
  assert.equal(await (await fetch(server.url + "/metrics")).text(), "1,0");
  await fetch(server.url + "/release");
  await ended;
  assert.ok(output.includes('data-web-root="counter"'));
  assert.ok(output.includes("</body></html>"));
  assert.equal(await (await fetch(server.url + "/metrics")).text(), "1,1");
});

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: shell paints before deferred data, then hydrates and responds`, async t => {
    const server = await startServer();
    t.after(server.close);
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const navigation = page.goto(server.url + "/stream");
    navigation.catch(() => {});
    await page.locator("#shell").waitFor({ state: "visible" });
    assert.equal(await page.locator("#counter").count(), 0);
    assert.equal(await page.evaluate(() => document.readyState), "loading");
    await fetch(server.url + "/release");
    assert.equal((await navigation)!.status(), 200);
    await page.locator("#activations").filter({ hasText: /^1$/ }).waitFor();
    assert.equal(await page.locator("#count").textContent(), "42");
    assert.equal(await page.evaluate(() => staticPage.handle.status), "running");
    assert.equal(await page.evaluate(() => staticPage.before === document.getElementById("increment")), true);
    await page.locator("#increment").click();
    assert.equal(await page.locator("#count").textContent(), "43");
    assert.deepEqual(await page.evaluate(() => staticPage.errors), []);
    assert.deepEqual(errors, []);
  });
}
