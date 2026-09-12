import * as api from "./program.mjs";
import { hydrateComponent } from "../../runtime/hydrate.mjs";
import { createIslands } from "../../runtime/islands.mjs";
import { createEarlyFormTracker } from "../../runtime/dom.mjs";

const errors = [];
const activations = [];
const foreign = { mounts: 0, hydrations: 0, disposals: 0, summaries: [] };
const adapter = {
  mount() { foreign.mounts++; return {}; },
  hydrate(node, _props, api) {
    foreign.hydrations++;
    foreign.summaries.push(node.closest("section").querySelector("[data-summary]").textContent);
    foreign.onHydrate?.(node, api);
    return {};
  },
  update() {},
  dispose() { foreign.disposals++; },
};
const options = { build: "fixture-build", schema: 1, template: "editor-v1", onError: error => errors.push(error.code ?? error.message),
  decodeProps: value => typeof value === "string" ? { ok: true, value } : { ok: false },
  renderer: { foreignAdapters: { widget: adapter } },
  registry: operation => ({ run() { activations.push(api.operationRoot(operation)); return { promise: Promise.resolve({ ok: true, value: 0 }) }; } }),
};
const text = id => document.querySelector(`[data-envelope="${id}"]`).textContent;
globalThis.hydrationExample = { api, options, errors, activations, foreign, roots: {}, text,
  hydrate(id, extra = {}, module = api) { return this.roots[id] = hydrateComponent(document.getElementById(id), module, text(id), { ...options, ...extra }); },
  track(id) { return createEarlyFormTracker(document.getElementById(id)); },
  islands: createIslands(document, options),
};
document.body.dataset.ready = "true";
