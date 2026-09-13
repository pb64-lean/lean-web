import * as api from "./state.mjs";
import { createBridge } from "../../runtime/bridge.mjs";
import { createScheduler } from "../../runtime/scheduler.mjs";
import { mountApplication } from "../../runtime/mount.mjs";
import { captureReload, installReload } from "../../runtime/reload.mjs";
import { createReplayCapture, createReplay, replayOwner } from "../../runtime/replay.mjs";
import { createVirtualClock } from "../../runtime/effects.mjs";

import type { Registry } from "./state-provider.mjs";
import type { Outcome, Owner } from "../../runtime/effects.mjs";
import type { ReplayCodecs } from "../../runtime/replay.mjs";
import type { SchedulerInput } from "../../runtime/scheduler.mjs";

export type { Owner } from "../../runtime/effects.mjs";
interface StateOptions {
  registry?: Registry;
  host?: HTMLElement | null;
  owner?: Owner;
  clock?: ReturnType<typeof createVirtualClock>;
  trace?: ReturnType<typeof createReplayCapture>["trace"];
  effects?: { "Web.Integration.DevStateFixture.provider": { registry?: Registry } };
  onOwner?: (owner: Owner) => void;
}

export { api, captureReload, installReload, createReplayCapture, createReplay, replayOwner, createVirtualClock };
const decode = (values: unknown[]): Outcome => values.length === 1 ? { ok: true, value: values[0] } : { ok: false, error: "schema" };
export const codecs: ReplayCodecs = {
  encodeInput: api.encodeInput, decodeInput: (text: string) => decode(api.decodeInput(text)),
  encodeOperation: api.encodeOperation,
  encodeOutcome: (_operation: unknown, value: Outcome) => api.encodeOutcome(value.ok ? 1 : 0, value.ok ? value.value : 0n, value.ok ? "" : value.error),
  decodeOutcome(_operation: unknown, text: string) {
    const values = api.decodeOutcome(text);
    if (values.length !== 1) throw new Error("Outcome schema differs");
    const successes = api.outcomeValues(values[0]);
    return successes.length ? { ok: true, value: successes[0] } : { ok: false, error: api.outcomeErrors(values[0])[0] };
  },
  projectState: api.encodeState,
};

export function reloadOptions(limit: bigint, mount: (state: unknown) => ReturnType<typeof mountState>, onReset: (reason: string | null) => void) {
  return { schema: "dev-state", version: 2, encode: api.encodeState,
    decode: (text: string) => decode(api.decodeState(limit, text)),
    migrate: ({ version, payload }: { version: number; payload: string }) => decode(api.migrateState(limit, BigInt(version), payload)),
    invariant: (state: unknown) => Boolean(api.invariant(state)), initialize: () => api.initial(limit), mount, onReset };
}

export function mountState(state: unknown, settings: StateOptions = {}) {
  const { registry, ...base } = settings;
  const options = { ...base, effects: { "Web.Integration.DevStateFixture.provider": { registry } } };
  const bridge = createBridge(api);
  const failures: unknown[] = [];
  let owner = options.owner!;
  const frame = (state: unknown, plan: unknown) => ({ state, view: bridge.html(api.view(state), owner), scopes: [{ owner }], plans: [bridge.plan(plan, owner)] });
  const prepare = (state: unknown, input: SchedulerInput) => { const step = api.update(state, input.message); return frame(api.stepState(step), api.stepPlan(step)); };
  let app: ReturnType<typeof mountApplication> | ReturnType<typeof createScheduler>;
  if (options.host) app = mountApplication(options.host, null, { ...options, decodeProps: () => ({ ok: true, value: null }),
    onError: (error: unknown) => failures.push(error) }, {
    taskAdapter: bridge.taskAdapter,
    initialize(_props: unknown, scope: Owner) { owner = scope; options.onOwner?.(owner); return frame(state, api.activate(state)); },
    prepare,
  });
  else {
    app = createScheduler<unknown, unknown, unknown>({ ...options, state, taskAdapter: bridge.taskAdapter, prepare,
      dom: { prepare: (value: unknown) => value, commit() {}, dispose() {} }, onError: (error: unknown) => failures.push(error) });
    app.start(frame(state, api.activate(state)));
  }
  return { ...app, get state() { return app.state; }, get status() { return app.status; }, get owner() { return owner; }, failures,
    send(message: unknown, target = owner) {
      return "send" in app
        ? JSON.stringify(replayOwner(target)) === JSON.stringify(replayOwner(owner)) && app.send(message)
        : app.enqueue({ target, message });
    } };
}
