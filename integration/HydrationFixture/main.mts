import * as api from "./program.mjs";
import { hydrateComponent, type HydrateOptions } from "../../runtime/hydrate.mjs";
import { createIslands } from "../../runtime/islands.mjs";
import { createEarlyFormTracker } from "../../runtime/dom.mjs";

const errors: string[] = [];
const activations: string[] = [];
interface ForeignState { mounts: number; hydrations: number; disposals: number; summaries: (string | null)[]; onHydrate?: (node: Element, api: unknown) => void; }
const foreign: ForeignState = { mounts: 0, hydrations: 0, disposals: 0, summaries: [] };
const adapter = {
  mount() { foreign.mounts++; return {}; },
  hydrate(node: Element, _props: unknown, api: unknown) {
    foreign.hydrations++;
    foreign.summaries.push(node.closest("section")!.querySelector("[data-summary]")!.textContent);
    foreign.onHydrate?.(node, api);
    return {};
  },
  update() {},
  dispose() { foreign.disposals++; },
};
const options = { build: "fixture-build", schema: 1, template: "editor-v1", onError: (error: unknown) => { const failure = error as Error & {code?: string}; return errors.push(failure.code ?? failure.message); },
  decodeProps: (value: unknown) => typeof value === "string" ? { ok: true, value } : { ok: false },
  renderer: { foreignAdapters: { widget: adapter } },
  effects: { "Web.Integration.HydrationFixture.provider": { activations } },
} satisfies HydrateOptions;
const text = (id: string) => document.querySelector(`[data-envelope="${id}"]`)!.textContent!;
const fixtureState = { api, options, errors, activations, foreign, roots: {} as {[id: string]: ReturnType<typeof hydrateComponent>}, text,
  hydrate(id: string, extra: Parameters<typeof hydrateComponent>[3] = {}, module = api) { return this.roots[id] = hydrateComponent(document.getElementById(id)!, module, text(id), { ...options, ...extra }); },
  track(id: string) { return createEarlyFormTracker(document.getElementById(id)!); },
  islands: createIslands(document, options),
};
declare global { var hydrationExample: typeof fixtureState; }
globalThis.hydrationExample = fixtureState;
document.body.dataset.ready = "true";
