import * as api from "./state.mjs";
import { createBridge } from "../../runtime/bridge.mjs";
import { createScheduler } from "../../runtime/scheduler.mjs";
import { mountApplication } from "../../runtime/mount.mjs";
import { captureReload, installReload } from "../../runtime/reload.mjs";
import { createReplayCapture, createReplay, replayOwner } from "../../runtime/replay.mjs";
import { createVirtualClock } from "../../runtime/effects.mjs";

export { api, captureReload, installReload, createReplayCapture, createReplay, replayOwner, createVirtualClock };
const decode = values => values.length === 1 ? { ok: true, value: values[0] } : { ok: false, error: "schema" };
export const codecs = {
  encodeInput: api.encodeInput, decodeInput: text => decode(api.decodeInput(text)),
  encodeOperation: api.encodeOperation,
  encodeOutcome: (_operation, value) => api.encodeOutcome(value.ok ? 1 : 0, value.ok ? value.value : 0n, value.ok ? "" : value.error),
  decodeOutcome(_operation, text) {
    const values = api.decodeOutcome(text);
    if (values.length !== 1) throw new Error("Outcome schema differs");
    const successes = api.outcomeValues(values[0]);
    return successes.length ? { ok: true, value: successes[0] } : { ok: false, error: api.outcomeErrors(values[0])[0] };
  },
  projectState: api.encodeState,
};

export function reloadOptions(limit, mount, onReset) {
  return { schema: "dev-state", version: 2, encode: api.encodeState,
    decode: text => decode(api.decodeState(limit, text)),
    migrate: ({ version, payload }) => decode(api.migrateState(limit, BigInt(version), payload)),
    invariant: state => Boolean(api.invariant(state)), initialize: () => api.initial(limit), mount, onReset };
}

export function mountState(state, options = {}) {
  const { registry, ...settings } = options;
  options = { ...settings, effects: { "Web.Integration.DevStateFixture.provider": { registry } } };
  const bridge = createBridge(api), failures = [];
  let owner = options.owner;
  const frame = (state, plan) => ({ state, view: bridge.html(api.view(state), owner), scopes: [{ owner }], plans: [bridge.plan(plan, owner)] });
  const prepare = (state, input) => { const step = api.update(state, input.message); return frame(api.stepState(step), api.stepPlan(step)); };
  let app;
  if (options.host) app = mountApplication(options.host, null, { ...options, decodeProps: () => ({ ok: true, value: null }),
    onError: error => failures.push(error) }, {
    taskAdapter: bridge.taskAdapter,
    initialize(_props, scope) { owner = scope; options.onOwner?.(owner); return frame(state, api.activate(state)); },
    prepare,
  });
  else {
    app = createScheduler({ ...options, state, taskAdapter: bridge.taskAdapter, prepare,
      dom: { prepare: value => value, commit() {}, dispose() {} }, onError: error => failures.push(error) });
    app.start(frame(state, api.activate(state)));
  }
  return { ...app, get state() { return app.state; }, get status() { return app.status; }, get owner() { return owner; }, failures,
    send(message, target = owner) {
      return options.host
        ? JSON.stringify(replayOwner(target)) === JSON.stringify(replayOwner(owner)) && app.send(message)
        : app.enqueue({ target, message });
    } };
}
