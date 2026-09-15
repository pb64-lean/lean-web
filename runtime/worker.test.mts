import test from "node:test";
import assert from "node:assert/strict";
import { createWorkerInterpreter, type WorkerApi, type WorkerEndpoint, type WorkerEvent, type WorkerOptions } from "./worker.mjs";
import { startWorkerServer, type WorkerServerEndpoint } from "./worker-host.mjs";
import { copyOwnedBuffer, sendOwnedBuffer } from "./worker-transfer.mjs";
import { createVirtualClock, type Outcome } from "./effects.mjs";

import type { Correlation } from "./worker-protocol.mjs";

interface TestOperation {
  name: string;
  body: Uint8Array;
  timeout?: number;
  limit?: number;
  transfer?: string;
}
interface TestPacket {
  session?: string;
  id?: Correlation;
  status?: string;
  kind?: string;
  failure?: string;
  body?: Uint8Array;
}
interface TestWorker extends WorkerEndpoint {
  sent: TestPacket[];
  stopped: boolean;
  emit(value: unknown): void;
  savedMessage(): (event: WorkerEvent) => void;
  crash(): void;
  ready(): void;
  result(extra?: object): void;
}
function failure<Value, Failure>(outcome: Outcome<Value, Failure>): Failure {
  assert.equal(outcome.ok, false);
  return outcome.error;
}

const moduleProfile = { target: "worker", leanRevision: "24bef91f9a20a45f074729e869461d374687de1c", wordBits: 64, runtimeAbi: 1 };
const api = {
  __leanWebProfile: moduleProfile,
  workerName: operation => operation.name,
  workerBody: operation => operation.body,
  workerTimeout: operation => BigInt(operation.timeout ?? 100),
  workerResponseLimit: operation => BigInt(operation.limit ?? 100),
  workerTransfer: operation => operation.transfer ?? "copy",
  workerFailure: (kind, message) => ({ kind, message }),
  workerOutcome: (success, body) => ({ success: Boolean(success), body }),
} satisfies WorkerApi<TestOperation, { success: boolean; body: Uint8Array }, { kind: string; message: string }>;
function context(revision = 0n) {
  const owner = { session: "root", generation: 1n };
  return { owner, token: { owner, key: "job", revision } };
}
const operation = (extra: Partial<TestOperation> = {}) => ({ name: "calculate", body: new Uint8Array([7]), ...extra });

function fixture(options: Partial<WorkerOptions> = {}) {
  const workers: TestWorker[] = [];
  const clock = createVirtualClock();
  const createWorker = () => {
    const handlers = new Map<string, (event: WorkerEvent) => void>();
    const worker: TestWorker = {
      sent: [], stopped: false,
      addEventListener(type, handler) { handlers.set(type, handler); },
      removeEventListener(type) { handlers.delete(type); },
      terminate() { this.stopped = true; },
      postMessage(value: unknown, transfer?: ArrayBuffer[]) { this.sent.push(structuredClone(value, { transfer: transfer ?? [] }) as TestPacket); },
      emit(value) { handlers.get("message")?.({ data: value }); },
      savedMessage() { return handlers.get("message")!; },
      crash() { handlers.get("error")?.({ preventDefault() {} }); },
      ready() { this.emit({ version: 1, kind: "ready", session: this.sent[0].session, profile: moduleProfile, procedures: ["calculate"] }); },
      result(extra = {}) { this.emit({ version: 1, kind: "result", id: this.sent.at(-1)!.id!,
        status: "success", body: new Uint8Array([9]), ...extra }); },
    };
    workers.push(worker);
    return worker;
  };
  const pool = createWorkerInterpreter(api, { url: "https://example.test/worker.mjs", sessionPrefix: "test", clock,
    createWorker, maxActive: 1, maxPending: 1, startupTimeoutMs: 20, restart: "on-demand", ...options });
  return { pool, workers, clock };
}

test("bounded worker slots preserve FIFO, reject overflow, and finish once", async () => {
  const { pool, workers } = fixture();
  const first = pool.run(operation(), context());
  const next = pool.run(operation(), context(1n));
  const excess = pool.run(operation(), context(2n));
  assert.equal(failure(await excess.promise).kind, "overflow");
  assert.deepEqual([pool.inspect().active, pool.inspect().pending], [1, 1]);
  workers[0].ready();
  workers[0].result();
  assert.equal((await first.promise).ok, true);
  assert.equal(workers[0].sent.at(-1)!.id!.revision, 1n);
  workers[0].result();
  assert.equal((await next.promise).ok, true);
  assert.equal(pool.inspect().active, 0);
  pool.dispose();
  assert.equal(pool.inspect().workers, 0);
});

test("worker cancellation terminates active synchronous slots and starts queued work in a fresh session", async () => {
  const { pool, workers } = fixture();
  const first = pool.run(operation(), context());
  workers[0].ready();
  const old = workers[0].sent.at(-1)!;
  const oldListener = workers[0].savedMessage();
  const next = pool.run(operation(), context(1n));
  first.cancel();
  assert.equal(failure(await first.promise).kind, "cancelled");
  assert.ok(workers[0].stopped);
  workers[1].ready();
  assert.notEqual(workers[1].sent[0].session, old.id!.session);
  oldListener({ data: { version: 1, kind: "result", id: old.id, status: "success", body: new Uint8Array([99]) } });
  workers[1].result({ id: old.id });
  assert.equal(pool.inspect().active, 1);
  workers[1].result();
  assert.equal((await next.promise).ok, true);
  pool.dispose();
});

test("queued cancellation makes no request and virtual deadlines terminate unresponsive workers", async () => {
  const { pool, workers, clock } = fixture();
  const first = pool.run(operation(), context());
  const queued = pool.run(operation(), context(1n));
  queued.cancel();
  assert.equal(failure(await queued.promise).kind, "cancelled");
  clock.advance(20);
  assert.equal(failure(await first.promise).kind, "startup");
  const second = pool.run(operation({ timeout: 10 }), context(2n));
  workers[1].ready();
  clock.advance(10);
  assert.equal(failure(await second.promise).kind, "timeout");
  assert.equal(pool.inspect().workers, 0);
  assert.equal(clock.pending, 0);
  pool.dispose();
});

test("crashes fail interrupted work without replay, and restart is an explicit policy", async () => {
  for (const restart of ["never", "on-demand"] as const) {
    const { pool, workers } = fixture({ restart });
    const job = pool.run(operation(), context());
    workers[0].ready();
    workers[0].crash();
    assert.equal(failure(await job.promise).kind, "crashed");
    assert.equal(workers.length, 1);
    const next = pool.run(operation(), context(1n));
    if (restart === "never") assert.equal(failure(await next.promise).kind, "crashed");
    else {
      workers[1].ready(); workers[1].result();
      assert.equal((await next.promise).ok, true);
    }
    pool.dispose();
  }
});

test("worker replies recheck every owner and operation field plus protocol and byte bounds", async () => {
  for (const field of ["session", "ownerSession", "ownerGeneration", "operation", "revision", "request"] as const) {
    const { pool, workers } = fixture();
    const job = pool.run(operation(), context()); workers[0].ready();
    const id = workers[0].sent.at(-1)!.id!;
    workers[0].result({ id: { ...id, [field]: typeof id[field] === "bigint" ? id[field] + 1n : id[field] + "old" } });
    assert.equal(pool.inspect().active, 1, field);
    workers[0].result(); assert.equal((await job.promise).ok, true); pool.dispose();
  }
  for (const extra of [{ version: 2 }, { body: new Uint8Array(101) }, { status: "invented" }, { body: "bad" }]) {
    const { pool, workers } = fixture();
    const job = pool.run(operation(), context()); workers[0].ready(); workers[0].result(extra);
    assert.equal((await job.promise).ok, false); assert.ok(workers[0].stopped); pool.dispose();
  }
});

test("transfer owns separate storage, detaches once, and rejects unsupported values before posting", () => {
  const source = new Uint8Array([1, 2, 3]);
  const owned = copyOwnedBuffer(source);
  let received!: { body: Uint8Array };
  const destination = { postMessage(value: unknown, transfer: ArrayBuffer[]) { received = structuredClone(value, { transfer }) as typeof received; } };
  sendOwnedBuffer(destination, { kind: "bytes" }, owned, true);
  assert.deepEqual([...source], [1, 2, 3]);
  assert.deepEqual([...received.body], [1, 2, 3]);
  assert.equal(owned.transferred, true);
  assert.throws(() => owned.copy(), /unavailable/);
  assert.throws(() => sendOwnedBuffer(destination, {}, owned, true), /unavailable/);
  const untouched = copyOwnedBuffer(source);
  assert.throws(() => sendOwnedBuffer(destination, { callback() {} }, untouched, true), /unsupported/);
  assert.deepEqual([...untouched.copy()], [1, 2, 3]);
  assert.throws(() => copyOwnedBuffer((() => {}) as unknown as Uint8Array), /bytes/);
  assert.throws(() => sendOwnedBuffer(destination, { [Symbol("key")]: 1 }, untouched), /unsupported/);
  if (typeof SharedArrayBuffer !== "undefined") {
    assert.throws(() => copyOwnedBuffer(new Uint8Array(new SharedArrayBuffer(3))), /ordinary bytes/);
  }
  const detached = source.slice(); structuredClone(detached, { transfer: [detached.buffer] });
  assert.throws(() => copyOwnedBuffer(detached));
});

test("worker server rejects obsolete inbound sessions, duplicate request ids, malformed messages, and schema errors", () => {
  const handlers = new Map<string, (event: WorkerEvent) => void>(); const sent: TestPacket[] = []; let closed = false; let calls = 0;
  const endpoint: WorkerServerEndpoint = { addEventListener: (type, handler) => handlers.set(type, handler),
    removeEventListener: type => handlers.delete(type), postMessage: value => { sent.push(value as TestPacket); }, close: () => { closed = true; } };
  const service = {};
  startWorkerServer({ ...api, workerServiceName: () => "calculate", workerServiceRequestLimit: () => 10n,
    workerServiceResponseLimit: () => 10n, workerServiceRun: (_, bytes) => { calls++; return bytes; },
    workerResultKind: bytes => bytes[0] === 7 ? "success" : "codec", workerResultBody: bytes => bytes }, [service], { endpoint });
  const emit = (data: unknown) => handlers.get("message")!({ data });
  emit({ version: 1, kind: "hello", session: "s1" });
  const id = { session: "s1", ownerSession: "root", ownerGeneration: 1n, operation: "op", revision: 2n, request: 1n };
  const request = { version: 1, kind: "request", id, name: "calculate", transfer: "copy", body: new Uint8Array([7]) };
  emit({ ...request, id: { ...id, session: "old" } }); assert.equal(calls, 0);
  emit(request); emit(request); assert.equal(calls, 1); assert.equal(sent.at(-1)!.status, "success");
  emit({ ...request, id: { ...id, request: 2n }, body: new Uint8Array([1]) }); assert.equal(sent.at(-1)!.status, "codec");
  emit({ ...request, body: "not bytes", id: { ...id, request: 3n } });
  assert.ok(closed);
  assert.equal(sent.at(-1)!.kind, "fatal");
  assert.equal(sent.at(-1)!.failure, "protocol");
});


test("independent worker slots preserve pending order and root disposal releases all work", async () => {
  let release!: () => void;
  const { pool, workers, clock } = fixture({ maxActive: 2, maxPending: 2, acquire: cleanup => { release = cleanup; } });
  const first = pool.run(operation(), context(1n));
  const second = pool.run(operation(), context(2n));
  const third = pool.run(operation(), context(3n));
  const fourth = pool.run(operation(), context(4n));
  assert.deepEqual([pool.inspect().active, pool.inspect().pending, workers.length], [2, 2, 2]);
  workers.forEach(worker => worker.ready());
  workers[1].result();
  assert.equal((await second.promise).ok, true);
  assert.equal(workers[1].sent.at(-1)!.id!.revision, 3n);
  assert.equal(workers[0].sent.at(-1)!.id!.revision, 1n);
  release(); release();
  for (const job of [first, third, fourth]) assert.equal(failure(await job.promise).kind, "disposed");
  assert.equal(failure(await pool.run(operation(), context()).promise).kind, "disposed");
  assert.deepEqual([pool.inspect().workers, pool.inspect().pending, clock.pending], [0, 0, 0]);
  assert.ok(workers.every(worker => worker.stopped));
  assert.equal(pool.inspect().started, pool.inspect().terminated);
});

test("startup, serialization, and stale owners fail explicitly without retained worker jobs", async () => {
  const construction = fixture({ createWorker() { throw new Error("unavailable"); } });
  assert.equal(failure(await construction.pool.run(operation(), context()).promise).kind, "startup");
  assert.equal(construction.clock.pending, 0);
  construction.pool.dispose();
  for (const mode of ["profile", "clone", "stale", "abort"]) {
    const { pool, workers, clock } = fixture();
    let active = true;
    const controller = new AbortController();
    const job = pool.run(operation(), { ...context(), signal: controller.signal, isActive: () => active });
    if (mode === "profile") workers[0].emit({ version: 1, kind: "ready", session: workers[0].sent[0].session,
      profile: { ...moduleProfile, target: "server" }, procedures: ["calculate"] });
    else if (mode === "clone") {
      workers[0].postMessage = () => { throw new DOMException("unsupported", "DataCloneError"); };
      workers[0].ready();
    } else {
      workers[0].ready();
      if (mode === "stale") { active = false; workers[0].result(); }
      else controller.abort();
    }
    assert.equal(failure(await job.promise).kind, { profile: "startup", clone: "clone", stale: "cancelled", abort: "cancelled" }[mode]);
    assert.deepEqual([pool.inspect().workers, pool.inspect().active, clock.pending], [0, 0, 0]);
    pool.dispose();
  }
});

test("worker session IDs do not require secure-context randomUUID", () => {
  const own = Object.getOwnPropertyDescriptor(globalThis.crypto, "randomUUID");
  Object.defineProperty(globalThis.crypto, "randomUUID", {value: undefined, configurable: true});
  try {
    const {pool} = fixture({sessionPrefix: undefined});
    pool.dispose();
  } finally {
    if (own) Object.defineProperty(globalThis.crypto, "randomUUID", own);
    else Reflect.deleteProperty(globalThis.crypto, "randomUUID");
  }
});
