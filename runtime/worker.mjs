import { monotonicClock } from "./effects.mjs";
import { WORKER_PROTOCOL, WORKER_MAX_BYTES, workerFailures, boundedInteger, plain,
  identifier, ordinaryBytes, procedureName, profile, packet, sameCorrelation, ownerIdentity } from "./worker-protocol.mjs";
import { copyOwnedBuffer, sendOwnedBuffer } from "./worker-transfer.mjs";

export function createWorkerInterpreter(api, options) {
  const url = new URL(options.url, options.baseURL ?? globalThis.location?.href);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new TypeError("Worker URL must name an external HTTP module");
  }
  const maxActive = boundedInteger(options.maxActive ?? 1, "active limit", 32);
  const maxPending = boundedInteger(options.maxPending ?? 32, "pending limit", 1024, 0);
  const startupTimeout = boundedInteger(options.startupTimeoutMs ?? 10000, "startup timeout");
  const restart = options.restart ?? "never";
  if (!["never", "on-demand"].includes(restart)) throw new TypeError("Invalid worker restart policy");
  const clock = options.clock ?? monotonicClock;
  const createWorker = options.createWorker ?? ((url, settings) => new Worker(url, settings));
  const nonce = options.sessionPrefix ?? globalThis.crypto.randomUUID();
  if (!identifier(nonce) || nonce.length > 100) throw new TypeError("Invalid worker session prefix");
  const queue = [];
  const slots = new Set();
  let sequence = 0n;
  let sessionSequence = 0n;
  let disposed = false;
  let disabled;
  let pumping = false;
  let started = 0;
  let terminated = 0;

  const failure = (kind, message = "") => ({ ok: false, error: api.workerFailure(kind, message) });
  function settle(job, outcome) {
    if (job.done) return;
    job.done = true;
    if (job.timer !== undefined) clock.clearTimeout(job.timer);
    job.context.signal?.removeEventListener("abort", job.cancel);
    const index = queue.indexOf(job);
    if (index >= 0) queue.splice(index, 1);
    if (job.slot?.job === job) job.slot.job = null;
    job.resolve(outcome);
  }
  function retire(slot) {
    if (slot.dead) return;
    slot.dead = true;
    slots.delete(slot);
    if (slot.timer !== undefined) clock.clearTimeout(slot.timer);
    for (const [type, handler] of slot.listeners) slot.worker.removeEventListener(type, handler);
    slot.listeners.length = 0;
    slot.worker.terminate();
    terminated++;
  }
  function broken(slot, kind, message) {
    if (slot.dead) return;
    const job = slot.job;
    retire(slot);
    if (job) settle(job, failure(kind, message));
    if (restart === "never") {
      disabled = { kind, message };
      for (const queued of [...queue]) settle(queued, failure(kind, message));
    }
    pump();
  }
  function cancel(job, kind = "cancelled") {
    if (job.done) return;
    const slot = job.slot;
    // A message cannot interrupt synchronous Lean computation in a worker.
    if (slot) retire(slot);
    settle(job, failure(kind));
    pump();
  }
  function send(slot) {
    const job = slot.job;
    if (!slot.ready || !job || job.done) return;
    if (job.context.isActive?.() === false || job.context.signal?.aborted) { cancel(job); return; }
    if (!slot.procedures.has(job.name)) { settle(job, failure("protocol", "Unknown worker procedure")); pump(); return; }
    try {
      sendOwnedBuffer(slot.worker, { version: WORKER_PROTOCOL, kind: "request", id: job.id,
        name: job.name, transfer: job.transfer }, job.body, job.transfer === "move");
    } catch (error) { broken(slot, "clone", String(error?.message ?? error)); }
  }
  function receive(slot, event) {
    if (slot.dead) return;
    const value = event.data;
    if (slot.ready && plain(value, ["version", "kind", "session", "failure"]) &&
        value.version === WORKER_PROTOCOL && value.kind === "fatal" && workerFailures.has(value.failure)) {
      if (value.session === slot.session) broken(slot, value.failure, "Worker request was rejected");
      return;
    }
    if (!slot.ready) {
      if (!plain(value, ["version", "kind", "session", "profile", "procedures"]) ||
          value.version !== WORKER_PROTOCOL || value.kind !== "ready" || value.session !== slot.session || !profile(value.profile) ||
          value.profile.leanRevision !== api.__leanWebProfile?.leanRevision || !Array.isArray(value.procedures) ||
          value.procedures.length > 256 || value.procedures.some(name => !procedureName(name)) ||
          new Set(value.procedures).size !== value.procedures.length) {
        broken(slot, "startup", "Worker initialization is incompatible"); return;
      }
      slot.ready = true;
      slot.procedures = new Set(value.procedures);
      clock.clearTimeout(slot.timer);
      slot.timer = undefined;
      send(slot);
      return;
    }
    if (!packet(value, "result", ["status", "body"]) ||
        !["success", "application", ...workerFailures].includes(value.status) || !ordinaryBytes(value.body) ||
        value.body.byteLength > WORKER_MAX_BYTES) {
      broken(slot, "protocol", "Invalid worker response"); return;
    }
    const job = slot.job;
    if (!job || !sameCorrelation(value.id, job.id)) return;
    if (job.context.isActive?.() === false || job.context.signal?.aborted) { cancel(job); return; }
    if (value.body.byteLength > job.responseBytes) { broken(slot, "codec", "Worker response exceeds its byte limit"); return; }
    if (value.status === "crashed") { broken(slot, "crashed", "Worker computation failed"); return; }
    const result = value.status === "success" || value.status === "application"
      ? { ok: true, value: api.workerOutcome(value.status === "success" ? 1 : 0, value.body.slice()) }
      : failure(value.status, "Worker rejected the request");
    settle(job, result);
    pump();
  }
  function spawn() {
    const session = `${nonce}:${sessionSequence++}`;
    const worker = createWorker(url.href, { type: "module", name: "lean-web-computation", credentials: "same-origin" });
    const slot = { worker, session, ready: false, dead: false, job: null, listeners: [], procedures: new Set() };
    slots.add(slot);
    started++;
    for (const [type, handler] of [
      ["message", event => receive(slot, event)],
      ["error", event => { event.preventDefault?.(); broken(slot, slot.ready ? "crashed" : "startup", "Worker execution failed"); }],
      ["messageerror", () => broken(slot, "clone", "Worker response could not be decoded")],
    ]) { worker.addEventListener(type, handler); slot.listeners.push([type, handler]); }
    slot.timer = clock.setTimeout(() => broken(slot, "startup", "Worker initialization timed out"), startupTimeout);
    try { worker.postMessage({ version: WORKER_PROTOCOL, kind: "hello", session }); }
    catch (error) { broken(slot, "startup", String(error?.message ?? error)); }
    return slot;
  }
  function pump() {
    if (pumping || disposed || disabled) return;
    pumping = true;
    try {
      while (queue.length) {
        let slot = [...slots].find(slot => !slot.job && !slot.dead);
        if (!slot && slots.size >= maxActive) break;
        const job = queue.shift();
        if (job.done) continue;
        if (!slot) {
          try { slot = spawn(); }
          catch (error) {
            settle(job, failure("startup", String(error?.message ?? error)));
            if (restart === "never") {
              disabled = { kind: "startup", message: "Worker construction failed" };
              for (const queued of [...queue]) settle(queued, failure(disabled.kind, disabled.message));
              break;
            }
            continue;
          }
        }
        if (slot.dead) { settle(job, failure("startup", "Worker initialization failed")); continue; }
        job.slot = slot;
        job.id = Object.freeze({ ...job.base, session: slot.session, request: sequence++ });
        slot.job = job;
        send(slot);
      }
    } finally { pumping = false; }
  }
  const interpreter = Object.freeze({
    run(operation, context = {}) {
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      const job = { context, resolve, promise, done: false, slot: null };
      job.cancel = () => cancel(job);
      try {
        if (disposed) { settle(job, failure("disposed")); return { promise, cancel: job.cancel }; }
        if (disabled) { settle(job, failure(disabled.kind, disabled.message)); return { promise, cancel: job.cancel }; }
        if (context.signal?.aborted || context.isActive?.() === false) { settle(job, failure("cancelled")); return { promise, cancel: job.cancel }; }
        const occupied = [...slots].filter(slot => slot.job).length;
        if (occupied >= maxActive && queue.length >= maxPending) {
          settle(job, failure("overflow")); return { promise, cancel: job.cancel };
        }
        const token = context.token;
        if (!token || !context.owner || token.owner !== context.owner) throw new TypeError("Worker calls require a scheduler operation token");
        job.base = { ownerSession: ownerIdentity(context.owner.session), ownerGeneration: BigInt(context.owner.generation),
          operation: token.key, revision: BigInt(token.revision) };
        if (!identifier(job.base.ownerSession) || !identifier(job.base.operation) || job.base.ownerGeneration < 0n || job.base.revision < 0n ||
            job.base.ownerGeneration >= 2n ** 128n || job.base.revision >= 2n ** 128n) throw new TypeError("Invalid worker operation identity");
        job.name = api.workerName(operation);
        job.transfer = api.workerTransfer(operation);
        if (!procedureName(job.name) || !["copy", "move"].includes(job.transfer)) throw new TypeError("Invalid worker operation");
        job.responseBytes = boundedInteger(api.workerResponseLimit(operation), "response byte limit", WORKER_MAX_BYTES);
        const timeout = boundedInteger(api.workerTimeout(operation), "timeout");
        job.body = copyOwnedBuffer(api.workerBody(operation));
        job.timer = clock.setTimeout(() => cancel(job, "timeout"), timeout);
        context.signal?.addEventListener("abort", job.cancel, { once: true });
        queue.push(job);
        pump();
      } catch (error) { settle(job, failure("protocol", String(error?.message ?? error))); }
      return { promise, cancel: job.cancel };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const slot of [...slots]) {
        const job = slot.job;
        retire(slot);
        if (job) settle(job, failure("disposed"));
      }
      for (const job of [...queue]) settle(job, failure("disposed"));
    },
    inspect() { return { active: [...slots].filter(slot => slot.job).length,
      executing: [...slots].filter(slot => slot.job && slot.ready).length, pending: queue.length,
      workers: slots.size, sessions: [...slots].map(slot => slot.session), started, terminated, disposed }; },
  });
  if (options.acquire !== undefined) {
    if (typeof options.acquire !== "function") throw new TypeError("Worker ownership requires an acquisition function");
    options.acquire(() => interpreter.dispose());
  }
  return interpreter;
}
