import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as api from "./program.mjs";
import { createBridge, type BrowserEventInput } from "../../runtime/bridge.mjs";
import type { ElementView } from "../../runtime/dom-types.mjs";
import { listToArray } from "../../runtime/lean.mjs";

test("generated component phases and extracted views agree with native Lean", async () => {
  const native = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  assert.deepEqual(listToArray(api.resultValues()), native);
  assert.deepEqual(native, ["0", "1", "1", "a🦀é", "0", "Typed syntaxIncrement1a🦀é", "Web.Integration.SyntaxFixture.Counter/save"]);
});

test("generated Html reaches the public browser bridge with typed event handlers", () => {
  const bridge = createBridge(api);
  const initial = api.appInit(4n);
  const unlocate = (view: ReturnType<typeof bridge.html>): ReturnType<typeof bridge.html> => view.kind === "located" ? unlocate(view.view) : view;
  const root = unlocate(bridge.html(api.appView(initial))) as ElementView;
  assert.equal(root.tag, "section");
  const children = root.children!.map(unlocate) as ElementView[];
  const message = (children[2].events![0].handler as (input: BrowserEventInput) => unknown)({ value: "draft 🦀", inputType: "insertText", facts: {} });
  const edited = api.stepState(api.appUpdate(initial, message));
  assert.equal(api.stateDraft(edited), "draft 🦀");
  const clicked = (children[1].events![0].handler as (input: BrowserEventInput) => unknown)({ button: 0, facts: {} });
  const transition = api.appUpdate(edited, clicked);
  assert.equal(api.stateCount(api.stepState(transition)), 1n);
  assert.deepEqual(api.stepOutputs(transition), [1n]);
  assert.equal(children[5].namespace, "http://www.w3.org/2000/svg");
  assert.equal(children[6].tag, "syntax-widget");
  assert.equal(children[6].events![0].type, "ready");
  assert.equal(api.actionName(), "Web.Integration.SyntaxFixture.Counter/save");
});
