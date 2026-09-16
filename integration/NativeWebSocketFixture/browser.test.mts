import assert from "node:assert/strict";
import test from "node:test";
import {browserTools} from "../../runtime/Test/browser.mjs";
import {start} from "./server-test-support.mjs";

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: native Lean HTTP and WebSocket share one authenticated origin`, {timeout: 30000}, async t => {
    const server = await start();
    t.after(server.stop);
    const browser = await tools[engine].launch({headless: true});
    t.after(() => browser.close());
    const context = await browser.newContext();
    const url = `http://127.0.0.1:${server.port}`;
    await context.addCookies([{name: "session", value: "fixture", url}]);
    const page = await context.newPage();
    await page.goto(url);
    const result = await page.evaluate(async () => {
      const socket = new WebSocket(location.origin.replace("http:", "ws:") + "/private");
      socket.binaryType = "arraybuffer";
      const messages: (string | number[])[] = [];
      return new Promise<{messages: (string | number[])[]; code: number; clean: boolean}>((resolve, reject) => {
        socket.onerror = () => reject(new Error("WebSocket connection failed"));
        socket.onopen = () => {
          socket.send("Lean 🦊");
          socket.send(new Uint8Array([0, 255, 128, 42]));
        };
        socket.onmessage = event => {
          messages.push(typeof event.data === "string" ? event.data : Array.from(new Uint8Array(event.data)));
          if (messages.length === 2) socket.close(1000, "complete");
        };
        socket.onclose = event => resolve({messages, code: event.code, clean: event.wasClean});
      });
    });
    assert.deepEqual(result, {messages: ["Lean 🦊", [0, 255, 128, 42]], code: 1000, clean: true});
  });
}
