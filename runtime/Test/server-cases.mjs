import assert from "node:assert/strict";
import test from "node:test";
import { request } from "node:http";
import { connect } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { createNodeServer, ServerFailure } from "../server.mjs";

const text = value => new TextEncoder().encode(value);
const security = Object.freeze({ origin: "https://fixture.example", requireCookieOrigin: true });
const until = async predicate => {
  for (let attempt = 0; attempt < 200; attempt++) { if (await predicate()) return; await delay(5); }
  throw new Error("Timed out waiting for server state");
};

function wire(server, path = "/", options = {}) {
  return new Promise((resolve, reject) => {
    const message = request({ host: "127.0.0.1", port: server.address.port, method: options.method ?? "GET", path,
      headers: options.headers ?? {}, agent: false }, response => {
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk));
      response.once("error", reject);
      response.once("end", () => resolve({ status: response.statusCode, headers: response.headers,
        rawHeaders: response.rawHeaders, body: Buffer.concat(chunks).toString("utf8") }));
    });
    message.setTimeout(5000, () => message.destroy(new Error("Wire timeout")));
    message.once("error", reject);
    message.end(options.body);
  });
}

async function raw(server, input, halfClose = false) {
  const socket = connect({ host: "127.0.0.1", port: server.address.port, allowHalfOpen: true });
  const chunks = [];
  socket.on("data", chunk => chunks.push(chunk));
  socket.on("error", () => {});
  const done = new Promise(resolve => socket.once("close", resolve));
  socket.once("end", () => socket.end());
  await once(socket, "connect");
  if (halfClose) socket.end(input); else socket.write(input);
  const timer = setTimeout(() => socket.destroy(), 3000);
  try { await done; return Buffer.concat(chunks).toString("utf8"); }
  finally { clearTimeout(timer); socket.destroy(); }
}

export function serverCases(api) {
  const response = (body = "ok", status = 200, headers = []) => api.serverResponseMake(BigInt(status),
    headers.map(pair => pair[0]), headers.map(pair => pair[1]), typeof body === "string" ? text(body) : body);
  const header = (request, name) => {
    const names = api.serverRequestHeaderNames(request);
    return api.serverRequestHeaderValues(request)[names.findIndex(value => value.toLowerCase() === name)];
  };

  test("Node host validates compiled requests/responses and keeps authority outside wire data", { timeout: 15000 }, async () => {
    let calls = 0;
    const errors = [], scopes = [];
    const server = await createNodeServer(api, async (_scope, _authority, request) => {
      calls++;
      const path = api.serverRequestTarget(request);
      if (path === "/throw") throw new Error("private application detail");
      if (path === "/forbidden") throw new ServerFailure(api.serverFailureMake("forbidden"));
      if (path === "/invalid") return response("bad", 200, [["content-length", "3"]]);
      if (path === "/cookies") return response("cookies", 200, [["set-cookie", "a=1; HttpOnly"], ["set-cookie", "b=2; HttpOnly"]]);
      if (path === "/cache") return response("cache", 200, [["cache-control", "public, max-age=60"]]);
      return response(api.serverRequestRawTarget(request) + ":" + new TextDecoder().decode(api.serverRequestBody(request)));
    }, { security, onScope: scope => scopes.push(scope), onFailure: error => errors.push(error.message),
      authenticate: (_scope, request) => header(request, "cookie") ? api.serverCookieAuthority("user", ["write"], ["csrf"])
        : api.serverAnonymous() });
    try {
      const good = await wire(server, "/%61?x=a%20b", { method: "POST", body: "payload" });
      assert.equal(good.status, 200);
      assert.equal(good.body, "/%61?x=a%20b:payload");
      assert.equal(good.headers["cache-control"], "no-store");
      assert.equal(good.headers["x-content-type-options"], "nosniff");
      assert.ok(good.headers["content-security-policy"].includes("frame-ancestors 'none'"));
      assert.equal(good.headers["referrer-policy"], "same-origin");
      const head = await wire(server, "/abc", { method: "HEAD" });
      assert.equal(head.body, "");
      assert.equal(Number(head.headers["content-length"]), 5);
      assert.deepEqual((await wire(server, "/cookies")).headers["set-cookie"], ["a=1; HttpOnly", "b=2; HttpOnly"]);
      assert.equal((await wire(server, "/cache")).headers["cache-control"], "public, max-age=60");
      const denied = await wire(server, "/", { method: "POST", headers: { Cookie: "session=wire", "X-CSRF-Token": "csrf" }, body: "authority=allow" });
      assert.equal(denied.status, 403);
      assert.equal((await wire(server, "/", { method: "POST", headers: { Cookie: "session=wire", Origin: security.origin } })).status, 200);
      assert.equal((await wire(server, "/", { method: "POST", headers: { Cookie: "session=wire", Origin: "https://foreign.example" } })).status, 403);
      assert.equal((await wire(server, "/", { method: "POST", headers: { Cookie: "session=wire", Origin: security.origin, "Sec-Fetch-Site": "cross-site" } })).status, 403);
      assert.equal((await wire(server, "/forbidden")).status, 403);
      const invalid = await wire(server, "/invalid");
      assert.equal(invalid.status, 500);
      const thrown = await wire(server, "/throw");
      assert.equal(thrown.status, 500);
      assert.equal(thrown.body, '{"error":"WEB_SERVER_FAILURE"}');
      assert.ok(!thrown.body.includes("private"));
      assert.deepEqual(errors, ["private application detail"]);
      const before = calls;
      for (const input of [
        "GET / HTTP/1.1\r\nHost: localhost\r\nAuthorization: one\r\nAuthorization: two\r\nConnection: close\r\n\r\n",
        "POST / HTTP/1.1\r\nHost: localhost\r\nContent-Length: 1\r\nContent-Length: 1\r\nConnection: close\r\n\r\nx",
        "GET /bad%FF HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n",
      ]) assert.match(await raw(server, input), /^HTTP\/1\.1 400 /);
      assert.equal(calls, before);
      await until(() => server.inspect().requests === 0);
      assert.ok(scopes.every(scope => scope.isClosed));
    } finally { await server.close(); }
  });

  test("Node request, response, header and aggregate concurrency bounds", { timeout: 15000 }, async () => {
    let calls = 0, active;
    const server = await createNodeServer(api, async (scope, _authority, request) => {
      calls++;
      if (api.serverRequestTarget(request) === "/wait") { active = scope; await scope.race(new Promise(() => {})); }
      return response(api.serverRequestTarget(request) === "/large" ? "x".repeat(101) : "ok");
    }, { security, limits: { requestBytes: 16, responseBytes: 100, targetBytes: 50, headers: 5, headerBytes: 512 }, maxConcurrentRequests: 1 });
    try {
      assert.equal((await wire(server, "/", { method: "POST", body: "x".repeat(17) })).status, 413);
      assert.equal((await wire(server, "/", { method: "POST", headers: { "Transfer-Encoding": "chunked" }, body: "x".repeat(17) })).status, 413);
      assert.equal(calls, 0);
      assert.equal((await wire(server, "/large")).status, 500);
      assert.equal((await wire(server, "/" + "a".repeat(51))).status, 400);
      assert.equal((await wire(server, "/", { headers: { A: "1", B: "2", C: "3", D: "4", E: "5", F: "6" } })).status, 400);
      assert.equal((await wire(server, "/", { headers: { Big: "x".repeat(600) } })).status, 400);
      const pending = wire(server, "/wait").catch(error => error);
      await until(() => active);
      assert.equal((await wire(server)).status, 503);
      await server.close();
      await pending;
      assert.equal(active.reason, "shutdown");
      assert.equal(server.inspect().requests, 0);
    } finally { await server.close(); }
  });

  test("Node stream ownership, HEAD cleanup, exact sizes and deadline cancellation", { timeout: 15000 }, async () => {
    const scopes = [], released = [], errors = [];
    let waiting;
    const server = await createNodeServer(api, (scope, _authority, request) => {
      const path = api.serverRequestTarget(request);
      if (path === "/auth-late") return response("must not run");
      let step = 0;
      const body = { [Symbol.asyncIterator]() { return this; },
        async next() {
          if (path === "/pending") { waiting = scope; return new Promise(() => {}); }
          if (step++ === 0) return { done: false, value: text(path === "/oversize" ? "x".repeat(101) : "first") };
          if (step === 2) { await delay(15); return { done: false, value: text("last") }; }
          return { done: true };
        }, async return() { released.push(path); return { done: true }; } };
      return { response: response(""), body, ...(path === "/wrong-size" ? { size: 10 } : {}) };
    }, { security, limits: { responseBytes: 100, timeoutMs: 150 }, onScope: scope => scopes.push(scope), onFailure: error => errors.push(error.message) });
    try {
      const stream = await wire(server, "/stream");
      assert.equal(stream.body, "firstlast");
      assert.equal(stream.headers["transfer-encoding"], "chunked");
      await until(() => released.includes("/stream"));
      assert.equal(scopes[0].reason, "completed");
      const head = await wire(server, "/head", { method: "HEAD" });
      assert.equal(head.body, "");
      assert.ok(released.includes("/head"));
      await assert.rejects(wire(server, "/pending"));
      assert.equal(waiting.reason, "timeout");
      await until(() => released.includes("/pending"));
      await assert.rejects(wire(server, "/wrong-size"));
      await assert.rejects(wire(server, "/oversize"));
      await until(() => server.inspect().requests === 0);
      assert.deepEqual(errors, []);
    } finally { await server.close(); }
  });

  test("Node deadlines suppress late authentication and own a late handler stream", { timeout: 15000 }, async () => {
    let authenticate, handlerResult, handlerCalls = 0, returned = 0;
    const scopes = [];
    const server = await createNodeServer(api, () => { handlerCalls++; return new Promise(resolve => { handlerResult = resolve; }); }, {
      security, limits: { timeoutMs: 60 }, onScope: scope => scopes.push(scope),
      authenticate: (_scope, request) => api.serverRequestTarget(request) === "/auth" ? new Promise(resolve => { authenticate = resolve; }) : api.serverAnonymous(),
    });
    try {
      assert.equal((await wire(server, "/auth")).status, 504);
      authenticate(api.serverAnonymous());
      await delay(10);
      assert.equal(handlerCalls, 0);
      assert.equal((await wire(server, "/handler")).status, 504);
      handlerResult({ response: response(""), body: { [Symbol.asyncIterator]() { return this; }, next() { throw new Error("late stream consumed"); },
        return() { returned++; return Promise.resolve({ done: true }); } } });
      await until(() => returned === 1);
      assert.equal(handlerCalls, 1);
      assert.ok(scopes.every(scope => scope.reason === "timeout"));
    } finally { await server.close(); }
  });

  test("Node FIN keeps delayed responses writable; resets cancel handlers and streams", { timeout: 15000 }, async () => {
    const active = new Map(), released = [];
    const server = await createNodeServer(api, async (scope, _authority, request) => {
      const path = api.serverRequestTarget(request);
      active.set(path, scope);
      scope.acquire(() => released.push(path));
      if (path === "/fin") { await scope.race(delay(30)); return response("FIN response"); }
      if (path === "/reset-handler") { await scope.race(new Promise(() => {})); }
      let first = true;
      return { response: response(""), body: { [Symbol.asyncIterator]() { return this; },
        next() { if (first) { first = false; return Promise.resolve({ value: text("stream started"), done: false }); } return new Promise(() => {}); },
        return() { return Promise.resolve({ done: true }); } } };
    }, { security, limits: { timeoutMs: 1000 } });
    try {
      for (const connection of ["close", "keep-alive"]) {
        const result = await raw(server, `GET /fin HTTP/1.1\r\nHost: localhost\r\nConnection: ${connection}\r\n\r\n`, true);
        assert.match(result, /^HTTP\/1\.1 200 /);
        assert.ok(result.endsWith("FIN response"));
        assert.equal(active.get("/fin").reason, "completed");
      }
      for (const path of ["/reset-handler", "/reset-stream"]) {
        const socket = connect({ host: "127.0.0.1", port: server.address.port });
        socket.on("error", () => {});
        await once(socket, "connect");
        socket.write(`GET ${path} HTTP/1.1\r\nHost: localhost\r\n\r\n`);
        if (path === "/reset-stream") await once(socket, "data");
        else await until(() => active.has(path));
        socket.resetAndDestroy();
        await until(() => released.includes(path));
        assert.equal(active.get(path).reason, "disconnected");
      }
    } finally { await server.close(); }
  });

  test("Node bounds idle connections, header wait and closes active scopes on shutdown", { timeout: 15000 }, async () => {
    let current;
    const order = [];
    const server = await createNodeServer(api, async scope => {
      current = scope;
      scope.acquire(() => order.push("first")); scope.acquire(() => order.push("last"));
      await scope.race(new Promise(() => {}));
    }, { security, maxConnections: 1, headerTimeoutMs: 50, limits: { timeoutMs: 2000 } });
    try {
      const idle = connect({ host: "127.0.0.1", port: server.address.port });
      idle.on("error", () => {});
      await once(idle, "connect");
      await until(() => server.inspect().connections === 1);
      const extra = connect({ host: "127.0.0.1", port: server.address.port });
      extra.on("error", () => {});
      const extraClosed = new Promise(resolve => extra.once("close", resolve));
      await extraClosed;
      assert.equal(server.inspect().connections, 1);
      idle.destroy();
      await until(() => server.inspect().connections === 0);
      const headerTimeout = await raw(server, "GET / HTTP/1.1\r\nHost:");
      assert.match(headerTimeout, /^HTTP\/1\.1 504 /);
      await until(() => server.inspect().connections === 0);
      const pending = wire(server).catch(error => error);
      await until(() => current);
      const closing = server.close();
      assert.equal(server.close(), closing);
      await closing;
      await pending;
      assert.equal(current.reason, "shutdown");
      assert.deepEqual(order, ["last", "first"]);
      assert.deepEqual(server.inspect(), { stopping: true, connections: 0, requests: 0 });
      await assert.rejects(wire(server));
    } finally { await server.close(); }
  });

  test("Node rejects bridge/configuration mismatch before listening", async () => {
    await assert.rejects(createNodeServer({ ...api, serverBridgeFormat: () => 2n }, () => response(), { security }), /version mismatch/);
    await assert.rejects(createNodeServer(api, () => response(), {}), /security/);
    await assert.rejects(createNodeServer(api, () => response(), { security, limits: { timeoutMs: 0 } }), /timeoutMs/);
    await assert.rejects(createNodeServer(api, () => response(), { security: { ...security, origin: "javascript:bad" } }), /configuration/);
    for (const change of [{ target: "browser" }, { target: "worker" }, { runtimeAbi: 999 }, { wordBits: 32 }, { leanRevision: "bad" }]) {
      await assert.rejects(createNodeServer({ ...api, __leanWebProfile: { ...api.__leanWebProfile, ...change } }, () => response(), { security }), /profile mismatch/);
    }
  });
}
