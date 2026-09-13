import { WORKER_MAX_BYTES, boundedInteger } from "./worker-protocol.mjs";

export interface OwnedBuffer {
  copy(): Uint8Array<ArrayBuffer>;
  readonly byteLength: number;
  readonly transferred: boolean;
}
export interface MessageDestination {
  postMessage(message: unknown, transfer: ArrayBuffer[]): void;
}
const storage = new WeakMap<OwnedBuffer, { buffer: ArrayBuffer; sent: boolean }>();

function state(handle: OwnedBuffer) {
  const entry = storage.get(handle);
  if (!entry || entry.sent) throw new TypeError("Worker transfer storage is unavailable");
  try { new Uint8Array(entry.buffer); } catch { throw new TypeError("Worker transfer storage is detached"); }
  return entry;
}

export function copyOwnedBuffer(bytes: Uint8Array, limit = WORKER_MAX_BYTES): OwnedBuffer {
  boundedInteger(limit, "byte limit", WORKER_MAX_BYTES);
  if (!(bytes instanceof Uint8Array) || bytes.byteLength > limit ||
      (typeof SharedArrayBuffer !== "undefined" && bytes.buffer instanceof SharedArrayBuffer)) {
    throw new TypeError("Worker transport requires bounded ordinary bytes");
  }
  const copy = bytes.slice();
  const handle: OwnedBuffer = Object.freeze({
    copy() { return new Uint8Array(state(handle).buffer).slice(); },
    get byteLength() { return state(handle).buffer.byteLength; },
    get transferred() { return storage.get(handle)!.sent; },
  });
  storage.set(handle, { buffer: copy.buffer as ArrayBuffer, sent: false });
  return handle;
}

export function sendOwnedBuffer(destination: MessageDestination, envelope: { [key: string]: unknown }, handle: OwnedBuffer, transfer = false) {
  const entry = state(handle);
  const pending: unknown[] = [envelope];
  const seen = new Set<object>();
  let count = 0;
  while (pending.length) {
    if (++count > 128) throw new TypeError("Worker envelope is too large");
    const value = pending.pop();
    if (value === null || ["boolean", "bigint"].includes(typeof value)) continue;
    if (typeof value === "string" && value.length <= 1024) continue;
    if (typeof value === "number" && Number.isFinite(value)) continue;
    if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype || seen.has(value)) {
      throw new TypeError("Worker envelope contains unsupported values");
    }
    if (Reflect.ownKeys(value).some(key => typeof key !== "string")) {
      throw new TypeError("Worker envelope contains unsupported keys");
    }
    seen.add(value);
    for (const property of Object.values(Object.getOwnPropertyDescriptors(value))) {
      if (!Object.hasOwn(property, "value")) throw new TypeError("Worker envelope contains accessors");
      pending.push(property.value);
    }
  }
  const bytes = new Uint8Array(entry.buffer);
  destination.postMessage({ ...envelope, body: bytes }, transfer ? [entry.buffer] : []);
  if (transfer) entry.sent = true;
}
