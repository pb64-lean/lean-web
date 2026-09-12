import * as api from "./worker.mjs";
import { startWorkerServer } from "../../runtime/worker-host.mjs";

startWorkerServer({ ...api, workerServiceRun(service, bytes) {
  if (api.workerServiceName(service) === "crash") throw new Error("fixture worker failure");
  return api.workerServiceRun(service, bytes);
} }, api.services());
