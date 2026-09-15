import { createHttpClientInterpreter, createHttpInterpreter } from "./http.mjs";

import type { EffectContext } from "./effects.mjs";
import type { HeaderPair, HttpApi, HttpOptions, HttpOriginPolicy } from "./http.mjs";

interface EncodedHttpOperation {
  format: number;
  method: string;
  target: string;
  contentType?: string;
  body: string;
  keys?: string[];
  permissions: string[];
  timeout: string;
  cancellation: string;
  retry: string;
  attempts: string;
  responseLimit: string;
  targetLimit: string;
  requestLimit?: string;
  headerLimit?: string;
  headers?: HeaderPair[];
  credentials?: RequestCredentials;
  redirect?: RequestRedirect;
  originPolicy?: HttpOriginPolicy;
}
interface HttpOperation extends Omit<EncodedHttpOperation, "body" | "timeout" | "attempts" | "responseLimit" | "targetLimit" | "requestLimit" | "headerLimit"> {
  body: Uint8Array;
  timeout: bigint;
  attempts: bigint;
  responseLimit: bigint;
  targetLimit: bigint;
  requestLimit?: bigint;
  headerLimit?: bigint;
}

const fields = ["format", "method", "target", "contentType", "body", "keys", "permissions", "timeout",
  "cancellation", "retry", "attempts", "responseLimit", "targetLimit"];
const clientFields = ["format", "method", "target", "headers", "body", "permissions", "timeout",
  "cancellation", "retry", "attempts", "responseLimit", "targetLimit", "requestLimit", "headerLimit", "credentials", "redirect", "originPolicy"];
const decimal = (value: unknown): value is string => typeof value === "string" && /^(?:0|[1-9][0-9]*)$/.test(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.length <= 1 && value.every(item => typeof item === "string");
const digits = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, "0"));
const hex = (bytes: Uint8Array) => {
  const chunks = [];
  for (let start = 0; start < bytes.length; start += 4096) {
    chunks.push(Array.from(bytes.subarray(start, start + 4096), byte => digits[byte]).join(""));
  }
  return chunks.join("");
};

function decodeOperation(text: unknown, general = false): HttpOperation {
  if (typeof text !== "string") throw new TypeError("HTTP provider expects an encoded operation");
  const value = JSON.parse(text) as EncodedHttpOperation;
  const names = general ? clientFields : fields;
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== names.length ||
      Object.keys(value).some(name => !names.includes(name)) || value.format !== (general ? 3 : 1) ||
      ["method", "target", "cancellation", "retry"].some(name => typeof (value as unknown as { [key: string]: unknown })[name] !== "string") ||
      ["timeout", "attempts", "responseLimit", "targetLimit", ...(general ? ["requestLimit", "headerLimit"] : [])].some(name => !decimal((value as unknown as { [key: string]: unknown })[name])) ||
      (general ? !Array.isArray(value.headers) || value.headers.some(pair => !Array.isArray(pair) || pair.length !== 2 ||
        pair.some(item => typeof item !== "string")) : typeof value.contentType !== "string" || !strings(value.keys)) ||
      !strings(value.permissions) || typeof value.body !== "string" ||
      !/^(?:[0-9a-f]{2})*$/.test(value.body)) throw new TypeError("Invalid HTTP provider operation");
  if (general && (!["omit", "same-origin", "include"].includes(value.credentials!) ||
      !["follow", "error", "manual"].includes(value.redirect!) || !Array.isArray(value.originPolicy) ||
      !(value.originPolicy.length === 1 && ["same-origin", "any"].includes(value.originPolicy[0]) ||
        value.originPolicy.length === 2 && value.originPolicy[0] === "allowed" && Array.isArray(value.originPolicy[1]) &&
        value.originPolicy[1].length > 0 && value.originPolicy[1].length <= 64 && value.originPolicy[1].every(origin => {
          try { const url = new URL(origin); return ["http:", "https:"].includes(url.protocol) && url.origin === origin; }
          catch { return false; }
        })))) throw new TypeError("Invalid HTTP client browser policy");
  const body = new Uint8Array(value.body.length / 2);
  for (let index = 0; index < body.length; index++) body[index] = Number.parseInt(value.body.slice(index * 2, index * 2 + 2), 16);
  return Object.freeze({ ...value, body, timeout: BigInt(value.timeout), attempts: BigInt(value.attempts),
    responseLimit: BigInt(value.responseLimit), targetLimit: BigInt(value.targetLimit),
    ...(general ? { requestLimit: BigInt(value.requestLimit!), headerLimit: BigInt(value.headerLimit!) } : {}) }) as HttpOperation;
}

const transport = Object.freeze<HttpApi<HttpOperation, string, string>>({
  remoteMethod: operation => operation.method,
  remoteTarget: operation => operation.target,
  remoteContentType: operation => operation.contentType!,
  remoteBody: operation => operation.body,
  remoteKey: operation => operation.keys!,
  remoteAuthentication: operation => operation.permissions,
  remoteTimeout: operation => operation.timeout,
  remoteCancellation: operation => operation.cancellation,
  remoteRetry: operation => operation.retry,
  remoteAttempts: operation => operation.attempts,
  remoteResponseLimit: operation => operation.responseLimit,
  remoteTargetLimit: operation => operation.targetLimit,
  remoteResponseMake: (status, contentType, body) => JSON.stringify(["response", String(status), contentType, hex(body)]),
  remoteNetwork: message => JSON.stringify(["network", message]),
  remoteTimeoutFailure: () => JSON.stringify(["timeout"]),
  remoteCancelled: () => JSON.stringify(["cancelled"]),
  remoteResponseLimitFailure: limit => JSON.stringify(["responseLimit", String(limit)]),
  remotePolicyFailure: message => JSON.stringify(["policy", message]),
});

export function createHttpProvider(_api: unknown, configuration: HttpOptions) {
  const interpreter = createHttpInterpreter(transport, configuration);
  return Object.freeze({ run(encoded: string, context?: EffectContext) { return interpreter.run(decodeOperation(encoded), context); } });
}

export function createHttpClientProvider(_api: unknown, configuration: HttpOptions) {
  const interpreter = createHttpClientInterpreter({ ...transport,
    remoteHeaders: operation => operation.headers!,
    remoteRequestLimit: operation => operation.requestLimit!,
    remoteHeaderLimit: operation => operation.headerLimit!,
    remoteCredentials: operation => operation.credentials!,
    remoteRedirect: operation => operation.redirect!,
    remoteOriginPolicy: operation => operation.originPolicy!,
    remoteResponseMake: (status, headers, body, metadata) => JSON.stringify(["response", String(status), headers, hex(body),
      metadata!.url, metadata!.statusText, metadata!.responseType]),
  }, configuration);
  return Object.freeze({ run(encoded: string, context?: EffectContext) { return interpreter.run(decodeOperation(encoded, true), context); } });
}
