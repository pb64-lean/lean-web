import { workers } from "lean-web:workers";
import { createClient } from "./client.mjs";
import { copyOwnedBuffer, sendOwnedBuffer } from "../../runtime/worker-transfer.mjs";

globalThis.workerFixture = { create: options => createClient(new URL(workers.compute, location.href), options),
  url: workers.compute, urls: workers, copyOwnedBuffer, sendOwnedBuffer };
const app = createClient(new URL(workers.compute, location.href));
document.querySelector("button").addEventListener("click", () => app.submit("calculate", 41n, "clicked"));
setInterval(() => { document.querySelector("output").textContent = app.results.join("|"); }, 10);
globalThis.addEventListener("pagehide", () => app.dispose(), { once: true });
