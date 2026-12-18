import {editable, editableMode, editableValue, domSelection, validDomSelection, copyDomSelection, restoreDomSelection} from "./editable.mjs";
import { eventReads, snapshotBrowserEvent, snapshotFiles, type EventSnapshotOptions } from "./event-snapshot.mjs";
import { asciiLower, controlAttribute, controlChildren, htmlNamespace, initialControlDefaults, inputKind, restoreControl, selectDefaultValue, selectedValues as selectedControlValues, selectValues } from "./control-state.mjs";
import { initiateImmediate, immediateError } from "./immediate.mjs";
import { allDisabledDropdownSelectsFirst, verifyHydration, hydrationPaths, HydrationError } from "./hydration-dom.mjs";
import { rawHostSupported, rawSource, prepareRawHtml, rawHtmlMatches } from "./raw-html.mjs";
import type { Owner, Outcome } from "./effects.mjs";
import type { SchedulerContext } from "./scheduler.mjs";
import type { ControlCapabilities, ControlObservation, ControlSnapshot, Composition, DraftsSnapshot, DraftSnapshot, EarlyFormTracker, EventBinding, EventPolicy, EventSnapshot, FormInput, ForeignAdapters, ForeignContext, HydrationOptions, ImmediateRequest, RendererOptions, Scalar, SelectionSnapshot, ViewPath, ViewSource } from "./dom-types.mjs";
import type { BrowserEvent, Draft, Entry, InternalBinding, ParentNode, PatchInput, RenderNode, ResetGroup, SparsePatch, ViewData } from "./dom-internal.mjs";
export type * from "./dom-types.mjs";


const namespaces = Object.freeze({
  html: htmlNamespace,
  svg: "http://www.w3.org/2000/svg",
  mathml: "http://www.w3.org/1998/Math/MathML",
});
const owners = new WeakMap<Node, object>();
const own = (value: unknown, key: PropertyKey) => Object.prototype.hasOwnProperty.call(value, key);
const freeze = Object.freeze;
const ns = (value = "html") => namespaces[value as keyof typeof namespaces] ?? value;
const htmlTag = (node: Element | null | undefined) => node?.namespaceURI === htmlNamespace ? node.localName : undefined;
const textSelectionTypes = new Set(["text", "search", "url", "tel", "password"]);
const reflectedValueTypes = new Set(["checkbox", "radio", "hidden", "submit", "image", "reset", "button"]);
const nonComposingTypes = new Set([...reflectedValueTypes, "file", "date", "month", "week", "time", "datetime-local", "range", "color"]);
const hasSeparateValue = (type: string) => type !== "file" && !reflectedValueTypes.has(type);
const inputDefaultValue = (view: ViewData) => own(view.properties, "defaultValue")
  ? String(view.properties.defaultValue) : controlAttribute(view, "value");
const urlNames = new Set(["href", "src", "action", "formaction", "poster", "cite", "background", "longdesc", "manifest", "profile", "data", "codebase", "classid"]);
const urlProtocols = new Set(["http:", "https:", "mailto:", "tel:"]);

const propertyNames = new Map([["className", "class"], ["htmlFor", "for"], ["defaultValue", "value"],
  ["defaultChecked", "checked"], ["defaultSelected", "selected"]]);
const propertyAttribute = (name: string) => propertyNames.get(name) ?? asciiLower(name);
const inputModeNames = ["name", "form", "type"];
const rangeLimits = ["min", "max", "step"];
const isControlMode = (tag: string | undefined, name: string) => tag === "input" ? inputModeNames.includes(name) || rangeLimits.includes(name)
  : tag === "select" && (name === "multiple" || name === "size");
const textFields = ["name", "disabled", "required", "maxLength", "minLength", "readOnly"];
const reflected = new Map([
  ["input", [...textFields, "value", "checked", "defaultValue", "defaultChecked", "size", "multiple"]],
  ["textarea", textFields], ["select", ["name", "disabled", "required"]],
  ["option", ["value", "defaultSelected", "disabled"]], ["button", ["name", "disabled", "type"]],
]);

function canCompose(node: RenderNode) {
  const tag = htmlTag(node);
  return tag === "input" ? !nonComposingTypes.has(node.type) : tag !== "select";
}

export function formOwnerKey(owner: Owner | null | undefined): string | undefined {
  return owner ? `${owner.session}:${owner.generation}` : undefined;
}

export function formIncludesOwner(form: Owner | null | undefined, control: Owner | null | undefined,
  descendants = false): boolean {
  if (form === control) return true;
  if (!form || !control || String(form.session) !== String(control.session)) return false;
  if (String(form.generation) === String(control.generation)) return true;
  return descendants && form.path !== undefined && control.path !== undefined &&
    form.path.length < control.path.length && form.path.every((key, index) => {
      const other = control.path![index];
      return key.slot === other.slot && key.componentType === other.componentType && key.key === other.key;
    });
}

function mapSrcsetUrls(value: string, transform: (url: string) => string): string {
  let state = "separators", start = 0, copied = 0, result = "";
  const replace = (end: number) => {
    const token = value.slice(start, end).replace(/,+$/, "");
    result += value.slice(copied, start) + transform(token);
    copied = start + token.length;
  };
  for (let index = 0; index < value.length; index++) {
    const character = value[index], space = /[\t\n\f\r ]/.test(character);
    if (state === "separators") {
      if (!space && character !== ",") { start = index; state = "url"; }
    } else if (state === "url") {
      if (space) {
        replace(index);
        state = value[index - 1] === "," ? "separators" : "descriptors";
      }
    } else if (state === "descriptors") {
      if (character === ",") state = "separators";
      else if (character === "(") state = "parentheses";
    } else if (character === ")") state = "descriptors";
  }
  if (state === "url") replace(value.length);
  return result + value.slice(copied);
}

export function controlCapabilities(input: Element | null | undefined): ControlCapabilities {
  const node = input as RenderNode | null | undefined;
  if (node?.namespaceURI !== htmlNamespace) return freeze({ selection: "none", draft: "none" });
  if (editableMode(node)) return freeze({selection: "none", draft: editableMode(node) === "rich" ? "markup" : "text"});
  if (node.localName === "textarea") return freeze({ selection: "utf16", draft: "text" });
  if (node.localName === "select") return freeze({ selection: "none", draft: "options" });
  if (node.localName !== "input") return freeze({ selection: "none", draft: "none" });
  const type = node.type;
  return freeze({
    selection: textSelectionTypes.has(type) ? "utf16" : "none",
    draft: ["text", "search", "tel", "password"].includes(type) ? "text"
      : ["checkbox", "radio"].includes(type) ? "checked"
      : type === "file" ? "files" : "native",
  });
}

export function canMoveBefore(input: Node | null, moved: readonly Node[], before: Node | null = null): boolean {
  const parent = input as ParentNode | null;
  if (typeof parent?.moveBefore !== "function" || ![1, 9, 11].includes(parent.nodeType) || (before !== null && before.parentNode !== parent)) return false;
  const root = parent.getRootNode({ composed: true });
  return moved.every(node => {
    if (![1, 3, 4, 7, 8].includes(node.nodeType) || !node.parentNode || node.getRootNode({ composed: true }) !== root || (node.nodeType === 3 && parent.nodeType === 9)) return false;
    for (let ancestor: Node | null = parent; ancestor; ancestor = ancestor.parentNode ?? (ancestor as ShadowRoot).host) if (ancestor === node) return false;
    return true;
  });
}

export class DomError extends Error {
  declare code: string;
  declare path: ViewPath;
  declare source: ViewSource | null;
  constructor(code: string, message: string, path: ViewPath = [], source: ViewSource | null = null, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "DomError";
    this.code = code;
    this.path = freeze([...path]);
    this.source = source;
  }
}

function selection(input: Element | null | undefined): SelectionSnapshot | null {
  const node = input as RenderNode;
  if (controlCapabilities(node).selection !== "utf16") return null;
  try {
    return typeof node.selectionStart === "number"
      ? freeze({ start: node.selectionStart, stop: node.selectionEnd, direction: node.selectionDirection ?? "none" })
      : null;
  } catch { return null; }
}

export function snapshotEvent(event: BrowserEvent, options: EventSnapshotOptions = {}): EventSnapshot {
  const node = (event.currentTarget ?? event.target) as RenderNode | null;
  const value = snapshotBrowserEvent(event, node, options);
  return freeze({ ...value, repeating: value.repeat, composing: value.isComposing,
    selection: selection(node), timestamp: value.timeStamp });
}

export function snapshotControl(input: Element, composition: Composition = "inactive", options: EventSnapshotOptions = {}): ControlSnapshot {
  const node = input as RenderNode;
  const capabilities = controlCapabilities(node);
  const select = htmlTag(node) === "select";
  return freeze({
    kind: capabilities.draft === "markup" ? "markup" : capabilities.draft === "checked" ? "checked" : capabilities.draft === "options" ? "options" : capabilities.draft === "files" ? "files" : "text",
    value: editableMode(node) ? editableValue(node) : typeof node.value === "string" ? node.value : "", checked: !!node.checked,
    selectedValues: freeze(select ? selectedControlValues(node as unknown as HTMLSelectElement) : []),
    files: snapshotFiles(node.files, options),
    selection: selection(node), composition: canCompose(node) ? composition : "inactive", capabilities,
    ...(editableMode(node) ? {domSelection: domSelection(node)} : {}),
  });
}

function formProperty<Key extends "elements" | "action" | "method" | "enctype" | "target" | "noValidate">(
  form: Element, name: Key): HTMLFormElement[Key] {
  return Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, name)!.get!.call(form);
}

export function createEarlyFormTracker(root: Document | ShadowRoot | Element): EarlyFormTracker {
  const states = new WeakMap<EventTarget, Composition>();
  const edits = new WeakMap<EventTarget, "edited" | Event>();
  const touched = (node: EventTarget) => {
    const reset = edits.get(node);
    if (reset && reset !== "edited" && reset.eventPhase === 0 && !reset.defaultPrevented) {
      edits.delete(node);
      states.set(node, "inactive");
    }
    return edits.has(node);
  };
  const listener = (event: BrowserEvent) => {
    const {type, target} = event;
    if (!target) return;
    if (type === "reset") {
      const form = target as Element;
      if (htmlTag(form) !== "form") return;
      for (const node of formProperty(form, "elements")) if (touched(node)) edits.set(node, event);
    } else {
      touched(target);
      if (type !== "blur") edits.set(target, "edited");
      if (type === "compositionstart") states.set(target, "active");
      else if (type !== "input" || !event.isComposing) states.set(target, "inactive");
    }
  };
  const listeners = new Map<string, Node>();
  let disposed = false;
  function dispose() {
    disposed = true;
    for (const [type, target] of listeners) target.removeEventListener(type, listener, true);
    listeners.clear();
  }
  try {
    for (const type of ["compositionstart", "compositionend", "input", "change", "blur", "reset"]) {
      const target = type === "reset" && root.isConnected ? root.getRootNode() : root;
      listeners.set(type, target);
      target.addEventListener(type, listener, true);
    }
  } catch (error) { dispose(); throw error; }
  return freeze({
    snapshot(node: Element) {
      if (disposed) throw new DomError("inactive-tracker", "The early forms tracker is inactive");
      touched(node);
      const focused = (node.getRootNode() as Document | ShadowRoot).activeElement === node;
      return snapshotControl(node, states.get(node) ?? (focused ? "uncertain" : "inactive"));
    },
    touched, dispose,
  });
}

function applyPolicy(event: Event, policy: EventPolicy = {}) {
  if (policy.preventDefault) {
    if (policy.passive) throw new DomError("passive-default", "A passive listener cannot prevent the default action");
    if (event.cancelable) event.preventDefault();
  }
  if (policy.propagation === "stop") event.stopPropagation();
  if (policy.propagation === "stopImmediate") event.stopImmediatePropagation();
}

function normalize(input: unknown, adapters: ForeignAdapters, path: ViewPath = [], source: ViewSource | null = null, visiting = new Set<unknown>(), baseURL = "https://lean-web.invalid/", deferResources = false, resolveResourceUrl?: RendererOptions["resolveResourceUrl"]): ViewData {
  const view = input as ViewData;
  const fail: (code: string, message: string) => never = (code, message) => { throw new DomError(code, message, path, source); };
  if (view === null || typeof view !== "object" || !own(view, "kind")) fail("invalid-view", "A view must have its own kind field");
  if (visiting.has(view)) fail("cyclic-view", "A view cannot contain itself");
  visiting.add(view);
  if (view.source !== undefined) source = freeze({ ...view.source });
  const kind = view.kind;
  const child = (value: unknown, index: string | number) => normalize(value, adapters, [...path, index], source, visiting, baseURL, deferResources, resolveResourceUrl);
  const url = (value: string): string => {
    if (value.startsWith("web-resource:") || value.startsWith("blob:")) {
      const resolved = resolveResourceUrl?.(value);
      if (!resolved || !resolved.startsWith("blob:")) fail("unavailable-resource", "The browser resource URL is unavailable in this application");
      return resolved;
    }
    let parsed: URL;
    try { parsed = new URL(value, baseURL); }
    catch { fail("invalid-url", "A URL could not be parsed"); }
    if (!urlProtocols.has(parsed.protocol)) fail("unsupported-url-scheme", `URL scheme ${parsed.protocol} requires an explicit supported interface`);
    return value;
  };
  const field = (name: string, value: Scalar): Scalar => {
    const local = asciiLower(name).split(":").at(-1)!;
    if (local.startsWith("on") || local === "srcdoc") fail("active-content", `Field ${name} requires an explicit supported interface`);
    if (urlNames.has(local)) {
      if (typeof value !== "string") fail("invalid-url", `URL field ${name} must be text`);
      return url(value);
    } else if (["ping", "archive"].includes(local)) {
      if (typeof value !== "string") fail("invalid-url", `URL field ${name} must be text`);
      return value.replace(/[^\t\n\f\r ]+/g, url);
    } else if (local === "srcset" || local === "imagesrcset") {
      if (typeof value !== "string") fail("invalid-url", `URL field ${name} must be text`);
      return mapSrcsetUrls(value, url);
    }
    return value;
  };
  const identity = () => {
    if (typeof view.identity !== "string") fail("invalid-identity", "A boundary identity must be a string");
    return view.identity;
  };
  const children = (values: readonly ViewData[]) => {
    if (!Array.isArray(values)) fail("invalid-children", "Children must be an array");
    const result = (values as readonly ViewData[]).map(child);
    const seen = new Set();
    for (const item of result) {
      let value = item;
      while (value.kind === "located") value = value.view;
      if (value.kind !== "component") continue;
      const key = JSON.stringify([value.slot, value.key]);
      if (seen.has(key)) fail("duplicate-component", `Duplicate component in slot ${value.slot} with key ${value.key}`);
      seen.add(key);
    }
    return freeze(result);
  };
  const element = () => {
    if (typeof view.tag !== "string" || !/^[A-Za-z][A-Za-z0-9._:-]*$/.test(view.tag)) fail("invalid-tag", "An element tag must be a valid name");
    const localTag = asciiLower(view.tag).split(":").at(-1)!;
    if (localTag === "script") fail("active-content", "Script elements require an explicit supported interface");
    const namespace = ns(view.namespace);
    if (typeof namespace !== "string" || namespace.length === 0) fail("invalid-namespace", "An element namespace must be a nonempty string");
    const seen = new Set();
    const attributes = (view.attributes ?? []).flatMap((attribute) => {
      if (!attribute || typeof attribute.name !== "string" || !/^[A-Za-z_][A-Za-z0-9._:-]*$/.test(attribute.name)) fail("invalid-attribute", "An attribute must have a valid name");
      if (attribute.value !== null && typeof attribute.value !== "string") fail("invalid-attribute-value", "An attribute value must be a string or null");
      const space = attribute.namespace ?? null;
      if (space !== null && (typeof space !== "string" || !space)) fail("invalid-attribute-namespace", "An attribute namespace must be a nonempty string or null");
      if (attribute.value === null) return [];
      const value = field(attribute.name, attribute.value) as string;
      const local = attribute.name.split(":").at(-1)!;
      const key = JSON.stringify([space, space ? local : namespace === namespaces.html ? asciiLower(attribute.name) : attribute.name]);
      if (seen.has(key)) fail("duplicate-attribute", `Duplicate attribute ${attribute.name}`);
      seen.add(key);
      return freeze({ name: attribute.name, value, namespace: space });
    });
    const properties: { [name: string]: Scalar } = Object.create(null);
    for (const name of Object.keys(view.properties ?? {})) {
      const value = view.properties[name];
      if (!["string", "boolean", "number", "bigint"].includes(typeof value)) fail("invalid-property", `Property ${name} must have a scalar value`);
      if (["innerHTML", "outerHTML", "textContent", "innerText", "outerText", "children", "childNodes"].includes(name)) fail("owned-property", `Property ${name} would replace owned descendants`);
      properties[name] = field(name, value);
    }
    const refresh = (value: unknown) => typeof value === "string" && asciiLower(value.trim()) === "refresh";
    if (localTag === "meta" && (Object.entries(properties).some(([name, value]) => asciiLower(name) === "httpequiv" && refresh(value)) ||
      attributes.some(attribute => asciiLower(attribute.name).split(":").at(-1) === "http-equiv" && refresh(attribute.value)))) fail("active-content", "Meta refresh requires an explicit supported interface");
    if (namespace === namespaces.svg && ["animate", "set"].includes(localTag)) {
      if (attributes.some(attribute => {
        if (attribute.name !== "attributeName" || !attribute.value) return false;
        const local = attribute.value.toLowerCase().split(":").at(-1)!;
        return urlNames.has(local) || local.startsWith("on") || local === "srcdoc";
      })) fail("active-content", "Animation of an active field requires an explicit supported interface");
    }
    return { tag: view.tag, namespace, attributes: freeze(attributes), properties: freeze(properties), owner: view.owner };
  };
  let result: Partial<ViewData>;
  switch (kind) {
    case "text":
      if (typeof view.value !== "string") fail("invalid-text", "Text must be a string");
      result = { kind, value: view.value };
      break;
    case "element": {
      const fields = element();
      const events = (view.events ?? []).map((binding) => {
        if (!binding || typeof binding.type !== "string" || !binding.type || typeof binding.handler !== "function") fail("invalid-event", "An event needs a type and handler");
        if (binding.action !== undefined && typeof binding.action !== "function") fail("invalid-event", "An immediate action selector must be callable");
        if (binding.action && binding.immediate) fail("invalid-event", "An event cannot combine typed and low-level immediate actions");
        const policy = typeof binding.policy === "function" ? binding.policy : freeze({
          capture: !!binding.capture, passive: !!binding.passive, preventDefault: !!binding.preventDefault,
          propagation: binding.propagation ?? "normal", ...(binding.policy ?? {}),
        });
        if (typeof policy !== "function" && policy.passive && policy.preventDefault) fail("passive-default", "A passive listener cannot prevent the default action");
        if (typeof policy !== "function" && !["normal", "stop", "stopImmediate"].includes(policy.propagation ?? "normal")) fail("invalid-propagation", "Unknown event propagation policy");
        return freeze({ ...binding, ...(binding.reads === undefined ? {} : {reads: eventReads(binding.reads)}),
          owner: binding.owner ?? view.owner, policy });
      });
      const draft = view.draft === undefined ? null : freeze({ ...view.draft });
      if (draft && draft.revision !== undefined && !((typeof draft.revision === "number" && Number.isSafeInteger(draft.revision) && draft.revision >= 0) || (typeof draft.revision === "bigint" && draft.revision >= 0n))) fail("invalid-draft-revision", "An editing revision must be a nonnegative integer");
      if (draft?.reconciliation && !["user", "external"].includes(draft.reconciliation)) fail("invalid-draft-policy", "Unknown editing reconciliation policy");
      if (draft?.onEdit !== undefined && typeof draft.onEdit !== "function") fail("invalid-draft-handler", "An editing handler must be callable");
      let control = null;
      if (view.control) {
        const value = view.control;
        const surface = value.surface ?? {kind: "native"};
        const isEditable = surface.kind === "plain" || surface.kind === "rich";
        if (!["native", "plain", "rich"].includes(surface.kind) ||
          fields.namespace !== namespaces.html || (isEditable ? !rawHostSupported(fields.namespace, fields.tag) : !["input", "textarea", "select"].includes(fields.tag)) ||
          typeof value.identity !== "string" || !value.identity || typeof value.handler !== "function" ||
          !value.snapshot || !["text", "markup", "checked", "options", "files"].includes(value.snapshot.kind) ||
          !validDomSelection(value.snapshot.domSelection) ||
          !["inactive", "active", "uncertain"].includes(value.snapshot.composition) ||
          typeof value.serial !== "bigint" || value.serial < 0n || typeof value.revision !== "bigint" || value.revision < 0n) fail("invalid-control", "A semantic control needs a supported element, identity, state, and input handler");
        if (isEditable) {
          if (view.children?.length || Object.keys(fields.properties).length ||
              value.snapshot.kind !== (surface.kind === "rich" ? "markup" : "text") || typeof value.snapshot.value !== "string") {
            fail("invalid-editable", "An editable control owns its contents and needs a matching snapshot");
          }
          const mode = surface.kind === "plain" ? "plaintext-only" : "true";
          const specified = controlAttribute(fields, "contenteditable");
          if (specified !== undefined && specified !== mode) fail("invalid-editable", "The editable mode is owned by its control");
          if (specified === undefined) fields.attributes = freeze([...fields.attributes, {name: "contenteditable", namespace: null, value: mode}]);
          if (surface.kind === "rich") {
            try { rawSource({...surface.policy, value: value.snapshot.value}); }
            catch { fail("invalid-editable", "Rich editing requires an explicit markup policy"); }
          }
        } else if (value.snapshot.kind === "markup") fail("invalid-editable", "Markup snapshots require a rich editable control");
        control = freeze({ ...value, surface: freeze({...surface,
          ...(surface.kind === "rich" ? {policy: freeze({...surface.policy})} : {})}), snapshot: freeze({ ...value.snapshot,
          domSelection: copyDomSelection(value.snapshot.domSelection),
          selectedValues: freeze([...(value.snapshot.selectedValues ?? [])]),
          capabilities: value.snapshot.capabilities ? freeze({ ...value.snapshot.capabilities }) : null,
          selection: value.snapshot.selection ? freeze({ ...value.snapshot.selection }) : null }) });
        if ((inputKind(fields) === "files") !== (value.snapshot.kind === "files")) {
          fail("invalid-control", "File inputs require a file snapshot");
        }
        if (value.snapshot.kind === "files" && !Array.isArray(value.snapshot.files)) {
          fail("invalid-control", "A file snapshot must contain its selected files");
        }
      }
      let form = null;
      if (view.form) {
        if (fields.namespace !== namespaces.html || fields.tag !== "form" || typeof view.form.identity !== "string" ||
          typeof view.form.handler !== "function" || !["native", "intercept"].includes(view.form.mode)) fail("invalid-form", "A semantic form needs a form element, identity, and input handler");
        form = freeze({ ...view.form });
      }
      result = { kind, ...fields, events: freeze(events), children: children(view.children ?? []), draft, control, form,
        ...(control?.surface?.kind === "rich" ? {raw: rawSource({...control.surface.policy, value: control.snapshot.value})} : {}) };
      break;
    }
    case "fragment": result = { kind, children: children(view.children ?? []) }; break;
    case "conditional": {
      const condition = view.condition;
      if (typeof condition !== "boolean") fail("invalid-condition", "A conditional requires a boolean condition");
      result = { kind, identity: identity(), condition, view: child(condition ? view.whenTrue : view.whenFalse, condition ? "true" : "false") };
      break;
    }
    case "keyed": {
      if (!Array.isArray(view.children)) fail("invalid-children", "Keyed children must be an array");
      const seen = new Set();
      result = { kind, identity: identity(), children: freeze(view.children.map((entry, index) => {
        if (typeof entry?.key !== "string") fail("invalid-key", "A child key must be a string");
        if (seen.has(entry.key)) fail("duplicate-key", `Duplicate key ${entry.key} in ${view.identity}`);
        seen.add(entry.key);
        return freeze({ key: entry.key, view: child(entry.view, index) }) as ViewData;
      })) };
      break;
    }
    case "component":
      for (const name of ["slot", "componentType", "key"] as const) if (typeof view[name] !== "string") fail("invalid-component", `Component ${name} must be a string`);
      result = { kind, slot: view.slot, componentType: view.componentType, key: view.key, view: child(view.view, "component") };
      break;
    case "foreign": {
      const adapter = adapters instanceof Map ? adapters.get(view.adapter) : own(adapters, view.adapter) ? adapters[view.adapter] : undefined;
      if (!deferResources && (!adapter || typeof adapter.mount !== "function" || typeof adapter.dispose !== "function")) fail("unknown-adapter", `Foreign adapter ${view.adapter} must supply mount and dispose`);
      if (view.handler !== undefined && typeof view.handler !== "function") fail("invalid-foreign", "A foreign callback must be callable");
      const foreignHydration = view.foreignHydration ?? "adopt";
      if (!["adopt", "replace"].includes(foreignHydration)) fail("invalid-foreign", "Unknown foreign hydration policy");
      result = { kind, identity: identity(), adapter: view.adapter, foreignHydration, implementation: adapter, ...element(), props: view.props,
        ...(view.handler === undefined ? {} : { handler: view.handler }) };
      break;
    }
    case "raw": {
      const fields = element();
      if (!rawHostSupported(fields.namespace, fields.tag)) fail("raw-html-host", "The raw HTML host is not a supported HTML container");
      if (!identity() || Object.keys(fields.properties).length || view.events?.length || view.children?.length ||
        view.control || view.form || view.draft || view.template) fail("raw-html-boundary", "Raw HTML needs an identity and opaque descendants");
      const server = view.server ?? "reject";
      if (!["reject", "placeholder", "render"].includes(server)) fail("raw-html-server", "Unknown raw HTML server mode");
      let raw;
      try { raw = rawSource(view.raw); }
      catch (error) { const failure = error as { code: string; message: string }; fail(failure.code, failure.message); }
      result = { kind, identity: view.identity, ...fields, raw, server };
      break;
    }
    case "located":
      source = view.source === undefined ? source : freeze({ ...view.source });
      result = { kind, source, view: child(view.view, "located") };
      break;
    default: fail("unknown-view", `Unknown view kind ${kind}`);
  }
  if (view.template !== undefined) {
    const template = view.template;
    if (!template || typeof template.identity !== "string" || !template.identity ||
      (template.parent != null && (typeof template.parent.tag !== "string" || typeof template.parent.namespace !== "string")))
      fail("invalid-template", "A static template needs an identity and optional insertion parent");
    result.template = freeze({ identity: template.identity, parent: template.parent == null ? null
      : freeze({ tag: template.parent.tag, namespace: ns(template.parent.namespace) }) });
  }
  visiting.delete(view);
  return freeze({ ...result, path: freeze(path), source }) as ViewData;
}

function first(entry: Entry): RenderNode | Comment { return entry.node ?? entry.start; }
function last(entry: Entry): RenderNode | Comment { return entry.node ?? entry.end; }
function nodes(entry: Entry): (RenderNode | Comment)[] {
  const result = [];
  for (let node: Node | null = first(entry); node; node = node.nextSibling) {
    result.push(node as RenderNode | Comment);
    if (node === last(entry)) return result;
  }
  throw new DomError("detached-boundary", "An owned boundary was removed outside its renderer", entry.view.path, entry.view.source);
}
function same(a: ViewData, b: ViewData) {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "element": return a.tag === b.tag && a.namespace === b.namespace &&
      a.control?.identity === b.control?.identity && a.control?.surface?.kind === b.control?.surface?.kind &&
      a.form?.identity === b.form?.identity && inputKind(a) === inputKind(b);
    case "conditional": case "keyed": return a.identity === b.identity;
    case "component": return a.slot === b.slot && a.componentType === b.componentType && a.key === b.key;
    case "foreign": return a.identity === b.identity && a.adapter === b.adapter && a.tag === b.tag && a.namespace === b.namespace;
    case "raw": return a.identity === b.identity && a.tag === b.tag && a.namespace === b.namespace;
    default: return true;
  }
}
function componentKey(view: ViewData): string | null {
  while (view.kind === "located") view = view.view;
  return view.kind === "component" ? JSON.stringify([view.slot, view.componentType, view.key]) : null;
}
function nested(entry: Entry, visit: (entry: Entry) => unknown): void {
  visit(entry);
  for (const child of entry.children ?? []) nested(child.entry ?? child, visit);
  if (entry.child) nested(entry.child, visit);
}

const componentSummaries = new WeakMap<ViewData, [string, ViewData, string][]>();
const rawSummaries = new WeakMap<ViewData, readonly ViewData[]>();
const noRawViews = freeze([]);

function validateComponents(view: ViewData, seen = new Set<string>()): [string, ViewData, string][] {
  const cached = componentSummaries.get(view);
  if (cached) {
    for (const [key, origin, kind] of cached) {
      if (seen.has(key)) throw new DomError(`duplicate-${kind}`, `Duplicate ${kind} identity`, origin.path, origin.source);
      seen.add(key);
    }
    return cached;
  }
  const summary: [string, ViewData, string][] = [];
  let raw: ViewData[] | null = null;
  const appendRaw = (child: ViewData) => {
    const nested = rawSummaries.get(child);
    if (nested?.length) (raw ??= []).push(...nested);
  };
  const append = (child: ViewData) => {
    for (const item of validateComponents(child, seen)) summary.push(item);
    appendRaw(child);
  };
  if (view.kind === "raw" || view.control?.surface?.kind === "rich") raw = [view];
  for (const kind of ["control", "form"] as const) {
    if (!view[kind]) continue;
    const key = JSON.stringify([kind, view.owner?.session?.toString(), view.owner?.generation?.toString(), view[kind].identity]);
    if (seen.has(key)) throw new DomError(`duplicate-${kind}`, `Duplicate ${kind} identity ${view[kind].identity}`, view.path, view.source);
    seen.add(key);
    summary.push([key, view, kind]);
  }
  if (view.kind === "component") {
    const key = JSON.stringify([view.slot, view.key]);
    if (seen.has(key)) throw new DomError("duplicate-component", `Duplicate component in slot ${view.slot} with key ${view.key}`, view.path, view.source);
    seen.add(key);
    summary.push([key, view, "component"]);
    validateComponents(view.view, new Set());
    appendRaw(view.view);
  } else if (view.kind === "keyed") {
    for (const child of view.children) append(child.view);
  } else {
    for (const child of view.children ?? []) append(child);
    if (view.view) append(view.view);
  }
  componentSummaries.set(view, summary);
  rawSummaries.set(view, raw ?? noRawViews);
  return summary;
}

export function createRenderer(host: Element | DocumentFragment, options: RendererOptions = {}) {
  if (!host || ![1, 11].includes(host.nodeType)) throw new DomError("invalid-host", "The mount host must be an element or document fragment");
  if (owners.has(host)) throw new DomError("owned-host", "The mount host already belongs to a renderer");
  const document = host.ownerDocument;
  let adapters: ForeignAdapters = options.foreignAdapters ?? Object.create(null);
  let resourcesDeferred = options.deferResources ?? false;
  const drafts = new Map<number, Draft>();
  const draftOptions = new WeakMap<Draft, HTMLOptionElement[]>();
  const appliedControls = new WeakMap<Entry, NonNullable<ViewData["control"]>>();
  const resetGroups = new Map<HTMLFormElement, ResetGroup>();
  const outputResets = new Map<Entry, Event>();
  const pendingResets = new Map<HTMLFormElement, {event: Event; finish: () => void; composing: Map<Entry, boolean>}>();
  let sparseStructureChanged = false;
  const formEntries = new Set<Entry>();
  const pendingOrders = new Set<Entry>();
  const prepared = new WeakSet<object>();
  const hydrationChecks = new WeakMap<object, { verified: ReturnType<typeof verifyHydration>; options: HydrationOptions }>();
  const foreignEntries = new Set<Entry>();
  const rawEntries = new Set<Entry>();
  let rawValues = new WeakMap<ViewData, ReturnType<typeof prepareRawHtml>>();
  const templates = new Map<string, { shape: string; node: Node }>();
  const checkedTemplateParents = new WeakMap<ViewData, { namespace?: string | null; tag?: string }>();
  const work = { mounts: 0, patches: 0, kept: 0, fields: 0, templateClones: 0, templateBuilds: 0 };
  let current: Entry | null = null;
  let checkedStructure: Entry | null = null;
  let version = 0;
  let disposed = false;
  let failed = false;
  let hydrating = false;
  let context = options.context ?? null;
  let nextDraft = 0;
  let cleanupDepth = 0;
  let immediateCleanups = 0;
  const immediateResources = new Set<() => unknown>();
  const cleanupErrors: unknown[] = [];
  const boundaryErrors: { error: unknown; owner: Owner | undefined }[] = [];
  const report = (error: unknown) => {
    try { options.onError?.(error); } catch { }
  };
  const ensureLive = () => {
    if (disposed || failed) throw new DomError("inactive-renderer", "The renderer is inactive");
  };
  const notifyDraft = () => options.onDraftChange?.(inspectDrafts());
  const live = (entry: Entry) => !disposed && !failed && !hydrating && !entry.disposed && (!options.isHostLive || options.isHostLive()) && (!context?.isLive || context.isLive(entry.view.owner ?? context.root));
  const policy = (binding: EventBinding & { policy: NonNullable<EventBinding["policy"]> }): EventPolicy => typeof binding.policy === "function" ? {
    capture: !!binding.capture, passive: !!binding.passive,
  } : binding.policy;

  function cleanupGroup<T>(action: () => T): T {
    let result: T;
    const run = () => {
      cleanupDepth++;
      try { result = action(); }
      finally {
        cleanupDepth--;
        if (cleanupDepth === 0 && cleanupErrors.length) report(new AggregateError(cleanupErrors.splice(0), "DOM resource cleanup failed"));
      }
    };
    if (context?.cleanupBatch) context.cleanupBatch(run);
    else run();
    return result!;
  }

  function disposeTree(remove: boolean) {
    if (current) disposeEntry(current, remove);
    // A sibling can fail before a newly mounted entry joins its parent's children.
    for (const {entry} of drafts.values()) disposeEntry(entry, remove);
    for (const entry of [...formEntries, ...foreignEntries, ...rawEntries]) disposeEntry(entry, remove);
  }

  function fail(error: unknown) {
    if (failed || disposed) return;
    failed = true;
    cleanupGroup(() => disposeTree(false));
    current = null;
    rawValues = new WeakMap();
    try { host.replaceChildren(document.createTextNode(options.errorText ?? "The application could not continue.")); } catch { }
    if (context?.fail) context.fail(error);
    else report(error);
  }

  function failForeign(entry: Entry, error: unknown): void {
    if (entry.foreignFailed) return;
    entry.foreignFailed = true;
    entry.foreignVersion = (entry.foreignVersion ?? 0) + 1;
    for (const release of [...(entry.foreignCaptures ?? [])]) release();
    entry.hydrationPending = null;
    cleanupGroup(() => {
      for (const release of entry.cleanups.splice(0).reverse()) {
        try { release(); } catch (error) { cleanupErrors.push(error); }
      }
    });
    entry.node.replaceChildren(document.createTextNode(options.errorText ?? "This component could not continue."));
    boundaryErrors.push({ error, owner: entry.view.owner ?? context?.root ?? undefined });
  }

  function reportBoundaryErrors(): void {
    for (const { error, owner } of boundaryErrors.splice(0)) {
      if (options.onBoundaryError) {
        try { options.onBoundaryError(error, owner); } catch (failure) { report(failure); }
      } else report(error);
    }
  }

  function invoke<Snapshot = EventSnapshot>(binding: InternalBinding<Snapshot>, event: BrowserEvent, snapshot?: Snapshot, entry?: Entry): void {
    if (disposed || failed) return;
    const action: { snapshot: () => Snapshot; message(snapshot: Snapshot): unknown; policy: InternalBinding<Snapshot>["policy"]; immediate?: InternalBinding<Snapshot>["immediate"]; outcome?: (result: Outcome) => unknown } = {
      snapshot: () => snapshot ?? snapshotEvent(event, {
        reads: binding.reads,
        retainFile: options.retainFile ? file => options.retainFile!(file, binding.owner ?? context?.root ?? undefined) : undefined,
      }) as Snapshot, message: snapshot => binding.handler(snapshot),
      policy: binding.policy, immediate: binding.immediate, outcome: binding.outcome,
    };
    if (binding.action) {
      let request: ImmediateRequest | null | undefined;
      let selected = false;
      let releaseRequest: (() => unknown) | undefined;
      const owner = binding.owner ?? context?.root;
      const isLive = () => !disposed && !failed && (!options.isHostLive || options.isHostLive()) &&
        (context?.isLive ? context.isLive(owner) : !entry || live(entry));
      action.immediate = snapshot => {
        request = binding.action!(snapshot);
        if (request == null) { selected = true; return undefined; }
        if (!request.operation || typeof request.outcome !== "function") throw new TypeError("An immediate request needs an operation and outcome handler");
        selected = true;
        if (request.release) {
          if (context?.acquire) releaseRequest = context.acquire(owner!, request.release);
          else if (entry) releaseRequest = cleanup(entry, request.release);
          else throw new TypeError("An immediate capture needs an owner");
        }
        return initiateImmediate(request.operation, { host, currentTarget: event.currentTarget as Element, nativeEvent: event,
          passive: typeof binding.policy === "function" ? binding.policy(snapshot, options.state?.()).passive : binding.policy?.passive,
          owner, isLive,
          onCleanup(fn: () => unknown) {
            if (typeof fn !== "function") throw new TypeError("An immediate cleanup must be callable");
            if (!isLive()) { fn(); return () => false; }
            let active = true;
            let unregister: () => unknown;
            immediateCleanups++;
            const release = () => {
              if (!active) return;
              active = false;
              immediateResources.delete(unregister);
              immediateCleanups--;
              fn();
            };
            try {
              if (context?.acquire) unregister = context.acquire(owner!, release);
              else {
                if (!entry) throw new TypeError("A standalone immediate action needs an owning element");
                unregister = cleanup(entry, release);
              }
              if (active) immediateResources.add(unregister);
              return unregister;
            } catch (error) { release(); throw error; }
          },
        }, options.immediateRegistry);
      };
      action.outcome = result => {
        if (!selected) throw (result as { ok: false; error: unknown }).error;
        if (request == null || !isLive()) { releaseRequest?.(); return null; }
        let delivered: unknown;
        try { delivered = request.outcome(result.ok ? result as { ok: true; value: string }
          : { ok: false, error: immediateError(result.error) }); }
        catch (error) { releaseRequest?.(); throw error; }
        if (delivered && typeof (delivered as PromiseLike<unknown>).then === "function") {
          void Promise.resolve(delivered).then(() => releaseRequest?.(), error => {releaseRequest?.(); report(error);});
          return null;
        }
        releaseRequest?.();
        return delivered;
      };
    }
    const deliver = (result: Outcome) => {
      if (!action.outcome) { if (!result.ok) throw result.error; return; }
      const message = action.outcome(result);
      if (message !== null && message !== undefined) options.enqueue?.(message, binding.owner);
    };
    const externalDispatch = context?.dispatch ?? options.dispatch;
    if (externalDispatch) {
      externalDispatch(binding.owner, event, action as Parameters<NonNullable<RendererOptions["dispatch"]>>[2]);
      return;
    }
    {
      try {
        const snapshot = action.snapshot();
        const message = action.message(snapshot);
        const decision = typeof binding.policy === "function" ? binding.policy(snapshot, options.state?.()) : binding.policy;
        applyPolicy(event, decision);
        if (message !== undefined && message !== null) options.enqueue?.(message, binding.owner);
        if (action.immediate) {
          let outcome;
          try { outcome = action.immediate(snapshot, options.state?.()); }
          catch (error) {
            if (!action.outcome) throw error;
            deliver({ ok: false, error });
            return;
          }
          if (outcome && typeof (outcome as PromiseLike<unknown>).then === "function") {
            Promise.resolve(outcome).then((value) => {
              if (!disposed && !failed) deliver({ ok: true, value });
            }, (error) => {
              if (disposed || failed) return;
              deliver({ ok: false, error });
            }).catch(fail);
          } else deliver({ ok: true, value: outcome });
        }
      } catch (error) { fail(error); }
    }
  }

  function syncEvents(entry: Entry, view: ViewData) {
    if (hydrating) return;
    const listeners = entry.listeners ??= [];
    for (let index = 0; index < view.events.length; index++) {
      const binding = view.events[index];
      const settings = policy(binding);
      let listener = listeners[index];
      if (!listener || listener.binding.type !== binding.type || !!policy(listener.binding).capture !== !!settings.capture || !!policy(listener.binding).passive !== !!settings.passive) {
        if (listener) entry.node.removeEventListener(listener.binding.type, listener.callback, !!policy(listener.binding).capture);
        listener = listeners[index] = {
          binding, callback: event => { if (live(entry)) invoke(listener.binding, event, undefined, entry); },
        };
        entry.node.addEventListener(binding.type, listener.callback, { capture: !!settings.capture, passive: !!settings.passive });
      } else listener.binding = binding;
    }
    for (let index = view.events.length; index < listeners.length; index++) {
      const listener = listeners[index];
      entry.node.removeEventListener(listener.binding.type, listener.callback, !!policy(listener.binding).capture);
    }
    listeners.length = view.events.length;
  }

  function syncRadioPeerDrafts(entry: Entry, event?: BrowserEvent) {
    const {node} = entry;
    if (!entry.draft || !node.checked || node.type !== "radio" || !node.name) return;
    const deliveries: (() => void)[] = [];
    for (const draft of drafts.values()) {
      const peer = draft.entry, input = peer.node;
      if (peer === entry || input.type !== "radio" || input.name !== node.name || input.form !== node.form ||
          input.getRootNode() !== node.getRootNode() || draft.checked === input.checked) continue;
      const control = peer.view.control;
      if (event && !control) {
        draft.dirty = true;
        peer.refreshDraft!();
      } else syncDraft(peer);
      if (!event || !control) continue;
      const binding = {owner: peer.view.owner, handler: control.handler, policy: {}};
      const observation = controlObservation(peer, peer.observedControl ? "edit" : "change", event);
      deliveries.push(() => { if (live(peer)) invoke(binding, event, observation); });
    }
    return deliveries;
  }

  function syncRadioDrafts(entry: Entry, event: BrowserEvent) {
    if (entry.view.control) syncDraft(entry);
    return syncRadioPeerDrafts(entry, event);
  }

  function setupDraft(entry: Entry) {
    const node = entry.node;
    const tag = htmlTag(node);
    if (!tag || (!editable(entry.view.control) && !["input", "textarea", "select"].includes(tag))) return;
    const draft: Draft = { id: nextDraft++, entry, dirty: false, composing: false, revision: 0n, pending: null, externalRevision: -1n,
      value: "", checked: false, selectedValues: [], selection: null };
    entry.draft = draft;
    drafts.set(draft.id, draft);
    syncDraft(entry);
    entry.refreshDraft = () => {
      const {value, checked, selectedValues} = draft;
      syncDraft(entry);
      if (draft.value === value && draft.checked === checked && draft.selectedValues.length === selectedValues.length &&
          draft.selectedValues.every((item, index) => item === selectedValues[index])) return false;
      draft.revision++;
      draft.pending = null;
      return true;
    };
    const kinds: {[type: string]: string} = {input: "edit", change: "change", beforeinput: "intent", paste: "intent",
      compositionstart: "compositionStart", compositionend: "compositionEnd", select: "selection", selectionchange: "selection", blur: "blur"};
    const update = (event: BrowserEvent) => {
      const kind = kinds[event.type];
      const composition = kind === "compositionStart" || kind === "compositionEnd";
      if (!live(entry) || (composition && !canCompose(node))) return;
      const edit = event.type === "input" || event.type === "change";
      const reset = entry.resetGroup && pendingResets.get(entry.resetGroup.form);
      if (reset && composition) {
        reset.finish();
        if (!live(entry)) return;
      } else if (edit && reset?.event.eventPhase === 0 && !reset.event.defaultPrevented && reset.composing.delete(entry)) {
        draft.pending = null;
        if (!event.isComposing) draft.composing = false;
        if (entry.view.control) syncDraft(entry);
      }
      if (edit) draft.dirty = true;
      const peers = edit && node.type === "radio" ? syncRadioDrafts(entry, event) : undefined;
      if (composition) draft.composing = kind === "compositionStart";
      const {control, draft: binding, owner} = entry.view;
      if (control) {
        if (kind === "blur" || (kind === "edit" && !event.isComposing)) draft.composing = false;
        invoke({owner, handler: control.handler, policy: {}}, event, controlObservation(entry, kind, event));
        if (!draft.composing) schedulePendingOrders();
      } else {
        const changed = (edit || kind === "compositionEnd") && entry.refreshDraft!();
        if (kind === "selection") draft.selection = selection(node);
        if (kind === "compositionEnd") {
          if (binding?.reconciliation === "external" && draft.pending?.editRevision === draft.revision) {
            if (node.value !== draft.pending.value) node.value = draft.pending.value as string;
            syncDraft(entry);
          }
          draft.pending = null;
          schedulePendingOrders();
        }
        notifyDraft();
        if (changed && binding?.onEdit && live(entry)) invoke({owner, handler: binding.onEdit, policy: {}}, event, draftSnapshot(draft));
      }
      peers?.forEach(send => send());
    };
    const observe = (event: BrowserEvent) => {
      try { update(event); } catch (error) { fail(error); }
    };
    entry.draftListeners = Object.keys(kinds).map(type => [type, observe]);
    if (editable(entry.view.control)) {
      let previous = JSON.stringify(domSelection(node));
      const changed = (event: Event) => {
        if (!live(entry)) return;
        const current = domSelection(node);
        if (!current || JSON.stringify(current) === previous) return;
        previous = JSON.stringify(current);
        observe(event as BrowserEvent);
      };
      cleanup(entry, () => document.removeEventListener("selectionchange", changed));
      document.addEventListener("selectionchange", changed);
    }
    activateDraft(entry);
    syncReset(entry);
  }

  function activateDraft(entry: Entry) {
    if (hydrating || entry.draftRouting || !entry.draftListeners) return;
    for (const [type, listener] of entry.draftListeners) entry.node.addEventListener(type, listener, true);
    entry.draftRouting = true;
  }

  function controlObservation(entry: Entry, kind: string, event: Partial<BrowserEvent> = {}): ControlObservation {
    const binding = entry.view.control!;
    entry.controlSerial = (entry.controlSerial ?? binding.serial) + 1n;
    const composition = kind === "compositionEnd" || kind === "reset" || kind === "blur" ? "inactive"
      : kind === "compositionStart" || event.isComposing || entry.draft?.composing ? "active"
      : "inactive";
    const observation = freeze({ serial: entry.controlSerial, kind, snapshot: snapshotControl(entry.node, composition, {
      retainFile: options.retainFile ? file => options.retainFile!(file, entry.view.owner ?? context?.root ?? undefined) : undefined,
    }),
      inputType: event.inputType ?? "", data: event.data ?? event.clipboardData?.getData("text/plain") ?? null });
    if (observation.snapshot.kind === "options" && entry.draft && !entry.draft.dirty) {
      const values = appliedControls.get(entry)?.snapshot.selectedValues;
      if (values) entry.draft.dirty = selectionEdited(entry.node as unknown as HTMLSelectElement, values);
    }
    entry.observedControl = observation;
    return observation;
  }

  function controlForm(entry: Entry): HTMLFormElement | null {
    if (!editable(entry.view.control)) return entry.node.form;
    let parent = entry.node.parentElement;
    while (parent && htmlTag(parent) !== "form") parent = parent.parentElement;
    return parent as HTMLFormElement | null;
  }

  function formControls(formEntry: Entry, kind: string, event: BrowserEvent, reset?: ReadonlyMap<Entry, boolean>): FormInput["controls"] {
    const entries = new Map([...drafts.values()].map(draft => [draft.entry.node, draft.entry]));
    const native = [...formProperty(formEntry.node, "elements")]
      .flatMap(node => { const entry = entries.get(node as RenderNode); return entry ? [entry] : []; });
    const editors = [...entries.values()].filter(entry => editable(entry.view.control) && controlForm(entry) === (formEntry.node as Element));
    return freeze([...new Set([...native, ...editors])]
      .filter(entry => (!reset || reset.has(entry)) && entry.view.control && belongsToForm(entry, formEntry) && live(entry))
      .sort((left, right) => left.node === right.node ? 0 : left.node.compareDocumentPosition(right.node) & 4 ? -1 : 1)
      .map(entry => freeze({ identity: entry.view.control!.identity, observation: controlObservation(entry, kind, event),
        ...(formEntry.view.form?.descendants ? { owner: formOwnerKey(entry.view.owner ?? context?.root) } : {}) })));
  }

  function belongsToForm(control: Entry, form: Entry) {
    return formIncludesOwner(form.view.owner ?? context?.root, control.view.owner ?? context?.root,
      form.view.form?.descendants);
  }

  function setupForm(entry: Entry) {
    if (hydrating || htmlTag(entry.node) !== "form") return;
    formEntries.add(entry);
    cleanup(entry, () => formEntries.delete(entry));
    const listener = (event: BrowserEvent) => {
      const reset = entry.resetGroup && pendingResets.get(entry.resetGroup.form);
      if (entry.view.form?.mode === "intercept" && reset && [...reset.composing.values()].some(Boolean)) reset.finish();
      if (!live(entry) || !entry.view.form) return;
      const submitter = event.submitter;
      const form = entry.node;
      const snapshot = freeze({ kind: "submit", controls: formControls(entry, "change", event),
        submitter: submitter ? freeze({ identity: submitter.id ?? "", name: submitter.name ?? "", value: submitter.value ?? "",
          action: submitter.hasAttribute("formaction") ? submitter.formAction : formProperty(form, "action"),
          method: submitter.hasAttribute("formmethod") ? submitter.formMethod : formProperty(form, "method"),
          enctype: submitter.hasAttribute("formenctype") ? submitter.formEnctype : formProperty(form, "enctype"),
          target: submitter.hasAttribute("formtarget") ? submitter.formTarget : formProperty(form, "target"),
          noValidate: formProperty(form, "noValidate") || submitter.formNoValidate }) : null });
      invoke({ owner: entry.view.owner, handler: entry.view.form.handler,
        policy: { preventDefault: entry.view.form.mode === "intercept" } }, event, snapshot);
    };
    cleanup(entry, () => entry.node.removeEventListener("submit", listener, true));
    entry.node.addEventListener("submit", listener, true);
  }

  const hasSelectionProperty = (view: ViewData) => own(view.properties, "value") || own(view.properties, "selectedIndex");
  const sameValues = (left?: readonly string[], right?: readonly string[]) =>
    !!left && !!right && left.length === right.length && left.every((value, index) => value === right[index]);

  function selectionEdited(select: HTMLSelectElement, values: readonly string[]) {
    const options = [...select.options];
    if (select.multiple) return options.some(option => option.selected !== values.includes(option.value));
    const last = options.reduce((index, option, i) => values.includes(option.value) ? i : index, -1);
    return select.selectedIndex !== last;
  }

  function captureOptions(entry: Entry, view: ViewData) {
    const {view: old} = entry, draft = entry.draft!;
    const select = entry.node as unknown as HTMLSelectElement;
    const declared = new Map<Entry, Scalar>();
    if (!view.control) {
      if (view.properties.value !== old.properties.value || view.properties.selectedIndex !== old.properties.selectedIndex) {
        draft.dirty = false;
        entry.adoptedSelection = false;
        return;
      }
      const last = draftOptions.get(draft);
      if (last && (last.length !== select.selectedOptions.length || last.some(option => !option.selected))) draft.dirty = true;
      if (!draft.dirty) return;
      if (!hasSelectionProperty(view)) nested(entry, child => {
        if (htmlTag(child.node) === "option") declared.set(child, child.view.properties.selected);
      });
    }
    const selected = new Map<HTMLOptionElement, string | null>();
    for (const option of select.options) selected.set(option, option.selected ? option.value : null);
    const values = appliedControls.get(entry)?.snapshot.selectedValues;
    if (values && !draft.dirty) draft.dirty = selectionEdited(select, values);
    return {selected, declared, values: view.control && draft.dirty ? selectedControlValues(select) : values};
  }

  type OptionSelection = ReturnType<typeof captureOptions>;

  function restoreOptions(select: HTMLSelectElement, live: Set<HTMLOptionElement>, values?: readonly string[],
    previous?: OptionSelection, excluded?: ReadonlySet<HTMLOptionElement>) {
    if (previous && !values) {
      const added = [...select.options].filter(option => !previous.selected.has(option) && !excluded?.has(option));
      for (const [option, value] of previous.selected) {
        if (value === null || select.contains(option)) continue;
        const replacement = added.find(item => !live.has(item) && item.value === value);
        if (replacement) live.add(replacement);
      }
    }
    if (values) {
      const remaining = new Map<string, number>();
      for (const value of values) remaining.set(value, (remaining.get(value) ?? 0) + 1);
      const selected = new Set<HTMLOptionElement>();
      const reserve = (option: HTMLOptionElement) => {
        const count = remaining.get(option.value);
        if (!count || selected.has(option)) return;
        selected.add(option);
        remaining.set(option.value, count - 1);
      };
      for (const option of live) reserve(option);
      if (!select.multiple && !selected.size) return selectValues(select, values);
      if (select.multiple) {
        for (const option of select.options) if (!previous?.selected.has(option) && !option.matches(":disabled")) reserve(option);
        for (const option of select.options) if (!option.matches(":disabled")) reserve(option);
        for (const option of select.options) reserve(option);
      }
      live = selected;
    }
    if (!live.size && select.selectedIndex >= 0) select.selectedIndex = -1;
    for (const option of select.options) if (option.selected !== live.has(option)) option.selected = live.has(option);
  }

  function optionDefaultSelected(view: ViewData) {
    return own(view.properties, "defaultSelected") ? Boolean(view.properties.defaultSelected) : controlAttribute(view, "selected") !== undefined;
  }

  function currentControl(entry: Entry, view: ViewData) {
    const {control} = view;
    if (control && (!entry.controlMounted || control.serial >= (entry.controlSerial ?? 0n))) return control;
  }

  const isControlReplacement = (entry: Entry, control: NonNullable<ViewData["control"]>) =>
    !entry.controlMounted || (control.externalRevision ?? 0n) > (appliedControls.get(entry)?.externalRevision ?? 0n);

  function setDefaultChecked(node: HTMLInputElement, value: boolean | string, checked?: boolean) {
    if (typeof value === "string" ? node.getAttribute("checked") === value : node.defaultChecked === value) return;
    if (node.type === "radio" && value !== false && checked === false) node.checked = false;
    if (typeof value === "string") node.setAttribute("checked", value);
    else node.defaultChecked = value;
  }

  function syncControlDefaults(entry: Entry, view: ViewData, previous?: OptionSelection, snapshot?: ControlSnapshot) {
    if (!entry.draft) return;
    const defaults = entry.controlDefaults ?? {};
    const node = entry.node as unknown as HTMLInputElement;
    if (htmlTag(node) === "input") {
      const target = currentControl(entry, view);
      if (target?.snapshot.kind === "checked" && (isControlReplacement(entry, target) ||
          target.snapshot.checked !== appliedControls.get(entry)?.snapshot.checked)) snapshot = target.snapshot;
      snapshot ??= snapshotControl(node);
      const value = controlAttribute(view, "value");
      const checked = controlAttribute(view, "checked");
      // Removing an explicit default must not bring back the initial managed draft.
      if (view.control && (value !== undefined || view.control.snapshot.kind === "checked")) delete defaults.value;
      if (view.control && checked !== undefined) delete defaults.checked;
      const defaultValue = own(view.properties, "defaultValue") ? String(view.properties.defaultValue) : value ?? defaults.value;
      const defaultChecked = own(view.properties, "defaultChecked") ? Boolean(view.properties.defaultChecked) : checked ?? defaults.checked;
      if (hasSeparateValue(node.type) && defaultValue !== undefined && node.defaultValue !== defaultValue) node.defaultValue = defaultValue;
      if (defaultChecked !== undefined) setDefaultChecked(node, defaultChecked, snapshot.checked);
      else if (view.control && node.defaultChecked) node.defaultChecked = false;
    } else if (htmlTag(node) === "select") {
      const select = entry.node as unknown as HTMLSelectElement;
      const initial = defaults.selected;
      if (!view.control) defaults.selected = selectDefaultValue(view);
      const removed = defaults.selected === undefined && initial !== undefined;
      const useChildren = !view.control && defaults.selected === undefined && !previous && !hasSelectionProperty(view);
      if (defaults.selected === undefined && !removed && !useChildren && !previous) return;
      const options: Entry[] = [];
      nested(entry, child => { if (htmlTag(child.node) === "option") options.push(child); });
      if (view.control && options.some(({view}) => own(view.properties, "defaultSelected") || controlAttribute(view, "selected") !== undefined)) {
        defaults.selected = [];
      }
      const live = new Set(previous || useChildren ? [] : select.selectedOptions);
      const excluded = previous && !previous.values ? new Set<HTMLOptionElement>() : undefined;
      let anySelected = false;
      for (const option of options) {
        const target = option.node as unknown as HTMLOptionElement;
        const {selected} = option.view.properties;
        if (excluded && own(option.view.properties, "selected") && !selected) excluded.add(target);
        const fallback = optionDefaultSelected(option.view);
        const reset: boolean = typeof defaults.selected === "string" ? !anySelected && target.value === defaults.selected
          : defaults.selected?.length ? defaults.selected.includes(target.value) : fallback;
        const value = previous?.selected.get(target);
        const changed = previous && !view.control && !hasSelectionProperty(view) && previous.declared.get(option) !== selected;
        const active = useChildren || changed
          ? (own(option.view.properties, "selected") ? Boolean(selected) : reset || fallback)
          : value != null && (!view.control || value === target.value);
        if (!select.multiple && (useChildren ? active : changed && selected)) {
          live.clear();
          previous?.selected.clear();
        }
        if (active) live.add(target);
        if (target.defaultSelected !== reset) target.defaultSelected = reset;
        anySelected ||= reset;
      }
      const dropdown = !select.multiple && select.size <= 1;
      entry.resetEmptySelection = defaults.selected !== undefined && !anySelected && dropdown;
      if (useChildren && !live.size && dropdown) {
        const first = [...select.options].find(option => !option.matches(":disabled"));
        if (first) live.add(first);
        else if (select.options.length && allDisabledDropdownSelectsFirst(select.ownerDocument)) live.add(select.options[0]);
      }
      if (previous?.values && !entry.draft.dirty) selectValues(select, previous.values);
      else restoreOptions(select, live, previous?.values, previous, excluded);
    }
    if (snapshot) restoreControl(node, snapshot);
  }

  function setControl(entry: Entry, view: ViewData) {
    const control = currentControl(entry, view);
    if (!control) return;
    const {node} = entry;
    const previousSnapshot = appliedControls.get(entry)?.snapshot;
    if ((entry.controlSerial ?? 0n) < control.serial) entry.controlSerial = control.serial;
    const snapshot = control.snapshot;
    const replacement = isControlReplacement(entry, control);
    const observed = entry.observedControl;
    // Selection events can arrive after a frame acknowledges the captured draft.
    const acknowledgesEdit = !replacement && observed?.serial === control.serial;
    const acknowledgesDraft = acknowledgesEdit && snapshot.value === observed.snapshot.value;
    const composing = canCompose(node) && snapshot.composition !== "inactive";
    const preserve = entry.controlMounted && composing;
    let contentChanged = false;
    if (!preserve && editable(control)) {
      if ((replacement || snapshot.value !== previousSnapshot?.value) && editableValue(node) !== snapshot.value) {
        if (control.surface?.kind === "rich") {
          const prepared = rawValues.get(view);
          if (!prepared) throw new DomError("raw-html-preparation", "Editable markup was not prepared", view.path, view.source);
          if (node.innerHTML !== prepared.text) {
            node.innerHTML = prepared.value as string;
            contentChanged = true;
          }
        } else {
          node.textContent = snapshot.value;
          contentChanged = true;
        }
      }
      if ((contentChanged || replacement || JSON.stringify(snapshot.domSelection) !== JSON.stringify(previousSnapshot?.domSelection)) &&
          !(!contentChanged && acknowledgesDraft && JSON.stringify(snapshot.domSelection) === JSON.stringify(observed?.snapshot.domSelection))) {
        restoreDomSelection(node, snapshot.domSelection);
      }
    } else if (!preserve) {
      if (snapshot.kind === "files" && replacement && snapshot.files?.length === 0 && node.files?.length) node.value = "";
      if (snapshot.kind === "text" && (replacement || snapshot.value !== previousSnapshot?.value) && node.value !== snapshot.value) {
        node.value = snapshot.value;
        contentChanged = true;
      }
      if (snapshot.kind === "checked" && (replacement || snapshot.checked !== previousSnapshot?.checked) && node.checked !== snapshot.checked) node.checked = snapshot.checked;
      const optionsChanged = replacement || !sameValues(snapshot.selectedValues, previousSnapshot?.selectedValues);
      if (snapshot.kind === "options" && optionsChanged) {
        if (entry.draft?.dirty && acknowledgesEdit && sameValues(snapshot.selectedValues, observed.snapshot.selectedValues)) {
          restoreOptions(node as unknown as HTMLSelectElement, new Set(node.selectedOptions), snapshot.selectedValues);
        } else {
          if (entry.draft) entry.draft.dirty = false;
          entry.adoptedSelection = false;
          selectValues(node as unknown as HTMLSelectElement, snapshot.selectedValues);
        }
      }
      const current = selection(node);
      const matches = (other?: SelectionSnapshot | null) => snapshot.selection?.start === other?.start &&
        snapshot.selection?.stop === other?.stop && snapshot.selection?.direction === other?.direction;
      const selectionRequested = contentChanged || replacement || !matches(previousSnapshot?.selection);
      const acknowledgesSelection = !contentChanged && acknowledgesDraft && matches(observed?.snapshot.selection);
      if (selectionRequested && !acknowledgesSelection && snapshot.selection && current && !matches(current)) {
        node.setSelectionRange(snapshot.selection.start, snapshot.selection.stop, snapshot.selection.direction);
      }
    }
    if (!preserve) appliedControls.set(entry, control);
    entry.controlMounted = true;
    if (observed && control.serial >= observed.serial) entry.observedControl = undefined;
    entry.draft!.composing = composing;
    entry.draft!.revision = control.revision;
  }

  function syncDraft(entry: Entry) {
    const {draft, node} = entry;
    if (!draft) return;
    draft.value = editableMode(node) ? editableValue(node) : node.value;
    draft.checked = !!node.checked;
    if (htmlTag(node) === "select") {
      draft.selectedValues = selectedControlValues(node as unknown as HTMLSelectElement);
      if (!entry.view.control) draftOptions.set(draft, [...node.selectedOptions]);
    }
    draft.selection = selection(node);
  }

  function removeReset(entry: Entry) {
    const group = entry.resetGroup;
    if (!group) return;
    group.entries.delete(entry);
    if (group.entries.size === 0) {
      group.form.removeEventListener("reset", group.listener, true);
      for (const timer of group.timers) clearTimeout(timer);
      group.timers.clear();
      pendingResets.delete(group.form);
      resetGroups.delete(group.form);
    }
    entry.resetGroup = null;
  }

  // Native reset runs after dispatch. A commit can flush the timer once the event has finished.
  function syncReset(entry: Entry) {
    if (hydrating || entry.kind !== "element" || entry.node.namespaceURI !== namespaces.html) return;
    const form = entry.view.form ? entry.node as unknown as HTMLFormElement
      : entry.draft || entry.node.localName === "output" ? controlForm(entry) : null;
    if (entry.resetGroup?.form === form) return;
    removeReset(entry);
    if (!form) return;
    const group: ResetGroup = resetGroups.get(form) ?? {form, entries: new Set(), timers: new Set(), listener};
    group.entries.add(entry);
    entry.resetGroup = group;
    if (group.entries.size === 1) {
      resetGroups.set(form, group);
      form.addEventListener("reset", listener, true);
    }

    function listener(event: BrowserEvent) {
      const {form} = group;
      if (event.target !== form) return;
      pendingResets.get(form)?.finish();
      if (!group.entries.size) return;
      const controls = new Map<Entry, boolean>();
      for (const control of group.entries) {
        if (!live(control) || controlForm(control) !== form) continue;
        if (control.node.localName === "output") outputResets.set(control, event);
        if (control.draft) controls.set(control, control.draft.composing);
      }
      queueMicrotask(syncOutputResets);
      const finish = () => {
        if (event.eventPhase !== 0 || !group.timers.delete(timer)) return;
        clearTimeout(timer);
        pendingResets.delete(form);
        if (disposed || failed || event.defaultPrevented) return;
        try {
          const deliveries: (() => void)[] = [];
          function enqueue<T>(control: Entry, handler: (value: T) => unknown, snapshot: T) {
            const binding = {owner: control.view.owner, handler, policy: {}};
            const deliver = () => { if (live(control)) invoke(binding, event, snapshot); };
            if (control.view.form) deliveries.unshift(deliver);
            else deliveries.push(deliver);
          }
          const formEntry = [...group.entries].find(entry => (entry.node as Element) === form && entry.view.form);
          for (const [control, composing] of controls) {
            if (!control.draft || !live(control)) continue;
            if (composing) control.draft.composing = false;
            control.draft.pending = null;
            const initial = control.controlDefaults?.editable;
            if (initial?.kind === "text") control.node.textContent = initial.value;
            else if (initial?.kind === "markup" && control.view.control?.surface?.kind === "rich") {
              const source = rawSource({...control.view.control.surface.policy, value: initial.value});
              control.node.innerHTML = prepareRawHtml(source, options.rawHtml, document.defaultView).value as string;
            }
            control.draft.dirty = false;
            if (control.adoptedSelection) control.adoptedSelection = false;
            if (control.resetEmptySelection) selectValues(control.node as unknown as HTMLSelectElement, []);
            if (control.view.control) {
              syncDraft(control);
              if (!formEntry || !belongsToForm(control, formEntry)) enqueue(control, control.view.control.handler, controlObservation(control, "reset", event));
            } else if (control.refreshDraft!() && control.view.draft?.onEdit) {
              enqueue(control, control.view.draft.onEdit, draftSnapshot(control.draft));
            }
          }
          if (formEntry) enqueue(formEntry, formEntry.view.form!.handler, freeze({kind: "reset", controls: formControls(formEntry, "reset", event, controls)}));
          schedulePendingOrders();
          notifyDraft();
          for (const send of deliveries) send();
        } catch (error) { fail(error); }
      };
      const timer = setTimeout(finish, 0);
      group.timers.add(timer);
      pendingResets.set(form, {event, finish, composing: controls});
    }
  }

  function syncOutputResets() {
    for (const [entry, event] of outputResets) {
      if (event.eventPhase !== 0) continue;
      outputResets.delete(entry);
      if (event.defaultPrevented || !live(entry)) continue;
      const node = entry.node as unknown as HTMLOutputElement;
      const actual = [...node.childNodes];
      const expected = entry.children.flatMap(expectedNodes);
      if (actual.length === expected.length && actual.every((node, index) => node === expected[index])) continue;
      // A native output reset replaces its children with its default text.
      if (actual.some(child => child.nodeType !== 3) || node.value !== node.defaultValue) continue;
      cleanupGroup(() => { for (const child of entry.children) disposeEntry(child, false); });
      entry.children = actual.map((node, index) => ({
        kind: "text", node: node as RenderNode, disposed: false, defaults: Object.create(null), cleanups: [],
        view: normalize({ kind: "text", value: node.textContent ?? "" }, adapters, [...entry.view.path, index], entry.view.source),
      } as unknown as Entry));
      sparseStructureChanged = true;
      checkedStructure = null;
    }
  }

  function setSelectMode(node: HTMLSelectElement, view: ViewData) {
    const multiple = own(view.properties, "multiple")
      ? (view.properties.multiple ? "" : null) : controlAttribute(view, "multiple");
    const size = own(view.properties, "size") ? String(view.properties.size) : controlAttribute(view, "size");
    // Passing through dropdown mode can select an option in an empty list.
    if (multiple != null && node.getAttribute("multiple") !== multiple) node.setAttribute("multiple", multiple);
    if (size == null) node.removeAttribute("size");
    else if (node.getAttribute("size") !== size) {
      if (own(view.properties, "size")) node.size = Number(view.properties.size);
      else node.setAttribute("size", size);
    }
    if (multiple == null) node.removeAttribute("multiple");
  }

  function setProperties(entry: Entry, view: ViewData, phase: "beforeOptions" | "afterOptions" = "beforeOptions",
    changedAttributes?: ReadonlySet<string>) {
    const node = entry.node as RenderNode & { [name: string]: unknown };
    const tag = htmlTag(node);
    const {properties, control} = view;
    const {draft, view: {properties: old}} = entry;
    if (draft?.composing && !canCompose(node)) {
      draft.composing = false;
      draft.pending = null;
    }
    const composing = draft?.composing;
    const deferValue = composing && (view.draft?.composition ?? options.composition ?? "defer") !== "replace";
    if (tag === "select" && phase === "beforeOptions") setSelectMode(entry.node as unknown as HTMLSelectElement, view);
    if (phase === "afterOptions" && !control && !hasSelectionProperty(view)) {
      const value = controlAttribute(view, "value");
      if (value !== undefined) selectValues(node as unknown as HTMLSelectElement, value);
    }
    const names = [...(!changedAttributes ? Object.keys(old).filter(name => !own(properties, name)) : []), ...Object.keys(properties)];
    if (tag === "input" || tag === "option") {
      const rank = (name: string) => name.startsWith("default") ? 0 : own(properties, name) ? 2 : 1;
      names.sort((a, b) => rank(a) - rank(b));
    }
    for (const name of names) {
      const attribute = propertyAttribute(name);
      if (changedAttributes && !changedAttributes.has(attribute)) continue;
      const selectProperty = tag === "select" && (name === "value" || name === "selectedIndex");
      if (view.kind === "element" && selectProperty !== (phase === "afterOptions")) continue;
      if (isControlMode(tag, name) || (tag === "textarea" && name === "defaultValue")) continue;
      if (control && (selectProperty || ["value", "checked", "selected", "defaultChecked"].includes(name))) continue;
      const valueSetter = tag === "input" && name === "valueAsNumber";
      if (tag === "input" && draft && !control && !deferValue && (name === "value" || valueSetter) && hasSeparateValue(node.type)) draft.dirty = false;
      if (!own(properties, name)) {
        if (selectProperty || (deferValue && name === "value")) continue;
        if (valueSetter) {
          if (!own(properties, "value")) {
            const next = inputDefaultValue(view) ?? "";
            if (node.value !== next) node.value = next;
          }
          continue;
        }
        const live = tag === "input" && (name === "value" || name === "checked");
        const fallbackValue = tag && name !== "indeterminate" && !own(node, name) ? controlAttribute(view, attribute) : undefined;
        const fallback = fallbackValue !== undefined;
        if (live && entry.controlDefaults) delete entry.controlDefaults[name];
        if (tag === "textarea" && name === "value") node.value = String(node.defaultValue);
        else if (tag === "option" && name === "selected") node.selected = optionDefaultSelected(view);
        else if (tag && reflected.get(tag)?.includes(name)) {
          const overridden = live && own(properties, name === "value" ? "defaultValue" : "defaultChecked");
          if (!overridden) {
            if (!fallback) node.removeAttribute(attribute);
            else if (tag === "input" && attribute === "checked") setDefaultChecked(node as unknown as HTMLInputElement, fallbackValue, properties.checked !== false);
            else if (node.getAttribute(attribute) !== fallbackValue) node.setAttribute(attribute, fallbackValue);
          }
          if (live && name === "checked" && node.checked !== node.defaultChecked) node.checked = Boolean(node.defaultChecked);
          if (live && name === "value" && hasSeparateValue(node.type) && node.value !== node.defaultValue) node.value = String(node.defaultValue);
        } else if (!fallback && own(entry.defaults, name)) {
          if (tag === "input" && (name === "selectionStart" || name === "selectionEnd" || name === "selectionDirection") &&
              !textSelectionTypes.has(node.type)) continue;
          const initial = entry.defaults[name];
          if (!Object.is(node[name], initial)) node[name] = initial;
        }
        continue;
      }
      const value = properties[name];
      if (!valueSetter && !own(entry.defaults, name)) entry.defaults[name] = node[name];
      if (name === "value" && deferValue) {
        const revision = BigInt(view.draft?.revision ?? -1);
        if (value !== old.value && revision > draft.externalRevision) {
          draft.externalRevision = revision;
          draft.pending = { value, revision, editRevision: draft.revision };
          notifyDraft();
        }
        continue;
      }
      if (name === "value" && composing && node.value !== value) {
        draft.composing = false;
        draft.pending = null;
        node.blur();
      }
      if (tag === "input" && name === "defaultChecked") {
        setDefaultChecked(node as unknown as HTMLInputElement, Boolean(value), properties.checked !== false);
      } else if (tag === "input" && (name === "defaultValue" || (name === "value" && reflectedValueTypes.has(node.type)))) {
        if (name === "defaultValue" || node.getAttribute("value") !== String(value)) node[name] = String(value);
      } else if (tag === "option" && name === "selected") {
        if (hydrating) node.defaultSelected = optionDefaultSelected(view);
        node.selected = Boolean(value);
      } else if (tag === "option" && name === "value") node.value = String(value);
      else if (selectProperty || node[name] !== value) node[name] = value;
    }
  }

  function setAttributes(entry: Entry, view: ViewData, changed?: Set<string>) {
    const {node} = entry;
    const tag = htmlTag(node);
    if (tag === "input") {
      const type = node.type, beforeValue = node.value;
      const control = view.control ? currentControl(entry, view) : undefined;
      const checked = view.control ? control?.snapshot.checked : view.properties.checked;
      const replacement = !!control && isControlReplacement(entry, control);
      const pristine = !view.control && checked === undefined && !entry.draft?.dirty;
      const defaultChecked = (source: ViewData) => Boolean(source.properties.defaultChecked ?? (controlAttribute(source, "checked") !== undefined));
      const followDefault = (!view.control && !own(view.properties, "checked") && own(entry.view.properties, "checked")) ||
        (pristine && defaultChecked(entry.view) !== defaultChecked(view));
      const target = followDefault ? defaultChecked(view) : checked;
      const modeValue = (name: string) => own(view.properties, name) ? String(view.properties[name]) : controlAttribute(view, name);
      const nextType = asciiLower(modeValue("type") ?? "text");
      const applyRangeLimits = () => {
        const updates: [string, string][] = [];
        for (const name of rangeLimits) {
          const value = modeValue(name);
          if (node.getAttribute(name) === (value ?? null)) continue;
          if (value === undefined) node.removeAttribute(name);
          else updates.push([name, value]);
          changed?.add(name);
        }
        for (const [name, value] of updates) node.setAttribute(name, value);
      };
      const modeChanges: [string, string | undefined][] = [];
      for (const name of inputModeNames) {
        const value = modeValue(name);
        if (node.getAttribute(name) !== (value ?? null)) modeChanges.push([name, value]);
      }
      if (nextType === "range") applyRangeLimits();
      if (modeChanges.length) {
        const clear = target === false && (!view.control || replacement || appliedControls.get(entry)?.snapshot.checked !== false);
        const restore = node.type === "radio" && node.checked && !clear;
        if (node.checked && (clear || restore)) node.checked = false;
        for (const [name, value] of modeChanges) {
          if (value === undefined) node.removeAttribute(name);
          else node.setAttribute(name, value);
          changed?.add(name);
        }
        if (restore) node.checked = true;
      }
      if (nextType !== "range") applyRangeLimits();
      if (entry.draft && type !== node.type && !reflectedValueTypes.has(type) && reflectedValueTypes.has(node.type) &&
          beforeValue === "" && node.value !== "") node.value = "";
      if (followDefault && node.checked !== target) node.checked = Boolean(target);
    }
    const attributes = (source: ViewData) => new Map(source.attributes.map(attribute => [
      attribute.namespace ? JSON.stringify([attribute.namespace, attribute.name]) : tag ? asciiLower(attribute.name) : attribute.name, attribute,
    ]));
    const before = attributes(entry.view), after = attributes(view);
    for (const key of [...[...before.keys()].filter(key => !after.has(key)), ...after.keys()]) {
      const next = after.get(key);
      if (changed && before.get(key)?.value === next?.value && !changed.has(key)) continue;
      const {name, namespace} = next ?? before.get(key)!;
      if (!namespace) changed?.add(key);
      if (isControlMode(tag, key) || (tag === "option" && key === "selected" && own(view.properties, "defaultSelected"))) continue;
      if (tag === "input" && key === "checked" && next) {
        if (!view.control && !own(view.properties, "defaultChecked")) {
          setDefaultChecked(node as unknown as HTMLInputElement, next.value, view.properties.checked !== false);
        }
        continue;
      }
      if (namespace) {
        const local = name.split(":").at(-1)!;
        if (!next) node.removeAttributeNS(namespace, local);
        else if (node.getAttributeNS(namespace, local) !== next.value) node.setAttributeNS(namespace, name, next.value);
      } else if (!next) node.removeAttribute(name);
      else if (node.getAttribute(name) !== next.value) node.setAttribute(name, next.value);
    }
  }

  function cleanup(entry: Entry, fn: () => unknown): () => unknown {
    let active = true;
    const once = () => {
      if (!active) return;
      active = false;
      entry.cleanups = entry.cleanups.filter(cleanup => cleanup !== release);
      fn();
    };
    let release: () => unknown = once;
    release = context?.acquire ? context.acquire((entry.view.owner ?? context.root)!, once) : once;
    if (active) entry.cleanups.push(release);
    return release;
  }

  function inert(view: ViewData): boolean {
    return view.kind === "text" || (view.kind === "element" && !view.tag.includes("-") &&
      (view.namespace !== htmlNamespace || !["input", "textarea", "select", "option", "form", "button"].includes(asciiLower(view.tag))) &&
      !["iframe", "object", "embed", "audio", "video", "style", "link"].includes(asciiLower(view.tag)) &&
      !view.control && !view.form && !view.draft && !view.events.length && !Object.keys(view.properties).length && view.children.every(inert));
  }

  function templateShape(view: ViewData): unknown[] {
    return view.kind === "text" ? ["text", view.value] :
      [view.namespace, view.tag, view.attributes.map(item => [item.namespace, item.name, item.value]), view.children.map(templateShape)];
  }

  function staticNode(view: ViewData): Node {
    if (view.kind === "text") return document.createTextNode(view.value);
    const node = document.createElementNS(view.namespace, view.tag);
    for (const attribute of view.attributes) {
      if (attribute.namespace) node.setAttributeNS(attribute.namespace, attribute.name, attribute.value);
      else node.setAttribute(attribute.name, attribute.value);
    }
    for (const child of view.children) node.appendChild(staticNode(child));
    return node;
  }

  function staticEntry(view: ViewData, node: Node): Entry {
    const entry = { view, kind: view.kind, node, disposed: false, defaults: Object.create(null), cleanups: [] } as unknown as Entry;
    if (view.kind === "element") entry.children = view.children.map((child, index) => staticEntry(child, node.childNodes[index]));
    return entry;
  }

  function mountTemplate(view: ViewData, parent: Element | DocumentFragment, before: Node | null): Entry | null {
    if (!view.template || !inert(view)) return null;
    const key = JSON.stringify([view.template.identity, (parent as Element).namespaceURI, (parent as Element).localName]);
    const shape = JSON.stringify(templateShape(view));
    let cached = templates.get(key);
    if (!cached || cached.shape !== shape) {
      cached = { shape, node: staticNode(view) };
      if (templates.size >= 64) templates.delete(templates.keys().next().value!);
      templates.set(key, cached);
      work.templateBuilds++;
    }
    const node = cached.node.cloneNode(true);
    parent.insertBefore(node, before);
    work.templateClones++;
    return staticEntry(view, node);
  }

  function mount(view: ViewData, parent: Element | DocumentFragment, before: Node | null): Entry {
    work.mounts++;
    const cached = mountTemplate(view, parent, before);
    if (cached) return cached;
    const entry = { view, kind: view.kind, disposed: false, defaults: Object.create(null), cleanups: [] } as unknown as Entry;
    if (view.kind === "text") {
      entry.node = document.createTextNode(view.value) as unknown as RenderNode;
      parent.insertBefore(entry.node, before);
      return entry;
    }
    try {
      if (view.kind === "element" || view.kind === "foreign" || view.kind === "raw") {
        entry.node = document.createElementNS(view.namespace, view.tag) as RenderNode;
        entry.controlDefaults = initialControlDefaults(view);
        entry.view = { ...view, attributes: [], properties: {} };
        setAttributes(entry, view);
        setProperties(entry, view);
        parent.insertBefore(entry.node, before);
        entry.view = view;
        if (view.kind === "element") {
          entry.children = [];
          for (const child of controlChildren(view, entry.controlDefaults)) entry.children.push(mount(child, entry.node, null));
          if (htmlTag(entry.node) === "select") setProperties(entry, view, "afterOptions");
          setupDraft(entry);
          syncControlDefaults(entry, view);
          setControl(entry, view);
          syncDraft(entry);
          syncRadioPeerDrafts(entry);
          setupForm(entry);
          syncEvents(entry, view);
        } else if (view.kind === "raw") {
          if (hydrating || resourcesDeferred) entry.rawPending = true;
          else setRaw(entry, view);
        } else if (hydrating || resourcesDeferred) entry.hydrationPending = "mount";
        else setupForeign(entry, false);
      } else {
        entry.start = document.createComment(`web:${view.kind}`);
        entry.end = document.createComment(`/web:${view.kind}`);
        parent.insertBefore(entry.start, before);
        parent.insertBefore(entry.end, before);
        if (view.kind === "fragment" || view.kind === "keyed") {
          entry.children = [];
          for (const child of view.children) entry.children.push(view.kind === "fragment" ? mount(child, parent, entry.end)
            : {key: child.key, entry: mount(child.view, parent, entry.end)} as Entry);
        } else entry.child = mount(view.view, parent, entry.end);
      }
      return entry;
    } catch (error) { disposeEntry(entry); throw error; }
  }

  function disposeEntry(entry: Entry, remove = true): void {
    if (entry.disposed) return;
    entry.disposed = true;
    outputResets.delete(entry);
    cleanupDepth++;
    for (const child of [...(entry.children ?? [])].reverse()) disposeEntry(child.entry ?? child, false);
    if (entry.child) disposeEntry(entry.child, false);
    if (entry.draft) drafts.delete(entry.draft.id);
    pendingOrders.delete(entry);
    foreignEntries.delete(entry);
    rawEntries.delete(entry);
    for (const listener of entry.listeners ?? []) entry.node.removeEventListener(listener.binding.type, listener.callback, !!policy(listener.binding).capture);
    for (const [type, listener] of entry.draftListeners ?? []) entry.node.removeEventListener(type, listener, true);
    removeReset(entry);
    for (const fn of [...entry.cleanups].reverse()) {
      try { fn(); } catch (error) { cleanupErrors.push(error); }
    }
    if (remove) {
      try { for (const node of nodes(entry)) node.remove(); }
      catch (error) { cleanupErrors.push(error); }
    }
    cleanupDepth--;
    if (cleanupDepth === 0 && cleanupErrors.length) report(new AggregateError(cleanupErrors.splice(0), "DOM resource cleanup failed"));
  }

  function canPreserve(parent: Element | DocumentFragment, entries: Entry[]): boolean {
    return options.movement !== "fallback" && canMoveBefore(parent, entries.flatMap(nodes));
  }

  function savedPosition(entries: Entry[]) {
    const active = activeElement();
    const moved = entries.some((entry) => nodes(entry).some((node) => node === active || node.contains?.(active)));
    const scroll = new Map<Element, [number, number]>();
    for (const entry of entries) for (const node of nodes(entry)) {
      if (node.nodeType === 1) {
        scroll.set(node as Element, [(node as Element).scrollLeft, (node as Element).scrollTop]);
        for (const descendant of (node as Element).querySelectorAll("*")) scroll.set(descendant, [descendant.scrollLeft, descendant.scrollTop]);
      }
    }
    for (let node: Element | null = active; node?.nodeType === 1; node = node.parentElement ?? (node.getRootNode() as ShadowRoot).host) scroll.set(node, [node.scrollLeft, node.scrollTop]);
    return { active: moved ? active : null, selection: moved ? selection(active) : null,
      domSelection: moved && active && editableMode(active) ? domSelection(active) : null,
      scroll, window: [document.defaultView?.scrollX ?? 0, document.defaultView?.scrollY ?? 0] as [number, number] };
  }

  function activeElement(): RenderNode | null {
    let active = (host.getRootNode() as Document | ShadowRoot).activeElement ?? document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active as RenderNode | null;
  }

  function restorePosition(saved: ReturnType<typeof savedPosition>) {
    if (saved.active?.isConnected && activeElement() !== saved.active) {
      try { saved.active.focus({ preventScroll: true }); } catch { saved.active.focus(); }
    }
    if (saved.selection && saved.active?.isConnected) {
      const currentSelection = selection(saved.active);
      if (currentSelection && (currentSelection.start !== saved.selection.start || currentSelection.stop !== saved.selection.stop || currentSelection.direction !== saved.selection.direction)) {
        saved.active.setSelectionRange(saved.selection.start, saved.selection.stop, saved.selection.direction);
      }
    }
    if (saved.active?.isConnected) restoreDomSelection(saved.active, saved.domSelection);
    for (const [node, [left, top]] of saved.scroll) {
      if (node.scrollLeft !== left) node.scrollLeft = left;
      if (node.scrollTop !== top) node.scrollTop = top;
    }
    const window = document.defaultView;
    if (window && (window.scrollX !== saved.window[0] || window.scrollY !== saved.window[1])) window.scrollTo(...saved.window);
  }

  function move(entry: Entry, parent: Element | DocumentFragment, before: Node | null, preserving: boolean): void {
    if (last(entry).nextSibling === before) return;
    for (const node of nodes(entry)) {
      if (preserving) (parent as ParentNode).moveBefore(node, before);
      else parent.insertBefore(node, before);
    }
  }

  function arrange(entries: Entry[], parent: Element | DocumentFragment, before: Node | null): void {
    const preserving = canPreserve(parent, entries);
    const saved = savedPosition(entries);
    for (let index = entries.length - 1; index >= 0; index--) {
      move(entries[index], parent, before, preserving);
      before = first(entries[index]);
    }
    restorePosition(saved);
  }

  function matchChildren(previous: Entry[], views: readonly ViewData[]) {
    const keyed = new Map(previous.map(entry => [componentKey(entry.view), entry] as const));
    return views.map((view, i) => {
      const key = componentKey(view);
      if (key !== null) return keyed.get(key);
      return previous[i] && componentKey(previous[i].view) === null ? previous[i] : undefined;
    });
  }

  function patchChildren(previous: Entry[], views: readonly ViewData[], parent: Element | DocumentFragment, before: Node | null,
    updates?: readonly SparsePatch[]): Entry[] {
    const matched = matchChildren(previous, views);
    const retained = new Set(matched);
    for (const old of previous) if (!retained.has(old)) disposeEntry(old);
    const next: Entry[] = [];
    try {
      for (const [index, view] of views.entries()) next.push(updates ? applySparse(matched[index], updates[index], parent, before)
        : patch(matched[index], view, parent, before));
      if (!updates || previous.length !== next.length || next.some((item, i) => item !== previous[i])) arrange(next, parent, before);
      return next;
    } catch (error) {
      for (const child of next.reverse()) if (!retained.has(child)) disposeEntry(child);
      throw error;
    }
  }

  function hasComposition(entry: Entry): boolean {
    return !!(entry.draft?.composing && entry.view.control?.composition !== "replace") ||
      !!entry.children?.some(child => hasComposition(child.entry ?? child)) || !!entry.child && hasComposition(entry.child);
  }

  function patchKeyed(entry: Entry, view: ViewData, parent: Element | DocumentFragment, updates?: readonly SparsePatch[]): void {
    const old = new Map(entry.children.map((child) => [child.key, child.entry]));
    const keys = new Set(view.children.map((child) => child.key));
    for (const [key, child] of old) if (!keys.has(key)) disposeEntry(child);
    const desired: Entry[] = [];
    try {
      for (const [index, child] of view.children.entries()) desired.push({ key: child.key, entry: updates
        ? applySparse(old.get(child.key), updates[index].patch, parent, entry.end)
        : patch(old.get(child.key), child.view, parent, entry.end) } as Entry);
    } catch (error) {
      for (const child of desired.reverse()) if (old.get(child.key) !== child.entry) disposeEntry(child.entry);
      throw error;
    }
    const sameKeys = old.size === desired.length && desired.every(child => old.has(child.key));
    const reordered = !sameKeys || desired.some((child, index) => entry.children[index].key !== child.key ||
      (updates && entry.children[index].entry !== child.entry));
    if (reordered && sameKeys && options.composition !== "replace" && !canPreserve(parent, desired.map((child) => child.entry)) && desired.some((child) => hasComposition(child.entry))) {
      const byKey = new Map(desired.map((child) => [child.key, child]));
      entry.children = entry.children.map((child) => byKey.get(child.key)!);
      entry.pendingOrder = desired.map((child) => child.key);
      pendingOrders.add(entry);
      notifyDraft();
      return;
    }
    entry.children = desired;
    entry.pendingOrder = null;
    pendingOrders.delete(entry);
    if (!updates || reordered) arrange(desired.map(child => child.entry), parent, entry.end);
  }

  function patch(entry: Entry | null | undefined, view: ViewData, parent: Element | DocumentFragment, before: Node | null,
    update?: SparsePatch): Entry {
    if (!entry) return mount(view, parent, before);
    if (!same(entry.view, view)) {
      const following = last(entry).nextSibling;
      disposeEntry(entry);
      return mount(view, parent, following);
    }
    if (view.kind === "text") {
      if (entry.node.data !== view.value) entry.node.data = view.value;
    } else if (view.kind === "element") {
      const {node} = entry;
      const tag = htmlTag(node);
      const fields = update?.fields;
      const changed = fields && !own(fields, "properties") ? new Set<string>() : undefined;
      const previous = tag === "select" ? captureOptions(entry, view) : undefined;
      const snapshot = view.control && (tag === "input" || tag === "textarea") ? snapshotControl(node) : undefined;
      if (fields) work.fields += Object.keys(fields).length;
      if (!fields || !changed || own(fields, "attributes")) setAttributes(entry, view, changed);
      if (tag !== "textarea") setProperties(entry, view, "beforeOptions", changed);
      if (!fields || own(fields, "events")) syncEvents(entry, view);
      if (tag === "textarea" && !view.control && !own(view.properties, "value")) entry.controlDefaults = {};
      const children = controlChildren(view, entry.controlDefaults ?? {});
      entry.children = patchChildren(entry.children, children, node, null, tag === "textarea" ? undefined : update?.children);
      if (tag === "textarea") setProperties(entry, view, "beforeOptions", changed);
      if (tag === "select" && !previous) setProperties(entry, view, "afterOptions");
      syncControlDefaults(entry, view, previous, snapshot);
      setControl(entry, view);
      syncDraft(entry);
      syncRadioPeerDrafts(entry);
    } else if (view.kind === "foreign") {
      setAttributes(entry, view);
      setProperties(entry, view);
      if (!entry.hydrationPending && !entry.foreignFailed) {
        entry.foreignView = view;
        entry.foreignVersion = (entry.foreignVersion ?? 0) + 1;
        for (const release of [...(entry.foreignCaptures ?? [])]) release();
        try { view.implementation.update?.(entry.handle, view.props, entry.node, entry.api); }
        catch (error) { failForeign(entry, error); }
      }
    } else if (view.kind === "raw") {
      setAttributes(entry, view);
      if (!hydrating && !resourcesDeferred) setRaw(entry, view);
    } else if (view.kind === "keyed") patchKeyed(entry, view, parent, update?.children);
    else if (view.kind === "fragment") entry.children = patchChildren(entry.children, view.children, parent, entry.end, update?.children);
    else if (view.kind === "conditional" && entry.view.condition !== view.condition) {
      disposeEntry(entry.child);
      entry.child = mount(view.view, parent, entry.end);
    } else entry.child = update ? applySparse(entry.child, update.child, parent, entry.end) : patch(entry.child, view.view, parent, entry.end);
    entry.view = view;
    return entry;
  }

  function templateContexts(view: ViewData, parent: { namespace?: string | null; tag?: string }): void {
    const checked = checkedTemplateParents.get(view);
    if (checked?.namespace === parent.namespace && checked?.tag === parent.tag) return;
    if (view.template?.parent && (view.template.parent.namespace !== parent.namespace || view.template.parent.tag !== parent.tag))
      throw new DomError("template-context", "A static template has a different insertion parent", view.path, view.source);
    const childParent = view.kind === "element" ? { namespace: view.namespace, tag: view.tag } : parent;
    for (const child of view.children ?? []) templateContexts(child.view ?? child, childParent);
    if (view.view) templateContexts(view.view, childParent);
    checkedTemplateParents.set(view, parent);
  }

  function prepareSparse(update: PatchInput, before: ViewData | undefined, path: ViewPath = [], source: ViewSource | null = null,
    binding?: PatchInput): SparsePatch {
    source = before?.source ?? source;
    const invalid: (message: string) => never = message => { throw new DomError("invalid-patch", message, path, source); };
    if (!update || typeof update !== "object" || typeof update.kind !== "string") invalid("A patch needs a kind");
    if (update.kind === "keep") {
      if (!before) invalid("A retained subtree must exist");
      return freeze({ kind: "keep", view: before }) as SparsePatch;
    }
    if (update.kind === "replace") return freeze({ kind: "replace", view: normalize(update.view, adapters, path, source, new Set(), document.baseURI, resourcesDeferred, options.resolveResourceUrl) }) as SparsePatch;
    before ??= normalize({ kind: "fragment", children: [] }, adapters, path, source);
    if (update.kind === "control" || update.kind === "form") {
      const child = prepareSparse(update.patch, before, path, source, update);
      if (child.view.kind !== "element") invalid("A semantic binding patch needs an element");
      const view = child.kind === "element" ? child.view : freeze({
        ...normalize({...child.view, [update.kind]: update.binding, children: [], template: undefined},
          adapters, path, source, new Set(), document.baseURI, resourcesDeferred, options.resolveResourceUrl), children: child.view.children,
      });
      if (before[update.kind]?.identity !== view[update.kind]?.identity ||
          (update.kind === "control" && before.control?.surface?.kind !== view.control?.surface?.kind)) {
        invalid("A semantic binding identity or surface change needs a replacement");
      }
      if (child.kind === "replace") return freeze({ kind: "replace", view }) as SparsePatch;
      return freeze({ kind: update.kind, child, view }) as SparsePatch;
    }
    if (update.kind !== before.kind) invalid("A sparse patch must match the current node kind");
    let view;
    let children;
    let child;
    let fields;
    const base = { ...before, template: undefined };
    if (update.kind === "text") {
      if (typeof update.value !== "string") invalid("A text patch needs text");
      view = freeze({ ...base, value: update.value });
    } else if (update.kind === "element" || update.kind === "fragment") {
      if (!Array.isArray(update.children)) invalid("A child patch list must be an array");
      children = freeze(update.children.map((item, index) => prepareSparse(item, before.children[index], [...path, index], source)));
      if (update.kind === "element") {
        fields = freeze(Object.fromEntries((["attributes", "properties", "events"] as const).filter(name => own(update, name)).map(name => [name, update[name]])));
        const checked = binding || Object.keys(fields).length ? normalize({
          ...base, ...fields, ...(binding && { [binding.kind]: binding.binding }), children: [],
        }, adapters, path, source, new Set(), document.baseURI, resourcesDeferred, options.resolveResourceUrl) : base;
        view = freeze({ ...checked, children: freeze(children.map(item => item.view)) });
      } else view = freeze({ ...base, children: freeze(children.map(item => item.view)) });
    } else if (update.kind === "keyed") {
      if (!Array.isArray(update.children)) invalid("A keyed patch list must be an array");
      const old = new Map(before.children.map(item => [item.key, item.view]));
      const keys = new Set();
      children = freeze(update.children.map((item, index) => {
        if (typeof item?.key !== "string" || keys.has(item.key)) invalid("A keyed patch needs distinct string keys");
        keys.add(item.key);
        return freeze({ key: item.key, patch: prepareSparse(item.patch, old.get(item.key), [...path, index], source) });
      }));
      view = freeze({ ...base, children: freeze(children.map(item => freeze({ key: item.key, view: item.patch.view }))) });
    } else if (["component", "conditional", "located"].includes(update.kind)) {
      child = prepareSparse(update.patch, before.view, [...path, update.kind], update.kind === "located" ? before.source : source);
      view = freeze({ ...base, view: child.view });
    } else invalid("This node requires a replacement patch");
    return freeze({ kind: update.kind, view, children, child, fields }) as SparsePatch;
  }

  function applySparse(entry: Entry | null | undefined, update: SparsePatch, parent: Element | DocumentFragment, before: Node | null): Entry {
    if (!entry) return mount(update.view, parent, before);
    if (update.kind === "keep") { work.kept++; return entry; }
    work.patches++;
    const {view} = update;
    if (update.kind === "replace") return patch(entry, view, parent, before);
    if (update.kind !== "control" && update.kind !== "form") return patch(entry, view, parent, before, update);
    if (update.child.kind !== "keep") return applySparse(entry, update.child, parent, before);
    work.kept++;
    setControl(entry, view);
    syncDraft(entry);
    syncRadioPeerDrafts(entry);
    entry.view = view;
    return entry;
  }

  function expectedNodes(entry: Entry): (RenderNode | Comment)[] {
    if (entry.node) return [entry.node];
    const children = entry.child ? [entry.child] : (entry.children ?? []).map((child) => child.entry ?? child);
    return [entry.start, ...children.flatMap(expectedNodes), entry.end];
  }

  function checkChildren(parent: Node, entries: Entry[], view: ViewData): void {
    const expected = entries.flatMap(expectedNodes);
    const actual = [...parent.childNodes];
    if (actual.length !== expected.length || actual.some((node, index) => node !== expected[index])) throw new DomError("detached-boundary", "Owned children were changed outside their renderer", view.path, view.source);
    const inspect = (entry: Entry) => {
      if (entry.kind === "element") { if (!editable(entry.view.control)) checkChildren(entry.node, entry.children, entry.view); }
      else {
        for (const child of entry.children ?? []) inspect(child.entry ?? child);
        if (entry.child) inspect(entry.child);
      }
    };
    for (const entry of entries) inspect(entry);
  }

  function checkAttached(entry: Entry, parent: Node): void {
    syncOutputResets();
    if (observer?.takeRecords().length) checkedStructure = null;
    if (observer && checkedStructure === entry) return;
    checkChildren(parent, [entry], entry.view);
    checkedStructure = entry;
  }

  function prepare(input: unknown) {
    const view = input as { kind?: string; patch: PatchInput };
    ensureLive();
    if (view?.kind === "patch" && !current) throw new DomError("missing-patch-base", "A sparse patch needs a mounted view");
    const sparse = view?.kind === "patch" ? prepareSparse(view.patch, current!.view, [], current!.view.source) : null;
    const normalized = sparse?.view ?? normalize(view, adapters, [], null, new Set(), document.baseURI, resourcesDeferred, options.resolveResourceUrl);
    validateComponents(normalized);
    templateContexts(normalized, { namespace: (host as Element).namespaceURI, tag: (host as Element).localName });
    if (current) checkAttached(current, host);
    prepareRawViews(normalized);
    const value = freeze({ view: normalized, patch: sparse, version });
    prepared.add(value);
    return value;
  }

  function prepareRawViews(view: ViewData): void {
    if (resourcesDeferred) return;
    const mounted = new WeakMap<ViewData, Entry>();
    const match = (previous: Entry | null | undefined, next: ViewData) => {
      if (!previous || !same(previous.view, next) || !rawSummaries.get(next)?.length ||
          (next.kind === "conditional" && previous.view.condition !== next.condition)) return;
      if (next.control?.surface?.kind === "rich") mounted.set(next, previous);
      if (next.kind === "keyed") {
        const old = new Map(previous.children.map(child => [child.key, child.entry]));
        for (const child of next.children) match(old.get(child.key), child.view);
      } else if (next.children) {
        const children = matchChildren(previous.children, next.children);
        next.children.forEach((child, index) => match(children[index], child));
      } else if (next.view) match(previous.child, next.view);
    };
    match(current, view);
    for (const raw of rawSummaries.get(view) ?? noRawViews) {
      if (rawValues.has(raw)) continue;
      if (editable(raw.control)) {
        const entry = mounted.get(raw);
        const applied = entry && appliedControls.get(entry);
        const control = raw.control!;
        if (entry?.controlMounted && (control.serial < (entry.controlSerial ?? 0n) ||
            control.snapshot.composition !== "inactive" ||
            ((control.externalRevision ?? 0n) <= (applied?.externalRevision ?? 0n) &&
              control.snapshot.value === applied?.snapshot.value) ||
            control.snapshot.value === editableValue(entry.node))) continue;
      }
      try { rawValues.set(raw, prepareRawHtml(raw.raw, options.rawHtml, document.defaultView)); }
      catch (error) { const failure = error as { code?: string; message: string }; throw new DomError(failure.code ?? "raw-html-preparation", failure.message, raw.path, raw.source, error); }
    }
  }

  function setRaw(entry: Entry, view: ViewData): void {
    const value = rawValues.get(view);
    if (!value) throw new DomError("raw-html-preparation", "Raw HTML was not prepared", view.path, view.source);
    if (entry.rawAdoptionPending) {
      if (!rawHtmlMatches(entry.node, value)) throw new HydrationError("raw-html-content", view.path, view.source);
      entry.rawMounted = true;
      entry.rawText = value.text;
      entry.rawAdoptionPending = false;
    }
    rawEntries.add(entry);
    if (!entry.rawMounted || entry.rawText !== value.text) {
      entry.node.innerHTML = value.value as string;
      entry.rawText = value.text;
      entry.rawMounted = true;
    }
    entry.rawPending = false;
  }

  function preflightHydration(view: unknown, hydrationOptions: HydrationOptions = {}) {
    ensureLive();
    if (current) throw new HydrationError("already-mounted");
    const value = prepare(view);
    prepared.delete(value);
    const verified = verifyHydration(host, value.view, { ...hydrationOptions, deferResources: resourcesDeferred }, raw => rawValues.get(raw));
    const token = freeze({ view: value.view, controls: freeze(verified.controls.map(value => freeze(value.snapshot.kind !== "files" ? value : {
        ...value, snapshot: { ...value.snapshot, files: snapshotFiles((value.node as HTMLInputElement).files, {
          retainFile: options.retainFile ? file => options.retainFile!(file, value.view.owner ?? context?.root ?? undefined) : undefined,
        }) },
      }))), forms: freeze(verified.forms.map(value => freeze(value))),
      paths: freeze(hydrationPaths(value.view).map(value => freeze(value))), version });
    hydrationChecks.set(token, { verified, options: hydrationOptions });
    return token;
  }

  function prepareHydration(token: ReturnType<typeof preflightHydration>, view: unknown) {
    ensureLive();
    const checked = hydrationChecks.get(token);
    if (!checked || current || token.version !== version) throw new HydrationError("stale-preparation");
    checked.verified.check();
    const value = prepare(view);
    prepared.delete(value);
    const result = freeze({ view: value.view, hydration: token, version });
    prepared.add(result);
    return result;
  }

  function deliverForeign(entry: Entry, view: ViewData, message: unknown): boolean {
    if (entry.foreignFailed || !live(entry) || !host.contains(entry.node)) return false;
    if (view.handler) { view.handler(message); return true; }
    if (context?.enqueue) return context.enqueue({ target: view.owner ?? context.root, message });
    options.enqueue?.(message, view.owner);
    return true;
  }

  function foreignContext(entry: Entry): ForeignContext {
    return freeze({
      get owner() { return entry.foreignView?.owner ?? context?.root; },
      onCleanup(fn: () => unknown) {
        const view = entry.foreignView!;
        if (entry.foreignFailed || !live(entry)) throw new DomError("inactive-foreign", "The foreign boundary is inactive", view.path, view.source);
        if (typeof fn !== "function") throw new DomError("invalid-cleanup", "A cleanup must be callable", view.path, view.source);
        return cleanup(entry, fn);
      },
      emit(message: unknown) {
        return deliverForeign(entry, entry.foreignView!, message);
      },
      capture() {
        const version = entry.foreignVersion;
        const view = entry.foreignView!;
        const captured = view.handler?.capture?.();
        const binding = captured === undefined ? view : {...view, handler: captured};
        let active = true;
        const release = cleanup(entry, () => {
          active = false;
          entry.foreignCaptures?.delete(release);
          captured?.release?.();
        });
        (entry.foreignCaptures ??= new Set()).add(release);
        return Object.assign((message: unknown) => active && entry.foreignVersion === version && deliverForeign(entry, binding, message), {release});
      },
      isLive: () => !entry.foreignFailed && live(entry) && host.contains(entry.node),
    });
  }

  function setupForeign(entry: Entry, adoption: boolean): void {
    const view = entry.view;
    foreignEntries.add(entry);
    entry.foreignView = view;
    entry.foreignVersion = 0;
    entry.api = foreignContext(entry);
    try {
      if (adoption && view.foreignHydration !== "replace" && entry.node.childNodes.length && typeof view.implementation.hydrate !== "function") {
        throw new HydrationError("foreign-handoff", view.path, view.source);
      }
      if (adoption && view.foreignHydration === "replace") entry.node.replaceChildren();
      entry.handle = (adoption && view.foreignHydration !== "replace" ? view.implementation.hydrate ?? view.implementation.mount : view.implementation.mount)(entry.node, view.props, entry.api);
      cleanup(entry, () => view.implementation.dispose(entry.handle, entry.node));
      entry.hydrationPending = null;
    } catch (error) { failForeign(entry, error); }
  }

  function adoptEntry(entry: Entry, hydrationOptions: HydrationOptions): void {
    if (entry.kind === "text") {
      if (!entry.node) {
        entry.node = document.createTextNode("") as unknown as RenderNode;
        entry.parent!.insertBefore(entry.node, entry.emptyBefore!);
        delete entry.parent;
        delete entry.emptyBefore;
      }
      return;
    }
    if (entry.kind === "raw") { entry.rawPending = true; return; }
    if (entry.kind !== "element" && entry.kind !== "foreign") return;
    for (const name of Object.keys(entry.view.properties)) entry.defaults[name] = (entry.node as RenderNode & { [name: string]: unknown })[name];
    if (entry.kind === "foreign") { entry.hydrationPending = "hydrate"; return; }
    setupDraft(entry);
    const snapshot = entry.hydrationSnapshot;
    delete entry.hydrationSnapshot;
    entry.controlMounted = hydrationOptions.drafts !== "replace";
    if (entry.controlMounted && entry.view.control) appliedControls.set(entry, entry.view.control);
    if (!snapshot || !entry.draft || !entry.controlMounted) return;
    entry.draft.dirty = !!entry.adoptedSelection || !!hydrationOptions.tracker?.touched?.(entry.node);
    entry.draft.composing = canCompose(entry.node) && snapshot.composition !== "inactive";
    if (entry.view.control) {
      entry.controlSerial = entry.view.control.serial + 1n;
      entry.observedControl = {serial: entry.controlSerial, snapshot};
    }
    restoreControl(entry.node, snapshot);
    if (snapshot.kind === "options" && !entry.adoptedSelection) syncDraft(entry);
  }

  function commitHydration(value: ReturnType<typeof prepareHydration>, nextContext?: SchedulerContext | null, beginCommit = () => {}) {
    ensureLive();
    const checked = hydrationChecks.get(value.hydration);
    if (!prepared.has(value) || !checked || current || value.version !== version) throw new HydrationError("stale-preparation");
    checked.verified.check();
    prepared.delete(value);
    hydrationChecks.delete(value.hydration);
    if (nextContext !== undefined) context = nextContext;
    beginCommit();
    current = checked.verified.tree;
    hydrating = true;
    try {
      nested(current, entry => { if (entry.kind === "text") adoptEntry(entry, checked.options); });
      for (const marker of checked.verified.removals) marker.remove();
      nested(current, entry => { if (entry.kind !== "text") adoptEntry(entry, checked.options); });
      current = cleanupGroup(() => patch(current, value.view, host, null));
      hydrating = false;
      nested(current, entry => {
        if (entry.kind !== "element") return;
        activateDraft(entry);
        setupForm(entry);
        syncEvents(entry, entry.view);
      });
      nested(current, syncReset);
      nested(current, entry => { if (!resourcesDeferred && entry.rawPending) setRaw(entry, entry.view); });
      nested(current, entry => { if (!resourcesDeferred && entry.hydrationPending) setupForeign(entry, entry.hydrationPending === "hydrate"); });
      version++;
      reportBoundaryErrors();
      return inspectDrafts();
    } catch (error) { hydrating = false; fail(error); throw error; }
  }

  function activateResources(view: unknown, nextOptions: RendererOptions = {}) {
    ensureLive();
    if (!resourcesDeferred || !current) throw new HydrationError("resource-activation");
    Object.assign(options, nextOptions);
    adapters = options.foreignAdapters ?? Object.create(null);
    resourcesDeferred = false;
    try {
      commit(prepare(view));
      nested(current!, entry => {
        if (entry.rawPending) setRaw(entry, entry.view);
        if (entry.hydrationPending) setupForeign(entry, entry.hydrationPending === "hydrate");
      });
      reportBoundaryErrors();
    } catch (error) { fail(error); throw error; }
  }

  function flushPendingResets() {
    for (const reset of [...pendingResets.values()]) reset.finish();
  }

  function commit(value: ReturnType<typeof prepare>, nextContext?: SchedulerContext | null) {
    flushPendingResets();
    ensureLive();
    if (!prepared.has(value) || value.version !== version) throw new DomError("stale-preparation", "The prepared view does not match this renderer state");
    prepared.delete(value);
    if (nextContext !== undefined) context = nextContext;
    try {
      if (current) checkAttached(current, host);
      else host.replaceChildren();
      current = cleanupGroup(() => value.patch && !sparseStructureChanged
        ? applySparse(current, value.patch, host, null) : patch(current, value.view, host, null));
      sparseStructureChanged = false;
      nested(current, syncReset);
      version++;
      reportBoundaryErrors();
      return inspectDrafts();
    } catch (error) { fail(error); throw error; }
  }

  function inspectDrafts(): DraftsSnapshot {
    return freeze({
      inputs: freeze([...drafts.values()].map(draftSnapshot)),
      orders: freeze([...pendingOrders].map((entry) => freeze({ identity: entry.view.identity, path: entry.view.path, rendered: freeze(entry.children.map((child) => child.key)), pending: freeze([...entry.pendingOrder!]) }))),
    });
  }

  function inspectResources() {
    let entries = 0;
    let eventBindings = 0;
    let cleanupSlots = 0;
    if (current) nested(current, entry => {
      entries++;
      eventBindings += entry.listeners?.length ?? 0;
      cleanupSlots += entry.cleanups?.length ?? 0;
    });
    return freeze({ entries, eventBindings, cleanupSlots, drafts: drafts.size, forms: formEntries.size,
      foreignRegions: foreignEntries.size, rawRegions: rawEntries.size, resetForms: resetGroups.size,
      resetTimers: [...resetGroups.values()].reduce((count, group) => count + group.timers.size, 0),
      pendingOrders: pendingOrders.size, immediateCleanups, templates: templates.size });
  }

  function draftSnapshot(draft: Draft): DraftSnapshot {
    return freeze({
      id: draft.id, path: draft.entry.view.path, composing: draft.composing, revision: draft.revision,
      value: draft.value, checked: draft.checked, selectedValues: freeze([...draft.selectedValues]), selection: draft.selection,
      capabilities: controlCapabilities(draft.entry.node), pending: draft.pending ? freeze({ ...draft.pending }) : null,
    });
  }

  function schedulePendingOrders() {
    if (pendingOrders.size) queueMicrotask(() => {
      if (disposed || failed) return;
      try { reconcileDrafts(); } catch (error) { fail(error); }
    });
  }

  function reconcileDrafts() {
    ensureLive();
    let changed = false;
    for (const entry of [...pendingOrders]) {
      if (entry.children.some((child) => hasComposition(child.entry))) continue;
      const children = new Map(entry.children.map((child) => [child.key, child]));
      entry.children = entry.pendingOrder!.map((key) => children.get(key)!);
      arrange(entry.children.map((child) => child.entry), entry.start.parentNode as Element | DocumentFragment, entry.end);
      entry.pendingOrder = null;
      pendingOrders.delete(entry);
      changed = true;
    }
    if (changed) { version++; notifyDraft(); }
    return inspectDrafts();
  }

  const observer = typeof document.defaultView?.MutationObserver === "function" ? new document.defaultView.MutationObserver(() => {
    checkedStructure = null;
    if (disposed || failed) return;
    syncOutputResets();
    for (const entry of foreignEntries) if (!host.contains(entry.node)) {
      fail(new DomError("detached-foreign", "A foreign boundary was removed outside its renderer", entry.view.path, entry.view.source));
      return;
    }
    for (const entry of rawEntries) if (!host.contains(entry.node)) {
      fail(new DomError("detached-raw", "A raw HTML boundary was removed outside its renderer", entry.view.path, entry.view.source));
      return;
    }
  }) : null;
  observer?.observe(host, { subtree: true, childList: true });
  const api = freeze({
    prepare, commit, flushPendingResets, preflightHydration, prepareHydration, commitHydration, activateResources, inspectDrafts, reconcileDrafts, inspectResources,
    inspectWork: () => freeze({ ...work }),
    dispose(disposal: { preserveDom?: boolean } = {}) {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      cleanupGroup(() => {
        disposeTree(!disposal.preserveDom);
        for (const release of [...immediateResources]) release();
      });
      current = null;
      checkedStructure = null;
      templates.clear();
      rawValues = new WeakMap();
      if (owners.get(host) === api) owners.delete(host);
    },
  });
  owners.set(host, api);
  return api;
}

export type Renderer = ReturnType<typeof createRenderer>;
export type PreparedRender = ReturnType<Renderer["prepare"]>;
export type HydrationToken = ReturnType<Renderer["preflightHydration"]>;
export type PreparedHydration = ReturnType<Renderer["prepareHydration"]>;
