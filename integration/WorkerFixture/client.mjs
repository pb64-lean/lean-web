import * as api from "./program.mjs";
import { createBridge } from "../../runtime/bridge.mjs";
import { createScheduler } from "../../runtime/scheduler.mjs";
import { createWorkerInterpreter } from "../../runtime/worker.mjs";

export { api };

export function createClient(url, options = {}) {
  const pool = createWorkerInterpreter(api, { url, maxActive: 1, maxPending: 1, restart: "on-demand", ...options });
  const owner = { session: crypto.randomUUID(), generation: 0n };
  const errors = [];
  const frame = (state, directives = []) => ({ state, view: state, scopes: [{ owner }], plans: [{ owner, directives }] });
  const scheduler = createScheduler({ state: [], taskAdapter: createBridge(api).taskAdapter,
    registry: () => pool, prepare(state, { message: input }) {
      if (typeof input === "string") return frame([...state, input]);
      return frame(state, [input]);
    }, dom: { prepare: value => value, commit() {} }, onError: error => errors.push(String(error)) });
  scheduler.start(frame([]));
  scheduler.acquire(owner, () => pool.dispose());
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
