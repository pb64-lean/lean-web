import assert from "node:assert/strict";
import { createWasmViewDecoder, decodeWasmView } from "./wasm-view.mjs";
import { snapshotBrowserEvent } from "./event-snapshot.mjs";

const sent: string[] = [];
const view = decodeWasmView(JSON.stringify({
  kind: "element",
  tag: "button",
  namespace: "http://www.w3.org/1999/xhtml",
  attributes: [],
  properties: {},
  children: [{ kind: "text", value: "Save" }],
  events: [{ binding: "root:event:0", type: "click", reads: [{name: "id", path: ["target", "id"]}], preventDefault: true, immediate: [
    { predicate: [{ kind: "equals", field: "trusted", value: "false" }],
      operation: { kind: "openWindow", value: [{ kind: "literal", value: "/untrusted" }] } },
    { predicate: [{ kind: "equals", field: "trusted", value: "true" }],
      operation: { kind: "writeClipboard", value: [
        { kind: "literal", value: "clip:" }, { kind: "field", field: "trusted" },
        { kind: "literal", value: ":" }, { kind: "field", field: "button" },
      ] } },
  ] }],
}), input => { sent.push(input); });

assert.equal(view.kind, "element");
if (view.kind !== "element") throw new Error("Expected element view");
assert.equal(view.children?.[0]?.kind, "text");
assert.deepEqual(view.events?.[0]?.reads, [{name: "id", path: ["target", "id"]}]);
const snapshot = {
  ...snapshotBrowserEvent(new Event("click", { cancelable: true, bubbles: true })),
  facts: { trusted: true, cancelable: true, bubbles: true },
  modifiers: { altKey: false, controlKey: false, metaKey: false, shiftKey: false },
  type: "click", value: "", checked: false, selected: false, inputType: "", data: null,
  composing: false, isComposing: false, selection: null, key: "", code: "", repeating: false,
  repeat: false, button: 0, clipboardText: null, timestamp: 0, properties: {id: "button"},
} as const;
view.events?.[0]?.handler(snapshot);
await Promise.resolve();
assert.deepEqual(JSON.parse(sent[0]), {
  kind: "event",
  binding: "root:event:0",
  payload: snapshot,
});
const immediate = view.events?.[0]?.action?.(snapshot);
assert.deepEqual(immediate?.operation, { kind: "writeClipboard", value: "clip:true:0" });
immediate?.outcome({ ok: true, value: "" });
await Promise.resolve();
assert.deepEqual(JSON.parse(sent[1]), {
  kind: "immediate",
  binding: "root:event:0",
  payload: {
    rule: "1",
    event: snapshot,
    outcome: { ok: true, value: "" },
  },
});

assert.throws(() => decodeWasmView({
  kind: "element", tag: "button", namespace: "http://www.w3.org/1999/xhtml",
  attributes: [], properties: {}, children: [],
  events: [{ binding: "root:event:0", type: "click", immediate: [
    { predicate: [], operation: { kind: "writeClipboard", value: [{ kind: "field", field: "unknown" }] } },
  ] }],
}, () => {}), /unknown/);

assert.throws(() => decodeWasmView({
  kind: "element", tag: "button", attributes: [], properties: {}, children: [],
  events: [{binding: "event", type: "click", reads: [{name: "bad", path: ["constructor"]}]}],
}, () => {}), /invalid|reserved/);

const foreignSent: string[] = [];
const foreign = decodeWasmView({
  kind: "foreign", identity: "picker", adapter: "picker", tag: "section",
  namespace: "http://www.w3.org/1999/xhtml", attributes: [], properties: {},
  props: { choices: ["alpha", "beta"], selected: "alpha" }, binding: "root:foreign",
}, input => { foreignSent.push(input); });
assert.equal(foreign.kind, "foreign");
if (foreign.kind !== "foreign") throw new Error("Expected foreign view");
assert.deepEqual(foreign.props, { choices: ["alpha", "beta"], selected: "alpha" });
foreign.handler?.({ selected: "beta", index: 1 });
await Promise.resolve();
assert.deepEqual(JSON.parse(foreignSent[0]), {
  kind: "foreign", binding: "root:foreign", payload: { selected: "beta", index: 1 },
});
assert.throws(() => decodeWasmView({
  kind: "foreign", identity: "picker", adapter: "picker", tag: "section",
  namespace: "http://www.w3.org/1999/xhtml", attributes: [], properties: {}, props: null, binding: 3,
}, () => {}), /text or null/);

const digitPattern = { kind: "star", pattern: { kind: "range", first: "48", last: "57" } };
function conditionalAction(pattern: unknown, input: string | null) {
  const parsed = decodeWasmView({
    kind: "element", tag: "input", namespace: "http://www.w3.org/1999/xhtml", attributes: [], properties: {}, children: [],
    events: [{ binding: "edit", type: "beforeinput", immediate: [{
      predicate: [{ kind: "notMatching", field: "data", pattern }], operation: { kind: "preventDefault" },
    }] }],
  }, () => {});
  if (parsed.kind !== "element") throw new Error("Expected input element");
  return parsed.events?.[0]?.action?.({ ...snapshot, data: input });
}
assert.equal(conditionalAction(digitPattern, "123"), null);
assert.equal(conditionalAction(digitPattern, ""), null);
assert.equal(conditionalAction(digitPattern, null), null);
assert.deepEqual(conditionalAction(digitPattern, "12a")?.operation, { kind: "preventDefault" });
const nullableUnicode = { kind: "star", pattern: { kind: "choice", patterns: [
  { kind: "literal", value: "" }, { kind: "literal", value: "🦀" },
] } };
assert.equal(conditionalAction(nullableUnicode, "🦀🦀"), null);
assert.deepEqual(conditionalAction(nullableUnicode, "🦀x")?.operation, { kind: "preventDefault" });

const generations: number[] = [];
let generation = 1;
const decoder = createWasmViewDecoder(() => { generations.push(generation); }, {
  captureSender() {
    const captured = generation;
    return () => { generations.push(captured); };
  },
});
const rawButton = {
  kind: "element", tag: "button", attributes: [], properties: {}, children: [],
  events: [{type: "click", binding: "click", immediate: [
    {predicate: [], operation: {kind: "writeClipboard", value: [{kind: "literal", value: "copied"}]}},
  ]}],
};
const rawForeign = {kind: "foreign", identity: "widget", adapter: "widget", binding: "foreign"};
const before = decoder({kind: "fragment", children: [rawButton, rawForeign]});
const after = decoder({kind: "fragment", children: [rawButton, rawForeign, {kind: "text", value: "added"}]});
assert(before.kind === "fragment" && after.kind === "fragment");
assert.equal(before.children![0], after.children![0]);
assert.equal(before.children![1], after.children![1]);
const button = before.children![0];
const widget = before.children![1];
assert(button.kind === "element" && widget.kind === "foreign");
const action = button.events![0].action!(snapshot)!;
const capturedForeign = widget.handler!.capture!();
generation = 2;
button.events![0].handler(snapshot);
action.outcome({ok: true, value: ""});
widget.handler!("current");
capturedForeign("captured");
assert.deepEqual(generations, [2, 1, 2, 1]);

const callbackWire = {
  kind: "element", tag: "input", attributes: [], properties: {}, children: [],
  events: [{binding: "callback", type: "beforeinput", immediateCallback: true}],
};
assert.throws(() => decodeWasmView(callbackWire, () => {}), /main-thread Wasm execution/);
const callbackSent: string[] = [];
const selectedInputs: unknown[] = [];
let capturedGeneration = "first";
const callbackView = decodeWasmView(callbackWire, () => {}, {
  captureSender() {
    const generation = capturedGeneration;
    return value => { callbackSent.push(generation + ":" + value); };
  },
  selectImmediate(binding, input) {
    selectedInputs.push([binding, input.data]);
    return input.data === "accepted" ? null : {kind: "preventDefault"};
  },
});
if (callbackView.kind !== "element") throw new Error("Expected callback element");
assert.equal(callbackView.events?.[0]?.action?.({...snapshot, data: "accepted"}), null);
const callbackRequest = callbackView.events?.[0]?.action?.({...snapshot, data: "rejected"});
assert.deepEqual(callbackRequest?.operation, {kind: "preventDefault"});
capturedGeneration = "second";
callbackRequest?.outcome({ok: true, value: ""});
await Promise.resolve();
assert.deepEqual(selectedInputs, [["callback", "accepted"], ["callback", "rejected"]]);
assert.equal(callbackSent.length, 1);
assert(callbackSent[0].startsWith("first:"));
assert.deepEqual(JSON.parse(callbackSent[0].slice("first:".length)), {
  kind: "immediateCallback", binding: "callback", payload: {
    event: {...snapshot, data: "rejected"}, outcome: {ok: true, value: ""},
  },
});

const {diffWasmView} = await import("./wasm-view-patch.mjs");
const locatedSource = {file: "Fixture.lean", line: 1};
const retainedForeign = {kind: "foreign" as const, identity: "same", adapter: "foreign", tag: "div"};
const firstLocated = {kind: "located" as const, source: locatedSource, view: {
  kind: "fragment" as const, children: [{kind: "text" as const, value: "before"}, retainedForeign],
}};
const nextLocated = {...firstLocated, view: {...firstLocated.view,
  children: [{kind: "text" as const, value: "after"}, retainedForeign],
}};
assert.deepEqual(diffWasmView(firstLocated, nextLocated), {kind: "located", patch: {
  kind: "fragment", children: [{kind: "text", value: "after"}, {kind: "keep"}],
}});
