import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as api from "./program.mjs";
import { createPatchBridge, type CompiledPatch } from "../../runtime/patch.mjs";
import type { ElementView } from "../../runtime/dom-types.mjs";
import type { BrowserEventInput } from "../../runtime/bridge.mjs";
import { listToArray } from "../../runtime/lean.mjs";

const bridge = createPatchBridge(api);
type ElementPatch = Extract<CompiledPatch, {kind: "element"}>;
type KeyedPatch = Extract<CompiledPatch, {kind: "keyed"}>;

test("checked selection and patch execution agree with native Lean", async () => {
  const native = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  assert.deepEqual(listToArray(api.resultValues()), native);
  assert.deepEqual(native, ["true", "false", "2", "1", "B", "after"]);
  const initial = api.appInit("A");
  const noisy = api.stepState(api.appUpdate(initial, api.noise()));
  assert.deepEqual(bridge.patch(api.appPatch(initial, noisy)), { kind: "keep" });
});

test("generated patches omit unchanged fields and refresh captured handlers", () => {
  const initial = api.appInit("A");
  const changed = api.stepState(api.appUpdate(initial, api.add(1n)));
  const patch = bridge.patch(api.appPatch(initial, changed));
  assert.equal(patch.kind, "element");
  assert.equal(Object.hasOwn(patch, "attributes"), false);
  assert.equal(Object.hasOwn(patch.children[2], "properties"), false);
  assert.deepEqual((patch.children[3] as ElementPatch).children, [{ kind: "text", value: "1" }]);
  const updated = api.stepState(api.appReceive(changed, "B"));
  const received = bridge.patch(api.appPatch(changed, updated)) as ElementPatch;
  const rows = (received.children[6] as ElementPatch).children[0] as KeyedPatch;
  const button = (rows.children[3].patch as ElementPatch).children[1] as ElementPatch;
  const message = (button.events![0].handler as (input: BrowserEventInput) => unknown)({ facts: {}, button: 0 });
  assert.deepEqual(api.stepOutputs(api.appUpdate(updated, message)), ["B:3"]);
  const reversed = api.stepState(api.appUpdate(updated, api.reverse()));
  const reordered = bridge.patch(api.appPatch(updated, reversed)) as ElementPatch;
  const keys = ((reordered.children[6] as ElementPatch).children[0] as KeyedPatch).children.map(item => item.key);
  assert.equal(keys[0], "29");
  assert.equal(keys.at(-1), "0");
});

test("static templates and extracted dynamic helpers reach the same browser tree", () => {
  const initial = api.appInit("A");
  const view = bridge.view(api.appViewIR(initial)) as ElementView;
  assert.equal(view.children![0].template!.identity, "fixture-heading");
  assert.deepEqual(view.children![0].template!.parent, { tag: "section", namespace: "http://www.w3.org/1999/xhtml" });
  const helper = (view.children![5] as ElementView).children![0];
  assert.equal(helper.kind, "text");
  assert.equal(helper.value, "helper:A");
  const common = bridge.common.html(api.appView(initial)) as ElementView;
  const commonHelper = (common.children![5] as ElementView).children![0];
  assert.equal(commonHelper.kind, "text");
  assert.equal(commonHelper.value, "helper:A");
});
