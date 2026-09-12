import * as api from "./program.mjs";
import { mountCompiledComponent } from "../../runtime/patch.mjs";
import { createTimerInterpreter } from "../../runtime/effects.mjs";
import { runLifetime } from "./lifetime.mjs";

const host = document.getElementById("app");
const errors = [];
let current;
let widgets = 0;
let listeners = 0;
const timer = createTimerInterpreter(api.operationMilliseconds, api.operationUnit);
const adapters = {
  editor: {
    mount(host, _props, context) {
      const input = document.createElement("input");
      input.id = "foreign-input";
      input.setAttribute("aria-label", "Foreign editor");
      const change = () => context.emit(api.widgetChanged(input.value));
      input.addEventListener("input", change);
      listeners++;
      context.onCleanup(() => { input.removeEventListener("input", change); listeners--; });
      host.append(input);
      widgets++;
      return input;
    },
    update(input, _props, host) {
      const value = host.getAttribute("data-value");
      if (input.value !== value) input.value = value;
    },
    dispose(input) { input.remove(); widgets--; },
  },
};
function mount(mode) {
  current?.dispose();
  current = mountCompiledComponent(host, api, mode, {
    registry: () => timer, renderer: { foreignAdapters: adapters }, onError: error => errors.push(error.message),
    decodeProps: value => ["counter", "list", "search", "widget"].includes(value)
      ? { ok: true, value } : { ok: false, error: "Unknown benchmark mode" },
  });
  return current;
}
function resources() {
  const state = current?.inspect();
  return { widgets, listeners, scopes: state?.scopes.length ?? 0,
    scopeResources: state?.scopes.reduce((count, scope) => count + scope.resources + scope.operations.length, 0) ?? 0,
    renderer: current?.renderer.inspectResources() ?? {}, elements: host.childElementCount };
}
const events = [];
if (PerformanceObserver.supportedEntryTypes.includes("event")) {
  new PerformanceObserver(list => {
    for (const entry of list.getEntries()) if (entry.interactionId) events.push({
      name: entry.name, start: entry.startTime, duration: entry.duration, interaction: entry.interactionId,
    });
  }).observe({ type: "event", durationThreshold: 16 });
}
mount(new URL(location.href).searchParams.get("mode") ?? "counter");
globalThis.benchmark = { api, mount, resources, events, errors, get app() { return current; },
  dispose() { current?.dispose(); }, lifetime(count) { return runLifetime(this, count); }, readyAt: performance.now() };
