import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createSecureServer } from "node:http2";
import type { ServerHttp2Session } from "node:http2";
import type { AddressInfo } from "node:net";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { serveStatic } from "../../runtime/Test/preview.mjs";

const tools = await browserTools();

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  for (const directory of ["dist", "dist_main"] as const) {
    test(`${engine}: Lean HTTP transactions in ${directory}`, { timeout: 120000 }, async t => {
      const staticServer = await serveStatic(new URL(directory, import.meta.url));
      t.after(() => staticServer.close());
      let authenticated = false;
      let uploaded = "";
      let posted = false;
      let forbiddenRequests = 0;
      const server = createSecureServer({
        key: await readFile(new URL("server.key", import.meta.url)),
        cert: await readFile(new URL("server.crt", import.meta.url)),
        allowHTTP1: true,
      });
      const sessions = new Set<ServerHttp2Session>();
      server.on("session", session => { sessions.add(session); session.on("close", () => sessions.delete(session)); });
      server.on("request", async (request, response) => {
        try {
          const path = request.url ?? "/";
          if (path === "/api/chunks") {
            response.writeHead(200, { "content-type": "text/plain" });
            response.write("abc");
            setTimeout(() => response.end("defghij"), 20);
          } else if (path === "/api/upload" || path === "/api/post") {
            const expectedOrigin = `https://${request.headers[":authority"] ?? request.headers.host}`;
            if (request.headers.origin !== expectedOrigin) {
              response.writeHead(403);
              response.end("invalid request origin");
              return;
            }
            const chunks: Buffer[] = [];
            for await (const chunk of request) chunks.push(Buffer.from(chunk));
            const body = Buffer.concat(chunks).toString();
            if (path === "/api/upload") uploaded = body;
            else posted = true;
            response.writeHead(200, { "content-type": "text/plain" });
            response.end(body);
          } else if (path === "/api/custom") {
            response.writeHead(200, { "content-type": "text/plain" });
            response.end(request.method);
          } else if (path === "/api/forbidden") {
            forbiddenRequests += 1;
            response.writeHead(500);
            response.end("forbidden header reached transport");
          } else if (path === "/api/auth") {
            authenticated = request.headers.authorization === "Bearer read";
            response.writeHead(authenticated ? 200 : 401);
            response.end(authenticated ? "authenticated" : "denied");
          } else if (path === "/api/limit") {
            response.writeHead(200);
            response.end("too large");
          } else if (path === "/api/redirect") {
            response.writeHead(302, { location: "/api/auth" });
            response.end();
          } else {
            const upstream = await fetch(staticServer.url + path);
            response.writeHead(upstream.status, Object.fromEntries([...upstream.headers].filter(([name]) =>
              !["connection", "transfer-encoding", "keep-alive"].includes(name))));
            response.end(Buffer.from(await upstream.arrayBuffer()));
          }
        } catch (error) { response.destroy(error instanceof Error ? error : new Error(String(error))); }
      });
      await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
      t.after(() => {
        for (const session of sessions) session.destroy();
        return new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      });
      const browser = await tools[engine].launch({ headless: true });
      t.after(() => browser.close());
      const page = await browser.newPage({ ignoreHTTPSErrors: true });
      page.setDefaultTimeout(15000);
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      const url = `https://127.0.0.1:${(server.address() as AddressInfo).port}`;
      await page.goto(url);
      await page.locator("#result").filter({ hasText: /^ready$/ }).waitFor();
      const run = async (mode: string, expected: RegExp) => {
        await page.locator(`#${mode}`).click();
        await page.locator("#result").filter({ hasText: expected }).waitFor();
      };
      await run("stream", /^stream:200:abcdefghij:closed$/);
      await run("open", /^opened$/);
      await run("sibling", /^sibling denied$/);
      await run("owner", /^owner:abcdefghij:closed$/);
      await run("post", /^response:200:posted$/);
      assert.equal(posted, true);
      await run("custom", /^response:200:MiXeD$/);
      await run("forbidden", /^policy:fetch request contains an invalid header$/);
      assert.equal(forbiddenRequests, 0);
      await run("auth", /^response:200:authenticated$/);
      assert.equal(authenticated, true);
      await run("auth-timeout", /^timeout$/);
      await run("limit", /^limit$/);
      await run("redirect", /^filtered:0$/);
      const nativeUpload = await page.evaluate(async () => {
        let streams = false;
        const request = new Request(new URL("/api/upload", location.href), {
          method: "POST",
          body: new ReadableStream<Uint8Array>({start(controller) {
            controller.enqueue(new TextEncoder().encode("abcdef"));
            controller.close();
          }}),
          get duplex() { streams = true; return "half"; },
        } as RequestInit & {duplex: "half"});
        if (!streams) return {kind: "unavailable" as const};
        try {
          const response = await fetch(request);
          return {kind: "response" as const, status: response.status, body: await response.text()};
        } catch (error) {
          if (!(error instanceof TypeError)) throw error;
          return {kind: "network" as const};
        }
      });
      if (nativeUpload.kind === "response") {
        assert.deepEqual(nativeUpload, {kind: "response", status: 200, body: "abcdef"});
        assert.equal(uploaded, "abcdef");
      } else assert.equal(uploaded, "");
      uploaded = "";
      await run("upload", nativeUpload.kind === "response" ? /^upload:200:abcdef$/
        : nativeUpload.kind === "unavailable" ? /^policy:streaming fetch request bodies are unavailable/
        : /^network:fetch failed for /);
      if (nativeUpload.kind === "network") {
        assert.equal(await page.locator("#result").textContent(), `network:fetch failed for ${url}/api/upload`);
      }
      assert.equal(uploaded, nativeUpload.kind === "response" ? "abcdef" : "");
      await run("stream", /^stream:200:abcdefghij:closed$/);
      assert.deepEqual(errors, []);
      await page.close();
      await browser.close();
    });
  }
}
