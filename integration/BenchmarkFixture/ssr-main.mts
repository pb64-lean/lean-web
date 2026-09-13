import { createIslands } from "../../runtime/islands.mjs";

const ids = ["island-a", "island-b", "island-c"];
const errors: string[] = [];
const events: { name: string; duration: number; interaction: number; start: number }[] = [];
const activations: string[] = [];
const hydration: { id: string; milliseconds: number; status: string | undefined }[] = [];
const initialNodes = new Map(ids.map(id => [id, [...document.getElementById(id)!.querySelectorAll("*")]]));
const initialSummaries = ids.map(id => document.querySelector(`#${id} [data-summary]`)!.textContent);
const staticContent = document.getElementById("static-content");
let regions = 0;
let foreignScopes = 0;
let api: typeof import("./ssr_program.mjs") | undefined;
let moduleReadyAt: number | undefined;
let readyAt: number | undefined;
let inputAt: number | undefined;
let mutations = { text: 0, attributes: 0, additions: 0, removals: 0 };
const mutationObserver = new MutationObserver(changes => {
  for (const change of changes) {
    if (change.type === "characterData") mutations.text++;
    if (change.type === "attributes") mutations.attributes++;
    mutations.additions += change.addedNodes.length;
    mutations.removals += change.removedNodes.length;
  }
});
mutationObserver.observe(document.querySelector("main")!, { subtree: true, childList: true, attributes: true, characterData: true });
const eventObserver = PerformanceObserver.supportedEntryTypes.includes("event") ? new PerformanceObserver(list => {
  for (const event of list.getEntries() as (PerformanceEventTiming & { interactionId: number })[]) if (event.interactionId) events.push({ name: event.name, duration: event.duration,
    interaction: event.interactionId, start: event.startTime });
}) : null;
eventObserver?.observe({ type: "event", durationThreshold: 16 } as PerformanceObserverInit & { durationThreshold: number });
const captureInput = () => { inputAt = performance.now(); };
document.addEventListener("input", captureInput, true);
const acquireForeign = (_host: HTMLElement, _props: unknown, context: { onCleanup(cleanup: () => void): void }) => {
  regions++; foreignScopes++;
  context.onCleanup(() => { foreignScopes--; });
  return {};
};
const islands = createIslands(document, {
  build: "fixture-build", schema: 1, template: "editor-v1",
  renderer: { foreignAdapters: { widget: { mount: acquireForeign, hydrate: acquireForeign, update() {}, dispose() { regions--; } } } },
  effects: { "Web.Integration.HydrationFixture.provider": { activations } },
  onError: (error: { code?: string; message: string }) => errors.push(error.code ?? error.message),
});
const roots = ids.map(id => islands.register(document.getElementById(id)!, {
  strategy: "manual", load: async () => {
    api ??= await import("./ssr_program.mjs");
    moduleReadyAt ??= performance.now();
    return api;
  },
  envelope: () => document.querySelector(`[data-web-envelope="${id}"]`)!.textContent!,
}));
const resources = () => ({ regions, foreignScopes, islands: islands.inspect().length,
  roots: roots.map((root, index) => {
    const app = root.application, state = app?.inspect();
    return { id: ids[index], status: root.status, scopes: state?.scopes.length ?? 0,
      scopeResources: state?.scopes.reduce((count, scope) => count + scope.resources + scope.operations.length, 0) ?? 0,
      renderer: app?.renderer.inspectResources() ?? {}, elements: document.getElementById(ids[index])!.childElementCount };
  }), staticContentRetained: document.getElementById("static-content") === staticContent });
const preserved = () => ids.every(id => {
  const current = document.getElementById(id)!.querySelectorAll("*");
  const initial = initialNodes.get(id);
  return initial && current.length === initial.length && initial.every((node, index) => current[index] === node);
});
const activate = async () => {
  await Promise.all(roots.map(async (root, index) => {
    const start = performance.now();
    const app = await root.activate();
    hydration.push({ id: ids[index], milliseconds: performance.now() - start, status: app?.status });
  }));
  readyAt = performance.now();
  document.body.dataset.ready = "true";
};
const fixture = { ids, roots, errors, events, activations, hydration, initialSummaries, resources, preserved,
  get api() { return api!; }, get readyAt() { return readyAt!; }, get moduleReadyAt() { return moduleReadyAt!; }, get inputAt() { return inputAt!; },
  get mutations() { return mutations; }, resetMutations() { mutationObserver.takeRecords(); mutations = { text: 0, attributes: 0, additions: 0, removals: 0 }; },
  dispose(index: number) { roots[index].dispose(); initialNodes.delete(ids[index]); },
  disposeAll() {
    islands.dispose(); initialNodes.clear(); mutationObserver.disconnect(); eventObserver?.disconnect();
    document.removeEventListener("input", captureInput, true);
  },
};
declare global {
  var ssrBenchmark: typeof fixture;
}
globalThis.ssrBenchmark = fixture;
export type SSRResources = ReturnType<typeof resources>;

activate().catch(error => errors.push(error.message));
addEventListener("pagehide", () => ssrBenchmark.disposeAll(), { once: true });
