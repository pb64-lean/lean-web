import * as api from "./program.mjs";
import { mountCompiledComponent, createPatchBridge } from "../../runtime/patch.mjs";
import { createRenderer } from "../../runtime/dom.mjs";

const outputs: unknown[] = [];
const errors: string[] = [];
const app = mountCompiledComponent(document.getElementById("app")!, api, "A", {
  decodeProps: (value: unknown) => typeof value === "string" ? { ok: true, value } : { ok: false, error: "expected text" },
  onOutput: (value: unknown) => outputs.push(value), onError: (error: unknown) => errors.push((error as Error).message),
});

function rendererChecks() {
  const assert = (value: unknown, message: string) => { if (!value) throw new Error(message); };
  const host = document.createElement("div");
  document.body.append(host);
  const renderer = createRenderer(host);
  const text = (value: string) => ({ kind: "text" as const, value });
  const element = (tag: string, children: unknown[], extra: {[name: string]: unknown} = {}) => ({ kind: "element" as const, tag, children, ...extra });
  const staticView = (value: string) => element("p", [text(value)], { template: { identity: "same-id", parent: { tag: "div", namespace: "html" } } });
  try {
    renderer.commit(renderer.prepare(element("div", [staticView("one"), staticView("two")])));
    assert(host.textContent === "onetwo", "template content must be compared for repeated identities");
    assert(renderer.inspectWork().templateBuilds === 2, "different content rebuilds a template");
    const original = host.firstChild;
    let caught = false;
    try { renderer.prepare(element("section", [staticView("wrong-context")])); } catch (error) { caught = (error as {code: string}).code === "template-context"; }
    assert(caught && host.firstChild === original, "insertion context mismatch must fail before mutation");
    caught = false;
    try { renderer.prepare(element("script", [], { template: { identity: "active" }, source: { file: "Fixture.lean", line: 8, column: 4 } })); }
    catch (error) { caught = (error as {code: string}).code === "active-content" && (error as {source: {file: string}}).source.file === "Fixture.lean"; }
    assert(caught, "template content follows ordinary security and source diagnostics");
    caught = false;
    try { renderer.prepare({ kind: "patch", patch: { kind: "element", children: [{ kind: "keep" }, { kind: "keep" }, { kind: "keep" }] } }); }
    catch (error) { caught = (error as {code: string}).code === "invalid-patch"; }
    assert(caught && host.firstChild === original, "invalid sparse updates must be rejected before mutation");
    const prepared = renderer.prepare({ kind: "patch", patch: { kind: "keep" } });
    renderer.commit(prepared);
    caught = false;
    try { renderer.commit(prepared); } catch (error) { caught = (error as {code: string}).code === "stale-preparation"; }
    assert(caught, "prepared patches can be committed only once");
    const child = (key: string, value: string) => ({ kind: "component" as const, slot: "rows", componentType: "Row", key, view: element("span", [text(value)]) });
    renderer.commit(renderer.prepare({ kind: "fragment", children: [child("a", "A"), child("b", "B")] }));
    const nodes = [...host.querySelectorAll("span")];
    renderer.commit(renderer.prepare({ kind: "patch", patch: { kind: "fragment", children: [
      { kind: "replace", view: child("b", "B2") }, { kind: "replace", view: child("a", "A2") },
    ] } }));
    assert(host.querySelectorAll("span")[0] === nodes[1] && host.querySelectorAll("span")[1] === nodes[0], "component identity survives sparse positional reorder");
    assert(host.textContent === "B2A2", "component replacement regions update their retained nodes");
    caught = false;
    try { renderer.prepare({ kind: "patch", patch: { kind: "fragment", children: [
      { kind: "keep" }, { kind: "replace", view: child("b", "duplicate") },
    ] } }); } catch (error) { caught = (error as {code: string}).code === "duplicate-component"; }
    assert(caught && host.textContent === "B2A2", "cached component identities still reject duplicates from changed siblings");
    renderer.commit(renderer.prepare({ kind: "patch", patch: { kind: "fragment", children: [] } }));
    assert(host.querySelectorAll("span").length === 0, "sparse child deletion releases nodes");
    renderer.commit(renderer.prepare({ kind: "patch", patch: { kind: "fragment", children: [
      { kind: "fragment", children: [{ kind: "replace", view: text("inserted") }] },
    ] } }));
    assert(host.textContent === "inserted", "new empty-fragment bases accept sparse insertion");
    const retained = renderer.prepare({ kind: "patch", patch: { kind: "keep" } });
    const intruder = document.createElement("i");
    host.append(intruder);
    caught = false;
    try { renderer.commit(retained); } catch (error) { caught = (error as {code: string}).code === "detached-boundary"; }
    assert(caught, "synchronous external changes between preparation and commit invalidate structural reuse");
    return renderer.inspectWork();
  } finally { renderer.dispose(); host.remove(); }
}

function semanticChecks() {
  const host = document.createElement("div");
  document.body.append(host);
  const messages: string[] = [];
  const renderer = createRenderer(host, { enqueue: (message: unknown) => messages.push(api.messageLabel(message)) });
  const bridge = createPatchBridge(api);
  try {
    const initial = api.formView("old", 0n);
    const updated = api.formView("new", 1n);
    renderer.commit(renderer.prepare(bridge.view(initial)));
    const input = host.querySelector("input")!;
    renderer.commit(renderer.prepare({ kind: "patch", patch: bridge.patch(api.viewPatch(initial, updated)) }));
    if (input !== host.querySelector("input") || input.value !== "new") throw new Error("semantic control replacement must update its retained input");
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "x" }));
    const event = new Event("submit", { bubbles: true, cancelable: true });
    host.querySelector("form")!.dispatchEvent(event);
    if (!event.defaultPrevented) throw new Error("semantic form interception must retain its policy");
    return messages;
  } finally { renderer.dispose(); host.remove(); }
}

const fixtureState = { api, app, outputs, errors, bridge: createPatchBridge(api), createRenderer, rendererChecks, semanticChecks };
declare global { var fixture: typeof fixtureState; }
globalThis.fixture = fixtureState;
