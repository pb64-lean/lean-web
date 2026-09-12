import { createServer } from "node:http";
import { createRequestScope, ScopeClosedError } from "./server-scope.mjs";
import { stringFromJs } from "./strings.mjs";
import { ABI_VERSION, WORD_BITS } from "./version.mjs";

export class ServerFailure extends Error {
  constructor(failure) { super("WEB_SERVER_FAILURE"); this.name = "ServerFailure"; this.failure = failure; }
}

const defaults = Object.freeze({ requestBytes: 1048576, responseBytes: 8388608, targetBytes: 8192,
  targetSegments: 128, queryPairs: 100, headers: 64, headerBytes: 32768, timeoutMs: 30000 });
const positive = (value, name, maximum = 2147483647) => {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new TypeError(`Invalid server ${name}`);
  return value;
};
const report = (callback, error) => { try { callback?.(error); } catch {} };

export async function createNodeServer(api, handler, options = {}) {
  const profile = api?.__leanWebProfile;
  if (!profile || profile.target !== "server" || profile.runtimeAbi !== ABI_VERSION || profile.wordBits !== WORD_BITS ||
      typeof api.serverCompilerRevision !== "function" || profile.leanRevision !== api.serverCompilerRevision()) {
    throw new TypeError("Compiled server target profile mismatch");
  }
  const required = ["serverBridgeFormat", "serverLimitsMake", "serverLimitsValid", "serverSecurityMake", "serverSecurityValid",
    "serverAnonymous", "serverRequestValidate", "serverRequestValue", "serverRequestErrors", "serverResponseValidate",
    "serverResponseValue", "serverResponseErrors", "serverResponseStatus", "serverResponseNames", "serverResponseValues",
    "serverResponseBody", "serverSecurityErrors", "serverFailureMake", "serverFailureResponse"];
  if (required.some(name => typeof api?.[name] !== "function") || api.serverBridgeFormat() !== 1n) {
    throw new TypeError("Compiled server bridge version mismatch");
  }
  if (typeof handler !== "function" || !options.security || typeof options.security.origin !== "string" ||
      typeof options.security.requireCookieOrigin !== "boolean") throw new TypeError("Explicit server security is required");
  const limits = Object.fromEntries(Object.entries(defaults).map(([name, fallback]) =>
    [name, positive(options.limits?.[name] ?? fallback, name)]));
  const compiledLimits = api.serverLimitsMake(...Object.values(limits).map(BigInt));
  const security = api.serverSecurityMake(stringFromJs(options.security.origin), options.security.requireCookieOrigin ? 1 : 0);
  if (!api.serverLimitsValid(compiledLimits) || !api.serverSecurityValid(security)) throw new TypeError("Invalid shared server configuration");
  const maxConnections = positive(options.maxConnections ?? 256, "connection limit", 65535);
  const maxRequests = positive(options.maxRequests ?? 100, "requests per connection");
  const maxConcurrentRequests = positive(options.maxConcurrentRequests ?? maxConnections, "concurrent request limit");
  const headerTimeoutMs = positive(options.headerTimeoutMs ?? Math.min(5000, limits.timeoutMs), "header timeout", limits.timeoutMs);
  const port = options.port ?? 0;
  if (!Number.isInteger(port) || port < 0 || port > 65535 || typeof (options.hostname ?? "127.0.0.1") !== "string") {
    throw new TypeError("Invalid server address");
  }
  for (const name of ["authenticate", "onScope", "onFailure", "onCleanupError"]) {
    if (options[name] !== undefined && typeof options[name] !== "function") throw new TypeError(`Invalid server ${name}`);
  }
  const failure = name => new ServerFailure(api.serverFailureMake(stringFromJs(name)));
  const unwrap = (result, value, errors) => {
    const failures = errors(result);
    const values = value(result);
    if (!Array.isArray(failures) || !Array.isArray(values) || failures.length + values.length !== 1) {
      throw new TypeError("Invalid compiled server result");
    }
    if (failures.length) throw new ServerFailure(failures[0]);
    return values[0];
  };
  const inspectResponse = response => {
    const status = Number(api.serverResponseStatus(response));
    const names = api.serverResponseNames(response);
    const values = api.serverResponseValues(response);
    const body = api.serverResponseBody(response);
    if (!Number.isInteger(status) || status < 200 || status > 599 || !Array.isArray(names) || !Array.isArray(values) ||
        names.length !== values.length || !(body instanceof Uint8Array)) throw new TypeError("Invalid compiled response representation");
    const headers = names.flatMap((name, index) => [String(name), String(values[index])]);
    return { status, headers, body };
  };
  const failureResponses = new Map(["internal", "headers", "requestLimit", "timeout", "cancelled"].map(name =>
    [name, inspectResponse(api.serverFailureResponse(api.serverFailureMake(name)))]));
  const emergency = failureResponses.get("internal");
  const sockets = new Set();
  const scopes = new Set();
  let stopping = false;
  let closing;
  const server = createServer({
    maxHeaderSize: limits.headerBytes, headersTimeout: headerTimeoutMs, requestTimeout: limits.timeoutMs,
    connectionsCheckingInterval: Math.min(1000, headerTimeoutMs), keepAliveTimeout: headerTimeoutMs,
    highWaterMark: 16384, requireHostHeader: true, rejectNonStandardBodyWrites: true,
  });
  // Node v22.16.0 _http_server.js otherwise ends the send side before a delayed response after FIN.
  if (typeof server.httpAllowHalfOpen !== "boolean") throw new TypeError("Unsupported Node HTTP half-close behavior");
  server.httpAllowHalfOpen = true;
  server.maxConnections = maxConnections;
  server.maxRequestsPerSocket = maxRequests;
  server.maxHeadersCount = 0;

  const lowLevelFailure = (socket, name = "headers") => {
    if (socket.destroyed || !socket.writable) { socket.destroy(); return; }
    const value = failureResponses.get(name) ?? emergency;
    const headers = [];
    for (let index = 0; index < value.headers.length; index += 2) headers.push(`${value.headers[index]}: ${value.headers[index + 1]}\r\n`);
    const head = `HTTP/1.1 ${value.status} Error\r\n${headers.join("")}Content-Length: ${value.body.byteLength}\r\nConnection: close\r\n\r\n`;
    socket.end(Buffer.concat([Buffer.from(head, "latin1"), Buffer.from(value.body)]));
    const timer = setTimeout(() => socket.destroy(), 1000);
    timer.unref();
    socket.once("close", () => clearTimeout(timer));
  };
  server.on("connection", socket => {
    if (stopping || sockets.size >= maxConnections) { socket.destroy(); return; }
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.on("clientError", (error, socket) => {
    if (socket.destroyed) return;
    const active = [...scopes].filter(scope => scope.socket === socket);
    if (active.length) {
      const timeout = error.code === "ERR_HTTP_REQUEST_TIMEOUT";
      for (const item of active) void item.scope.close(timeout ? "timeout" : "disconnected");
      if (!timeout || active.some(item => item.response.headersSent)) socket.destroy();
    } else lowLevelFailure(socket, error.code === "ERR_HTTP_REQUEST_TIMEOUT" ? "timeout" : "headers");
  });
  server.on("upgrade", (_request, socket) => lowLevelFailure(socket));
  server.on("connect", (_request, socket) => lowLevelFailure(socket));

  function readBody(request, scope) {
    return new Promise((resolve, reject) => {
      let bytes = 0;
      const chunks = [];
      const cleanup = () => {
        request.removeListener("data", data); request.removeListener("end", end); request.removeListener("error", error);
        request.removeListener("close", close); scope.signal.removeEventListener("abort", aborted);
      };
      const fail = cause => { cleanup(); request.pause(); reject(cause); };
      const data = chunk => {
        if (!(chunk instanceof Uint8Array)) { fail(failure("payload")); return; }
        bytes += chunk.byteLength;
        if (bytes > limits.requestBytes) { fail(failure("requestLimit")); return; }
        chunks.push(Buffer.from(chunk));
      };
      const end = () => {
        cleanup();
        if (!request.complete || request.rawTrailers.length) { reject(failure("headers")); return; }
        resolve(new Uint8Array(Buffer.concat(chunks, bytes)));
      };
      const error = cause => fail(cause);
      const close = () => { if (!request.complete) fail(new ScopeClosedError("disconnected")); };
      const aborted = () => fail(new ScopeClosedError(scope.reason));
      request.on("data", data); request.once("end", end); request.once("error", error); request.once("close", close);
      scope.signal.addEventListener("abort", aborted, { once: true });
      if (scope.isClosed) aborted();
    });
  }

  const processRequest = async (request, response, expectContinue = false) => {
    if (stopping || scopes.size >= maxConcurrentRequests) {
      request.pause();
      const value = failureResponses.get("cancelled");
      response.writeHead(value.status, [...value.headers, "Connection", "close"]);
      response.end(value.body);
      return;
    }
    const scope = createRequestScope({ onCleanupError: error => report(options.onCleanupError, error) });
    const owned = { scope, socket: request.socket, response };
    scopes.add(owned);
    scope.closed.then(() => scopes.delete(owned));
    const disconnected = () => { if (!response.writableFinished) void scope.close("disconnected"); };
    const requestClosed = () => { if (!request.complete) disconnected(); };
    const onError = () => disconnected();
    response.on("close", disconnected); response.on("error", onError);
    request.on("close", requestClosed); request.on("error", onError);
    const timer = setTimeout(() => { void scope.close("timeout"); }, limits.timeoutMs);
    let iterator;
    let releaseStream;
    let completed = false;
    try {
      options.onScope?.(scope);
      scope.check();
      const rawHeaders = request.rawHeaders;
      if (rawHeaders.length % 2 || rawHeaders.length / 2 > limits.headers) throw failure("headers");
      const names = [], values = [];
      for (let index = 0; index < rawHeaders.length; index += 2) {
        names.push(stringFromJs(rawHeaders[index])); values.push(stringFromJs(rawHeaders[index + 1]));
      }
      const parse = body => unwrap(api.serverRequestValidate(compiledLimits, stringFromJs(request.method ?? ""),
        stringFromJs(request.url ?? ""), names, values, body), api.serverRequestValue, api.serverRequestErrors);
      parse(new Uint8Array());
      const length = request.headers["content-length"];
      if (typeof length === "string" && /^\d+$/.test(length) && BigInt(length) > BigInt(limits.requestBytes)) throw failure("requestLimit");
      if (expectContinue) response.writeContinue();
      const parsed = parse(await scope.race(readBody(request, scope)));
      scope.check();
      const authority = options.authenticate ? await scope.race(options.authenticate(scope, parsed)) : api.serverAnonymous();
      scope.check();
      const securityErrors = api.serverSecurityErrors(security, authority, parsed);
      if (!Array.isArray(securityErrors) || securityErrors.length > 1) throw new TypeError("Invalid compiled security result");
      if (securityErrors.length) throw new ServerFailure(securityErrors[0]);
      const producing = Promise.resolve().then(() => { scope.check(); return handler(scope, authority, parsed); });
      const adopt = result => {
        if (result && typeof result === "object" && Object.hasOwn(result, "response")) {
          if (result.body == null || typeof result.body[Symbol.asyncIterator] !== "function") throw failure("response");
          iterator = result.body[Symbol.asyncIterator]();
          if (!iterator || typeof iterator.next !== "function") throw failure("response");
          releaseStream = scope.acquire(() => iterator.return?.());
          return result;
        }
        return { response: result };
      };
      const result = await scope.race(producing.then(adopt));
      scope.check();
      const checked = unwrap(api.serverResponseValidate(compiledLimits, result.response), api.serverResponseValue, api.serverResponseErrors);
      const value = inspectResponse(checked);
      if (iterator && value.body.byteLength) throw failure("response");
      if (result.size !== undefined && (!Number.isSafeInteger(result.size) || result.size < 0 || !iterator)) throw failure("response");
      if (result.size > limits.responseBytes) throw failure("responseLimit");
      const noBody = request.method === "HEAD" || [204, 205, 304].includes(value.status);
      if (iterator && noBody) await scope.race(releaseStream());
      scope.check();
      const size = iterator ? result.size : value.body.byteLength;
      const headers = [...value.headers];
      if (size !== undefined && ![204, 304].includes(value.status)) headers.push("Content-Length", String(size));
      response.sendDate = false;
      response.writeHead(value.status, headers);
      if (!noBody) {
        if (iterator) {
          let bytes = 0;
          for (;;) {
            const next = await scope.race(iterator.next());
            scope.check();
            if (!next || typeof next !== "object") throw failure("response");
            if (next.done) break;
            if (!(next.value instanceof Uint8Array)) throw failure("response");
            bytes += next.value.byteLength;
            if (bytes > limits.responseBytes || (size !== undefined && bytes > size)) throw failure("responseLimit");
            await scope.race(new Promise((resolve, reject) => response.write(Buffer.from(next.value), error => error ? reject(error) : resolve())));
          }
          if (size !== undefined && bytes !== size) throw failure("response");
        } else {
          await scope.race(new Promise((resolve, reject) => response.write(Buffer.from(value.body), error => error ? reject(error) : resolve())));
        }
      }
      await scope.race(new Promise((resolve, reject) => response.end(error => error ? reject(error) : resolve())));
      completed = true;
    } catch (error) {
      const reason = scope.reason ?? (error instanceof ScopeClosedError ? error.reason : "failed");
      const name = reason === "timeout" ? "timeout" : ["cancelled", "shutdown", "disconnected"].includes(reason) ? "cancelled" : "internal";
      if (!(error instanceof ServerFailure) && !(error instanceof ScopeClosedError) && scope.reason === null) report(options.onFailure, error);
      if (response.headersSent || response.destroyed || request.socket.destroyed || ["shutdown", "disconnected"].includes(reason)) {
        response.destroy();
      } else {
        let value = failureResponses.get(name) ?? emergency;
        if (error instanceof ServerFailure && scope.reason === null) {
          try { value = inspectResponse(api.serverFailureResponse(error.failure)); } catch (cause) { report(options.onFailure, cause); }
        }
        try {
          response.sendDate = false;
          response.writeHead(value.status, [...value.headers, "Content-Length", String(value.body.byteLength), "Connection", "close"]);
          response.end(request.method === "HEAD" ? undefined : value.body);
        } catch { response.destroy(); }
      }
      void scope.close(reason);
    } finally {
      clearTimeout(timer);
      await scope.close(completed ? "completed" : "failed");
      response.removeListener("close", disconnected); response.removeListener("error", onError);
      request.removeListener("close", requestClosed); request.removeListener("error", onError);
    }
  };
  const dispatch = (request, response, expectContinue = false) => {
    void processRequest(request, response, expectContinue).catch(error => {
      report(options.onFailure, error); response.destroy();
    });
  };
  server.on("request", dispatch);
  server.on("checkContinue", (request, response) => dispatch(request, response, true));
  server.on("checkExpectation", (request, response) => {
    const value = failureResponses.get("headers");
    response.writeHead(value.status, [...value.headers, "Connection", "close"]); response.end(value.body);
  });
  server.on("error", error => report(options.onFailure, error));
  await new Promise((resolve, reject) => {
    const failed = error => { server.removeListener("listening", listening); reject(error); };
    const listening = () => { server.removeListener("error", failed); resolve(); };
    server.once("error", failed); server.once("listening", listening);
    server.listen({ port, host: options.hostname ?? "127.0.0.1" });
  });
  const address = Object.freeze({ ...server.address() });
  return Object.freeze({
    address,
    close() {
      if (closing) return closing;
      stopping = true;
      closing = (async () => {
        const listenerClosed = new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
        const finished = [...scopes].map(item => item.scope.close("shutdown"));
        const connectionsClosed = [...sockets].map(socket => new Promise(resolve => socket.once("close", resolve)));
        for (const socket of sockets) socket.destroy();
        await Promise.all([listenerClosed, ...finished, ...connectionsClosed]);
      })();
      return closing;
    },
    inspect() { return Object.freeze({ stopping, connections: sockets.size, requests: scopes.size }); },
  });
}
