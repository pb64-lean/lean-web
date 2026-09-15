import assert from "node:assert/strict";
import { decodeWasmView } from "./wasm-view.mjs";

const sent: string[] = [];
const view = decodeWasmView(JSON.stringify({
  kind: "element",
  tag: "button",
  namespace: "http://www.w3.org/1999/xhtml",
  attributes: [],
  properties: {},
  children: [{ kind: "text", value: "Save" }],
  events: [{ binding: "root:event:0", type: "click", preventDefault: true, immediate: [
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
const snapshot = {
  facts: { trusted: true, cancelable: true, bubbles: true },
  modifiers: { altKey: false, controlKey: false, metaKey: false, shiftKey: false },
  type: "click", value: "", checked: false, selected: false, inputType: "", data: null,
  composing: false, isComposing: false, selection: null, key: "", code: "", repeating: false,
  repeat: false, button: 0, clipboardText: null, timestamp: 0,
} as const;
view.events?.[0]?.handler(snapshot);
await Promise.resolve();
assert.deepEqual(JSON.parse(sent[0]), {
  kind: "event",
  binding: "root:event:0",
  payload: {
    facts: { trusted: true, cancelable: true, bubbles: true },
    modifiers: { altKey: false, controlKey: false, metaKey: false, shiftKey: false },
    button: "0", key: "", code: "", repeating: false, composing: false, value: "",
    inputType: "", data: null, compositionData: "", selection: null,
  },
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
    event: {
      facts: { trusted: true, cancelable: true, bubbles: true },
      modifiers: { altKey: false, controlKey: false, metaKey: false, shiftKey: false },
      button: "0", key: "", code: "", repeating: false, composing: false, value: "",
      inputType: "", data: null, compositionData: "", selection: null,
    },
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
