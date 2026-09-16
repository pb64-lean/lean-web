import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { get } from "node:http";
import { createInterface } from "node:readline";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { browserTools } from "../../runtime/Test/browser.mjs";

async function startServer() {
  const child = spawn(fileURLToPath(new URL("server", import.meta.url)),
    [fileURLToPath(new URL("dist", import.meta.url))], { stdio: ["pipe", "pipe", "pipe"] });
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


async function metrics(url: string) {
  return new Map((await (await fetch(url + "/metrics")).text()).split(",").map(row => {
    const [key, started, finished] = row.split(":");
    return [key, [Number(started), Number(finished)]] as const;
  }));
}

test("disconnect cancels active loaders and pending limit starts no loader", async t => {
  const server = await startServer();
  t.after(server.close);
  const pending = await openStream(server.url + "/cancel");
  await eventually(async () => (await metrics(server.url)).get("slow")?.join(",") === "1,0");
  pending.reset();
  await pending.closed;
  await eventually(async () => (await metrics(server.url)).get("slow")?.join(",") === "1,1");
  const limited = await openStream(server.url + "/limit");
  await limited.closed;
  assert.equal(limited.response.complete, false);
  assert.equal(limited.source().includes("data-web-root"), false);
  assert.deepEqual([...(await metrics(server.url)).values()].slice(1), Array(7).fill([0, 0]));
});

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: early islands, completion order, nested ownership, foreign SSR and contextual fragments`, async t => {
    const server = await startServer();
    t.after(server.close);
    const browser = await tools[engine].launch({headless: true});
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    const startupErrors: string[] = [];
    page.on("console", message => {if (message.type() === "error") startupErrors.push(message.text());});
    await page.addInitScript(() => {
      const state = window as unknown as {streamErrors: unknown[]; violations: string[]};
      state.streamErrors = [];
      state.violations = [];
      document.addEventListener("web:stream-error", event => state.streamErrors.push((event as CustomEvent).detail));
      document.addEventListener("securitypolicyviolation", event => state.violations.push(event.violatedDirective));
    });
    const navigation = page.goto(server.url + "/stream");
    navigation.catch(() => {});
    await page.locator("#early .activated").filter({hasText: /^true$/}).waitFor().catch(async error => {
      const state = await page.evaluate(() => ({ready: document.readyState, body: document.body?.textContent?.slice(0, 1500),
        busy: [...document.querySelectorAll("[aria-busy], [role=alert]")].map(node => node.outerHTML),
        imported: "streamDisposed" in window, attributes: document.body?.outerHTML.slice(0, 180),
        following: document.getElementById("early")?.nextSibling?.nextSibling?.nodeValue,
        scripts: [...document.querySelectorAll("script[src]")].map(node => node.outerHTML),
        resources: performance.getEntriesByType("resource").map(entry => entry.name)}));
      throw new Error(`${error}\n${JSON.stringify({state, errors, startupErrors})}`);
    });
    await page.locator("#temporary .activated").filter({hasText: /^true$/}).waitFor();
    assert.equal(await page.evaluate(() => document.readyState), "loading");
    await page.locator("#early button").evaluate((node: HTMLButtonElement) => node.click());
    await page.locator("#early .count").filter({hasText: /^1$/}).waitFor();
    assert.equal(await page.locator("#early .adopt[data-adopted=true]").textContent(), "server early");
    assert.equal(await page.locator("#early .replace[data-mounted=true]").textContent(), "client early");
    assert.equal(await page.locator("#early .adopt .server-foreign").count(), 1);
    assert.equal(await page.locator("#slow-done").count(), 0);
    await eventually(async () => (await metrics(server.url)).get("old")?.join(",") === "1,0");
    assert.equal([...await metrics(server.url)].reduce((sum, [, [started, finished]]) => sum + started - finished, 0), 4);
    await page.locator("#detached-owner").evaluate(node => node.remove());
    await fetch(server.url + "/release/fast");
    await page.locator("#late .activated").filter({hasText: /^true$/}).waitFor();
    assert.equal(await page.evaluate(() => document.readyState), "loading");
    await page.locator("#late button").evaluate((node: HTMLButtonElement) => node.click());
    await page.locator("#late .count").filter({hasText: /^1$/}).waitFor();
    assert.equal(await page.locator("#late .adopt[data-adopted=true]").textContent(), "server late");
    assert.equal(await page.locator("#late .replace[data-mounted=true]").textContent(), "client late");
    assert.equal(await page.locator("#preformatted").textContent(), "\nLine");
    assert.equal(await page.locator("#escaped").textContent(), "</template><script>globalThis.streamInjection = true</script> & 🦀");
    assert.equal(await page.evaluate(() => "streamInjection" in globalThis), false);
    await fetch(server.url + "/release/parent");
    await page.locator("#nested-pending").waitFor();
    await page.waitForFunction(() => (window as unknown as {streamDisposed: string[]}).streamDisposed.length === 2);
    assert.deepEqual(await page.evaluate(() => [...(window as unknown as {streamDisposed: string[]}).streamDisposed].sort()),
      ["adopt:temporary", "replace:temporary"]);
    await eventually(async () => (await metrics(server.url)).get("old")?.join(",") === "1,1");
    await fetch(server.url + "/release/old");
    await fetch(server.url + "/release/detached");
    await fetch(server.url + "/release/fault");
    await fetch(server.url + "/release/iofail");
    await page.locator("#fault-error").filter({hasText: "expected-loader-error"}).waitFor();
    await page.locator("#iofail-error").filter({hasText: "document-stream-loader"}).waitFor();
    await fetch(server.url + "/release/nested");
    await page.locator("#table td").filter({hasText: "Cell"}).waitFor();
    await page.locator("#svg circle").waitFor();
    assert.equal(await page.locator("#table td").evaluate(node => node.namespaceURI), "http://www.w3.org/1999/xhtml");
    assert.equal(await page.locator("#svg circle").evaluate(node => node.namespaceURI), "http://www.w3.org/2000/svg");
    assert.equal(await page.locator("#nested-done").textContent(), "42");
    assert.equal(await page.locator("#old-done, #detached-done").count(), 0);
    assert.equal(await page.evaluate(() => document.readyState), "loading");
    const {protocolErrors, ...transport} = await page.evaluate(async () => {
      const protocolErrors: string[] = [];
      const originalError = console.error;
      console.error = (...values: unknown[]) => {protocolErrors.push(values.map(String).join(" ")); originalError(...values);};
      const pause = () => new Promise<void>(resolve => setTimeout(resolve, 0));
      const owner = document.createElement("div");
      document.body.append(owner);
      const boundary = (id: string, parent: string, target = owner) => {
        target.append(document.createComment(`web:stream:${id}:${parent}:start`),
          document.createTextNode("Pending"), document.createComment(`web:stream:${id}:end`));
      };
      const chunk = (id: string, parent: string, html: string, ready = true) => {
        const template = document.createElement("template");
        template.setAttribute("data-web-stream-chunk", id);
        template.content.textContent = JSON.stringify({version: 1, id, parent, key: id, html, error: null});
        document.body.append(template);
        if (ready) document.body.append(document.createComment(`web:stream-chunk:${id}:ready`));
        return template;
      };
      boundary("4090", "0");
      const partial = chunk("4090", "0", "<b id='transport-ready'>Ready</b>", false);
      await pause();
      const beforeReady = owner.textContent;
      partial.after(document.createComment("web:stream-chunk:4090:ready"));
      await pause();
      const afterReady = owner.textContent;
      chunk("4091", "0", "<i id='transport-future'>Future</i>");
      await pause();
      boundary("4091", "0");
      await pause();
      boundary("4092", "0");
      await pause();
      chunk("4092", "1", "<b id='wrong-owner'>Wrong owner</b>");
      await pause();
      chunk("4092", "0", "<script>globalThis.streamInjection = true</script>");
      await pause();
      chunk("4092", "0", "<b id='transport-after-errors'>Valid</b>");
      await pause();
      chunk("4092", "0", "<b id='duplicate-result'>Duplicate</b>");
      await pause();
      const detached = document.createElement("div");
      owner.append(detached);
      boundary("4093", "0", detached);
      await pause();
      detached.remove();
      chunk("4093", "0", "<b id='late-detached'>Late</b>");
      await pause();
      console.error = originalError;
      return {protocolErrors, beforeReady, afterReady, future: !!document.getElementById("transport-future"),
        valid: !!document.getElementById("transport-after-errors"),
        wrong: !!document.querySelector("#wrong-owner, #duplicate-result, #late-detached"),
        injection: "streamInjection" in globalThis,
        templates: document.querySelectorAll("template[data-web-stream-chunk]").length};
    });
    assert.deepEqual(transport, {beforeReady: "Pending", afterReady: "Ready", future: true,
      valid: true, wrong: false, injection: false, templates: 0});
    assert.equal(protocolErrors.length, 3);
    assert.ok(protocolErrors.some(error => error.includes("invalid fields or ownership")));
    assert.ok(protocolErrors.some(error => error.includes("cannot execute scripts")));
    assert.ok(protocolErrors.some(error => error.includes("completed more than once")));
    await fetch(server.url + "/release/slow");
    const response = await navigation;
    assert.equal(response!.status(), 200);
    assert.ok(response!.headers()["content-security-policy"].includes("script-src 'self'"));
    await page.locator("#slow-done").waitFor();
    assert.equal(await page.locator("template[data-web-stream-chunk]").count(), 0);
    assert.equal(await page.evaluate(() => (window as unknown as {streamRestart: () => boolean}).streamRestart()), true);
    assert.deepEqual(await page.evaluate(() => (window as unknown as {violations: string[]}).violations), []);
    assert.deepEqual(await page.evaluate(() => (window as unknown as {streamErrors: {key: string; code: string}[]}).streamErrors.map(({key, code}) => ({key, code})).sort((left, right) => left.key.localeCompare(right.key))),
      [{key: "fault", code: "expected-loader-error"}, {key: "iofail", code: "document-stream-loader"}]);
    assert.deepEqual(errors, []);
    for (const [key, counts] of await metrics(server.url)) assert.deepEqual(counts, [1, 1], key);


  });
}
