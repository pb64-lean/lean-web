import type { client } from "./client.mjs";
declare global { var remoteCall: ReturnType<typeof client>; var remoteAbort: AbortController; }
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { remoteServer } from "./server.mjs";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

const tools = await browserTools();
const native = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: typed HTTP, strict decoding, cancellation and mutation retries`, async () => {
    const files = await serveFiles(new URL("../../", import.meta.url), { csp: "default-src 'self'; script-src 'self'; connect-src 'self' http://127.0.0.1:*; object-src 'none'" });
    const server = await remoteServer();
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      const failures: string[] = [];
      page.on("pageerror", error => failures.push(error.message));
      await page.goto(files.url + "/integration/RemoteFixture/");
      assert.deepEqual(await page.evaluate(async () => (await import("./program.mjs")).corpusResults()), native);
      const cases = await page.evaluate(async () => (await (import("/runtime/http.test.mjs" as string) as Promise<typeof import("../../runtime/http.test.mjs")>)).runHttpTests());
      assert.equal(cases.length, 5);
      const results = await page.evaluate(async base => {
        const { client } = await import("./client.mjs");
        globalThis.remoteCall = client(base);
        const results: {[mode: string]: string[]} = {};
        for (const mode of ["echo", "get", "auth", "application", "application-version", "status", "version", "request-version", "media", "large", "compressed",
          "malformed", "duplicate", "unicode", "refined", "timeout", "redirect", "no-retry", "read-retry"]) results[mode] = await remoteCall(mode);
        results.retry = await remoteCall("retry", 7n, "browser-order");
        return results;
      }, server.url);
      for (const mode of ["echo", "get", "auth", "read-retry"]) assert.deepEqual(results[mode], ["ok", "9007199254740993"], mode);
      for (const [mode, expected] of [["application", "application:422:denied"], ["application-version", "version:application"],
        ["status", "status:500"], ["version", "version:response"], ["request-version", "version:request"], ["media", "media-type:200"], ["large", "response-limit"],
        ["compressed", "response-limit"], ["timeout", "timeout"], ["redirect", "transport"], ["no-retry", "transport"]]) {
        assert.deepEqual(results[mode], ["error", expected], mode);
      }
      for (const mode of ["malformed", "duplicate", "unicode", "refined"]) assert.match(results[mode][1], /^decode:response:/, mode);
      assert.deepEqual(results.retry, ["ok", "7"]);
      assert.equal(server.calls.filter(value => value.mode === "retry").length, 2);
      assert.equal(server.writes.get("browser-order"), 7n);
      const pending = page.evaluate(async () => {
        globalThis.remoteAbort = new AbortController();
        return remoteCall("cancel", 19n, "", { signal: remoteAbort.signal });
      });
      for (let wait = 0; !server.writes.has("cancel") && wait < 100; wait++) await new Promise(resolve => setTimeout(resolve, 5));
      assert.equal(server.writes.get("cancel"), 19n);
      await page.evaluate(() => remoteAbort.abort());
      assert.deepEqual(await pending, ["error", "cancelled"]);
      assert.equal(server.writes.get("cancel"), 19n);
      const expectedRedirectFailure = engine === "webkit" ? /\/api\/redirect due to access control checks\.$/ : /$a/;
      assert.deepEqual(failures.filter(message => !expectedRedirectFailure.test(message)), []);
      console.log(`${engine} ${browser.version()}: ${cases.join(", ")}`);
    } finally { await browser.close(); await files.close(); await server.close(); }
  });
}
