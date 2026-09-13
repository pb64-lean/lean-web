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
  events: [{ binding: "root:event:0", type: "click", preventDefault: true }],
}), input => { sent.push(input); });

assert.equal(view.kind, "element");
if (view.kind !== "element") throw new Error("Expected element view");
assert.equal(view.children?.[0]?.kind, "text");
view.events?.[0]?.handler({
  facts: { trusted: true, cancelable: true, bubbles: true },
  modifiers: { altKey: false, controlKey: false, metaKey: false, shiftKey: false },
  type: "click", value: "", checked: false, selected: false, inputType: "", data: null,
  composing: false, isComposing: false, selection: null, key: "", code: "", repeating: false,
  repeat: false, button: 0, clipboardText: null, timestamp: 0,
});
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
