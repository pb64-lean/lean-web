import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import assert from "node:assert/strict";
import test from "node:test";
import type { ConsoleMessage, Page } from "playwright-core";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();

async function value(page: Page, selector: string): Promise<number> {
  return Number(await page.locator(selector).textContent());
}

async function consoleDiagnostic(message: ConsoleMessage): Promise<string> {
  const values = await Promise.all(message.args().map(argument => argument.evaluate(value =>
    value instanceof Error ? `${value.name}: ${value.message}` : String(value))));
  return values.length > 0 ? values.join(" ") : message.text();
}

const configurations = [
  { engine: "chromium", directory: "dist", execution: "worker" },
  { engine: "firefox", directory: "dist", execution: "worker" },
  { engine: "webkit", directory: "dist", execution: "worker" },
  { engine: "chromium", directory: "dist_main", execution: "main" },
] as const;

for (const { engine, directory, execution } of configurations) {
  test(`${engine}: generic Wasm effects and subscriptions on ${execution}`, { timeout: 90000 }, async t => {
    const staticServer = await serveStatic(new URL(directory, import.meta.url));
    t.after(() => staticServer.close());
    const http = createServer(async (request, response) => {
      try {
        const upstream = await fetch(staticServer.url + (request.url ?? "/"), {
          method: request.method,
          headers: { accept: request.headers.accept ?? "*/*" },
        });
        response.writeHead(upstream.status, Object.fromEntries([...upstream.headers].filter(([name]) =>
          !["connection", "transfer-encoding", "keep-alive", "content-length", "content-encoding"].includes(name))));
        response.end(Buffer.from(await upstream.arrayBuffer()));
      } catch (error) { response.destroy(error instanceof Error ? error : new Error(String(error))); }
    });
    const sockets = new WebSocketServer({server: http, path: "/fixture-websocket"});
    let connections = 0;
    const messages: Array<{bytes: Buffer; binary: boolean}> = [];
    sockets.on("connection", socket => {
      connections++;
      socket.on("message", (data, binary) => {
        const bytes = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
        messages.push({bytes, binary});
        socket.send(bytes, {binary});
      });
    });
    await new Promise<void>(resolve => http.listen(0, "127.0.0.1", resolve));
    const server = {url: `http://127.0.0.1:${(http.address() as AddressInfo).port}`};
    t.after(async () => {
      for (const socket of sockets.clients) socket.terminate();
      await new Promise<void>(resolve => sockets.close(() => resolve()));
      http.closeAllConnections();
      await new Promise<void>((resolve, reject) => http.close(error => error ? reject(error) : resolve()));
    });
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    if (execution === "worker") await page.addInitScript(() => {
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(message, transfer: Transferable[] | StructuredSerializeOptions = []) {
        if (message?.method === "invoke" && message.body instanceof Uint8Array) {
          const packet = new DataView(message.body.buffer, message.body.byteOffset, message.body.byteLength);
          const offset = 12 + 4 * packet.getUint32(8, true);
          const command = JSON.parse(new TextDecoder().decode(message.body.subarray(offset, offset + packet.getUint32(4, true))));
          if (command.kind === "dispatch" && command.payload?.kind === "keyboard") {
            const root = document.documentElement;
            root.dataset.keyboardDispatches = String(Number(root.dataset.keyboardDispatches ?? "0") + 1);
          }
        }
        Reflect.apply(post, this, [message, transfer]);
      };
    });
    page.setDefaultTimeout(10000);
    const pageErrors: string[] = [];
    const consoleErrors: Promise<string>[] = [];
    const requestFailures: string[] = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    page.on("console", message => { if (message.type() === "error") consoleErrors.push(consoleDiagnostic(message)); });
    page.on("requestfailed", request => requestFailures.push(`${request.url()}: ${request.failure()?.errorText ?? "failed"}`));

    await page.goto(server.url + "/");
    await page.locator("#clock-ready").filter({ hasText: /^true$/ }).waitFor();
    await page.locator("#host-title").filter({ hasText: /^Generic Wasm effects$/ }).waitFor();
    await page.locator("#setup-failures").filter({hasText: /^1$/}).waitFor();
    await page.locator("#resize-width").filter({hasText: /^120$/}).waitFor();
    await page.locator("#intersection-visible").filter({hasText: /^true$/}).waitFor();
    await page.locator("#push-messages").filter({hasText: /^1$/}).waitFor();
    await page.locator("#socket-text").filter({hasText: /^Lean socket$/}).waitFor();
    await page.locator("#socket-bytes").filter({hasText: /^3$/}).waitFor();
    await page.locator("#socket-closed").filter({hasText: /^true$/}).waitFor();
    assert.equal(connections, 1);
    assert.deepEqual(messages.map(value => [value.binary, [...value.bytes]]), [
      [false, [...Buffer.from("Lean socket")]], [true, [0, 127, 255]],
    ]);
    await page.setViewportSize({width: 1100, height: 700});
    await page.locator("#media-matches").filter({hasText: /^true$/}).waitFor();
    await page.locator("#widen").click();
    await page.locator("#resize-width").filter({hasText: /^240$/}).waitFor();
    await page.evaluate(() => document.dispatchEvent(new Event("fixture-push")));
    await page.locator("#push-messages").filter({hasText: /^2$/}).waitFor();
    await page.locator("#toggle-conditional").click();
    await page.locator("#setup-failures").filter({hasText: /^2$/}).waitFor();
    await page.locator("#conditional-effect").filter({hasText: /^true$/}).waitFor();
    await page.locator("#toggle-conditional").click();
    await page.locator("#conditional-target").evaluate(node => node.dispatchEvent(new Event("fixture")));
    await page.locator("#conditional-events").filter({hasText: /^1$/}).waitFor();
    assert.equal(connections, 1, "unrelated frames must not reconnect a socket");
    assert.equal(await page.locator("#error").textContent(), "");
    await page.evaluate(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true, bubbles: true })));
    assert.equal(await page.locator("#fixture").getAttribute("data-runtime"), execution);
    assert.equal(await page.evaluate(() => localStorage.getItem("lean-web.configuration-boundary")), "ready");

    await page.locator("#draft").fill("draft 🦀é");
    await page.locator("#draft-value").filter({ hasText: /^draft 🦀é$/ }).waitFor();
    await page.locator("#draft").evaluate((node: HTMLInputElement) => {
      node.focus();
      node.setSelectionRange(2, 8, "backward");
      node.dispatchEvent(new Event("select", { bubbles: true }));
    });
    await page.locator("#draft-selection").filter({ hasText: /^2:8:backward$/ }).waitFor();

    await page.locator("#observed").evaluate(node =>
      node.dispatchEvent(new Event("fixture", { bubbles: true })));
    await page.locator("#element-events").filter({ hasText: /^1$/ }).waitFor();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.locator("#document-events").filter({ hasText: /^1$/ }).waitFor();
    const beforeResize = await value(page, "#window-events");
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.locator("#window-events").filter({ hasText: new RegExp(`^${beforeResize + 1}$`) }).waitFor();

    await page.locator("#observed").evaluate(node => {
      node.dispatchEvent(new Event("fixture-once"));
      node.dispatchEvent(new Event("fixture-once"));
    });
    await page.locator("#once-events").filter({ hasText: /^1$/ }).waitFor();
    await page.locator("#rapid-increment").evaluate((node: HTMLButtonElement) => {
      node.click();
      node.click();
    });
    await page.locator("#rapid-count").filter({ hasText: /^2$/ }).waitFor();
    await page.locator("#observed").evaluate(node => {
      node.dispatchEvent(new Event("fixture-once"));
      node.dispatchEvent(new Event("fixture"));
    });
    await page.locator("#element-events").filter({ hasText: /^2$/ }).waitFor();
    assert.equal(await value(page, "#once-events"), 1);
    await page.locator("#restart-once").evaluate((node: HTMLButtonElement) => node.click());
    await page.locator("#once-restarts").filter({ hasText: /^1$/ }).waitFor();
    await page.locator("#observed").evaluate(node => node.dispatchEvent(new Event("fixture-once")));
    await page.locator("#once-events").filter({ hasText: /^2$/ }).waitFor();
    if (execution === "worker") assert.equal(await page.evaluate(() =>
      Number(document.documentElement.dataset.keyboardDispatches ?? "0")), 0);
    await page.locator("#person-alice").evaluate((node: HTMLButtonElement) => {
      node.click();
      node.click();
    });
    await page.locator("#chosen-people").filter({ hasText: /^Alice,Alice$/ }).waitFor();
    assert.equal(await page.locator("#people button").first().textContent(), "Bob");
    await page.locator("#confirm-person").evaluate((node: HTMLButtonElement) => {
      node.click();
      node.click();
    });
    await page.locator("#confirmed-people").filter({ hasText: /^Alice,Alice$/ }).waitFor();
    await page.locator("#confirmation-label").filter({ hasText: /^Confirm Bob$/ }).waitFor();
    await page.locator("#confirm-person").evaluate((node: HTMLButtonElement) => {
      node.click();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "F8", bubbles: true, cancelable: true }));
    });
    await page.locator("#confirmed-people").filter({ hasText: /^Alice,Alice,Bob,Bob$/ }).waitFor();
    await page.locator("#confirmation-label").filter({ hasText: /^Confirm Alice$/ }).waitFor();
    if (execution === "worker") assert.equal(await page.evaluate(() =>
      Number(document.documentElement.dataset.keyboardDispatches ?? "0")), 1);

    await page.locator("#replace-timer").evaluate((node: HTMLButtonElement) => node.click());
    await page.locator("#cancellations").filter({ hasText: /^1$/ }).waitFor();
    assert.deepEqual(await page.locator("#draft").evaluate((node: HTMLInputElement) => ({
      value: node.value,
      focused: document.activeElement === node,
      selection: [node.selectionStart, node.selectionEnd, node.selectionDirection],
    })), { value: "draft 🦀é", focused: true, selection: [2, 8, "backward"] });
    await page.locator("#cancel-timer").click();
    await page.locator("#cancellations").filter({ hasText: /^2$/ }).waitFor();

    await page.locator("#start-race").click();
    await page.locator("#replace-race").click();
    await page.locator("#cancellations").filter({ hasText: /^3$/ }).waitFor();
    await page.locator("#race-observed").filter({ hasText: /^true$/ }).waitFor();
    await page.locator("#cancellations").filter({ hasText: /^4$/ }).waitFor();
    assert.equal(await value(page, "#stale-completions"), 0);

    await page.locator("#remove-subscriptions").click();
    await page.locator("#subscriptions-active").filter({ hasText: /^false$/ }).waitFor();
    await page.waitForFunction(() => document.body.dataset.pushDisposed === "true");
    await page.evaluate(() => document.dispatchEvent(new Event("fixture-push")));
    assert.equal(await value(page, "#push-messages"), 2);
    const removedCounts = await Promise.all([
      value(page, "#element-events"), value(page, "#document-events"), value(page, "#window-events"),
    ]);
    await page.locator("#observed").evaluate(node =>
      node.dispatchEvent(new Event("fixture", { bubbles: true })));
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.evaluate(() => window.dispatchEvent(new Event("resize")));
    await page.locator("#rapid-increment").click();
    await page.locator("#rapid-count").filter({ hasText: /^3$/ }).waitFor();
    assert.deepEqual(await Promise.all([
      value(page, "#element-events"), value(page, "#document-events"), value(page, "#window-events"),
    ]), removedCounts);

    await page.locator("#supported-route").click();
    await page.locator("#path").filter({ hasText: /^\/next$/ }).waitFor();
    assert.equal(new URL(page.url()).pathname, "/next");
    const blockedRoute = page.waitForEvent("console", message => message.type() === "error");
    await page.locator("#unsupported-route").click();
    assert.match(await consoleDiagnostic(await blockedRoute), /Unsupported application route \/blocked/);
    const externalRoute = page.waitForEvent("console", message => message.type() === "error");
    await page.locator("#external-route").click();
    assert.match(await consoleDiagnostic(await externalRoute), /same-origin HTTP URL/);
    assert.equal(new URL(page.url()).pathname, "/next");
    const observedConsoleErrors = await Promise.all(consoleErrors);
    assert.equal(observedConsoleErrors.length, 2);
    assert.match(observedConsoleErrors[0], /Unsupported application route \/blocked/);
    assert.match(observedConsoleErrors[1], /same-origin HTTP URL/);

    await page.locator("#replace-timer").click();
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: false })));
    await page.locator("#fixture").waitFor({ state: "detached" });
    assert.equal(await page.locator("#wasm-effects-root").textContent(), "");
    await page.waitForFunction(() => document.body.dataset.hostDisposed === "true");
    assert.deepEqual(pageErrors, []);
    assert.deepEqual(requestFailures, []);
    assert.deepEqual(await Promise.all(consoleErrors), observedConsoleErrors,
      "Worker shutdown must not report resource cleanup failures");

    const unsupported = await browser.newPage();
    const startupErrors: Promise<string>[] = [];
    const startupPageErrors: string[] = [];
    unsupported.on("console", message => {
      if (message.type() === "error") startupErrors.push(consoleDiagnostic(message));
    });
    unsupported.on("pageerror", error => startupPageErrors.push(error.message));
    const startupFailure = unsupported.waitForEvent("pageerror");
    await unsupported.goto(server.url + "/blocked");
    await unsupported.getByRole("alert").waitFor();
    await startupFailure;
    assert.match(await unsupported.getByRole("alert").textContent() ?? "", /Unsupported application route \/blocked/);
    assert.equal(await unsupported.locator("#fixture").count(), 0);
    assert.deepEqual(startupPageErrors, ["application: Unsupported application route /blocked"]);
    const failures = await Promise.all(startupErrors);
    assert.deepEqual(failures, []);
    await unsupported.close();

    const unicode = await browser.newPage();
    await unicode.goto(server.url + "/caf%C3%A9");
    await unicode.locator("#clock-ready").filter({ hasText: /^true$/ }).waitFor();
    assert.equal(await unicode.locator("#path").textContent(), "/caf%C3%A9");
    await unicode.close();

    const typed = await browser.newPage();
    await typed.goto(server.url + "/projects/%34%32?tab=build%20log");
    await typed.locator("#path").filter({ hasText: /^\/projects\/42\?tab=build\+log$/ }).waitFor();
    await typed.locator("#replace-timer").click();
    await typed.locator("#cancellations").filter({ hasText: /^1$/ }).waitFor();
    await typed.close();

    const invalidQuery = await browser.newPage();
    await invalidQuery.goto(server.url + "/projects/42?tab=one&tab=two");
    await invalidQuery.getByRole("alert").waitFor();
    assert.match(await invalidQuery.getByRole("alert").textContent() ?? "", /Unsupported application route/);
    assert.equal(await invalidQuery.locator("#fixture").count(), 0);
    await invalidQuery.close();
  });
}
