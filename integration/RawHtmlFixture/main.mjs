import * as api from "./program.mjs";
import { hydrateComponent } from "../../runtime/hydrate.mjs";
import { createIslands } from "../../runtime/islands.mjs";
import { mountCompiledComponent } from "../../runtime/patch.mjs";
import { runCases } from "./cases.mjs";

const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
let calls = 0;
const policy = globalThis.trustedTypes?.createPolicy("raw-fixture", {
  createHTML(value) {
    if (!value.startsWith('<strong data-content="">') && !value.startsWith("<em>Trusted formatting</em>") &&
      !value.startsWith('<i data-test="">')) throw new TypeError("Unsupported fixture markup");
    return value;
  },
});
const rawHtml = {
  sanitizers: { article(value) { calls++; return `<strong data-content="">${escape(value)}</strong>`; } },
  trustedTypesPolicy: policy,
};
const errors = [];
let activations = 0;
const application = { ...api, appActivate(state) { activations++; return api.appActivate(state); } };
const options = { build: "raw-fixture", schema: 1, template: "raw-v1",
  decodeProps: value => typeof value === "string" ? { ok: true, value } : { ok: false, error: "Expected text" },
  renderer: { rawHtml }, onError: error => errors.push({ code: error.code, source: error.source, message: error.message }),
};
const text = id => document.querySelector(`[data-envelope="${id}"]`).textContent;
const islands = createIslands(document, options);
globalThis.rawFixture = {
  api, policy, rawHtml, options, errors, islands, text,
  get calls() { return calls; }, get activations() { return activations; },
  hydrate(id, settings = {}) { return hydrateComponent(document.getElementById(id), application, text(id), { ...options, ...settings }); },
  mount() { return mountCompiledComponent(document.getElementById("fresh"), application, "fresh", options); },
  runCases: () => runCases({ policy, rawHtml }),
};
document.body.dataset.ready = "true";
