import type { createWorkerProvider } from "../../runtime/worker-provider.mjs";

type ProviderOptions = Parameters<typeof createWorkerProvider>[1];
type WorkerPool = Parameters<NonNullable<ProviderOptions["onReady"]>>[0];
export type ClientOptions = Omit<ProviderOptions, "url">;

import * as api from "./program.mjs";
import { createBridge } from "../../runtime/bridge.mjs";
import { createScheduler, type Directive, type TaskAdapter } from "../../runtime/scheduler.mjs";

type ClientMessage = string | Directive<ClientMessage>;

export { api };

export function createClient(url: string | URL, options: ClientOptions = {}) {
  const resources: (() => void)[] = [];
  let pool!: WorkerPool;
  const owner = { session: crypto.randomUUID(), generation: 0n };
  const errors: string[] = [];
  const frame = (state: string[], directives: Directive<ClientMessage>[] = []) => ({ state, view: state, scopes: [{ owner }], plans: [{ owner, directives }] });
  const scheduler = createScheduler<string[], ClientMessage>({ state: [], taskAdapter: createBridge(api).taskAdapter as TaskAdapter<ClientMessage>,
    effects: { "Web.Worker.provider": { url, maxActive: 1, maxPending: 1, restart: "on-demand", ...options,
      acquire(cleanup: () => void) { resources.push(cleanup); options.acquire?.(cleanup); },
      onReady(value: WorkerPool) { pool = value; options.onReady?.(value); } } },
    prepare(state, { message: input }) {
      if (typeof input === "string") return frame([...state, input]);
      return frame(state, [input!]);
    }, dom: { prepare: (value: unknown) => value, commit() {} }, onError: (error: unknown) => errors.push(String(error)) });
  scheduler.start(frame([]));
  for (const cleanup of resources) scheduler.acquire(owner, cleanup);
  return {
    submit(name = "calculate", number = 0n, text = "", move = false, timeout = 30000, key = "job") {
      return scheduler.enqueue({ target: owner, message: { kind: "start", key,
        task: api.task(name, BigInt(number), text, move ? 1 : 0, BigInt(timeout)), cancelled: "cancelled:" + key } });
    },
    cancel(key = "job") { scheduler.enqueue({ target: owner, message: { kind: "cancel", key } }); },
    get results() { return scheduler.state; },
    get errors() { return errors; },
    inspect: () => pool.inspect(),
    dispose: () => scheduler.dispose(),
  };
}
