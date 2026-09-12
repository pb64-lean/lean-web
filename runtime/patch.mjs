import { createBridge } from "./bridge.mjs";
import { mountApplication } from "./mount.mjs";

function flattenLocations(view) {
  if (view.kind === "located") return { ...flattenLocations(view.view), source: view.source };
  if (view.children) return { ...view, children: view.kind === "keyed"
    ? view.children.map(child => ({ ...child, view: flattenLocations(child.view) }))
    : view.children.map(flattenLocations) };
  if (view.kind === "conditional") return { ...view,
    whenTrue: flattenLocations(view.whenTrue), whenFalse: flattenLocations(view.whenFalse) };
  if (view.view) return { ...view, view: flattenLocations(view.view) };
  return view;
}

export function createPatchBridge(api, routing = {}) {
  if (api.irFormat?.() !== 1n) throw new Error("Unsupported compiled patch format");
  const common = createBridge(api, routing);
  const html = (value, owner) => flattenLocations(common.html(value, owner));

  function annotate(value, rendered) {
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
    if (kind === "component") return { ...rendered, view: annotate(children[0], rendered.view) };
    if (kind === "conditional") {
      const key = rendered.condition ? "whenTrue" : "whenFalse";
      return { ...rendered, [key]: annotate(children[0], rendered[key]) };
    }
    if (kind === "keyed") return { ...rendered,
      children: rendered.children.map((child, index) => ({ ...child, view: annotate(children[index], child.view) })) };
    if (kind === "element" || kind === "fragment") return { ...rendered,
      children: rendered.children.map((child, index) => annotate(children[index], child)) };
    return rendered;
  }

  function patch(value, owner) {
    const kind = api.patchKind(value);
    if (kind === "keep") return { kind };
    if (kind === "replace") return { kind, view: html(api.patchReplacement(value), owner) };
    if (kind === "text") return { kind, value: api.patchText(value) };
    const children = api.patchChildren(value);
    if (kind === "element") {
      const attributes = Boolean(api.patchAttributesChanged(value));
      const properties = Boolean(api.patchPropertiesChanged(value));
      const events = Boolean(api.patchEventsChanged(value));
      const fields = attributes || properties || events ? html(api.patchFields(value), owner) : {};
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
      const fields = html(api.patchFields(value), owner);
      return { kind, binding: fields[kind], patch: patch(children[0], owner) };
    }
    const target = kind === "component"
      ? routing.componentOwner?.(api.patchFields(value), owner) ?? owner : owner;
    return { kind, patch: patch(children[0], target) };
  }

  return Object.freeze({ common, view: (value, owner) => annotate(value, html(api.irHtml(value), owner)), patch });
}

export function mountCompiledComponent(host, api, props, options = {}) {
  const bridge = createPatchBridge(api);
  const frame = (state, plan, owner, view) => ({ state, view,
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
