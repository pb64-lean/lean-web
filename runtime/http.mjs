import { monotonicClock } from "./effects.mjs";
import { stringFromJs } from "./strings.mjs";

export class HttpPolicyError extends Error {
  constructor(message) { super(message); this.name = "HttpPolicyError"; }
}

const positive = (value, name, maximum = Number.MAX_SAFE_INTEGER) => {
  if (typeof value !== "bigint" || value < 1n || value > BigInt(maximum)) throw new HttpPolicyError(`Invalid ${name}`);
  return Number(value);
};
const forbidden = new Set(["accept", "content-type", "content-length", "cookie", "cookie2", "host", "origin", "referer",
  "connection", "keep-alive", "transfer-encoding", "upgrade", "te", "trailer", "expect", "accept-encoding",
  "accept-charset", "access-control-request-method", "access-control-request-headers", "idempotency-key"]);

export function createHttpInterpreter(api, options = {}) {
  const base = new URL(options.baseURL);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
    throw new HttpPolicyError("The HTTP base must be an HTTP origin without credentials, query, or fragment");
  }
  if (!Array.isArray(options.allowedOrigins) || !options.allowedOrigins.includes(base.origin) ||
      options.allowedOrigins.some(origin => new URL(origin).origin !== origin)) throw new HttpPolicyError("Explicit allowed origins are required");
  if (!["omit", "same-origin", "include"].includes(options.credentials)) throw new HttpPolicyError("Explicit credential mode is required");
  const allowedHeaders = new Set((options.allowedHeaders ?? []).map(name => name.toLowerCase()));
  const fetch = options.fetch ?? globalThis.fetch;
  if (typeof fetch !== "function") throw new HttpPolicyError("Fetch is required");
  const additionalHeaders = (headers, supplied) => {
    if (!Array.isArray(supplied)) throw new HttpPolicyError("Headers must be explicit name/value pairs");
    if (supplied.length > 32) throw new HttpPolicyError("Too many request headers");
    for (const pair of supplied) {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || typeof pair[1] !== "string") throw new HttpPolicyError("Invalid header pair");
      const name = pair[0].toLowerCase();
      if (!/^[!#$%&'*+.^_`|~0-9a-z-]+$/.test(name) || forbidden.has(name) || name.startsWith("sec-") || name.startsWith("proxy-") ||
          !allowedHeaders.has(name) || headers.has(name)) throw new HttpPolicyError("Request header is not permitted");
      if (pair[1].length > 4096 || !/^[\x20-\x7e]*$/.test(pair[1])) throw new HttpPolicyError("Invalid request header value");
      headers.set(name, pair[1]);
    }
  };
  return Object.freeze({
    run(operation, context = {}) {
      const controller = new AbortController();
      const clock = context.clock ?? monotonicClock;
      let timer;
      let stopReason;
      let finished = false;
      let activeReader;
      const cancelReader = () => {
        const reader = activeReader;
        if (!reader) return;
        activeReader = undefined;
        try { Promise.resolve(reader.cancel()).catch(() => {}); } catch {}
        try { reader.releaseLock(); } catch {}
      };
      let stopped;
      const interrupted = new Promise(resolve => { stopped = resolve; });
      const stop = reason => {
        if (finished || stopReason) return;
        stopReason = reason;
        controller.abort();
        cancelReader();
        stopped({ ok: false, error: reason });
      };
      const cancel = () => stop(api.remoteCancelled());
      const execute = async () => {
        try {
          const method = stringFromJs(api.remoteMethod(operation));
          const target = stringFromJs(api.remoteTarget(operation));
          const targetLimit = positive(api.remoteTargetLimit(operation), "target byte limit");
          if (!target.startsWith("/") || target.startsWith("//") || target.includes("#") || target.includes("\\") ||
              new TextEncoder().encode(target).length > targetLimit) throw new HttpPolicyError("Invalid origin-relative request target");
          const url = new URL(target, base);
          if (url.origin !== base.origin || url.pathname + url.search !== target || url.username || url.password) throw new HttpPolicyError("Request target is not canonical");
          if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new HttpPolicyError("Unsupported HTTP method");
          const body = api.remoteBody(operation);
          const contentType = stringFromJs(api.remoteContentType(operation));
          if (!(body instanceof Uint8Array) || (method === "GET" ? body.length !== 0 || contentType !== "" : contentType !== "application/json; charset=utf-8")) {
            throw new HttpPolicyError("Invalid request body representation");
          }
          const requestBody = method === "GET" ? undefined : body.slice();
          const limit = positive(api.remoteResponseLimit(operation), "response byte limit");
          const timeout = positive(api.remoteTimeout(operation), "timeout", 2147483647);
          const attempts = positive(api.remoteAttempts(operation), "retry attempts", 5);
          const retry = api.remoteRetry(operation);
          const keys = api.remoteKey(operation);
          if (!Array.isArray(keys) || keys.length > 1 || !["never", "read", "keyed"].includes(retry) ||
              (retry === "never" && attempts !== 1) || (retry === "read" && method !== "GET") ||
              (retry === "keyed" ? method === "GET" || keys.length !== 1 || !/^[A-Za-z0-9_.-]{1,128}$/.test(keys[0]) : keys.length !== 0)) {
            throw new HttpPolicyError("Invalid retry or idempotency configuration");
          }
          if (api.remoteCancellation(operation) !== "abort") throw new HttpPolicyError("Unsupported cancellation policy");
          const permissions = api.remoteAuthentication(operation);
          if (!Array.isArray(permissions) || permissions.length > 1 || permissions.some(value => typeof value !== "string" || !value)) throw new HttpPolicyError("Invalid authentication requirement");
          if (permissions.length && typeof options.authentication !== "function") throw new HttpPolicyError("The endpoint requires an authentication provider");
          if (context.signal?.aborted || context.isActive?.() === false) { cancel(); return { ok: false, error: stopReason }; }
          context.signal?.addEventListener("abort", cancel, { once: true });
          timer = clock.setTimeout(() => stop(api.remoteTimeoutFailure()), timeout);
          const detail = Object.freeze({ url: url.href, method, permission: permissions[0] ?? null, owner: context.owner, signal: controller.signal });
          const headers = new Headers({ Accept: "application/json" });
          if (method !== "GET") headers.set("Content-Type", contentType);
          if (keys.length) headers.set("Idempotency-Key", keys[0]);
          if (options.headers) additionalHeaders(headers, typeof options.headers === "function" ? await options.headers(detail) : options.headers);
          if (stopReason) return { ok: false, error: stopReason };
          if (permissions.length) additionalHeaders(headers, await options.authentication(detail));
          for (let attempt = 1; attempt <= attempts; attempt++) {
            if (context.isActive?.() === false) cancel();
            if (stopReason) return { ok: false, error: stopReason };
            let response;
            try {
              response = await fetch(url.href, { method, body: requestBody, headers, signal: controller.signal,
                credentials: options.credentials, mode: "cors", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer" });
            } catch (error) {
              if (stopReason) return { ok: false, error: stopReason };
              if (attempt < attempts) continue;
              return { ok: false, error: api.remoteNetwork(stringFromJs(String(error?.message ?? error))) };
            }
            if (stopReason) { await response.body?.cancel(); return { ok: false, error: stopReason }; }
            if (!Number.isInteger(response.status) || response.status < 200 || response.status > 599 || response.type === "opaque" || response.type === "opaqueredirect") {
              await response.body?.cancel();
              throw new HttpPolicyError("The response status is unavailable");
            }
            const length = response.headers.get("content-length");
            if (length && /^[0-9]+$/.test(length) && BigInt(length) > BigInt(limit)) {
              await response.body?.cancel();
              return { ok: false, error: api.remoteResponseLimitFailure(BigInt(limit)) };
            }
            const chunks = [];
            let size = 0;
            const reader = response.body?.getReader();
            if (reader) {
              activeReader = reader;
              try {
                for (;;) {
                  if (stopReason) return { ok: false, error: stopReason };
                  const { done, value } = await reader.read();
                  if (stopReason) return { ok: false, error: stopReason };
                  if (done) break;
                  if (!(value instanceof Uint8Array)) throw new HttpPolicyError("Invalid response byte chunk");
                  size += value.byteLength;
                  if (size > limit) {
                    cancelReader();
                    return { ok: false, error: api.remoteResponseLimitFailure(BigInt(limit)) };
                  }
                  chunks.push(value.slice());
                }
              } catch (error) {
                cancelReader();
                throw error;
              } finally {
                if (activeReader === reader) { activeReader = undefined; reader.releaseLock(); }
              }
            }
            const bytes = new Uint8Array(size);
            let offset = 0;
            for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
            return { ok: true, value: api.remoteResponseMake(BigInt(response.status), stringFromJs(response.headers.get("content-type") ?? ""), bytes) };
          }
        } catch (error) {
          return { ok: false, error: stopReason ?? (error instanceof HttpPolicyError
            ? api.remotePolicyFailure(error.message) : api.remoteNetwork(stringFromJs(String(error?.message ?? error)))) };
        }
      };
      const promise = Promise.race([execute(), interrupted]).finally(() => {
        finished = true;
        if (timer !== undefined) clock.clearTimeout(timer);
        context.signal?.removeEventListener("abort", cancel);
      });
      return Object.freeze({ promise, cancel });
    },
  });
}
