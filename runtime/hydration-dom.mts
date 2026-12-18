import {editable} from "./editable.mjs";
import { snapshotControl } from "./dom.mjs";
import { emptySelectionAttribute, initialControlDefaults, serverControlFields } from "./control-state.mjs";
import type { ControlSnapshot, HydrationOptions, ViewPath, ViewSource } from "./dom-types.mjs";
import type { Entry, RenderNode, ViewData } from "./dom-internal.mjs";
import { rawHtmlMatches, type prepareRawHtml } from "./raw-html.mjs";

const htmlNamespace = "http://www.w3.org/1999/xhtml";
const textElements = new Set(["textarea", "title", "style", "iframe"]);
export const hydrationMarker = (kind: string, values: readonly string[] = []) => `web:${kind}${values.map(value => ":" + [...value].map(character => character.codePointAt(0)).join(".")).join("")}`;

export class HydrationError extends Error {
  declare code: string;
  declare path: ViewPath;
  declare source: ViewSource | null;
  constructor(code: string, path: ViewPath = [], source: ViewSource | null = null) {
    super(`Hydration failed: ${code}`);
    this.name = "HydrationError";
    this.code = code;
    this.path = Object.freeze([...path]);
    this.source = source;
  }
}

export function hydrationPaths(view: ViewData, path: readonly string[] = []): string[][] {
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

function sameSnapshot(left: ControlSnapshot, right: ControlSnapshot) {
  return left.kind === right.kind && (!["text", "markup"].includes(left.kind) || left.value === right.value) &&
    (left.kind !== "checked" || left.checked === right.checked) &&
    (left.kind !== "files" || JSON.stringify(left.files) === JSON.stringify(right.files)) &&
    (left.kind !== "options" || JSON.stringify(left.selectedValues) === JSON.stringify(right.selectedValues)) &&
    left.composition === right.composition && JSON.stringify(left.selection) === JSON.stringify(right.selection) &&
    JSON.stringify(left.capabilities) === JSON.stringify(right.capabilities) &&
    JSON.stringify(left.domSelection ?? null) === JSON.stringify(right.domSelection ?? null);
}

function selectedIndices(node: RenderNode) {
  return [...node.options].flatMap((option, index) => option.selected ? [index] : []);
}

function sameIndices(left: number[], right: number[]) {
  return left.length === right.length && left.every((index, i) => index === right[i]);
}

const allDisabledDefaults = new WeakMap<Document, boolean>();

export function allDisabledDropdownSelectsFirst(doc: Document) {
  const cached = allDisabledDefaults.get(doc);
  if (cached !== undefined) return cached;
  const select = doc.createElementNS(htmlNamespace, "select") as HTMLSelectElement;
  const option = doc.createElementNS(htmlNamespace, "option") as HTMLOptionElement;
  option.disabled = true;
  select.append(option);
  const first = select.selectedIndex === 0;
  allDisabledDefaults.set(doc, first);
  return first;
}

function editedSelection(view: ViewData, node: RenderNode, indices: number[], tracker: HydrationOptions["tracker"]) {
  const select = node as unknown as HTMLSelectElement;
  const options = [...select.options];
  // The verified selected attributes include the server's projection of scalar and managed values.
  let defaults = options.flatMap((option, index) => option.defaultSelected ? [index] : []);
  if (!select.multiple) {
    if (defaults.length) defaults = defaults.slice(-1);
    else if (select.size <= 1) {
      const first = options.findIndex(option => !option.matches(":disabled"));
      if (first >= 0) defaults = [first];
      else if (options.length && allDisabledDropdownSelectsFirst(select.ownerDocument)) defaults = [0];
    }
  }
  if (!view.control && Object.hasOwn(view.properties, "selectedIndex")) {
    // selectedIndex is a live property and may differ from untouched server defaults.
    const index = Number(view.properties.selectedIndex);
    const realOptions = options.filter(option => !option.hasAttribute(emptySelectionAttribute));
    const target = realOptions[index] ? [options.indexOf(realOptions[index])] : [];
    if (sameIndices(indices, target)) return false;
    if (tracker?.touched?.(node)) return true;
  }
  return !sameIndices(indices, defaults);
}

export function verifyHydration(host: Element | DocumentFragment, view: ViewData, options: HydrationOptions = {},
  rawValue?: (view: ViewData) => ReturnType<typeof prepareRawHtml> | undefined) {
  const removals: ChildNode[] = [];
  const controls: { view: ViewData; node: Element; snapshot: ControlSnapshot; changed: boolean }[] = [];
  const nativeControls: { view: ViewData; node: RenderNode; snapshot: ControlSnapshot; indices?: number[] }[] = [];
  const forms: { view: ViewData; node: Element }[] = [];
  const inspected: [Node, Node | null, string | null][] = [];
  const childLists = new Map<Node, Node[]>();
  const attributeLists = new Map<Element, string>();
  const readControl = (node: Element): ControlSnapshot => {
    const snapshot = options.tracker ? options.tracker.snapshot(node)
      : snapshotControl(node, (node.getRootNode() as Document | ShadowRoot).activeElement === node ? "uncertain" : "inactive");
    return node.localName === "select" && snapshot.composition !== "inactive"
      ? { ...snapshot, composition: "inactive" } : snapshot;
  };
  const failure: (code: string, view: ViewData) => never = (code, view) => { throw new HydrationError(code, view.path, view.source); };
  const comment = (cursor: { node: Node | null }, value: string, view: ViewData, remove = false): Comment => {
    const node = cursor.node as Comment | null;
    if (node?.nodeType !== 8 || node.data !== value) failure("boundary", view);
    cursor.node = node.nextSibling;
    inspected.push([node, node.parentNode, node.data]);
    if (remove) removals.push(node);
    return node;
  };
  const walk = (view: ViewData, parent: Element | DocumentFragment, cursor: { node: Node | null }, rawText = false, selected?: ReadonlySet<ViewData>): Entry => {
    if (!childLists.has(parent)) childLists.set(parent, [...parent.childNodes]);
    const entry = { kind: view.kind, view, disposed: false, defaults: Object.create(null), cleanups: [] } as unknown as Entry;
    if (view.kind === "text") {
      if (!rawText) comment(cursor, "web:text", view, true);
      const node = cursor.node as RenderNode | null;
      if (view.value === "" && node?.nodeType !== 3) {
        entry.node = null as unknown as RenderNode;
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
        if (view.server !== "placeholder" && view.server !== "render") failure("raw-html-server", view);
        comment(cursor, hydrationMarker("raw", [view.identity]), view, true);
      }
      const node = cursor.node as RenderNode | null;
      if (node?.nodeType !== 1 || node.localName !== view.tag || node.namespaceURI !== view.namespace) failure("element", view);
      const projection = serverControlFields(view, selected);
      const attributes = projection.attributes;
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
        if (!options.deferResources && view.foreignHydration !== "replace" && node.childNodes.length && typeof view.implementation.hydrate !== "function") failure("foreign-handoff", view);
        return entry;
      }
      if (view.kind === "raw") {
        if (view.server === "placeholder") {
          if (node.childNodes.length) failure("raw-html-placeholder", view);
          childLists.set(node, []);
        } else {
          const value = rawValue?.(view);
          if (!options.deferResources) {
            if (!value) failure("raw-html-preparation", view);
            if (!rawHtmlMatches(node, value)) failure("raw-html-content", view);
            entry.rawMounted = true;
            entry.rawText = value.text;
          } else entry.rawAdoptionPending = true;
          const remember = (root: Node) => {
            childLists.set(root, [...root.childNodes]);
            for (const child of root.childNodes) {
              inspected.push([child, root, child.nodeType === 3 || child.nodeType === 8 ? (child as CharacterData).data : null]);
              if (child.nodeType === 1) {
                const element = child as Element;
                attributeLists.set(element, JSON.stringify([...element.attributes].map(attribute =>
                  [attribute.namespaceURI, attribute.name, attribute.value])));
                if (element.namespaceURI === htmlNamespace && element.localName === "template") remember((element as HTMLTemplateElement).content);
              }
              remember(child);
            }
          };
          remember(node);
        }
        return entry;
      }
      childLists.set(node, [...node.childNodes]);
      const children = { node: node.firstChild };
      if (projection.emptySelection) {
        const placeholder = children.node as HTMLOptionElement | null;
        const expected = new Map([[emptySelectionAttribute, ""], ["value", ""], ["selected", ""], ["disabled", ""], ["hidden", ""]]);
        if (placeholder?.nodeType !== 1 || placeholder.namespaceURI !== htmlNamespace || placeholder.localName !== "option" ||
            placeholder.childNodes.length !== 0 || placeholder.attributes.length !== expected.size ||
            [...placeholder.attributes].some(attribute => attribute.namespaceURI !== null || expected.get(attribute.name) !== attribute.value)) {
          failure("empty-selection", view);
        }
        inspected.push([placeholder!, node, null]);
        attributeLists.set(placeholder!, JSON.stringify([...placeholder!.attributes].map(attribute => [attribute.namespaceURI, attribute.name, attribute.value])));
        removals.push(placeholder!);
        children.node = placeholder!.nextSibling;
      }
      const raw = view.namespace === htmlNamespace && textElements.has(view.tag);
      entry.controlDefaults = initialControlDefaults(view);
      entry.children = editable(view.control) ? [] : projection.children.map(child => walk(child, node, children, raw, projection.childSelection));
      if (!editable(view.control) && children.node !== null) failure("extra-child", view);
      if (view.form) forms.push({ view, node });
      if ((editable(view.control) || ["input", "textarea", "select"].includes(view.tag)) && view.namespace === htmlNamespace) {
        const snapshot = readControl(node);
        entry.hydrationSnapshot = snapshot;
        const indices = view.tag === "select" ? selectedIndices(node) : undefined;
        const edited = indices !== undefined && editedSelection(view, node, indices, options.tracker);
        if (edited && options.drafts !== "replace") entry.adoptedSelection = true;
        nativeControls.push({ view, node, snapshot, indices });
        if (view.control) controls.push({ view, node, snapshot, changed: edited || !sameSnapshot(view.control.snapshot, snapshot) });
        else if (options.drafts !== "replace") {
          if (Object.hasOwn(view.properties, "value")) {
            const value = String(view.properties.value);
            const changed = view.tag === "select"
              ? snapshot.selectedValues.length !== projection.childSelection?.size ||
                snapshot.selectedValues.some(selected => selected !== value)
              : node.value !== value;
            if (changed) failure("unhandled-draft", view);
          }
          if (Object.hasOwn(view.properties, "checked") && node.checked !== view.properties.checked) failure("unhandled-draft", view);
        }
      }
      return entry;
    }
    const values = view.kind === "conditional" ? [view.identity, String(view.condition)]
      : view.kind === "keyed" ? [view.identity]
      : view.kind === "component" ? [view.slot, view.componentType, view.key] : [];
    entry.start = comment(cursor, hydrationMarker(view.kind, values), view);
    if (view.kind === "fragment") entry.children = view.children.map(child => walk(child, parent, cursor, rawText, selected));
    else if (view.kind === "keyed") entry.children = view.children.map(child => {
      comment(cursor, hydrationMarker("key", [child.key]), view, true);
      const entry = walk(child.view, parent, cursor, rawText, selected);
      comment(cursor, "/web:key", view, true);
      return { key: child.key, entry } as Entry;
    });
    else entry.child = walk(view.view, parent, cursor, rawText, selected);
    entry.end = comment(cursor, `/web:${view.kind}`, view);
    return entry;
  };
  const cursor = { node: host.firstChild };
  const tree = walk(view, host, cursor);
  if (cursor.node !== null) failure("extra-root-child", view);
  return { tree, controls, forms, removals,
    check() {
      for (const [node, parent, data] of inspected) {
        if (node.parentNode !== parent || (data !== null && (node as CharacterData).data !== data)) failure("changed-during-preparation", view);
      }
      for (const [parent, children] of childLists) if (parent.childNodes.length !== children.length ||
        children.some((node, index) => parent.childNodes[index] !== node)) failure("changed-during-preparation", view);
      for (const [node, attributes] of attributeLists) if (JSON.stringify([...node.attributes].map(attribute =>
        [attribute.namespaceURI, attribute.name, attribute.value])) !== attributes) failure("changed-during-preparation", view);
      for (const control of nativeControls) {
        if (!sameSnapshot(control.snapshot, readControl(control.node)) ||
            (control.indices && !sameIndices(control.indices, selectedIndices(control.node)))) {
          failure("changed-draft-during-preparation", control.view);
        }
      }
    },
  };
}
