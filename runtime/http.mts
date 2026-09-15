import { monotonicClock } from "./effects.mjs";
import { stringFromJs } from "./strings.mjs";

import type { Clock, EffectContext, Outcome } from "./effects.mjs";

export type HeaderPair = [string, string];
export interface HttpRequestDetail {
  url: string;
  method: string;
  permission: string | null;
  owner: EffectContext["owner"];
  signal: AbortSignal;
}
export interface HttpReader {
  read(): Promise<ReadableStreamReadResult<Uint8Array>>;
  cancel(): Promise<unknown>;
  releaseLock(): void;
}
export interface HttpResponse {
  url?: string;
  statusText?: string;
  status: number;
  type: string;
  headers: Headers;
  body?: { cancel(): Promise<unknown>; getReader(): HttpReader } | null;
}
export interface HttpOptions {
  baseURL: string | URL;
  allowedOrigins: string[] | "any";
  credentials: RequestCredentials;
  allowedHeaders?: string[];
  fetch?: (url: string, options: RequestInit) => Promise<HttpResponse>;
  headers?: HeaderPair[] | ((detail: HttpRequestDetail) => HeaderPair[] | PromiseLike<HeaderPair[]>);
  authentication?: (detail: HttpRequestDetail) => HeaderPair[] | PromiseLike<HeaderPair[]>;
}
export type HttpOriginPolicy = readonly ["same-origin"] | readonly ["any"] | readonly ["allowed", readonly string[]];

export interface HttpApi<Operation = unknown, Value = unknown, Failure = unknown> {
  remoteMethod(operation: Operation): string;
  remoteTarget(operation: Operation): string;
  remoteTargetLimit(operation: Operation): bigint;
  remoteBody(operation: Operation): Uint8Array;
  remoteContentType?(operation: Operation): string;
  remoteRequestLimit?(operation: Operation): bigint;
  remoteHeaderLimit?(operation: Operation): bigint;
  remoteHeaders?(operation: Operation): HeaderPair[];
  remoteCredentials?(operation: Operation): RequestCredentials;
  remoteRedirect?(operation: Operation): RequestRedirect;
  remoteOriginPolicy?(operation: Operation): HttpOriginPolicy;
  remoteResponseLimit(operation: Operation): bigint;
  remoteTimeout(operation: Operation): bigint;
  remoteAttempts(operation: Operation): bigint;
  remoteRetry(operation: Operation): string;
  remoteKey(operation: Operation): string[];
  remoteCancellation(operation: Operation): string;
  remoteAuthentication(operation: Operation): string[];
  remoteResponseMake(status: bigint, headers: string | HeaderPair[], body: Uint8Array, metadata?: { url: string; statusText: string; responseType: string }): Value;
  remoteCancelled(): Failure;
  remoteTimeoutFailure(): Failure;
  remoteNetwork(message: string): Failure;
  remoteResponseLimitFailure(limit: bigint): Failure;
  remotePolicyFailure(message: string): Failure;
}

export class HttpPolicyError extends Error {
  constructor(message: string) { super(message); this.name = "HttpPolicyError"; }
}

const positive = (value: bigint, name: string, maximum = Number.MAX_SAFE_INTEGER) => {
  if (typeof value !== "bigint" || value < 1n || value > BigInt(maximum)) throw new HttpPolicyError(`Invalid ${name}`);
  return Number(value);
};
const forbidden = new Set(["accept", "content-type", "content-length", "cookie", "cookie2", "host", "origin", "referer",
  "connection", "keep-alive", "transfer-encoding", "upgrade", "te", "trailer", "expect", "accept-encoding",
  "accept-charset", "access-control-request-method", "access-control-request-headers", "idempotency-key"]);
const browserHeaders = new Set(["accept-charset", "accept-encoding", "access-control-request-headers",
  "access-control-request-method", "connection", "content-length", "cookie", "cookie2", "date", "dnt", "expect",
  "host", "keep-alive", "origin", "referer", "set-cookie", "te", "trailer", "transfer-encoding", "upgrade", "via",
  "permissions-policy", "user-agent"]);
const token = /^[!#$%&'*+.^_`|~0-9a-z-]+$/i;
const headerBytes = (headers: HeaderPair[]) => headers.reduce((size, [name, value]) =>
  size + new TextEncoder().encode(name).length + new TextEncoder().encode(value).length + 4, 0);
const validHeader = (name: string, value: string) => token.test(name) && !browserHeaders.has(name) &&
  !name.startsWith("sec-") && !name.startsWith("proxy-") && /^[\t\x20-\x7e\x80-\xff]*$/.test(value) &&
  !(["x-http-method", "x-http-method-override", "x-method-override"].includes(name) &&
    value.split(",").some(method => ["CONNECT", "TRACE", "TRACK"].includes(method.trim().toUpperCase())));

function requestHeaders(supplied: HeaderPair[], maximum: number) {
  if (!Array.isArray(supplied)) throw new HttpPolicyError("Headers must be explicit name/value pairs");
  const headers = new Headers();
  for (const pair of supplied) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || typeof pair[1] !== "string" ||
        !validHeader(pair[0].toLowerCase(), pair[1])) throw new HttpPolicyError("Invalid request header");
    if (pair[0].toLowerCase() === "idempotency-key" && headers.has(pair[0])) throw new HttpPolicyError("Duplicate idempotency key");
    headers.append(pair[0], pair[1]);
  }
  if (headerBytes(supplied) > maximum) throw new HttpPolicyError("Request headers exceed the byte limit");
  return headers;
}

export function createHttpInterpreter<Operation, Value, Failure>(api: HttpApi<Operation, Value, Failure>, options: HttpOptions = {} as HttpOptions) {
  return createInterpreter(api, options, false);
}

export function createHttpClientInterpreter<Operation, Value, Failure>(api: HttpApi<Operation, Value, Failure>, options: HttpOptions = {} as HttpOptions) {
  return createInterpreter(api, options, true);
}

function createInterpreter<Operation, Value, Failure>(api: HttpApi<Operation, Value, Failure>, options: HttpOptions, general: boolean) {
  const base = new URL(options.baseURL);
  if (!["http:", "https:"].includes(base.protocol) || base.username || base.password || base.search || base.hash || base.pathname !== "/") {
    throw new HttpPolicyError("The HTTP base must be an HTTP origin without credentials, query, or fragment");
  }
  if (options.allowedOrigins !== "any" && (!Array.isArray(options.allowedOrigins) || !options.allowedOrigins.includes(base.origin) ||
      options.allowedOrigins.some(origin => new URL(origin).origin !== origin ||
        !["http:", "https:"].includes(new URL(origin).protocol)))) throw new HttpPolicyError("Explicit allowed origins are required");
  if (!["omit", "same-origin", "include"].includes(options.credentials)) throw new HttpPolicyError("Explicit credential mode is required");
  const allowedHeaders = new Set((options.allowedHeaders ?? []).map(name => name.toLowerCase()));
  const fetch = options.fetch ?? globalThis.fetch;
  if (typeof fetch !== "function") throw new HttpPolicyError("Fetch is required");
  const additionalHeaders = (headers: Headers, supplied: HeaderPair[]) => {
    if (!Array.isArray(supplied)) throw new HttpPolicyError("Headers must be explicit name/value pairs");
    if (supplied.length > 32) throw new HttpPolicyError("Too many request headers");
    for (const pair of supplied) {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || typeof pair[1] !== "string") throw new HttpPolicyError("Invalid header pair");
      const name = pair[0].toLowerCase();
      if (!(general ? validHeader(name, pair[1]) : token.test(name) && !forbidden.has(name) && !name.startsWith("sec-") && !name.startsWith("proxy-")) ||
          !allowedHeaders.has(name) || headers.has(name)) throw new HttpPolicyError("Request header is not permitted");
      if (!general && (pair[1].length > 4096 || !/^[\x20-\x7e]*$/.test(pair[1]))) throw new HttpPolicyError("Invalid request header value");
      headers.set(name, pair[1]);
    }
  };
  return Object.freeze({
    run(operation: Operation, context: EffectContext = {}) {
      const controller = new AbortController();
      const clock: Clock = context.clock ?? monotonicClock;
      let timer: unknown;
      let stopReason: Failure | undefined;
      let finished = false;
      let activeReader: HttpReader | undefined;
      const cancelReader = () => {
        const reader = activeReader;
        if (!reader) return;
        activeReader = undefined;
        try { Promise.resolve(reader.cancel()).catch(() => {}); } catch {}
        try { reader.releaseLock(); } catch {}
      };
      let stopped!: (value: Outcome<Value, Failure>) => void;
      const interrupted = new Promise<Outcome<Value, Failure>>(resolve => { stopped = resolve; });
      const stop = (reason: Failure) => {
        if (finished || stopReason) return;
        stopReason = reason;
        controller.abort();
        cancelReader();
        stopped({ ok: false, error: reason });
      };
      const cancel = () => stop(api.remoteCancelled());
      const execute = async (): Promise<Outcome<Value, Failure> | undefined> => {
        try {
          let method = stringFromJs(api.remoteMethod(operation));
          const target = stringFromJs(api.remoteTarget(operation));
          const targetLimit = positive(api.remoteTargetLimit(operation), "target byte limit");
          const relative = target.startsWith("/") && !target.startsWith("//");
          if ((!relative && !(general && /^https?:\/\//i.test(target))) || target.includes("#") || target.includes("\\") ||
              (general && /[\x00-\x20\x7f]/.test(target)) ||
              new TextEncoder().encode(target).length > targetLimit) throw new HttpPolicyError("Invalid HTTP request target");
          let url;
          try { url = new URL(target, base); } catch { throw new HttpPolicyError("Invalid HTTP request target"); }
          if ((options.allowedOrigins !== "any" && !options.allowedOrigins.includes(url.origin)) || (!general && url.origin !== base.origin) ||
              (general && !relative && new TextEncoder().encode(url.href).length > targetLimit) ||
              (relative && (general ? url.href !== base.origin + target : url.pathname + url.search !== target)) ||
              url.username || url.password) throw new HttpPolicyError("Request target is not permitted");
          const originPolicy = general ? api.remoteOriginPolicy?.(operation) : undefined;
          if (originPolicy?.[0] === "same-origin" && url.origin !== base.origin ||
              originPolicy?.[0] === "allowed" && !originPolicy[1].includes(url.origin)) throw new HttpPolicyError("Request target is outside its origin policy");
          const credentials = general ? api.remoteCredentials?.(operation) ?? options.credentials : options.credentials;
          const credentialRank = { omit: 0, "same-origin": 1, include: 2 };
          if (!(credentials in credentialRank) || credentialRank[credentials] > credentialRank[options.credentials]) {
            throw new HttpPolicyError("Request credentials exceed the host policy");
          }
          const redirect = general ? api.remoteRedirect?.(operation) ?? "error" : "error";
          if (!["follow", "error", "manual"].includes(redirect) ||
              redirect === "follow" && (originPolicy?.[0] !== "any" || options.allowedOrigins !== "any")) {
            throw new HttpPolicyError("Redirect follow requires unrestricted request and host origins");
          }
          if (general) {
            if (!token.test(method) || ["CONNECT", "TRACE", "TRACK"].includes(method.toUpperCase())) throw new HttpPolicyError("Unsupported HTTP method");
            if (["DELETE", "GET", "HEAD", "OPTIONS", "POST", "PUT"].includes(method.toUpperCase())) method = method.toUpperCase();
          } else if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) throw new HttpPolicyError("Unsupported HTTP method");
          const body = api.remoteBody(operation);
          const contentType = general ? undefined : stringFromJs(api.remoteContentType!(operation));
          const bodyless = method === "GET" || method === "HEAD";
          if (!(body instanceof Uint8Array) || (general ? bodyless && body.length !== 0 :
              method === "GET" ? body.length !== 0 || contentType !== "" : contentType !== "application/json; charset=utf-8")) {
            throw new HttpPolicyError("Invalid request body representation");
          }
          if (general && body.length > positive(api.remoteRequestLimit!(operation), "request byte limit")) throw new HttpPolicyError("Request body exceeds the byte limit");
          const requestBody = bodyless ? undefined : body.slice();
          const headerLimit = general ? positive(api.remoteHeaderLimit!(operation), "header byte limit") : undefined;
          const headers = general ? requestHeaders(api.remoteHeaders!(operation), headerLimit!) : new Headers({ Accept: "application/json" });
          const limit = positive(api.remoteResponseLimit(operation), "response byte limit");
          const timeout = positive(api.remoteTimeout(operation), "timeout", 2147483647);
          const attempts = positive(api.remoteAttempts(operation), "retry attempts", 5);
          const retry = api.remoteRetry(operation);
          const keys = general ? headers.has("Idempotency-Key") ? [headers.get("Idempotency-Key")!] : [] : api.remoteKey(operation);
          const read = method === "GET" || (general && ["HEAD", "OPTIONS"].includes(method));
          if (!Array.isArray(keys) || keys.length > 1 || !["never", "read", "keyed"].includes(retry) ||
              (retry === "never" && attempts !== 1) || (retry === "read" && !read) ||
              (retry === "keyed" ? read || keys.length !== 1 || !/^[A-Za-z0-9_.-]{1,128}$/.test(keys[0]) : !general && keys.length !== 0)) {
            throw new HttpPolicyError("Invalid retry or idempotency configuration");
          }
          if (api.remoteCancellation(operation) !== "abort") throw new HttpPolicyError("Unsupported cancellation policy");
          const permissions = api.remoteAuthentication(operation);
          if (!Array.isArray(permissions) || permissions.length > 1 || permissions.some(value => typeof value !== "string" || !value)) throw new HttpPolicyError("Invalid authentication requirement");
          if (permissions.length && typeof options.authentication !== "function") throw new HttpPolicyError("The endpoint requires an authentication provider");
          if (context.signal?.aborted || context.isActive?.() === false) { cancel(); return { ok: false, error: stopReason! }; }
          context.signal?.addEventListener("abort", cancel, { once: true });
          timer = clock.setTimeout(() => stop(api.remoteTimeoutFailure()), timeout);
          const detail = Object.freeze({ url: url.href, method, permission: permissions[0] ?? null, owner: context.owner, signal: controller.signal });
          if (!general && method !== "GET") headers.set("Content-Type", contentType!);
          if (!general && keys.length) headers.set("Idempotency-Key", keys[0]);
          if (options.headers) additionalHeaders(headers, typeof options.headers === "function" ? await options.headers(detail) : options.headers);
          if (stopReason) return { ok: false, error: stopReason };
          if (permissions.length) additionalHeaders(headers, await options.authentication!(detail));
          if (general && headerBytes(Array.from(headers)) > headerLimit!) throw new HttpPolicyError("Request headers exceed the byte limit");
          for (let attempt = 1; attempt <= attempts; attempt++) {
            if (context.isActive?.() === false) cancel();
            if (stopReason) return { ok: false, error: stopReason };
            let response;
            try {
              response = await fetch(url.href, { method, body: requestBody, headers, signal: controller.signal,
                credentials, mode: originPolicy?.[0] === "same-origin" ? "same-origin" : "cors", redirect, cache: "no-store", referrerPolicy: "strict-origin-when-cross-origin" });
            } catch (error) {
              if (stopReason) return { ok: false, error: stopReason };
              if (attempt < attempts) continue;
              return { ok: false, error: api.remoteNetwork(stringFromJs(String((error as { message?: unknown } | null)?.message ?? error))) };
            }
            if (stopReason) { await response.body?.cancel(); return { ok: false, error: stopReason! }; }
            const filtered = ["error", "opaque", "opaqueredirect"].includes(response.type);
            if (!Number.isInteger(response.status) || !(general && filtered ? response.status === 0 : response.status >= 200 && response.status <= 599) ||
                !["basic", "cors", "default", "error", "opaque", "opaqueredirect"].includes(response.type)) {
              await response.body?.cancel();
              throw new HttpPolicyError("The response status is unavailable");
            }
            const responseHeaders = general ? Array.from(response.headers) : undefined;
            if (general && headerBytes(responseHeaders!) > headerLimit!) {
              await response.body?.cancel();
              throw new HttpPolicyError("Response headers exceed the byte limit");
            }
            const encoded = response.headers.get("content-encoding");
            const length = response.type === "cors" || (encoded && encoded.trim().toLowerCase() !== "identity") ||
              (general && (method === "HEAD" || [204, 205, 304].includes(response.status))) ? null : response.headers.get("content-length");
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
            return { ok: true, value: api.remoteResponseMake(BigInt(response.status),
              general ? responseHeaders! : stringFromJs(response.headers.get("content-type") ?? ""), bytes,
              { url: response.url ?? "", statusText: response.statusText ?? "", responseType: response.type }) };
          }
        } catch (error) {
          return { ok: false, error: stopReason ?? (error instanceof HttpPolicyError
            ? api.remotePolicyFailure(error.message) : api.remoteNetwork(stringFromJs(String((error as { message?: unknown } | null)?.message ?? error)))) };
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
