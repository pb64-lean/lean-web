import { WORKER_PROTOCOL, WORKER_MAX_BYTES, boundedInteger, plain, identifier, ordinaryBytes, packet, procedureName, profile } from "./worker-protocol.mjs";
import { copyOwnedBuffer, sendOwnedBuffer } from "./worker-transfer.mjs";

import type { WorkerEvent } from "./worker.mjs";

export interface WorkerServerApi<Service = unknown, Result = unknown> {
  __leanWebProfile: unknown;
  workerServiceName(service: Service): string;
  workerServiceRequestLimit(service: Service): bigint | number;
  workerServiceResponseLimit(service: Service): bigint | number;
  workerServiceRun(service: Service, bytes: Uint8Array): Result;
  workerResultKind(result: Result): string;
  workerResultBody(result: Result): Uint8Array;
}
export interface WorkerServerEndpoint {
  addEventListener(type: string, listener: (event: WorkerEvent) => void): void;
  removeEventListener(type: string, listener: (event: WorkerEvent) => void): void;
  postMessage(message: unknown, transfer?: ArrayBuffer[]): void;
  close?(): void;
}
export function startWorkerServer<Service, Result>(api: WorkerServerApi<Service, Result>, services: Service[], { endpoint = globalThis as unknown as WorkerServerEndpoint, onFailure = (_error: unknown) => {} }: { endpoint?: WorkerServerEndpoint; onFailure?: (error: unknown) => void } = {}) {
  if (!profile(api.__leanWebProfile) || !Array.isArray(services) || services.length > 256) throw new TypeError("Invalid compiled worker module");
  const table = new Map();
  for (const service of services) {
    const name = api.workerServiceName(service);
    if (!procedureName(name) || table.has(name)) throw new TypeError("Invalid or duplicate worker procedure");
    const requestBytes = boundedInteger(api.workerServiceRequestLimit(service), "request byte limit", WORKER_MAX_BYTES);
    const responseBytes = boundedInteger(api.workerServiceResponseLimit(service), "response byte limit", WORKER_MAX_BYTES);
    table.set(name, { service, requestBytes, responseBytes });
  }
  let session: string | undefined;
  let request = -1n;
  let closed = false;
  const fail = (error: unknown, failure = "protocol") => {
    if (closed) return;
    closed = true;
    endpoint.removeEventListener("message", receive);
    endpoint.removeEventListener("messageerror", messageError);
    if (session) {
      try { endpoint.postMessage({ version: WORKER_PROTOCOL, kind: "fatal", session, failure }); } catch {}
    }
    try { onFailure(error); } finally { endpoint.close?.(); }
  };
  const messageError = () => fail(new TypeError("Worker request could not be decoded"), "clone");
  const receive = (event: WorkerEvent) => {
    if (closed) return;
    try {
      const value = event.data;
      if (!session) {
        if (!plain(value, ["version", "kind", "session"]) || value.version !== WORKER_PROTOCOL ||
            value.kind !== "hello" || !identifier(value.session)) throw new TypeError("Invalid worker initialization");
        session = value.session;
        endpoint.postMessage({ version: WORKER_PROTOCOL, kind: "ready", session,
          profile: api.__leanWebProfile, procedures: [...table.keys()] });
        return;
      }
      if (!packet(value, "request", ["name", "transfer", "body"]) || !procedureName(value.name) ||
          !["copy", "move"].includes(value.transfer as string) || !ordinaryBytes(value.body) ||
          value.body.byteLength > WORKER_MAX_BYTES) {
        fail(new TypeError("Invalid worker request")); return;
      }
      if (value.id.session !== session || value.id.request <= request) return;
      request = value.id.request;
      const service = table.get(value.name);
      let status = "protocol";
      let body: Uint8Array = new Uint8Array();
      if (service) {
        if (value.body.byteLength > service.requestBytes) status = "codec";
        else {
          const result = api.workerServiceRun(service.service, value.body);
          status = api.workerResultKind(result);
          body = api.workerResultBody(result);
          if (!ordinaryBytes(body) || body.byteLength > service.responseBytes) {
            status = "codec"; body = new Uint8Array();
          }
        }
      }
      const owned = copyOwnedBuffer(body);
      sendOwnedBuffer(endpoint, { version: WORKER_PROTOCOL, kind: "result", id: value.id, status }, owned, value.transfer === "move");
    } catch (error) {
      const failure = (error as { name?: unknown } | null)?.name === "DataCloneError" ? "clone" : "crashed";
      try {
        if (packet(event.data, "request", ["name", "transfer", "body"]) && event.data.id.session === session) {
          endpoint.postMessage({ version: WORKER_PROTOCOL, kind: "result", id: event.data.id, status: failure, body: new Uint8Array() });
        }
      } finally { fail(error, failure); }
    }
  };
  endpoint.addEventListener("message", receive);
  endpoint.addEventListener("messageerror", messageError);
  return Object.freeze({ dispose: () => fail(new Error("Worker stopped")) });
}
