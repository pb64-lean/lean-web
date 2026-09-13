import * as api from "./program.mjs";
import { hydrateComponent, type HydrateOptions } from "../../runtime/hydrate.mjs";
import { createIslands } from "../../runtime/islands.mjs";
import { mountCompiledComponent } from "../../runtime/patch.mjs";
import { runCases } from "./cases.mjs";

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
let calls = 0;
const policy = window.trustedTypes?.createPolicy("raw-fixture", {
  createHTML(value: string) {
    if (!value.startsWith('<strong data-content="">') && !value.startsWith("<em>Trusted formatting</em>") &&
      !value.startsWith('<i data-test="">')) throw new TypeError("Unsupported fixture markup");
    return value;
  },
});
const rawHtml = {
  sanitizers: { article(value: string) { calls++; return `<strong data-content="">${escape(value)}</strong>`; } },
  trustedTypesPolicy: policy,
};
const errors: {code?: string; source?: {file?: string}; message: string}[] = [];
let activations = 0;
const application = { ...api, appActivate(state: unknown) { activations++; return api.appActivate(state); } };
const options = { build: "raw-fixture", schema: 1, template: "raw-v1",
  decodeProps: (value: unknown) => typeof value === "string" ? { ok: true, value } : { ok: false, error: "Expected text" },
  renderer: { rawHtml }, onError: (error: unknown) => { const failure = error as typeof errors[number]; return errors.push({ code: failure.code, source: failure.source, message: failure.message }); },
} satisfies HydrateOptions;
const text = (id: string) => document.querySelector(`[data-envelope="${id}"]`)!.textContent!;
const islands = createIslands(document, options);
const fixtureState = {
  api, policy, rawHtml, options, errors, islands, text,
  get calls() { return calls; }, get activations() { return activations; },
  hydrate(id: string, settings: Parameters<typeof hydrateComponent>[3] = {}) { return hydrateComponent(document.getElementById(id)!, application, text(id), { ...options, ...settings }); },
  mount() { return mountCompiledComponent(document.getElementById("fresh")!, application, "fresh", options); },
  runCases: () => runCases({ policy, rawHtml }),
};
declare global { var rawFixture: typeof fixtureState; }
globalThis.rawFixture = fixtureState;
document.body.dataset.ready = "true";
