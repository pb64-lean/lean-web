import * as api from "./program.mjs";
import { createPatchBridge } from "../../runtime/patch.mjs";
import { createRenderer } from "../../runtime/dom.mjs";

const messages = [];
const errors = [];
const state = { running: true };
const renderer = createRenderer(document.getElementById("app"), {
  enqueue(message) { state.running = Boolean(message); messages.push(state.running); },
  onError(error) { errors.push(String(error)); },
});
const bridge = createPatchBridge(api);
renderer.commit(renderer.prepare(bridge.view(api.view(0), { session: "visual", generation: 0n })));
globalThis.fixture = { renderer, state, messages, errors };
