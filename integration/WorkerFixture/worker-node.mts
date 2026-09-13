import type { WorkerEvent } from "../../runtime/worker.mjs";
import type { WorkerServerEndpoint } from "../../runtime/worker-host.mjs";
import { parentPort } from "node:worker_threads";
import * as api from "./worker.mjs";
import { startWorkerServer } from "../../runtime/worker-host.mjs";

const handlers = new Map<(event: WorkerEvent) => void, (data: unknown) => void>();
const endpoint: WorkerServerEndpoint = {
  addEventListener(type, handler) {
    const callback = (data: unknown) => handler(type === "message" ? { data } : data as WorkerEvent);
    handlers.set(handler, callback); parentPort!.on(type, callback);
  },
  removeEventListener(type, handler) { parentPort!.off(type, handlers.get(handler)!); handlers.delete(handler); },
  postMessage: (value, transfer) => parentPort!.postMessage(value, transfer),
  close: () => parentPort!.close(),
};
startWorkerServer(api, api.services(), { endpoint });
