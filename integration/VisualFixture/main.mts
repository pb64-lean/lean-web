import * as api from "./program.mjs";
import { createPatchBridge } from "../../runtime/patch.mjs";
import { createRenderer } from "../../runtime/dom.mjs";

const messages: boolean[] = [];
const errors: string[] = [];
const state = { running: true };
const renderer = createRenderer(document.getElementById("app")!, {
  enqueue(message: unknown) { state.running = Boolean(message); messages.push(state.running); },
  onError(error: unknown) { errors.push(String(error)); },
});
const bridge = createPatchBridge(api);
renderer.commit(renderer.prepare(bridge.view(api.view(0), { session: "visual", generation: 0n })));
const fixtureState = { renderer, state, messages, errors };
declare global { var fixture: typeof fixtureState; }
globalThis.fixture = fixtureState;
