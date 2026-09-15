import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import { mkdtemp, writeFile, mkdir, symlink, rename, rm } from "node:fs/promises";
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

function chunkedRequest(port: number, path: string, chunks: Buffer[]) {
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
  await writeFile(join(publicDirectory, "large.bin"), Buffer.concat([
    Buffer.alloc(1024 * 1024 - 4, 120), Buffer.from("TAIL"),
  ]));
  await writeFile(join(directory, "private.txt"), "server secret");
  const server = await start(publicDirectory);
  const { port, payload, versionPayload, errorPayload, getTarget } = server.info;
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
    assert.equal((await request(port, "/strong.txt", {
      headers: { "if-none-match": '"public,asset"' },
    })).status, 304);
    const strongRange = await request(port, "/strong.txt", {
      headers: { range: "bytes=0-5", "if-range": '"public,asset"' },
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
    const invoke = (path: string, extra: RequestOptions = {}) => request(port, path, { method: "POST", body: payload,
      headers: { "content-type": "application/json", authorization: "Bearer alice", ...(extra.headers ?? {}) }, ...extra });
    const success = await invoke("/api/add");
    assert.equal(success.status, 200);
    assert.ok(success.body.includes("native-output"));
    assert.ok(success.body.includes("6"));
    assert.equal((await request(port, getTarget, { headers: { authorization: "Bearer alice" } })).status, 200);
    assert.equal((await request(port, "/api/add", { headers: { authorization: "Bearer alice" } })).status, 405);
    assert.equal((await request(port, "/api/add", { method: "POST", body: payload, headers: { "content-type": "application/json" } })).status, 401);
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
    assert.equal((await invoke("/api/add", { body: "x".repeat(5000) })).status, 413);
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
      const socket = net.connect(port, "127.0.0.1", () => socket.write("POST /api/add HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 1024\r\n\r\n{"));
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
    const upload = await chunkedRequest(port, "/upload-stream", [
      Buffer.alloc(600, 97), Buffer.alloc(600, 98), Buffer.alloc(600, 99),
    ]);
    assert.equal(upload.status, 200);
    const [uploadedBytes, uploadedChunks] = upload.body.split(":").map(Number);
    assert.equal(uploadedBytes, 1800);
    assert.ok(uploadedChunks >= 1);
    assert.equal((await chunkedRequest(port, "/upload-stream", [
      Buffer.alloc(800), Buffer.alloc(800), Buffer.alloc(800),
    ])).status, 413);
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
    for (const path of ["/slow", "/failure", "/cleanup-failure", "/too-large", "/stream", "/stream-disconnect", "/stream-limit", "/shutdown", "/api/timeout", "/invalid-stream", "/late-stream", "/stream-shutdown"]) {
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
