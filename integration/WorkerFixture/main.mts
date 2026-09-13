import { workers } from "lean-web:workers";
import { createClient, type ClientOptions } from "./client.mjs";
import { copyOwnedBuffer, sendOwnedBuffer } from "../../runtime/worker-transfer.mjs";

const fixtureState = { create: (options?: ClientOptions) => createClient(new URL(workers.compute, location.href), options),
  url: workers.compute, urls: workers, copyOwnedBuffer, sendOwnedBuffer };
declare global { var workerFixture: typeof fixtureState; }
globalThis.workerFixture = fixtureState;
const app = createClient(new URL(workers.compute, location.href));
document.querySelector("button")!.addEventListener("click", () => app.submit("calculate", 41n, "clicked"));
setInterval(() => { document.querySelector("output")!.textContent = app.results.join("|"); }, 10);
globalThis.addEventListener("pagehide", () => app.dispose(), { once: true });
