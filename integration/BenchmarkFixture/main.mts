import * as api from "./program.mjs";
import { mountCompiledComponent } from "../../runtime/patch.mjs";
import { runLifetime } from "./lifetime.mjs";

const host = document.getElementById("app")!;
const errors: string[] = [];
let current: ReturnType<typeof mountCompiledComponent> | undefined;
let widgets = 0;
let listeners = 0;
const adapters = {
  editor: {
    mount(host: HTMLElement, _props: unknown, context: { emit(message: unknown): void; onCleanup(cleanup: () => void): void }) {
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
    update(input: HTMLInputElement, _props: unknown, host: HTMLElement) {
      const value = host.getAttribute("data-value");
      if (input.value !== value) input.value = value!;
    },
    dispose(input: HTMLInputElement) { input.remove(); widgets--; },
  },
};
function mount(mode: string) {
  current?.dispose();
  current = mountCompiledComponent(host, api, mode, {
    effects: { "Web.Policy.Timer.provider": {} }, renderer: { foreignAdapters: adapters }, onError: (error: Error) => errors.push(error.message),
    decodeProps: (value: unknown) => typeof value === "string" && ["counter", "list", "search", "widget"].includes(value)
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
const events: { name: string; start: number; duration: number; interaction: number }[] = [];
if (PerformanceObserver.supportedEntryTypes.includes("event")) {
  new PerformanceObserver(list => {
    for (const entry of list.getEntries() as (PerformanceEventTiming & { interactionId: number })[]) if (entry.interactionId) events.push({
      name: entry.name, start: entry.startTime, duration: entry.duration, interaction: entry.interactionId,
    });
  }).observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit & { durationThreshold: number });
}
mount(new URL(location.href).searchParams.get("mode") ?? "counter");
const fixture = { api, mount, resources, events, errors, get app() { return current!; },
  dispose() { current?.dispose(); }, lifetime(count: number) { return runLifetime(this, count); }, readyAt: performance.now() };

declare global {
  var benchmark: typeof fixture & {
    rowNodes: Element[];
    mutations: { text: number; attributes: number; additions: number; removals: number };
    observer: MutationObserver;
    inputAt: number;
  };
}
globalThis.benchmark = fixture as typeof benchmark;
