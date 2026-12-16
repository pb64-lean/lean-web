import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { mkdtemp, writeFile, mkdir, symlink, rename, rm, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { start, type ServerInfo } from "./server-test-support.mjs";

interface RequestOptions { method?: string; headers?: http.OutgoingHttpHeaders; body?: string; agent?: http.Agent | false; }
interface Response { status: number | undefined; headers: http.IncomingHttpHeaders; socketPort: number | undefined; body: string; }

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function request(port: number, path: string, { method = "GET", headers = {}, body = "", agent = false }: RequestOptions = {}) {
  return new Promise<Response>((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method, agent,
      headers: { ...(body ? { "content-length": Buffer.byteLength(body) } : {}), ...headers } }, response => {
      const chunks: Buffer[] = [];
      const socketPort = response.socket.localPort;
      response.on("data", chunk => chunks.push(chunk));
      response.on("error", reject);
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, socketPort, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", error => { error.message = `${method} ${path}: ${error.message}`; reject(error); });
    req.setTimeout(4000, () => req.destroy(new Error("HTTP response timeout")));
    req.end(body);
  });
}

function chunkedRequest(port: number, path: string, chunks: Buffer[], headers: http.OutgoingHttpHeaders = {}) {
  return new Promise<Response>((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method: "POST", headers, agent: false }, response => {
      const received: Buffer[] = [];
      const socketPort = response.socket.localPort;
      response.on("data", chunk => received.push(chunk));
      response.on("error", reject);
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers,
        socketPort, body: Buffer.concat(received).toString("utf8") }));
    });
    req.on("error", reject);
    const send = (index: number) => {
      if (index === chunks.length) { req.end(); return; }
      req.write(chunks[index]);
      setTimeout(() => send(index + 1), 5);
    };
    send(0);
  });
}

function streamingEcho(port: number) {
  return new Promise<string>((resolve, reject) => {
    let completedUpload = false;
    const chunks: Buffer[] = [];
    const req = http.request({ host: "127.0.0.1", port, path: "/echo-stream", method: "POST", agent: false }, response => {
      response.on("error", reject);
      response.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
        if (!completedUpload && Buffer.concat(chunks).toString() === "first") {
          completedUpload = true;
          req.end("second");
        }
      });
      response.on("end", () => {
        try { assert.equal(response.statusCode, 200); assert.ok(completedUpload); resolve(Buffer.concat(chunks).toString()); }
        catch (error) { reject(error); }
      });
    });
    req.on("error", reject);
    req.setTimeout(2000, () => req.destroy(new Error("response must start before the upload finishes")));
    req.write("first");
  });
}

function stalledChunkedRequest(port: number, path: string) {
  return new Promise<Response>((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path, method: "POST", agent: false }, response => {
      const received: Buffer[] = [];
      const socketPort = response.socket.localPort;
      response.on("data", chunk => received.push(chunk));
      response.on("error", reject);
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers,
        socketPort, body: Buffer.concat(received).toString("utf8") }));
    });
    req.on("error", reject);
    req.setTimeout(4000, () => req.destroy(new Error("stalled request timeout")));
    req.flushHeaders();
  });
}

async function eventually(action: () => boolean | Promise<boolean>, message: string) {
  const until = Date.now() + 4000;
  while (Date.now() < until) {
    if (await action()) return;
    await pause(10);
  }
  assert.fail(message);
}

function waitingRequest(port: number, path: string, onResponse: (response: http.IncomingMessage) => void = () => {}) {
  const req = http.get({ host: "127.0.0.1", port, path, agent: false }, onResponse);
  req.on("error", () => {});
  return req;
}

test("native HTTP scopes, typed endpoints, streaming, public assets, disconnects, and shutdown", { timeout: 25000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-native-"));
  const publicDirectory = join(directory, "public");
  await mkdir(publicDirectory);
  await writeFile(join(publicDirectory, "public.txt"), "public asset 🦀");
  const mtime = new Date("2016-12-31T23:59:59.500Z");
  await utimes(join(publicDirectory, "public.txt"), mtime, mtime);
  await writeFile(join(publicDirectory, "large.bin"), Buffer.concat([
    Buffer.alloc(1024 * 1024 - 4, 120), Buffer.from("TAIL"),
  ]));
  const midnight = new Date("2017-01-01T00:00:00Z");
  await utimes(join(publicDirectory, "large.bin"), midnight, midnight);
  await writeFile(join(directory, "private.txt"), "server secret");
  const server = await start(publicDirectory);
  const { port, apiPort, payload, versionPayload, errorPayload, getTarget } = server.info;
  const metrics = async () => JSON.parse((await request(port, "/metrics")).body) as ServerInfo;
  const count = (values: string[], path: string) => values.filter(value => value === path).length;
  try {
    const asset = await request(port, "/public.txt");
    assert.equal(asset.status, 200);
    assert.equal(asset.body, "public asset 🦀");
    assert.equal(asset.headers["x-content-type-options"], "nosniff");
    assert.ok(asset.headers["content-security-policy"]!.includes("default-src"));
    assert.equal(asset.headers["accept-ranges"], "bytes");
    const etag = asset.headers.etag!;
    assert.match(etag, /^W\/"[^"]+"$/);
    const partialAsset = await request(port, "/public.txt", { headers: { range: "bytes=0-5" } });
    assert.equal(partialAsset.status, 206);
    assert.equal(partialAsset.body, "public");
    assert.equal(partialAsset.headers["content-range"], `bytes 0-5/${Buffer.byteLength(asset.body)}`);
    const suffixAsset = await request(port, "/public.txt", { headers: { range: "bytes=-4" } });
    assert.equal(suffixAsset.status, 206);
    assert.equal(suffixAsset.body, "🦀");
    const unsatisfiable = await request(port, "/public.txt", { headers: { range: "bytes=999-" } });
    assert.equal(unsatisfiable.status, 416);
    assert.equal(unsatisfiable.headers["content-range"], `bytes */${Buffer.byteLength(asset.body)}`);
    const conditional = await request(port, "/public.txt", { headers: { "if-none-match": etag } });
    assert.equal(conditional.status, 304);
    assert.equal(conditional.body, "");
    const stale = "Sun, 06 Nov 1994 08:49:37 GMT";
    for (const headers of [
      { "if-match": '"other"' },
      { "if-match": etag },
      { "if-unmodified-since": stale },
      { "if-unmodified-since": "Tue, 30 Jun 2015 23:59:60 GMT" },
      { "if-unmodified-since": "Sunday, 06-Nov-94 08:49:37 GMT" },
      { "if-unmodified-since": "Sun Nov  6 08:49:37 1994" },
    ]) {
      const failed = await request(port, "/public.txt", {
        headers: { ...headers, range: "bytes=0-5", "if-none-match": etag },
      });
      assert.equal(failed.status, 412, JSON.stringify(headers));
      assert.equal(failed.body, "");
      assert.equal(failed.headers["content-range"], undefined);
    }
    assert.equal((await request(port, "/public.txt", {
      method: "HEAD", headers: { "if-unmodified-since": stale },
    })).status, 412);
    assert.equal((await request(port, "/public.txt", {
      headers: { "if-unmodified-since": stale, range: "bytes=0-5" },
    })).status, 412);
    const modified = mtime.toUTCString();
    for (const method of ["GET", "HEAD"]) {
      for (const range of [undefined, "bytes=0-5", "bytes=999-"]) {
        const unchanged = await request(port, "/public.txt", {
          method, headers: { "if-modified-since": modified, ...(range && { range }) },
        });
        assert.equal(unchanged.status, 304, `${method} ${range}`);
        assert.equal(unchanged.body, "");
        assert.equal(unchanged.headers["content-range"], undefined);
        assert.equal(unchanged.headers.etag, etag);
      }
    }
    assert.equal((await request(port, "/public.txt", {
      headers: { "if-none-match": '"other"', "if-modified-since": modified, range: "bytes=0-5" },
    })).status, 206);
    assert.equal((await request(port, "/public.txt", {
      headers: { "if-none-match": etag, "if-modified-since": stale },
    })).status, 304);
    for (const since of ["Sat, 31 Dec 2016 23:59:60 GMT", "Saturday, 31-Dec-16 23:59:60 GMT", "Sat Dec 31 23:59:60 2016"]) {
      assert.equal((await request(port, "/public.txt", {
        headers: { "if-modified-since": since },
      })).status, 304, since);
      assert.equal((await request(port, "/large.bin", {
        method: "HEAD", headers: { "if-modified-since": since },
      })).status, 200, since);
      assert.equal((await request(port, "/large.bin", {
        method: "HEAD", headers: { "if-unmodified-since": since },
      })).status, 412, since);
    }
    for (const since of [
      stale, "invalid", "Sat, 31 Dec 2016 23:59:61 GMT", "Sat Dec  31 23:59:59 2016", modified + ", " + modified,
    ]) {
      assert.equal((await request(port, "/public.txt", {
        headers: { "if-modified-since": since },
      })).status, 200, since);
    }
    for (const since of [modified, "invalid", stale + ", " + stale]) {
      assert.equal((await request(port, "/public.txt", {
        headers: { "if-unmodified-since": since, range: "bytes=0-5" },
      })).status, 206);
    }
    assert.equal((await request(port, "/public.txt", {
      headers: { "if-match": "*", "if-unmodified-since": stale, "if-none-match": etag },
    })).status, 304);
    const staleRange = await request(port, "/public.txt", {
      headers: { range: "bytes=0-5", "if-range": '"different"' },
    });
    assert.equal(staleRange.status, 200);
    assert.equal(staleRange.body, asset.body);
    const weakIfRange = await request(port, "/public.txt", {
      headers: { range: "bytes=0-5", "if-range": etag },
    });
    assert.equal(weakIfRange.status, 200);
    assert.equal(weakIfRange.body, asset.body);
    const head = await request(port, "/public.txt", { method: "HEAD" });
    assert.equal(head.body, "");
    assert.equal(Number(head.headers["content-length"]), Buffer.byteLength(asset.body));
    const rangeHead = await request(port, "/public.txt", { method: "HEAD", headers: { range: "bytes=0-5" } });
    assert.equal(rangeHead.status, 200);
    assert.equal(rangeHead.body, "");
    assert.equal(Number(rangeHead.headers["content-length"]), Buffer.byteLength(asset.body));
    const strongAsset = await request(port, "/strong.txt");
    assert.equal(strongAsset.headers.etag, '"public,asset"');
    assert.equal((await request(port, "/strong.txt", { headers: { "if-match": '"other"' } })).status, 412);
    assert.equal((await request(port, "/strong.txt", {
      headers: { "if-match": 'W/"public,asset"', range: "bytes=0-5" },
    })).status, 412);
    assert.equal((await request(port, "/strong.txt", {
      headers: { "if-none-match": '"public,asset"' },
    })).status, 304);
    const strongRange = await request(port, "/strong.txt", {
      headers: {
        range: "bytes=0-5", "if-range": '"public,asset"',
        "if-match": '"other", "public,asset"', "if-unmodified-since": stale,
      },
    });
    assert.equal(strongRange.status, 206);
    assert.equal(strongRange.body, "public");
    const largeTail = await request(port, "/large.bin", { headers: { range: "bytes=-4" } });
    assert.equal(largeTail.status, 206);
    assert.equal(largeTail.body, "TAIL");
    assert.equal(largeTail.headers["content-range"], `bytes ${1024 * 1024 - 4}-${1024 * 1024 - 1}/${1024 * 1024}`);
    assert.equal((await request(port, "/typed/42?note=hello+%F0%9F%A6%80")).body, "42:hello 🦀");
    const invalidTypedQuery = await request(port, "/typed/42?other=x");
    assert.equal(invalidTypedQuery.status, 400);
    assert.equal(JSON.parse(invalidTypedQuery.body).error, "WEB_TARGET");
    assert.equal((await request(port, "/typed/not-a-number?note=x")).status, 404);
    assert.deepEqual((await request(port, "/cookies")).headers["set-cookie"], ["a=1; HttpOnly", "b=2; HttpOnly"]);
    assert.equal((await request(port, "/cache")).headers["cache-control"], "public, max-age=60");
    for (const path of ["/private.txt", "/../private.txt", "/%2e%2e/private.txt", "/public.txt/../../private.txt"]) {
      const response = await request(port, path);
      assert.notEqual(response.status, 200);
      assert.equal(response.body.includes("server secret"), false);
    }
    const identities = await Promise.all(["alice", "bob", "alice", "bob"].map(subject =>
      request(port, "/who", { headers: { authorization: `Bearer ${subject}` } }).then(result => result.body)));
    assert.deepEqual(identities, ["alice", "bob", "alice", "bob"]);
    const keepAlive = new http.Agent({ keepAlive: true, maxSockets: 1 });
    try {
      const first = await request(port, "/who", { agent: keepAlive, headers: { authorization: "Bearer alice" } });
      const ignored = await request(port, "/ignore-stream", {
        method: "POST", body: "x".repeat(1800), agent: keepAlive,
      });
      const second = await request(port, "/who", { agent: keepAlive, headers: { authorization: "Bearer bob" } });
      assert.deepEqual([first.body, ignored.body, second.body], ["alice", "ignored", "bob"]);
      assert.equal(first.headers["cache-control"], "no-store");
      assert.equal(second.headers["cache-control"], "no-store");
      assert.equal(first.socketPort, ignored.socketPort, "an unread request body must be drained before reuse");
      assert.equal(first.socketPort, second.socketPort, "requests must reuse the same live connection");
      const state = await metrics();
      assert.equal(count(state.closed, "/who"), count(state.started, "/who"), "completion must close each request scope while its connection remains open");
    } finally { keepAlive.destroy(); }
    const manyHeaders = Object.fromEntries(Array.from({ length: 70 }, (_, index) => [`x-${index}`, "value"]));
    assert.equal((await request(port, "/who", { headers: manyHeaders })).status, 431);
    assert.equal((await request(port, "/who", { headers: { "x-large": "x".repeat(5000) } })).status, 431);
    assert.equal((await request(port, "/" + "x".repeat(8192))).status, 414);
    const apiHeaders = { "content-type": "application/json", authorization: "Bearer alice" };
    const invoke = (path: string, extra: RequestOptions = {}) => request(apiPort, path, {
      method: "POST", body: payload, headers: apiHeaders, ...extra,
    });
    const oversized = [Buffer.alloc(800), Buffer.alloc(800), Buffer.alloc(800)];
    assert.equal((await invoke("/api/add", { body: "x".repeat(5000) })).status, 413);
    assert.equal((await chunkedRequest(apiPort, "/api/add", oversized, apiHeaders)).status, 413);
    assert.equal(count((await metrics()).started, "/api/add"), 0, "rejected bodies must never reach the buffered handler");
    const success = await invoke("/api/add");
    assert.equal(success.status, 200);
    assert.ok(success.body.includes("native-output"));
    assert.ok(success.body.includes("6"));
    assert.equal(count((await metrics()).started, "/api/add"), 1);
    assert.equal((await request(apiPort, getTarget, { headers: { authorization: "Bearer alice" } })).status, 200);
    const wrongMethod = await request(apiPort, "/api/add", { headers: { authorization: "Bearer alice" } });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.allow, "POST");
    const unauthorized = await request(apiPort, "/api/add", {
      method: "POST", body: payload, headers: { "content-type": "application/json" },
    });
    assert.equal(unauthorized.status, 401);
    assert.equal(unauthorized.headers["www-authenticate"], 'Bearer realm="native"');
    assert.equal((await invoke("/api/add", { headers: { "content-type": "application/json", authorization: "Bearer bob" } })).status, 403);
    assert.equal((await invoke("/api/add", { headers: { "content-type": "text/plain", authorization: "Bearer alice" } })).status, 415);
    assert.equal((await invoke("/api/add", { body: "not json" })).status, 400);
    const version = await invoke("/api/add", { body: versionPayload });
    assert.equal(version.status, 409);
    assert.equal(version.headers["content-type"], "application/vnd.lean-web.error+json");
    assert.equal((await invoke("/api/add", { body: errorPayload })).status, 422);
    assert.equal((await invoke("/api/keyed")).status, 400);
    assert.equal((await invoke("/api/keyed", { headers: { "content-type": "application/json", authorization: "Bearer alice", "idempotency-key": "request-1" } })).status, 200);
    const cookie = { "content-type": "application/json", cookie: "sid=alice" };
    assert.equal((await invoke("/api/add", { headers: cookie })).status, 403);
    assert.equal((await invoke("/api/add", { headers: { ...cookie, origin: "https://evil.example" } })).status, 403);
    assert.equal((await invoke("/api/add", { headers: { ...cookie, origin: "https://app.example" } })).status, 200);
    assert.equal((await invoke("/api/add", {
      headers: { ...cookie, origin: "https://app.example", "sec-fetch-site": "cross-site" },
    })).status, 403);
    assert.equal((await invoke("/api/timeout")).status, 504);
    assert.equal((await request(port, "/slow")).status, 504);
    const failure = await request(port, "/failure");
    assert.equal(failure.status, 500);
    assert.equal(failure.body.includes("private"), false);
    assert.equal((await request(port, "/too-large")).status, 500);
    const headerCount = await request(port, "/header-count");
    assert.equal(headerCount.status, 200);
    assert.equal(headerCount.body, "count");
    for (let index = 0; index < 64; index++) assert.equal(headerCount.headers[`x-${index}`], "value");
    assert.equal(headerCount.headers["cache-control"], "no-store");
    assert.equal(headerCount.headers["x-content-type-options"], "nosniff");
    const headerBytes = await request(port, "/header-bytes");
    assert.equal(headerBytes.status, 200);
    assert.equal(headerBytes.body, "bytes");
    assert.equal(headerBytes.headers["x-budget"], "x".repeat(4084));
    assert.ok(headerBytes.headers["content-security-policy"]!.includes("default-src"));
    assert.equal((await request(port, "/cleanup-failure")).body, "cleaned");
    assert.equal((await request(port, "/invalid-stream")).status, 500);
    assert.equal((await request(port, "/late-stream")).status, 504);
    await eventually(async () => {
      const state = await metrics();
      return count(state.closed, "/late-stream-body") === 1 && count(state.closed, "/invalid-stream-body") === 1;
    }, "invalid and late streams must close exactly once");
    const partialResponse = await new Promise<string>((resolve, reject) => {
      let response = "";
      const socket = net.connect(apiPort, "127.0.0.1", () => socket.write("POST /api/add HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 1024\r\n\r\n{"));
      socket.on("data", chunk => {
        response += chunk;
        if (response.includes("WEB_TIMEOUT")) { socket.destroy(); resolve(response); }
      });
      socket.on("error", reject);
      socket.on("close", () => resolve(response));
      socket.setTimeout(3000, () => { socket.destroy(); reject(new Error("partial request body did not cancel")); });
    });
    assert.match(partialResponse, /HTTP\/1.1 (408|504) /);
    const stream = await request(port, "/stream");
    assert.equal(stream.status, 200);
    assert.equal(stream.body, "first\nlast\n");
    assert.equal(await streamingEcho(port), "firstsecond");
    const slowUpload = await request(port, "/slow-upload", { method: "POST", body: "x".repeat(1800) });
    assert.equal(slowUpload.status, 200);
    assert.equal(slowUpload.body, "1800");
    assert.equal((await request(port, "/upload-stream", { method: "POST", body: "x".repeat(5000) })).status, 413);
    assert.equal(count((await metrics()).started, "/upload-stream"), 0, "oversized Content-Length reached the streaming handler");
    assert.equal((await chunkedRequest(port, "/upload-stream", oversized)).status, 413);
    await eventually(async () => {
      const state = await metrics();
      return count(state.started, "/upload-stream") === 1 && count(state.closed, "/upload-stream") === 1;
    }, "the rejected chunked upload must release its streaming scope exactly once");
    const upload = await chunkedRequest(port, "/upload-stream", [
      Buffer.alloc(600, 97), Buffer.alloc(600, 98), Buffer.alloc(600, 99),
    ]);
    assert.equal(upload.status, 200);
    const [uploadedBytes, uploadedChunks] = upload.body.split(":").map(Number);
    assert.equal(uploadedBytes, 1800);
    assert.ok(uploadedChunks >= 1);
    assert.ok([408, 504].includes((await stalledChunkedRequest(port, "/upload-stream")).status ?? 0));
    const before = await metrics();
    assert.equal(count(before.closed, "/stream"), 1);
    assert.equal(before.cleanupErrors, 1);
    let streamResponse!: http.IncomingMessage;
    let firstResolve!: (value: string) => void;
    const first = new Promise<string>(resolve => { firstResolve = resolve; });
    waitingRequest(port, "/stream-disconnect", response => {
      streamResponse = response;
      response.on("error", () => {});
      response.once("data", chunk => firstResolve(chunk.toString()));
    });
    assert.equal(await first, "first\n");
    assert.equal(count((await metrics()).closed, "/stream-disconnect"), 0);
    streamResponse.socket.resetAndDestroy();
    await eventually(async () => count((await metrics()).closed, "/stream-disconnect") === 1, "disconnect must close an active response scope");
    assert.deepEqual((await metrics()).reasons.filter(([path]) => path === "/stream-disconnect"), [["/stream-disconnect", "disconnected"]]);
    const waiting = waitingRequest(port, "/disconnect");
    await eventually(async () => count((await metrics()).started, "/disconnect") === 1, "waiting handler did not start");
    waiting.socket!.resetAndDestroy();
    await eventually(async () => count((await metrics()).closed, "/disconnect") === 1, "disconnect must cancel a handler before it responds");
    assert.deepEqual((await metrics()).reasons.filter(([path]) => path === "/disconnect"), [["/disconnect", "disconnected"]]);
    await assert.rejects(request(port, "/stream-limit"));
    await eventually(async () => count((await metrics()).closed, "/stream-limit") === 1, "stream overflow must close its scope");
    for (const [path, expected, connection] of [["/public.txt", "public asset 🦀", "close"], ["/who", "anonymous", "keep-alive"], ["/stream", "last\n", "keep-alive"]]) {
      const response = await new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = [];
        const socket = net.connect({ port, host: "127.0.0.1", allowHalfOpen: true }, () =>
          socket.end(`GET ${path} HTTP/1.1\r\nHost: localhost\r\nConnection: ${connection}\r\n\r\n`));
        socket.on("data", chunk => chunks.push(chunk));
        socket.on("error", reject);
        socket.on("close", () => resolve(Buffer.concat(chunks).toString("utf8")));
        socket.setTimeout(2000, () => { socket.destroy(); reject(new Error(`half-close response timed out: ${path}`)); });
      });
      assert.match(response, /^HTTP\/1.1 200 /, `${path} must respond after client FIN`);
      assert.ok(response.includes(expected), `${path} must finish its response after client FIN`);
    }
    const replacement = join(publicDirectory, "replacement.txt");
    await writeFile(replacement, "public asset 🦀");
    await rename(replacement, join(publicDirectory, "public.txt"));
    const changedAsset = await request(port, "/public.txt");
    assert.equal(changedAsset.status, 500);
    assert.equal(JSON.parse(changedAsset.body).error, "WEB_SERVER_FAILURE");
    const held: net.Socket[] = [];
    try {
      await Promise.all(Array.from({ length: 16 }, () => new Promise<void>((resolve, reject) => {
        const socket = net.connect(port, "127.0.0.1", resolve);
        socket.on("error", reject);
        held.push(socket);
      })));
      await new Promise((resolve, reject) => {
        const excess = net.connect(port, "127.0.0.1");
        excess.on("error", () => {});
        excess.on("close", resolve);
        excess.setTimeout(2000, () => { excess.destroy(); reject(new Error("connection capacity was not enforced")); });
      });
    } finally { for (const socket of held) socket.destroy(); }
    await eventually(async () => {
      try { return (await request(port, "/metrics")).status === 200; } catch { return false; }
    }, "connection capacity was not released");
    const flood = net.connect(port, "127.0.0.1");
    flood.on("error", () => {});
    await new Promise(resolve => flood.once("connect", resolve));
    const beforeFlood = count((await metrics()).closed, "/disconnect");
    flood.write("GET /disconnect HTTP/1.1\r\nHost: localhost\r\n\r\n");
    await eventually(async () => count((await metrics()).started, "/disconnect") > beforeFlood, "flood handler did not start");
    flood.write(Buffer.alloc(200000, 120));
    await pause(40);
    assert.equal(count((await metrics()).closed, "/disconnect"), beforeFlood,
      "read-ahead capacity must pause input instead of cancelling an active request");
    await eventually(async () => count((await metrics()).closed, "/disconnect") > beforeFlood,
      "a stalled request must still observe its deadline while input is paused");
    flood.destroy();
    let shutdownStreamResponse!: http.IncomingMessage;
    const firstShutdownChunk = new Promise(resolve => {
      waitingRequest(port, "/stream-shutdown", response => {
        shutdownStreamResponse = response;
        response.on("error", () => {});
        response.once("data", resolve);
      });
    });
    await firstShutdownChunk;
    const shutdown = waitingRequest(port, "/shutdown");
    await eventually(async () => count((await metrics()).started, "/shutdown") === 1, "shutdown handler did not start");
    server.child.stdin.end("stop\n");
    const exited = await server.exited;
    shutdown.destroy();
    shutdownStreamResponse.destroy();
    assert.equal(exited.code, 0, server.stderr());
    const final = server.lines.at(-1)!;
    assert.equal(final.openedScopes, final.closedScopes, "all parsed request scopes must close, including incomplete bodies");
    for (const path of ["/slow", "/failure", "/cleanup-failure", "/too-large", "/stream", "/stream-disconnect", "/stream-limit", "/shutdown", "/api/add", "/api/timeout", "/upload-stream", "/invalid-stream", "/late-stream", "/stream-shutdown"]) {
      assert.equal(count(final.closed, path), count(final.started, path), `${path} must close each scope exactly once`);
    }
  } finally {
    server.child.kill();
    await rm(directory, { recursive: true, force: true });
  }
});

test("public manifest rejects files resolving outside its explicit root", { timeout: 10000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-public-"));
  try {
    await mkdir(join(directory, "public"));
    await writeFile(join(directory, "private.txt"), "secret");
    await symlink(join(directory, "private.txt"), join(directory, "public", "public.txt"));
    await assert.rejects(start(join(directory, "public")), /WEB_PUBLIC_FILE_PATH/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
