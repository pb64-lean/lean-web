import type { BridgeApi, BridgeRouting } from "./bridge.mjs";
import type { ComponentApi, MountOptions } from "./mount.mjs";
import type { Owner } from "./effects.mjs";
import type { ControlBinding, ElementView, FormBinding, HostView } from "./dom-types.mjs";
import type { PreparedFrame } from "./scheduler.mjs";

export type CompiledPatch =
  | { kind: "keep" }
  | { kind: "replace"; view: HostView }
  | { kind: "text"; value: string }
  | ({ kind: "element"; children: CompiledPatch[] } & Pick<ElementView, "attributes" | "properties" | "events">)
  | { kind: "keyed"; children: { key: string; patch: CompiledPatch }[] }
  | { kind: "fragment"; children: CompiledPatch[] }
  | { kind: "control" | "form"; binding?: ControlBinding | FormBinding; patch: CompiledPatch }
  | { kind: "conditional" | "component" | "located"; patch: CompiledPatch };
export type CompiledView = HostView | { kind: "patch"; patch: CompiledPatch };
export interface PatchApi extends BridgeApi {
  irFormat(...args: unknown[]): bigint;
  irKind(...args: unknown[]): string;
  irChildren(...args: unknown[]): unknown[];
  irTemplateContext(...args: unknown[]): unknown[];
  irTemplateIdentity(...args: unknown[]): string;
  elementLocalName(...args: unknown[]): string;
  elementNamespace(...args: unknown[]): string;
  irSource(...args: unknown[]): unknown[];
  patchKind(...args: unknown[]): CompiledPatch["kind"];
  patchReplacement(...args: unknown[]): unknown;
  patchText(...args: unknown[]): string;
  patchChildren(...args: unknown[]): unknown[];
  patchAttributesChanged(...args: unknown[]): unknown;
  patchPropertiesChanged(...args: unknown[]): unknown;
  patchEventsChanged(...args: unknown[]): unknown;
  patchFields(...args: unknown[]): unknown;
  patchKeys(...args: unknown[]): string[];
  irHtml(...args: unknown[]): unknown;
}
export interface CompiledComponentApi extends Omit<ComponentApi, "appView">, PatchApi {
  appPropsTransition?(...args: unknown[]): unknown;
  appTransition?(...args: unknown[]): unknown;
  appViewIR(...args: unknown[]): unknown;
  preparedStep(...args: unknown[]): unknown;
  appPatch(...args: unknown[]): unknown;
  preparedPatch(...args: unknown[]): unknown;
}

import { createBridge } from "./bridge.mjs";
import { mountApplication } from "./mount.mjs";

function flattenLocations(view: HostView): HostView {
  if (view.kind === "located") return { ...flattenLocations(view.view), source: view.source };
  if ((view as { children?: unknown }).children) return { ...view, children: view.kind === "keyed"
    ? view.children.map(child => ({ ...child, view: flattenLocations(child.view) }))
    : (view as ElementView).children!.map(flattenLocations) } as HostView;
  if (view.kind === "conditional") return { ...view,
    whenTrue: flattenLocations(view.whenTrue), whenFalse: flattenLocations(view.whenFalse) };
  if ((view as { view?: HostView }).view) return { ...view, view: flattenLocations((view as { view: HostView }).view) } as HostView;
  return view;
}

export function createPatchBridge(api: PatchApi, routing: BridgeRouting = {}) {
  if (api.irFormat?.() !== 1n) throw new Error("Unsupported compiled patch format");
  const common = createBridge(api, routing);
  const html = (value: unknown, owner?: Owner): HostView => flattenLocations(common.html(value, owner));

  function annotate(value: unknown, rendered: HostView): HostView {
    const kind = api.irKind(value);
    const children = api.irChildren(value);
    if (kind === "static") {
      const parent = api.irTemplateContext(value);
      return { ...rendered, template: { identity: api.irTemplateIdentity(value),
        parent: parent.length ? { tag: api.elementLocalName(parent[0]), namespace: api.elementNamespace(parent[0]) } : null } };
    }
    if (kind === "located") {
      const source = api.irSource(value)[0];
      return { ...annotate(children[0], rendered), source: {
        file: api.sourceFile(source), line: Number(api.sourceLine(source)), column: Number(api.sourceColumn(source)),
      } };
    }
    if (kind === "control" || kind === "form") return annotate(children[0], rendered);
    if (kind === "component") return { ...(rendered as Extract<HostView, {kind: "component"}>), view: annotate(children[0], (rendered as Extract<HostView, {kind: "component"}>).view) };
    if (kind === "conditional") {
      const conditional = rendered as Extract<HostView, {kind: "conditional"}>;
      const key = conditional.condition ? "whenTrue" : "whenFalse";
      return { ...conditional, [key]: annotate(children[0], conditional[key]) };
    }
    if (kind === "keyed") return { ...(rendered as Extract<HostView, {kind: "keyed"}>),
      children: (rendered as Extract<HostView, {kind: "keyed"}>).children.map((child, index) => ({ ...child, view: annotate(children[index], child.view) })) };
    if (kind === "element" || kind === "fragment") return { ...(rendered as Extract<HostView, {kind: "element" | "fragment"}>),
      children: (rendered as ElementView).children!.map((child, index) => annotate(children[index], child)) };
    return rendered;
  }

  function patch(value: unknown, owner?: Owner): CompiledPatch {
    const kind = api.patchKind(value);
    if (kind === "keep") return { kind };
    if (kind === "replace") return { kind, view: html(api.patchReplacement(value), owner) };
    if (kind === "text") return { kind, value: api.patchText(value) };
    const children = api.patchChildren(value);
    if (kind === "element") {
      const attributes = Boolean(api.patchAttributesChanged(value));
      const properties = Boolean(api.patchPropertiesChanged(value));
      const events = Boolean(api.patchEventsChanged(value));
      const fields: Partial<ElementView> = attributes || properties || events ? html(api.patchFields(value), owner) as ElementView : {};
      return { kind, ...(attributes ? { attributes: fields.attributes } : {}),
        ...(properties ? { properties: fields.properties } : {}), ...(events ? { events: fields.events } : {}),
        children: children.map(child => patch(child, owner)) };
    }
    if (kind === "keyed") {
      const keys = api.patchKeys(value);
      return { kind, children: children.map((child, index) => ({ key: keys[index], patch: patch(child, owner) })) };
    }
    if (kind === "fragment") return { kind, children: children.map(child => patch(child, owner)) };
    if (kind === "control" || kind === "form") {
      const fields = html(api.patchFields(value), owner) as ElementView;
      return { kind, binding: fields[kind], patch: patch(children[0], owner) };
    }
    const target = kind === "component"
      ? routing.componentOwner?.(api.patchFields(value), owner) ?? owner : owner;
    return { kind, patch: patch(children[0], target) };
  }

  return Object.freeze({ common, view: (value: unknown, owner?: Owner): HostView => annotate(value, html(api.irHtml(value), owner)), patch });
}

export function mountCompiledComponent(host: Element, api: CompiledComponentApi, props: unknown, options: MountOptions = {}) {
  const bridge = createPatchBridge(api);
  const frame = (state: unknown, plan: unknown, owner: Owner, view: CompiledView): PreparedFrame<unknown, unknown, CompiledView> => ({ state, view,
    scopes: [{ owner, parent: null }], plans: [bridge.common.plan(plan, owner, options.configurationEqual)], outputs: [] });
  return mountApplication(host, props, options, {
    decodeProps: api.decodeProps,
    taskAdapter: bridge.common.taskAdapter,
    initialize(decodedProps, owner) {
      const initial = api.appInit(decodedProps);
      return frame(initial, api.appActivate(initial), owner, bridge.view(api.appViewIR(initial), owner));
    },
    prepare(state, input, owner) {
      const hasProps = Object.hasOwn(input, "props");
      const transition = hasProps ? api.appPropsTransition : api.appTransition;
      const compiled = typeof transition === "function" ? transition(state, hasProps ? input.props : input.message) : undefined;
      const step = compiled === undefined ? (hasProps ? api.appReceive(state, input.props) : api.appUpdate(state, input.message))
        : api.preparedStep(compiled);
      const next = api.stepState(step);
      const packed = compiled === undefined ? api.appPatch(state, next) : api.preparedPatch(compiled);
      const prepared = frame(next, api.stepPlan(step), owner, { kind: "patch", patch: bridge.patch(packed, owner) });
      prepared.externalOutputs = api.stepOutputs(step);
      return prepared;
    },
  });
}
