import { snapshotControl } from "./dom.mjs";

const htmlNamespace = "http://www.w3.org/1999/xhtml";
const textElements = new Set(["textarea", "title", "style", "iframe"]);
export const hydrationMarker = (kind, values = []) => `web:${kind}${values.map(value => ":" + [...value].map(character => character.codePointAt(0)).join(".")).join("")}`;

export class HydrationError extends Error {
  constructor(code, path = [], source = null) {
    super(`Hydration failed: ${code}`);
    this.name = "HydrationError";
    this.code = code;
    this.path = Object.freeze([...path]);
    this.source = source;
  }
}

export function hydrationPaths(view, path = []) {
  switch (view.kind) {
    case "element": return [
      ...(view.form ? [[...path, "form", view.form.identity]] : []),
      ...(view.control ? [[...path, "control", view.control.identity]] : []),
      ...view.children.flatMap((child, index) => hydrationPaths(child, [...path, String(index)])),
    ];
    case "fragment": return view.children.flatMap((child, index) => hydrationPaths(child, [...path, String(index)]));
    case "conditional": return [[...path, "conditional", view.identity, String(view.condition)],
      ...hydrationPaths(view.view, [...path, "conditional", view.identity])];
    case "keyed": return [[...path, "keyed", view.identity], ...view.children.flatMap(child => {
      const childPath = [...path, "keyed", view.identity, child.key];
      return [childPath, ...hydrationPaths(child.view, childPath)];
    })];
    case "component": {
      const childPath = [...path, "component", view.slot, view.componentType, view.key];
      return [childPath, ...hydrationPaths(view.view, childPath)];
    }
    case "foreign": return [[...path, "foreign", view.identity, view.adapter]];
    case "raw": return [[...path, "raw", view.identity]];
    case "located": return hydrationPaths(view.view, path);
    default: return [];
  }
}

function projectedAttributes(view) {
  const values = new Map(view.attributes.filter(attribute => attribute.value !== null).map(attribute =>
    [JSON.stringify([attribute.namespace, attribute.name]), attribute]));
  const reflected = new Map([
    ["disabled", "disabled"], ["readOnly", "readonly"], ["tabIndex", "tabindex"],
    ...["id", "title", "name", "type", "placeholder", "href", "src", "action", "method", "target", "rel", "role"].map(name => [name, name]),
    ["className", "class"], ["htmlFor", "for"],
  ]);
  for (const [name, value] of Object.entries(view.properties)) {
    if (!reflected.has(name)) continue;
    const field = reflected.get(name);
    const key = JSON.stringify([null, field]);
    if (typeof value === "boolean" && !value) values.delete(key);
    else values.set(key, { namespace: null, name: field, value: typeof value === "boolean" ? "" : String(value) });
  }
  return values;
}

function sameSnapshot(left, right) {
  return left.kind === right.kind && (left.kind !== "text" || left.value === right.value) &&
    (left.kind !== "checked" || left.checked === right.checked) &&
    (left.kind !== "options" || JSON.stringify(left.selectedValues) === JSON.stringify(right.selectedValues)) &&
    left.composition === right.composition && JSON.stringify(left.selection) === JSON.stringify(right.selection) &&
    JSON.stringify(left.capabilities) === JSON.stringify(right.capabilities);
}

export function verifyHydration(host, view, options = {}) {
  const removals = [];
  const controls = [];
  const nativeControls = [];
  const forms = [];
  const inspected = [];
  const childLists = new Map();
  const attributeLists = new Map();
  const failure = (code, view) => { throw new HydrationError(code, view.path, view.source); };
  const comment = (cursor, value, view, remove = false) => {
    const node = cursor.node;
    if (node?.nodeType !== 8 || node.data !== value) failure("boundary", view);
    cursor.node = node.nextSibling;
    inspected.push([node, node.parentNode, node.data]);
    if (remove) removals.push(node);
    return node;
  };
  const walk = (view, parent, cursor, rawText = false) => {
    if (!childLists.has(parent)) childLists.set(parent, [...parent.childNodes]);
    const entry = { kind: view.kind, view, disposed: false, defaults: Object.create(null), cleanups: [] };
    if (view.kind === "text") {
      if (!rawText) comment(cursor, "web:text", view, true);
      const node = cursor.node;
      if (view.value === "" && node?.nodeType !== 3) {
        entry.node = null;
        entry.emptyBefore = cursor.node;
        entry.parent = parent;
      } else {
        if (node?.nodeType !== 3 || node.data !== view.value) failure("text", view);
        entry.node = node;
        cursor.node = node.nextSibling;
        inspected.push([node, parent, node.data]);
      }
      return entry;
    }
    if (view.kind === "element" || view.kind === "foreign" || view.kind === "raw") {
      if (view.form) comment(cursor, hydrationMarker("form", [view.form.identity]), view, true);
      if (view.control) comment(cursor, hydrationMarker("control", [view.control.identity]), view, true);
      if (view.kind === "foreign") comment(cursor, hydrationMarker("foreign", [view.identity, view.adapter]), view, true);
      if (view.kind === "raw") {
        if (view.server !== "placeholder") failure("raw-html-server", view);
        comment(cursor, hydrationMarker("raw", [view.identity]), view, true);
      }
      const node = cursor.node;
      if (node?.nodeType !== 1 || node.localName !== view.tag || node.namespaceURI !== view.namespace) failure("element", view);
      const attributes = projectedAttributes(view);
      if (node.attributes.length !== attributes.size) failure("attributes", view);
      for (const attribute of node.attributes) {
        const expected = attributes.get(JSON.stringify([attribute.namespaceURI, attribute.name]));
        if (!expected || expected.value !== attribute.value) failure("attributes", view);
      }
      entry.node = node;
      attributeLists.set(node, JSON.stringify([...node.attributes].map(attribute => [attribute.namespaceURI, attribute.name, attribute.value])));
      cursor.node = node.nextSibling;
      inspected.push([node, parent, null]);
      if (view.kind === "foreign") {
        if (node.childNodes.length && typeof view.implementation.hydrate !== "function") failure("foreign-handoff", view);
        return entry;
      }
      if (view.kind === "raw") {
        if (node.childNodes.length) failure("raw-html-placeholder", view);
        childLists.set(node, []);
        return entry;
      }
      childLists.set(node, [...node.childNodes]);
      const children = { node: node.firstChild };
      const raw = view.namespace === htmlNamespace && textElements.has(view.tag);
      entry.children = view.children.map(child => walk(child, node, children, raw));
      if (children.node !== null) failure("extra-child", view);
      if (view.form) forms.push({ view, node });
      if (["input", "textarea", "select"].includes(view.tag) && view.namespace === htmlNamespace) {
        const snapshot = options.tracker ? options.tracker.snapshot(node)
          : snapshotControl(node, node.getRootNode().activeElement === node ? "uncertain" : "inactive");
        entry.hydrationSnapshot = snapshot;
        nativeControls.push({ view, node, snapshot });
        if (view.control) controls.push({ view, node, snapshot, changed: !sameSnapshot(view.control.snapshot, snapshot) });
        else if (options.drafts !== "replace" && ((Object.hasOwn(view.properties, "value") && node.value !== String(view.properties.value)) ||
          (Object.hasOwn(view.properties, "checked") && node.checked !== view.properties.checked))) failure("unhandled-draft", view);
      }
      return entry;
    }
    const values = view.kind === "conditional" ? [view.identity, String(view.condition)]
      : view.kind === "keyed" ? [view.identity]
      : view.kind === "component" ? [view.slot, view.componentType, view.key] : [];
    entry.start = comment(cursor, hydrationMarker(view.kind, values), view);
    if (view.kind === "fragment") entry.children = view.children.map(child => walk(child, parent, cursor));
    else if (view.kind === "keyed") entry.children = view.children.map(child => {
      comment(cursor, hydrationMarker("key", [child.key]), view, true);
      const entry = walk(child.view, parent, cursor);
      comment(cursor, "/web:key", view, true);
      return { key: child.key, entry };
    });
    else entry.child = walk(view.view, parent, cursor);
    entry.end = comment(cursor, `/web:${view.kind}`, view);
    return entry;
  };
  const cursor = { node: host.firstChild };
  const tree = walk(view, host, cursor);
  if (cursor.node !== null) failure("extra-root-child", view);
  return { tree, controls, forms, removals,
    check() {
      for (const [node, parent, data] of inspected) {
        if (node.parentNode !== parent || (data !== null && node.data !== data)) failure("changed-during-preparation", view);
      }
      for (const [parent, children] of childLists) if (parent.childNodes.length !== children.length ||
        children.some((node, index) => parent.childNodes[index] !== node)) failure("changed-during-preparation", view);
      for (const [node, attributes] of attributeLists) if (JSON.stringify([...node.attributes].map(attribute =>
        [attribute.namespaceURI, attribute.name, attribute.value])) !== attributes) failure("changed-during-preparation", view);
      for (const control of nativeControls) {
        const snapshot = options.tracker ? options.tracker.snapshot(control.node)
          : snapshotControl(control.node, control.node.getRootNode().activeElement === control.node ? "uncertain" : "inactive");
        if (!sameSnapshot(control.snapshot, snapshot)) failure("changed-draft-during-preparation", control.view);
      }
    },
  };
}
