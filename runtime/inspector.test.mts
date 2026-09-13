import { createInspector, mountInspector } from "./inspector.mjs";
import { createScheduler } from "./scheduler.mjs";
import { LeanRuntimeError } from "./errors.mjs";

const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
const equal = (actual: unknown, expected: unknown, message: string) => assert(Object.is(actual, expected), `${message}: ${String(actual)} !== ${String(expected)}`);

export function runInspectorTests() {
  let rejected = false;
  try { createInspector({} as Parameters<typeof createInspector>[0]); } catch { rejected = true; }
  assert(rejected, "explicit projections required");
  const owner = { session: 1n, generation: 0n };
  const inspector = createInspector({ capacity: 4, projectInput: (message: { name: string; secret?: string }) => message.name,
    projectState: (state: { count: number }) => ({ count: state.count }), projectView: (view: { count: number; title: string }) => ({ counter: view.count, heading: view.title }) });
  const state = { count: 0, secret: "do not retain" };
  const frame = (value: typeof state) => ({ state: value, view: { count: value.count, title: "Counter" }, scopes: [{ owner, parent: null }], plans: [], outputs: [] });
  const scheduler = createScheduler({ state, trace: inspector.trace,
    prepare(state: { count: number; secret: string }) { return frame({ ...state, count: state.count + 1 }); },
    dom: { prepare: (value: unknown) => value, commit() {}, dispose() {} }, onError: (error: unknown) => { throw error; },
  });
  scheduler.start(frame(state));
  inspector.connect(scheduler);
  scheduler.enqueue({ target: owner, message: { name: "increment", secret: "hidden input" } });
  let history = inspector.snapshot();
  equal(history.entries.map(entry => entry.kind).join(","), "render,input,render", "input and render order");
  equal(history.entries[1].sequence, "0n", "scheduler input sequence");
  equal((history.entries[2].state as { count: number }).count, 1, "selected state");
  equal((history.entries[2].invalidated as string[]).join(","), "counter", "changed region projection");
  assert(!JSON.stringify(history).includes("secret") && !JSON.stringify(history).includes("hidden"), "unselected state and input absent");
  state.count = 99;
  equal((history.entries[0].state as { count: number }).count, 0, "snapshots do not retain mutable models");
  scheduler.enqueue({ target: owner, message: { name: "increment" } });
  equal(inspector.snapshot().entries.length, 4, "bounded capture");
  equal(inspector.snapshot().dropped, 1, "evicted entry count");
  inspector.pause();
  scheduler.enqueue({ target: owner, message: { name: "increment" } });
  equal(inspector.snapshot().entries.length, 4, "paused capture");
  equal(scheduler.status, "running", "pause does not affect application");
  inspector.clear(); inspector.pause(false);
  inspector.error(new LeanRuntimeError("execution", "mapped failure", { module: "Fixture.Main", name: "Fixture.select", line: 4, column: 2 }));
  equal((inspector.snapshot().entries[0].source as { module: string }).module, "Fixture.Main", "mapped diagnostic source retained");
  inspector.dispose(); scheduler.dispose();

  for (const projected of [() => { throw new Error("bad projection"); }, () => ({ nested: { nested: {} } }),
    () => "x".repeat(500), () => { const value: { self?: unknown } = {}; value.self = value; return value; }, () => new Array(1000000),
    () => { throw { get message() { throw new Error("broken diagnostic"); } }; }]) {
    const guarded = createInspector({ projectInput: projected, projectState: value => value, maxDepth: 1, maxBytes: 200, maxNodes: 20 });
    const app = createScheduler({ state: 0, trace: guarded.trace,
      prepare(state: number) { return { state: state + 1, view: null, scopes: [{ owner, parent: null }], plans: [], outputs: [] }; },
      dom: { prepare: (value: unknown) => value, commit() {}, dispose() {} }, onError: (error: unknown) => { throw error; },
    });
    app.start({ state: 0, view: null, scopes: [{ owner, parent: null }], plans: [], outputs: [] });
    app.enqueue({ target: owner, message: "input" });
    equal(app.state, 1, "projection failure preserves reducer execution");
    equal(app.status, "running", "projection failure does not crash application");
    assert(guarded.snapshot().entries.some(entry => entry.kind === "projection-error"), "projection error visible");
    app.dispose(); guarded.dispose();
  }
  return ["explicit projections and immutable bounded history", "message/render order and changed regions", "mapped errors and projection failure isolation"];
}

export function runInspectorDomTests() {
  const cases = runInspectorTests();
  const host = document.createElement("div"); document.body.append(host);
  const inspector = createInspector({ projectInput: value => value, projectState: value => value });
  const panel = mountInspector(host, inspector);
  inspector.trace.project({ kind: "render", state: { count: 1 }, view: null, scopes: [] });
  equal(host.querySelectorAll("li").length, 1, "UI displays entries");
  const pause = host.querySelector("button")!; pause.click();
  assert(inspector.snapshot().paused, "pause UI");
  equal(pause.textContent, "Resume capture", "pause label");
  pause.click();
  inspector.trace.project({ kind: "input", message: "<img onerror='bad'>", sequence: 0n });
  equal(host.querySelectorAll("img").length, 0, "projection text is escaped");
  host.querySelectorAll("button")[1].click();
  equal(host.querySelectorAll("li").length, 0, "clear UI");
  panel.dispose(); inspector.dispose(); host.remove();
  cases.push("inspector UI controls and text isolation");
  return cases;
}
