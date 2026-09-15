import type { LeanRuntimeError } from "../../../../runtime/errors.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { chmod, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as api from "./fixture.mjs";
import { createBridge, type BridgeApi, type BrowserEventInput } from "../../../../runtime/bridge.mjs";
import { createEffectRegistry } from "../../../../runtime/capability.mjs";
import type { EffectContext, Outcome } from "../../../../runtime/effects.mjs";
import type { ControlObservation } from "../../../../runtime/dom-types.mjs";
import { ABI_VERSION, VIEW_FORMAT } from "../../../../runtime/version.mjs";

test("generated browser module and host require matching view formats", () => {
  assert.equal(api.browserViewFormat(), BigInt(VIEW_FORMAT));
  assert.doesNotThrow(() => createBridge(api));
  for (const format of [0n, BigInt(VIEW_FORMAT + 1), VIEW_FORMAT, undefined]) {
    assert.throws(() => createBridge({ ...api, browserViewFormat: (() => format) as BridgeApi["browserViewFormat"] }),
      (error: LeanRuntimeError) => error.name === "LeanRuntimeError" && error.phase === "initialization" && /view format mismatch/.test(error.message));
  }
  assert.throws(() => createBridge({ ...api, browserViewFormat: undefined } as unknown as BridgeApi), /no view format version/);
});

test("actual emitted module rejects a mismatched runtime during import", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-abi-mismatch-"));
  try {
    await cp(new URL("../../../../runtime/", import.meta.url), join(directory, "runtime"), { recursive: true, dereference: true });
    await cp(new URL("./fixture_effects/", import.meta.url), join(directory, "fixture_effects"), { recursive: true, dereference: true });
    const versionPath = join(directory, "runtime/version.mjs");
    const version = await readFile(versionPath, "utf8");
    const declaration = `export const ABI_VERSION = ${ABI_VERSION};`;
    assert.ok(version.includes(declaration));
    await chmod(versionPath, 0o600);
    await writeFile(versionPath, version.replace(declaration, `export const ABI_VERSION = ${ABI_VERSION + 1};`));
    const generated = await readFile(new URL("./fixture.mjs", import.meta.url), "utf8");
    const runtimePath = '"../../../../runtime/lean.mjs"';
    assert.ok(generated.includes(runtimePath));
    const modulePath = join(directory, "fixture.mjs");
    await writeFile(modulePath, generated.replace(runtimePath, '"./runtime/lean.mjs"'));
    await assert.rejects(import(pathToFileURL(modulePath).href), (error: LeanRuntimeError) =>
      error.name === "LeanRuntimeError" && error.phase === "initialization" &&
      error.message === `runtime ABI mismatch: expected ${ABI_VERSION}, received ${ABI_VERSION + 1}`);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("generic HTML exports retain source, properties, and event snapshots", () => {
  const located = api.fixtureView();
  assert.equal(api.htmlKind(located), "located");
  const source = api.htmlSource(located)[0];
  assert.deepEqual([api.sourceFile(source), api.sourceLine(source), api.sourceColumn(source)],
    ["input.lean", 23n, 8n]);
  const view = api.htmlChildren(located)[0];
  assert.equal(api.htmlKind(view), "element");
  assert.equal(api.htmlTag(view), "input");
  assert.equal(api.htmlNamespace(view), "http://www.w3.org/1999/xhtml");
  const attributes = api.htmlAttributes(view);
  assert.deepEqual(attributes.map((value: unknown) => [api.attributeName(value), api.attributePresent(value), api.attributeValue(value)]),
    [["aria-label", 1, "draft"], ["hidden", 0, ""]]);
  const properties = api.htmlProperties(view);
  assert.deepEqual(properties.map(api.propertyName), ["value", "checked", "tabIndex"]);
  assert.deepEqual(properties.map(api.propertyKind), ["string", "boolean", "integer"]);
  assert.equal(api.propertyText(properties[0]), "A🦊B");
  assert.equal(api.propertyBoolean(properties[1]), 1);
  assert.equal(api.propertyInteger(properties[2]), -2n);
  const binding = api.htmlEvents(view)[0];
  assert.deepEqual([api.eventName(binding), api.eventPhase(binding), api.eventPreventDefault(binding), api.eventPropagation(binding)],
    ["input", "capture", 1, "stop"]);
  let input = api.eventInputValue(api.eventInputEmpty(), "A🦊B");
  input = api.eventInputText(input, "insertCompositionText", "🦊", 1, 1);
  input = api.eventInputSelection(input, 1n, 3n, "backward", 1);
  assert.deepEqual(api.eventMessages(binding, input), ["A🦊B:🦊:1:3:true"]);
  assert.deepEqual(api.eventMessages(binding, api.eventInputSelection(input, 0n, 0n, "none", 0)), []);
});

test("semantic forms bridge copies checked values, options, capabilities, batches, and submitters", () => {
  const bridge = createBridge(api);
  const controlView = bridge.html(api.fixtureControl());
  assert.equal(controlView.kind, "element");
  const control = controlView.control!;
  const checked = { serial: 7n, kind: "edit", snapshot: { kind: "checked", checked: true, composition: "inactive",
    capabilities: { draft: "checked", selection: "none" } } };
  assert.equal(control.handler(checked as ControlObservation), "7:checked::true::checked:false");
  const options = { serial: 8n, kind: "change", snapshot: { kind: "options", selectedValues: ["a", "🦊"], composition: "inactive",
    capabilities: { draft: "options", selection: "none" } } };
  assert.equal(control.handler(options as unknown as ControlObservation), "8:options::false:a,🦊:options:false");
  const numeric = { serial: 9n, kind: "hydrateAdopt", snapshot: { kind: "text", value: "", composition: "uncertain",
    capabilities: { draft: "native", selection: "none" } } };
  assert.equal(control.handler(numeric as ControlObservation), "9:text::false::native:false");
  const formView = bridge.html(api.fixtureForm());
  assert.equal(formView.kind, "element");
  const form = formView.form!;
  const controls = [{ identity: "first", observation: checked as ControlObservation }, { identity: "second", observation: options as unknown as ControlObservation }];
  assert.equal(form.handler({ kind: "reset", controls }), "first,second:reset");
  assert.equal(form.handler({ kind: "hydrateAdopt", controls }), "first,second:hydrate");
  assert.equal(form.handler({ kind: "submit", controls, submitter: { identity: "save", name: "intent", value: "save",
    action: "https://example.test/save", method: "post", enctype: "text/plain", target: "result", noValidate: false } }),
  "first,second:intent:save:https://example.test/save");
});

test("generic effect exports resume typed success and failure continuations", () => {
  const task = api.fixtureTask();
  assert.equal(api.taskKind(task), "request");
  const request = api.taskRequests(task)[0];
  assert.equal(api.requestOperation(request), 7n);
  assert.deepEqual(api.taskValues(api.requestSuccess(request, 12345678901234567890n)), ["result:12345678901234567890"]);
  assert.deepEqual(api.taskValues(api.requestError(request, "denied")), ["error:denied"]);
  const plan = api.fixturePlan();
  assert.deepEqual(api.planErrors(plan), []);
  const directives = api.planDirectives(plan);
  assert.deepEqual(directives.map(api.directiveKind), ["start", "subscribe"]);
  assert.deepEqual(directives.map(api.directiveKey), ["load", "watch"]);
  assert.deepEqual(api.startCancelled(api.directiveStarts(directives[0])[0]), ["cancelled"]);
  const subscription = api.directiveSubscriptions(directives[1])[0];
  assert.equal(api.subscriptionOperation(subscription), 11n);
  assert.equal(api.subscriptionSuccess(subscription, 42n), "change:42");
  assert.equal(api.subscriptionError(subscription, "closed"), "closed");
});

test("the declared echo provider handles task and subscription values", () => {
  type EchoRegistry = (operation: unknown) => {
    run(operation: unknown, context: EffectContext): Outcome;
    subscribe(operation: unknown, emit: (outcome: Outcome) => unknown, context: EffectContext): () => void;
  };
  const bridge = createBridge(api), registry = createEffectRegistry(api) as EchoRegistry;
  const task = bridge.taskAdapter.inspect(api.fixtureTask());
  assert.equal(task.kind, "request");
  const outcome = registry(task.operation).run(task.operation, {});
  assert.deepEqual(bridge.taskAdapter.inspect(task.resume(outcome)), { kind: "pure", value: "result:7" });
  const subscription = bridge.plan(api.fixturePlan(), { session: "echo", generation: 0n }).directives[1];
  assert.equal(typeof subscription.success, "function");
  const success = subscription.success as (value: unknown) => unknown;
  const messages: unknown[] = [];
  const release = registry(subscription.operation).subscribe(subscription.operation,
    value => { assert.ok(value.ok); return messages.push(success(value.value)); }, {});
  assert.deepEqual(messages, ["change:11"]);
  release();
});

test("tree bridge retains owner generations and detailed failures", () => {
  const owners = api.fixtureOwners();
  const scopes = api.ownershipScopes(owners);
  assert.deepEqual(scopes.map((scope: unknown) => api.ownerGeneration(api.scopeOwner(scope))), [2n, 1n, 0n]);
  assert.equal(api.ownerGeneration(api.scopeParent(owners, scopes[0])[0]), 1n);
  assert.equal(api.ownerGeneration(api.scopeParent(owners, scopes[1])[0]), 0n);
  assert.deepEqual(api.scopeParent(owners, scopes[2]), []);
  const path = api.ownerPath(api.scopeOwner(scopes[0]));
  assert.deepEqual(path.map((child: unknown) => [api.childSlot(child), api.childType(child), api.childKey(child)]),
    [["items", "Input", "a"], ["label", "Text", "one"]]);
  const error = api.treeErrorText(api.fixtureError());
  assert.match(error, /duplicateChild/);
  assert.match(error, /12345678901234567890/);
  assert.match(error, /a\\"b/);
});

test("generic program and transition exports omit type-only context values", () => {
  const program = api.fixtureProgram();
  const initial = api.programInit(program, 9n);
  assert.equal(initial, 10n);
  assert.equal(api.htmlText(api.programView(program, initial)), "10");
  assert.deepEqual(api.planDirectives(api.programActivate(program, initial)), []);
  const updated = api.programUpdate(program, initial, 7n);
  assert.equal(api.updateState(updated), 17n);
  assert.deepEqual(api.planDirectives(api.updatePlan(updated)), []);
  const step = api.fixtureStep();
  assert.equal(api.stepState(step), 10n);
  assert.deepEqual(api.planDirectives(api.stepPlan(step)).map(api.directiveKey), ["load", "watch"]);
  assert.deepEqual(api.stepOutputs(step), ["first", "second"]);
  const current = api.fixtureCurrent();
  assert.equal(api.componentStateProps(current), "props");
  assert.equal(api.componentStateState(current), 12n);
});

test("host bridge invokes generated exports for branches, foreign hosts, and native event payloads", () => {
  const bridge = createBridge(api);
  const owner = { session: 10n, generation: 0n };
  const view = bridge.html(api.fixtureBranches(), owner);
  assert.equal(view.kind, "fragment");
  const [conditional, keyed, component, foreign] = view.children!;
  assert.equal(conditional.kind, "conditional");
  assert.equal(conditional.whenTrue.kind, "text");
  assert.deepEqual([conditional.identity, conditional.condition, conditional.whenTrue.value],
    ["choice", true, "selected"]);
  assert.equal(keyed.kind, "keyed");
  assert.equal(keyed.identity, "rows");
  assert.deepEqual(keyed.children.map(child => { assert.equal(child.view.kind, "text"); return [child.key, child.view.value]; }), [["a", "first"], ["b", "second"]]);
  assert.equal(component.kind, "component");
  assert.equal(component.view.kind, "text");
  assert.deepEqual([component.slot, component.componentType, component.key, component.view.value],
    ["body", "Editor", "one", "component"]);
  assert.equal(foreign.kind, "foreign");
  assert.deepEqual([foreign.identity, foreign.adapter, foreign.tag, foreign.namespace],
    ["chart", "plot", "svg", "http://www.w3.org/2000/svg"]);
  assert.deepEqual(foreign.attributes, [{ name: "xlink:href", namespace: "http://www.w3.org/1999/xlink", value: "#data" }]);
  assert.deepEqual({ ...foreign.properties }, { label: "series", visible: true, count: 3 });
  assert.deepEqual(foreign.props, ["series", [true, false]]);
  assert.equal(foreign.handler!("A🦊B"), "selected:A🦊B");
  assert.throws(() => foreign.handler!(42), /returned an invalid value/);
  assert.throws(() => foreign.handler!(undefined), /must contain JSON values/);
  const eventView = bridge.html(api.fixtureEvents(), owner);
  assert.equal(eventView.kind, "element");
  const events = eventView.events!;
  assert.deepEqual(events.map(event => event.type), ["click", "keydown", "compositionend", "refresh"]);
  assert.equal(events[0].passive, true);
  assert.equal(events[1].propagation, "stopImmediate");
  const handlers = events.map(event => event.handler as (input: BrowserEventInput) => unknown);
  assert.equal(handlers[0]({ button: 2, facts: { trusted: true }, modifiers: { controlKey: true } }), "2:true:true");
  assert.equal(handlers[1]({ key: "Process", code: "KeyA", repeat: true, isComposing: true, metaKey: true }),
    "Process:KeyA:true:true:true");
  assert.equal(handlers[2]({ data: "🦊", value: "A🦊B" }), "🦊:A🦊B");
  assert.equal(handlers[3]({ cancelable: true, bubbles: true }), "true:true");
  assert.deepEqual(events[3].reads, [{name: "name", path: ["target", "id"]}]);
  assert.equal(handlers[3]({ cancelable: true, bubbles: true, properties: {name: "copied"} }), "true:true:copied");
  const [start, subscription] = bridge.plan(api.fixturePlan(), owner, (left, right) => left === right).directives;
  assert.equal(start.cancelled, "cancelled");
  const task = bridge.taskAdapter.inspect(start.task);
  assert.equal(task.kind, "request");
  assert.equal(task.operation, 7n);
  assert.deepEqual(bridge.taskAdapter.inspect(task.resume({ ok: true, value: 42n })), { kind: "pure", value: "result:42" });
  assert.deepEqual(bridge.taskAdapter.inspect(task.resume({ ok: false, error: "denied" })), { kind: "pure", value: "error:denied" });
  assert.equal(typeof subscription.success, "function");
  assert.equal(typeof subscription.error, "function");
  assert.equal((subscription.success as (value: unknown) => unknown)(19n), "change:19");
  assert.equal((subscription.error as (value: unknown) => unknown)("closed"), "closed");
});
