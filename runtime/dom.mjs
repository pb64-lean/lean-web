import { initiateImmediate, immediateError } from "./immediate.mjs";
import { verifyHydration, hydrationPaths, HydrationError } from "./hydration-dom.mjs";
import { rawHostSupported, rawSource, prepareRawHtml } from "./raw-html.mjs";

const namespaces = Object.freeze({
  html: "http://www.w3.org/1999/xhtml",
  svg: "http://www.w3.org/2000/svg",
  mathml: "http://www.w3.org/1998/Math/MathML",
});
const owners = new WeakMap();
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const freeze = Object.freeze;
const ns = (value = "html") => namespaces[value] ?? value;
const textSelectionTypes = new Set(["text", "search", "url", "tel", "password"]);
const urlNames = new Set(["href", "src", "action", "formaction", "poster", "cite", "background", "longdesc", "manifest", "profile", "data", "codebase", "classid"]);
const urlProtocols = new Set(["http:", "https:", "mailto:", "tel:"]);

function srcsetUrls(value) {
  const urls = [];
  let state = "separators";
  let token = "";
  for (const character of value) {
    const space = /[\t\n\f\r ]/.test(character);
    if (state === "separators") {
      if (!space && character !== ",") { token = character; state = "url"; }
    } else if (state === "url") {
      if (space) {
        urls.push(token.replace(/,+$/, ""));
        state = token.endsWith(",") ? "separators" : "descriptors";
        token = "";
      } else token += character;
    } else if (state === "descriptors") {
      if (character === ",") state = "separators";
      else if (character === "(") state = "parentheses";
    } else if (character === ")") state = "descriptors";
  }
  if (state === "url") urls.push(token.replace(/,+$/, ""));
  return urls;
}

export function controlCapabilities(node) {
  if (node?.localName === "textarea" && node.namespaceURI === namespaces.html) return freeze({ selection: "utf16", draft: "text" });
  if (node?.localName === "select" && node.namespaceURI === namespaces.html) return freeze({ selection: "none", draft: "options" });
  if (node?.localName !== "input" || node.namespaceURI !== namespaces.html) return freeze({ selection: "none", draft: "none" });
  const type = node.type;
  return freeze({
    selection: textSelectionTypes.has(type) ? "utf16" : "none",
    draft: ["text", "search", "tel", "password"].includes(type) ? "text"
      : ["checkbox", "radio"].includes(type) ? "checked"
      : type === "file" ? "files" : "native",
  });
}

export function canMoveBefore(parent, moved, before = null) {
  if (typeof parent?.moveBefore !== "function" || ![1, 9, 11].includes(parent.nodeType) || (before !== null && before.parentNode !== parent)) return false;
  const root = parent.getRootNode({ composed: true });
  return moved.every(node => {
    if (![1, 3, 4, 7, 8].includes(node.nodeType) || !node.parentNode || node.getRootNode({ composed: true }) !== root || (node.nodeType === 3 && parent.nodeType === 9)) return false;
    for (let ancestor = parent; ancestor; ancestor = ancestor.parentNode ?? ancestor.host) if (ancestor === node) return false;
    return true;
  });
}

export class DomError extends Error {
  constructor(code, message, path = [], source = null, cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "DomError";
    this.code = code;
    this.path = freeze([...path]);
    this.source = source;
  }
}

function selection(node) {
  if (controlCapabilities(node).selection !== "utf16") return null;
  try {
    return typeof node.selectionStart === "number"
      ? freeze({ start: node.selectionStart, stop: node.selectionEnd, direction: node.selectionDirection ?? "none" })
      : null;
  } catch { return null; }
}

export function snapshotEvent(event) {
  const node = event.currentTarget ?? event.target;
  const facts = freeze({ trusted: event.isTrusted, cancelable: event.cancelable, bubbles: event.bubbles });
  const modifiers = freeze({ altKey: !!event.altKey, controlKey: !!event.ctrlKey, metaKey: !!event.metaKey, shiftKey: !!event.shiftKey });
  return freeze({
    facts, modifiers, type: event.type, value: typeof node?.value === "string" ? node.value : "",
    checked: !!node?.checked, selected: !!node?.selected, inputType: event.inputType ?? "", data: event.data ?? null,
    composing: !!event.isComposing, isComposing: !!event.isComposing, selection: selection(node),
    key: event.key ?? "", code: event.code ?? "", repeating: !!event.repeat, repeat: !!event.repeat,
    button: event.button ?? 0, clipboardText: event.clipboardData?.getData("text/plain") ?? null,
    timestamp: event.timeStamp,
  });
}

export function snapshotControl(node, composition = "inactive") {
  const capabilities = controlCapabilities(node);
  return freeze({
    kind: capabilities.draft === "checked" ? "checked" : capabilities.draft === "options" ? "options" : "text",
    value: typeof node.value === "string" ? node.value : "", checked: !!node.checked,
    selectedValues: freeze(node.localName === "select" ? [...node.selectedOptions].map(option => option.value) : []),
    selection: selection(node), composition, capabilities,
  });
}

export function createEarlyFormTracker(root) {
  const states = new WeakMap();
  const listeners = ["compositionstart", "compositionend", "input", "blur"].map(type => {
    const listener = event => {
      if (type === "compositionstart") states.set(event.target, "active");
      else if (type !== "input" || !event.isComposing) states.set(event.target, "inactive");
    };
    root.addEventListener(type, listener, true);
    return [type, listener];
  });
  let disposed = false;
  return freeze({
    snapshot(node) {
      if (disposed) throw new DomError("inactive-tracker", "The early forms tracker is inactive");
      const focused = node.getRootNode().activeElement === node;
      return snapshotControl(node, states.get(node) ?? (focused ? "uncertain" : "inactive"));
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const [type, listener] of listeners) root.removeEventListener(type, listener, true);
    },
  });
}

function applyPolicy(event, policy = {}) {
  if (policy.preventDefault) {
    if (policy.passive) throw new DomError("passive-default", "A passive listener cannot prevent the default action");
    if (event.cancelable) event.preventDefault();
  }
  if (policy.propagation === "stop") event.stopPropagation();
  if (policy.propagation === "stopImmediate") event.stopImmediatePropagation();
}

function normalize(view, adapters, path = [], source = null, visiting = new Set(), baseURL = "https://lean-web.invalid/") {
  const fail = (code, message) => { throw new DomError(code, message, path, source); };
  if (view === null || typeof view !== "object" || !own(view, "kind")) fail("invalid-view", "A view must have its own kind field");
  if (visiting.has(view)) fail("cyclic-view", "A view cannot contain itself");
  visiting.add(view);
  if (view.source !== undefined) source = freeze({ ...view.source });
  const kind = view.kind;
  const child = (value, index) => normalize(value, adapters, [...path, index], source, visiting, baseURL);
  const url = value => {
    let parsed;
    try { parsed = new URL(value, baseURL); }
    catch { fail("invalid-url", "A URL could not be parsed"); }
    if (!urlProtocols.has(parsed.protocol)) fail("unsupported-url-scheme", `URL scheme ${parsed.protocol} requires an explicit supported interface`);
  };
  const field = (name, value) => {
    const local = name.toLowerCase().split(":").at(-1);
    if (local.startsWith("on") || local === "srcdoc") fail("active-content", `Field ${name} requires an explicit supported interface`);
    if (value === null) return;
    if (urlNames.has(local)) {
      if (typeof value !== "string") fail("invalid-url", `URL field ${name} must be text`);
      url(value);
    } else if (["ping", "archive"].includes(local)) {
      if (typeof value !== "string") fail("invalid-url", `URL field ${name} must be text`);
      for (const item of value.split(/[\t\n\f\r ]+/).filter(Boolean)) url(item);
    } else if (local === "srcset" || local === "imagesrcset") {
      if (typeof value !== "string") fail("invalid-url", `URL field ${name} must be text`);
      for (const candidate of srcsetUrls(value)) url(candidate);
    }
  };
  const identity = () => {
    if (typeof view.identity !== "string") fail("invalid-identity", "A boundary identity must be a string");
    return view.identity;
  };
  const children = (values) => {
    if (!Array.isArray(values)) fail("invalid-children", "Children must be an array");
    const result = values.map(child);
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
    const localTag = view.tag.toLowerCase().split(":").at(-1);
    if (localTag === "script") fail("active-content", "Script elements require an explicit supported interface");
    const namespace = ns(view.namespace);
    if (typeof namespace !== "string" || namespace.length === 0) fail("invalid-namespace", "An element namespace must be a nonempty string");
    const seen = new Set();
    const attributes = (view.attributes ?? []).map((attribute) => {
      if (!attribute || typeof attribute.name !== "string" || !/^[A-Za-z_][A-Za-z0-9._:-]*$/.test(attribute.name)) fail("invalid-attribute", "An attribute must have a valid name");
      if (attribute.value !== null && typeof attribute.value !== "string") fail("invalid-attribute-value", "An attribute value must be a string or null");
      field(attribute.name, attribute.value);
      const space = attribute.namespace ?? null;
      if (space !== null && (typeof space !== "string" || !space)) fail("invalid-attribute-namespace", "An attribute namespace must be a nonempty string or null");
      const local = attribute.name.split(":").at(-1);
      const key = JSON.stringify([space, space ? local : namespace === namespaces.html ? attribute.name.toLowerCase() : attribute.name]);
      if (seen.has(key)) fail("duplicate-attribute", `Duplicate attribute ${attribute.name}`);
      seen.add(key);
      return freeze({ name: attribute.name, value: attribute.value, namespace: space });
    });
    const properties = Object.create(null);
    for (const name of Object.keys(view.properties ?? {})) {
      const value = view.properties[name];
      if (!["string", "boolean", "number", "bigint"].includes(typeof value)) fail("invalid-property", `Property ${name} must have a scalar value`);
      if (["innerHTML", "outerHTML", "textContent", "innerText", "outerText", "children", "childNodes"].includes(name)) fail("owned-property", `Property ${name} would replace owned descendants`);
      field(name, value);
      properties[name] = value;
    }
    const refresh = value => typeof value === "string" && value.trim().toLowerCase() === "refresh";
    if (localTag === "meta" && (Object.entries(properties).some(([name, value]) => name.toLowerCase() === "httpequiv" && refresh(value)) ||
      attributes.some(attribute => attribute.name.toLowerCase().split(":").at(-1) === "http-equiv" && refresh(attribute.value)))) fail("active-content", "Meta refresh requires an explicit supported interface");
    if (namespace === namespaces.svg && ["animate", "set"].includes(localTag)) {
      if (attributes.some(attribute => {
        if (attribute.name !== "attributeName" || !attribute.value) return false;
        const local = attribute.value.toLowerCase().split(":").at(-1);
        return urlNames.has(local) || local.startsWith("on") || local === "srcdoc";
      })) fail("active-content", "Animation of an active field requires an explicit supported interface");
    }
    return { tag: view.tag, namespace, attributes: freeze(attributes), properties: freeze(properties), owner: view.owner };
  };
  let result;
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
        return freeze({ ...binding, owner: binding.owner ?? view.owner, policy });
      });
      const draft = view.draft === undefined ? null : freeze({ ...view.draft });
      if (draft && draft.revision !== undefined && !((typeof draft.revision === "number" && Number.isSafeInteger(draft.revision) && draft.revision >= 0) || (typeof draft.revision === "bigint" && draft.revision >= 0n))) fail("invalid-draft-revision", "An editing revision must be a nonnegative integer");
      if (draft?.reconciliation && !["user", "external"].includes(draft.reconciliation)) fail("invalid-draft-policy", "Unknown editing reconciliation policy");
      if (draft?.onEdit !== undefined && typeof draft.onEdit !== "function") fail("invalid-draft-handler", "An editing handler must be callable");
      let control = null;
      if (view.control) {
        const value = view.control;
        if (fields.namespace !== namespaces.html || !["input", "textarea", "select"].includes(fields.tag) ||
          typeof value.identity !== "string" || !value.identity || typeof value.handler !== "function" ||
          !value.snapshot || !["text", "checked", "options"].includes(value.snapshot.kind) ||
          !["inactive", "active", "uncertain"].includes(value.snapshot.composition) ||
          typeof value.serial !== "bigint" || value.serial < 0n || typeof value.revision !== "bigint" || value.revision < 0n) fail("invalid-control", "A semantic control needs a supported element, identity, state, and input handler");
        control = freeze({ ...value, snapshot: freeze({ ...value.snapshot,
          selectedValues: freeze([...(value.snapshot.selectedValues ?? [])]),
          capabilities: value.snapshot.capabilities ? freeze({ ...value.snapshot.capabilities }) : null,
          selection: value.snapshot.selection ? freeze({ ...value.snapshot.selection }) : null }) });
        const inputType = String(fields.properties.type ?? fields.attributes.find(attribute => attribute.name.toLowerCase() === "type")?.value ?? "text").toLowerCase();
        if (fields.tag === "input" && inputType === "file") fail("unsupported-control", "File controls require a scoped file adapter");
      }
      let form = null;
      if (view.form) {
        if (fields.namespace !== namespaces.html || fields.tag !== "form" || typeof view.form.identity !== "string" ||
          typeof view.form.handler !== "function" || !["native", "intercept"].includes(view.form.mode)) fail("invalid-form", "A semantic form needs a form element, identity, and input handler");
        form = freeze({ ...view.form });
      }
      result = { kind, ...fields, events: freeze(events), children: children(view.children ?? []), draft, control, form };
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
        return freeze({ key: entry.key, view: child(entry.view, index) });
      })) };
      break;
    }
    case "component":
      for (const name of ["slot", "componentType", "key"]) if (typeof view[name] !== "string") fail("invalid-component", `Component ${name} must be a string`);
      result = { kind, slot: view.slot, componentType: view.componentType, key: view.key, view: child(view.view, "component") };
      break;
    case "foreign": {
      const adapter = adapters instanceof Map ? adapters.get(view.adapter) : own(adapters, view.adapter) ? adapters[view.adapter] : undefined;
      if (!adapter || typeof adapter.mount !== "function" || typeof adapter.dispose !== "function") fail("unknown-adapter", `Foreign adapter ${view.adapter} must supply mount and dispose`);
      result = { kind, identity: identity(), adapter: view.adapter, implementation: adapter, ...element(), props: view.props };
      break;
    }
    case "raw": {
      const fields = element();
      if (!rawHostSupported(fields.namespace, fields.tag)) fail("raw-html-host", "The raw HTML host is not a supported HTML container");
      if (!identity() || Object.keys(fields.properties).length || view.events?.length || view.children?.length ||
        view.control || view.form || view.draft || view.template) fail("raw-html-boundary", "Raw HTML needs an identity and opaque descendants");
      const server = view.server ?? "reject";
      if (!["reject", "placeholder"].includes(server)) fail("raw-html-server", "Unknown raw HTML server mode");
      let raw;
      try { raw = rawSource(view.raw); }
      catch (error) { fail(error.code, error.message); }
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
  return freeze({ ...result, path: freeze(path), source });
}

function first(entry) { return entry.node ?? entry.start; }
function last(entry) { return entry.node ?? entry.end; }
function nodes(entry) {
  const result = [];
  for (let node = first(entry); node; node = node.nextSibling) {
    result.push(node);
    if (node === last(entry)) return result;
  }
  throw new DomError("detached-boundary", "An owned boundary was removed outside its renderer", entry.view.path, entry.view.source);
}
function same(a, b) {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "element": return a.tag === b.tag && a.namespace === b.namespace && a.control?.identity === b.control?.identity && a.form?.identity === b.form?.identity;
    case "conditional": case "keyed": return a.identity === b.identity;
    case "component": return a.slot === b.slot && a.componentType === b.componentType && a.key === b.key;
    case "foreign": return a.identity === b.identity && a.adapter === b.adapter && a.tag === b.tag && a.namespace === b.namespace;
    case "raw": return a.identity === b.identity && a.tag === b.tag && a.namespace === b.namespace;
    default: return true;
  }
}
function componentKey(view) {
  while (view.kind === "located") view = view.view;
  return view.kind === "component" ? JSON.stringify([view.slot, view.componentType, view.key]) : null;
}
function nested(entry, visit) {
  visit(entry);
  for (const child of entry.children ?? []) nested(child.entry ?? child, visit);
  if (entry.child) nested(entry.child, visit);
}

const componentSummaries = new WeakMap();
const rawSummaries = new WeakMap();
const noRawViews = freeze([]);

function validateComponents(view, seen = new Set()) {
  const cached = componentSummaries.get(view);
  if (cached) {
    for (const [key, origin, kind] of cached) {
      if (seen.has(key)) throw new DomError(`duplicate-${kind}`, `Duplicate ${kind} identity`, origin.path, origin.source);
      seen.add(key);
    }
    return cached;
  }
  const summary = [];
  let raw = null;
  const appendRaw = child => {
    const nested = rawSummaries.get(child);
    if (nested?.length) (raw ??= []).push(...nested);
  };
  const append = child => {
    for (const item of validateComponents(child, seen)) summary.push(item);
    appendRaw(child);
  };
  if (view.kind === "raw") raw = [view];
  for (const kind of ["control", "form"]) {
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

export function createRenderer(host, options = {}) {
  if (!host || ![1, 11].includes(host.nodeType)) throw new DomError("invalid-host", "The mount host must be an element or document fragment");
  if (owners.has(host)) throw new DomError("owned-host", "The mount host already belongs to a renderer");
  const document = host.ownerDocument;
  const adapters = options.foreignAdapters ?? Object.create(null);
  const drafts = new Map();
  const resetGroups = new Map();
  const formEntries = new Set();
  const pendingOrders = new Set();
  const prepared = new WeakSet();
  const hydrationChecks = new WeakMap();
  const foreignEntries = new Set();
  const rawEntries = new Set();
  let rawValues = new WeakMap();
  const templates = new Map();
  const checkedTemplateParents = new WeakMap();
  const work = { mounts: 0, patches: 0, kept: 0, fields: 0, templateClones: 0, templateBuilds: 0 };
  let current = null;
  let checkedStructure = null;
  let version = 0;
  let disposed = false;
  let failed = false;
  let hydrating = false;
  let context = options.context ?? null;
  let nextDraft = 0;
  let cleanupDepth = 0;
  let immediateCleanups = 0;
  const immediateResources = new Set();
  const cleanupErrors = [];
  const report = (error) => {
    try { options.onError?.(error); } catch { }
  };
  const ensureLive = () => {
    if (disposed || failed) throw new DomError("inactive-renderer", "The renderer is inactive");
  };
  const notifyDraft = () => options.onDraftChange?.(inspectDrafts());
  const live = (entry) => !disposed && !failed && !hydrating && !entry.disposed && (!options.isHostLive || options.isHostLive()) && (!context?.isLive || context.isLive(entry.view.owner ?? context.root));
  const policy = (binding) => typeof binding.policy === "function" ? {
    capture: !!binding.capture, passive: !!binding.passive,
  } : binding.policy;

  function cleanupGroup(action) {
    let result;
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
    return result;
  }

  function fail(error) {
    if (failed || disposed) return;
    failed = true;
    cleanupGroup(() => {
      if (current) disposeEntry(current, false);
      for (const entry of [...foreignEntries]) disposeEntry(entry, false);
      for (const entry of [...rawEntries]) disposeEntry(entry, false);
    });
    current = null;
    rawValues = new WeakMap();
    try { host.replaceChildren(document.createTextNode(options.errorText ?? "The application could not continue.")); } catch { }
    if (context?.fail) context.fail(error);
    else report(error);
  }

  function invoke(binding, event, snapshot, entry) {
    if (disposed || failed) return;
    const action = {
      snapshot: () => snapshot ?? snapshotEvent(event), message: (snapshot) => binding.handler(snapshot),
      policy: binding.policy, immediate: binding.immediate, outcome: binding.outcome,
    };
    if (binding.action) {
      let request;
      let selected = false;
      const owner = binding.owner ?? context?.root;
      const isLive = () => !disposed && !failed && (!options.isHostLive || options.isHostLive()) &&
        (context?.isLive ? context.isLive(owner) : !entry || live(entry));
      action.immediate = snapshot => {
        request = binding.action(snapshot);
        if (request == null) { selected = true; return undefined; }
        if (!request.operation || typeof request.outcome !== "function") throw new TypeError("An immediate request needs an operation and outcome handler");
        selected = true;
        return initiateImmediate(request.operation, { host, currentTarget: event.currentTarget, owner, isLive,
          onCleanup(fn) {
            if (typeof fn !== "function") throw new TypeError("An immediate cleanup must be callable");
            if (!isLive()) { fn(); return () => false; }
            let active = true;
            let unregister;
            immediateCleanups++;
            const release = () => {
              if (!active) return;
              active = false;
              immediateResources.delete(unregister);
              immediateCleanups--;
              fn();
            };
            try {
              if (context?.acquire) unregister = context.acquire(owner, release);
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
        if (!selected) throw result.error;
        return request == null || !isLive() ? null : request.outcome(result.ok ? result
          : { ok: false, error: immediateError(result.error) });
      };
    }
    const deliver = result => {
      if (!action.outcome) { if (!result.ok) throw result.error; return; }
      const message = action.outcome(result);
      if (message !== null && message !== undefined) options.enqueue?.(message, binding.owner);
    };
    const externalDispatch = context?.dispatch ?? options.dispatch;
    if (externalDispatch) {
      externalDispatch(binding.owner, event, action);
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
          if (outcome && typeof outcome.then === "function") {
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

  function syncEvents(entry, view) {
    if (hydrating) return;
    const old = entry.listeners ?? [];
    const next = [];
    for (let index = 0; index < view.events.length; index++) {
      const binding = view.events[index];
      const settings = policy(binding);
      let listener = old[index];
      if (!listener || listener.binding.type !== binding.type || !!policy(listener.binding).capture !== !!settings.capture || !!policy(listener.binding).passive !== !!settings.passive) {
        if (listener) entry.node.removeEventListener(listener.binding.type, listener.callback, !!policy(listener.binding).capture);
        listener = { binding, callback: null };
        listener.callback = (event) => { if (live(entry)) invoke(listener.binding, event, undefined, entry); };
        entry.node.addEventListener(binding.type, listener.callback, { capture: !!settings.capture, passive: !!settings.passive });
      }
      listener.binding = binding;
      next.push(listener);
    }
    for (let index = view.events.length; index < old.length; index++) {
      const listener = old[index];
      entry.node.removeEventListener(listener.binding.type, listener.callback, !!policy(listener.binding).capture);
    }
    entry.listeners = next;
  }

  function setupDraft(entry) {
    const node = entry.node;
    if (!("value" in node) || !["INPUT", "TEXTAREA", "SELECT"].includes(node.tagName)) return;
    const selectedValues = () => node.localName === "select" ? [...node.selectedOptions].map(option => option.value) : [];
    const draft = { id: nextDraft++, entry, composing: false, revision: 0n, value: node.value, checked: !!node.checked, selectedValues: selectedValues(), selection: selection(node), pending: null, externalRevision: -1n };
    entry.draft = draft;
    drafts.set(draft.id, draft);
    const refresh = () => {
      const values = selectedValues();
      const changed = draft.value !== node.value || draft.checked !== !!node.checked || draft.selectedValues.length !== values.length || draft.selectedValues.some((value, index) => value !== values[index]);
      draft.value = node.value;
      draft.checked = !!node.checked;
      draft.selectedValues = values;
      draft.selection = selection(node);
      if (changed) {
        draft.revision++;
        draft.pending = null;
      }
      return changed;
    };
    entry.refreshDraft = refresh;
    const deliver = (event, changed) => {
      const handler = entry.view.draft?.onEdit;
      if (changed && handler && live(entry)) invoke({ owner: entry.view.owner, handler, policy: {} }, event, draftSnapshot(draft));
    };
    const update = (event) => {
      if (!live(entry)) return;
      if (entry.view.control) {
        const kinds = { input: "edit", change: "change", beforeinput: "intent", paste: "intent", compositionstart: "compositionStart",
          compositionend: "compositionEnd", select: "selection", selectionchange: "selection", blur: "blur" };
        const kind = kinds[event.type];
        if (kind) {
          if (kind === "compositionStart") draft.composing = true;
          if (kind === "compositionEnd" || kind === "blur" || (kind === "edit" && !event.isComposing)) draft.composing = false;
          const observation = controlObservation(entry, kind, event);
          const peers = kind === "edit" && node.type === "radio" && node.name ? [...drafts.values()].map(value => value.entry)
            .filter(other => other !== entry && other.view.control && other.node.type === "radio" && other.node.name === node.name &&
              other.node.form === node.form && other.node.getRootNode() === node.getRootNode() && other.view.control.snapshot.checked !== other.node.checked)
            .map(other => ({ entry: other, binding: { owner: other.view.owner, handler: other.view.control.handler, policy: {} },
              observation: controlObservation(other, "change", event) })) : [];
          invoke({ owner: entry.view.owner, handler: entry.view.control.handler, policy: {} }, event, observation);
          for (const peer of peers) if (live(peer.entry)) invoke(peer.binding, event, peer.observation);
        }
        return;
      }
      let changed = false;
      if (event.type === "compositionstart") draft.composing = true;
      if (["input", "change", "compositionend"].includes(event.type)) changed = refresh();
      if (["select", "selectionchange"].includes(event.type)) draft.selection = selection(node);
      if (event.type === "compositionend") {
        draft.composing = false;
        if (draft.pending && entry.view.draft?.reconciliation === "external" && draft.pending.editRevision === draft.revision) {
          if (node.value !== draft.pending.value) node.value = draft.pending.value;
          draft.value = node.value;
          draft.selection = selection(node);
        }
        draft.pending = null;
        queueMicrotask(() => {
          if (!disposed && !failed) {
            try { reconcileDrafts(); } catch (error) { fail(error); }
          }
        });
      }
      notifyDraft();
      deliver(event, changed);
    };
    const observe = (event) => {
      try { update(event); } catch (error) { fail(error); }
    };
    entry.draftListeners = ["input", "change", "beforeinput", "paste", "compositionstart", "compositionend", "select", "selectionchange", "blur"].map((type) => {
      return [type, observe];
    });
    activateDraft(entry);
    syncReset(entry);
  }

  function activateDraft(entry) {
    if (hydrating || entry.draftRouting || !entry.draftListeners) return;
    for (const [type, listener] of entry.draftListeners) entry.node.addEventListener(type, listener, true);
    entry.draftRouting = true;
  }

  function controlObservation(entry, kind, event = {}) {
    const binding = entry.view.control;
    entry.controlSerial = (entry.controlSerial ?? binding.serial) + 1n;
    const composition = kind === "compositionEnd" || kind === "reset" || kind === "blur" ? "inactive"
      : kind === "compositionStart" || event.isComposing || entry.draft?.composing ? "active"
      : kind === "edit" ? "inactive" : binding.snapshot.composition;
    return freeze({ serial: entry.controlSerial, kind, snapshot: snapshotControl(entry.node, composition),
      inputType: event.inputType ?? "", data: event.data ?? event.clipboardData?.getData("text/plain") ?? null });
  }

  function formControls(formEntry, kind, event) {
    return freeze([...drafts.values()].map(draft => draft.entry)
      .filter(entry => entry.view.control && entry.node.form === formEntry.node && sameOwner(entry, formEntry) && live(entry))
      .map(entry => freeze({ identity: entry.view.control.identity, observation: controlObservation(entry, kind, event) })));
  }

  function sameOwner(left, right) {
    const a = left.view.owner ?? context?.root;
    const b = right.view.owner ?? context?.root;
    return a === b || (a && b && a.session === b.session && a.generation === b.generation);
  }

  function setupForm(entry) {
    if (hydrating || entry.node.localName !== "form") return;
    const listener = event => {
      if (!live(entry) || !entry.view.form) return;
      const submitter = event.submitter;
      const form = entry.node;
      const snapshot = freeze({ kind: "submit", controls: formControls(entry, "change", event),
        submitter: submitter ? freeze({ identity: submitter.id ?? "", name: submitter.name ?? "", value: submitter.value ?? "",
          action: submitter.hasAttribute("formaction") ? submitter.formAction : form.action,
          method: submitter.hasAttribute("formmethod") ? submitter.formMethod : form.method,
          enctype: submitter.hasAttribute("formenctype") ? submitter.formEnctype : form.enctype,
          target: submitter.hasAttribute("formtarget") ? submitter.formTarget : form.target,
          noValidate: form.noValidate || submitter.formNoValidate }) : null });
      invoke({ owner: entry.view.owner, handler: entry.view.form.handler,
        policy: { preventDefault: entry.view.form.mode === "intercept" } }, event, snapshot);
    };
    entry.node.addEventListener("submit", listener, true);
    cleanup(entry, () => entry.node.removeEventListener("submit", listener, true));
  }

  function setControl(entry, view) {
    if (!view.control) return;
    const control = view.control;
    if ((entry.controlSerial ?? 0n) < control.serial) entry.controlSerial = control.serial;
    const snapshot = control.snapshot;
    const previousSnapshot = entry.view.control?.snapshot;
    const replacement = !entry.controlMounted || (control.externalRevision ?? 0n) > (entry.view.control?.externalRevision ?? 0n);
    const node = entry.node;
    const preserve = entry.controlMounted && snapshot.composition !== "inactive";
    if (!preserve) {
      if (snapshot.kind === "text" && (replacement || snapshot.value !== previousSnapshot?.value) && node.value !== snapshot.value) node.value = snapshot.value;
      if (snapshot.kind === "checked" && (replacement || snapshot.checked !== previousSnapshot?.checked) && node.checked !== snapshot.checked) node.checked = snapshot.checked;
      const optionsChanged = replacement || !previousSnapshot || snapshot.selectedValues.length !== previousSnapshot.selectedValues.length || snapshot.selectedValues.some((value, index) => value !== previousSnapshot.selectedValues[index]);
      if (snapshot.kind === "options" && optionsChanged) for (const option of node.options) {
        const selected = snapshot.selectedValues.includes(option.value);
        if (option.selected !== selected) option.selected = selected;
      }
      const current = selection(node);
      const previous = entry.view.control?.snapshot.selection;
      const selectionRequested = replacement || snapshot.selection?.start !== previous?.start ||
        snapshot.selection?.stop !== previous?.stop || snapshot.selection?.direction !== previous?.direction;
      if (selectionRequested && snapshot.selection && current && (snapshot.selection.start !== current.start || snapshot.selection.stop !== current.stop || snapshot.selection.direction !== current.direction)) {
        node.setSelectionRange(snapshot.selection.start, snapshot.selection.stop, snapshot.selection.direction);
      }
    }
    entry.controlMounted = true;
    if (entry.draft) {
      entry.draft.composing = snapshot.composition !== "inactive";
      entry.draft.revision = control.revision;
      entry.draft.value = node.value;
      entry.draft.checked = !!node.checked;
      entry.draft.selectedValues = node.localName === "select" ? [...node.selectedOptions].map(option => option.value) : [];
      entry.draft.selection = selection(node);
    }
  }

  function removeReset(entry) {
    const group = entry.resetGroup;
    if (!group) return;
    group.entries.delete(entry);
    if (group.entries.size === 0) {
      group.form.removeEventListener("reset", group.listener, true);
      for (const timer of group.timers) clearTimeout(timer);
      group.timers.clear();
      resetGroups.delete(group.form);
    }
    entry.resetGroup = null;
  }

  function syncReset(entry) {
    if (hydrating || !entry.draft || entry.resetGroup?.form === entry.node.form) return;
    removeReset(entry);
    const form = entry.node.form;
    if (!form) return;
    let group = resetGroups.get(form);
    if (!group) {
      group = { form, entries: new Set(), timers: new Set(), listener: null };
      group.listener = event => {
        const timer = setTimeout(() => {
          group.timers.delete(timer);
          if (disposed || failed || event.defaultPrevented) return;
          try {
            const deliveries = [];
            const formEntry = [...formEntries].find(entry => entry.node === form && entry.view.form);
            if (formEntry) {
              const snapshot = freeze({ kind: "reset", controls: formControls(formEntry, "reset", event) });
              deliveries.push({ control: formEntry, binding: { owner: formEntry.view.owner, handler: formEntry.view.form.handler, policy: {} }, snapshot });
            }
            for (const control of group.entries) {
              if (!live(control) || control.node.form !== form) continue;
              if (control.view.control) {
                if (!formEntry || !sameOwner(control, formEntry)) deliveries.push({ control,
                  binding: { owner: control.view.owner, handler: control.view.control.handler, policy: {} }, snapshot: controlObservation(control, "reset", event) });
                continue;
              }
              control.draft.composing = false;
              control.draft.pending = null;
              const changed = control.refreshDraft();
              if (changed && control.view.draft?.onEdit) deliveries.push({
                control, binding: { owner: control.view.owner, handler: control.view.draft.onEdit, policy: {} }, snapshot: draftSnapshot(control.draft),
              });
            }
            notifyDraft();
            for (const delivery of deliveries) if (live(delivery.control)) invoke(delivery.binding, event, delivery.snapshot);
          } catch (error) { fail(error); }
        }, 0);
        group.timers.add(timer);
      };
      form.addEventListener("reset", group.listener, true);
      resetGroups.set(form, group);
    }
    group.entries.add(entry);
    entry.resetGroup = group;
  }

  function setProperties(entry, view) {
    const node = entry.node;
    const old = entry.view.properties ?? {};
    for (const name of Object.keys(old)) {
      if (view.control && ["value", "checked", "selected"].includes(name)) continue;
      if (name === "value" && entry.draft?.composing && (view.draft?.composition ?? options.composition ?? "defer") !== "replace") continue;
      if (!own(view.properties, name) && own(entry.defaults, name) && node[name] !== entry.defaults[name]) node[name] = entry.defaults[name];
    }
    for (const [name, value] of Object.entries(view.properties)) {
      if (view.control && ["value", "checked", "selected"].includes(name)) continue;
      if (!own(entry.defaults, name)) entry.defaults[name] = node[name];
      const draft = entry.draft;
      if (name === "value" && draft?.composing && (view.draft?.composition ?? options.composition ?? "defer") !== "replace") {
        const revision = view.draft?.revision;
        if (value !== old.value && revision !== undefined && BigInt(revision) > draft.externalRevision) {
          draft.externalRevision = BigInt(revision);
          draft.pending = { value, revision: BigInt(revision), editRevision: draft.revision };
          notifyDraft();
        }
        continue;
      }
      if (name === "value" && draft?.composing && node.value !== value) {
        draft.composing = false;
        draft.pending = null;
        node.blur();
      }
      if (node[name] !== value) node[name] = value;
      if (name === "value" && draft) {
        draft.value = node.value;
        draft.selection = selection(node);
      }
    }
  }

  function setAttributes(entry, view) {
    const before = new Map((entry.view.attributes ?? []).map((attribute) => [JSON.stringify([attribute.namespace, attribute.name]), attribute]));
    const after = new Map(view.attributes.map((attribute) => [JSON.stringify([attribute.namespace, attribute.name]), attribute]));
    for (const [key, attribute] of before) {
      if (after.has(key)) continue;
      if (attribute.namespace) entry.node.removeAttributeNS(attribute.namespace, attribute.name.split(":").at(-1));
      else entry.node.removeAttribute(attribute.name);
    }
    for (const attribute of view.attributes) {
      const local = attribute.name.split(":").at(-1);
      const actual = attribute.namespace ? entry.node.getAttributeNS(attribute.namespace, local) : entry.node.getAttribute(attribute.name);
      if (attribute.value === null) {
        if (attribute.namespace) entry.node.removeAttributeNS(attribute.namespace, local);
        else entry.node.removeAttribute(attribute.name);
      } else if (actual !== attribute.value) {
        if (attribute.namespace) entry.node.setAttributeNS(attribute.namespace, attribute.name, attribute.value);
        else entry.node.setAttribute(attribute.name, attribute.value);
      }
    }
  }

  function cleanup(entry, fn) {
    let active = true;
    const once = () => {
      if (!active) return;
      active = false;
      fn();
    };
    const release = context?.acquire ? context.acquire(entry.view.owner ?? context.root, once) : once;
    entry.cleanups.push(release);
    return release;
  }

  function inert(view) {
    return view.kind === "text" || (view.kind === "element" && !view.tag.includes("-") &&
      !["input", "textarea", "select", "option", "form", "button", "iframe", "object", "embed", "audio", "video", "style", "link"].includes(view.tag.toLowerCase()) &&
      !view.control && !view.form && !view.draft && !view.events.length && !Object.keys(view.properties).length && view.children.every(inert));
  }

  function templateShape(view) {
    return view.kind === "text" ? ["text", view.value] :
      [view.namespace, view.tag, view.attributes.map(item => [item.namespace, item.name, item.value]), view.children.map(templateShape)];
  }

  function staticNode(view) {
    if (view.kind === "text") return document.createTextNode(view.value);
    const node = document.createElementNS(view.namespace, view.tag);
    for (const attribute of view.attributes) if (attribute.value !== null) {
      if (attribute.namespace) node.setAttributeNS(attribute.namespace, attribute.name, attribute.value);
      else node.setAttribute(attribute.name, attribute.value);
    }
    for (const child of view.children) node.appendChild(staticNode(child));
    return node;
  }

  function staticEntry(view, node) {
    const entry = { view, kind: view.kind, node, disposed: false, defaults: Object.create(null), cleanups: [] };
    if (view.kind === "element") entry.children = view.children.map((child, index) => staticEntry(child, node.childNodes[index]));
    return entry;
  }

  function mountTemplate(view, parent, before) {
    if (!view.template || !inert(view)) return null;
    const key = JSON.stringify([view.template.identity, parent.namespaceURI, parent.localName]);
    const shape = JSON.stringify(templateShape(view));
    let cached = templates.get(key);
    if (!cached || cached.shape !== shape) {
      cached = { shape, node: staticNode(view) };
      if (templates.size >= 64) templates.delete(templates.keys().next().value);
      templates.set(key, cached);
      work.templateBuilds++;
    }
    const node = cached.node.cloneNode(true);
    parent.insertBefore(node, before);
    work.templateClones++;
    return staticEntry(view, node);
  }

  function mount(view, parent, before) {
    work.mounts++;
    const cached = mountTemplate(view, parent, before);
    if (cached) return cached;
    const entry = { view, kind: view.kind, disposed: false, defaults: Object.create(null), cleanups: [] };
    if (view.kind === "text") {
      entry.node = document.createTextNode(view.value);
      parent.insertBefore(entry.node, before);
      return entry;
    }
    if (view.kind === "element" || view.kind === "foreign" || view.kind === "raw") {
      entry.node = document.createElementNS(view.namespace, view.tag);
      entry.view = { ...view, attributes: [], properties: {} };
      setAttributes(entry, view);
      setProperties(entry, view);
      parent.insertBefore(entry.node, before);
      entry.view = view;
      if (view.kind === "element") {
        entry.children = [];
        try {
          for (const child of view.children) entry.children.push(mount(child, entry.node, null));
          setupDraft(entry);
          setControl(entry, view);
          if (entry.node.localName === "form") {
            formEntries.add(entry);
            cleanup(entry, () => formEntries.delete(entry));
            setupForm(entry);
          }
          syncEvents(entry, view);
        } catch (error) { disposeEntry(entry); throw error; }
      } else if (view.kind === "raw") {
        try { if (hydrating) entry.rawPending = true; else setRaw(entry, view); }
        catch (error) { disposeEntry(entry); throw error; }
      } else {
        if (hydrating) entry.hydrationPending = "mount";
        else setupForeign(entry, false);
      }
      return entry;
    }
    entry.start = document.createComment(`web:${view.kind}`);
    entry.end = document.createComment(`/web:${view.kind}`);
    parent.insertBefore(entry.start, before);
    parent.insertBefore(entry.end, before);
    try {
      if (view.kind === "fragment") {
        entry.children = [];
        for (const child of view.children) entry.children.push(mount(child, parent, entry.end));
      } else if (view.kind === "keyed") {
        entry.children = [];
        for (const child of view.children) entry.children.push({ key: child.key, entry: mount(child.view, parent, entry.end) });
      } else entry.child = mount(view.view, parent, entry.end);
    } catch (error) { disposeEntry(entry); throw error; }
    return entry;
  }

  function disposeEntry(entry, remove = true) {
    if (entry.disposed) return;
    entry.disposed = true;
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

  function canPreserve(parent, entries) {
    return options.movement !== "fallback" && canMoveBefore(parent, entries.flatMap(nodes));
  }

  function savedPosition(entries) {
    const active = activeElement();
    const moved = entries.some((entry) => nodes(entry).some((node) => node === active || node.contains?.(active)));
    const scroll = new Map();
    for (const entry of entries) for (const node of nodes(entry)) {
      if (node.nodeType === 1) {
        scroll.set(node, [node.scrollLeft, node.scrollTop]);
        for (const descendant of node.querySelectorAll("*")) scroll.set(descendant, [descendant.scrollLeft, descendant.scrollTop]);
      }
    }
    for (let node = active; node?.nodeType === 1; node = node.parentElement ?? node.getRootNode().host) scroll.set(node, [node.scrollLeft, node.scrollTop]);
    return { active: moved ? active : null, selection: moved ? selection(active) : null, scroll, window: [document.defaultView?.scrollX ?? 0, document.defaultView?.scrollY ?? 0] };
  }

  function activeElement() {
    let active = host.getRootNode().activeElement ?? document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active;
  }

  function restorePosition(saved) {
    if (saved.active?.isConnected && activeElement() !== saved.active) {
      try { saved.active.focus({ preventScroll: true }); } catch { saved.active.focus(); }
    }
    if (saved.selection && saved.active?.isConnected) {
      const currentSelection = selection(saved.active);
      if (currentSelection && (currentSelection.start !== saved.selection.start || currentSelection.stop !== saved.selection.stop || currentSelection.direction !== saved.selection.direction)) {
        saved.active.setSelectionRange(saved.selection.start, saved.selection.stop, saved.selection.direction);
      }
    }
    for (const [node, [left, top]] of saved.scroll) {
      if (node.scrollLeft !== left) node.scrollLeft = left;
      if (node.scrollTop !== top) node.scrollTop = top;
    }
    const window = document.defaultView;
    if (window && (window.scrollX !== saved.window[0] || window.scrollY !== saved.window[1])) window.scrollTo(...saved.window);
  }

  function move(entry, parent, before, preserving) {
    if (last(entry).nextSibling === before) return;
    for (const node of nodes(entry)) {
      if (preserving) parent.moveBefore(node, before);
      else parent.insertBefore(node, before);
    }
  }

  function arrange(entries, parent, before) {
    const preserving = canPreserve(parent, entries);
    const saved = savedPosition(entries);
    for (let index = entries.length - 1; index >= 0; index--) {
      move(entries[index], parent, before, preserving);
      before = first(entries[index]);
    }
    restorePosition(saved);
  }

  function patchChildren(previous, views, parent, before) {
    const keyed = new Map(previous.map((entry) => [componentKey(entry.view), entry]).filter(([key]) => key !== null));
    const retained = new Set();
    const matched = views.map((view, index) => {
      const key = componentKey(view);
      const candidate = key === null ? previous[index] : keyed.get(key);
      const old = candidate && !retained.has(candidate) && (key !== null || componentKey(candidate.view) === null) ? candidate : null;
      if (old) retained.add(old);
      return old;
    });
    for (const old of previous) if (!retained.has(old)) disposeEntry(old);
    const next = views.map((view, index) => patch(matched[index], view, parent, before));
    arrange(next, parent, before);
    return next;
  }

  function hasComposition(entry) {
    let result = false;
    nested(entry, (node) => { if (node.draft?.composing && !node.view.control) result = true; });
    return result;
  }

  function patchKeyed(entry, view, parent) {
    const old = new Map(entry.children.map((child) => [child.key, child.entry]));
    const keys = new Set(view.children.map((child) => child.key));
    for (const [key, child] of old) if (!keys.has(key)) disposeEntry(child);
    const desired = view.children.map((child) => ({ key: child.key, entry: patch(old.get(child.key) ?? null, child.view, parent, entry.end) }));
    const sameKeys = old.size === desired.length && desired.every((child) => old.has(child.key));
    const reordered = sameKeys && desired.some((child, index) => entry.children[index].key !== child.key);
    if (reordered && options.composition !== "replace" && !canPreserve(parent, desired.map((child) => child.entry)) && desired.some((child) => hasComposition(child.entry))) {
      const byKey = new Map(desired.map((child) => [child.key, child]));
      entry.children = entry.children.map((child) => byKey.get(child.key));
      entry.pendingOrder = desired.map((child) => child.key);
      pendingOrders.add(entry);
      notifyDraft();
      return;
    }
    entry.children = desired;
    entry.pendingOrder = null;
    pendingOrders.delete(entry);
    arrange(desired.map((child) => child.entry), parent, entry.end);
  }

  function patch(entry, view, parent, before) {
    if (!entry) return mount(view, parent, before);
    if (!same(entry.view, view)) {
      const following = last(entry).nextSibling;
      disposeEntry(entry);
      return mount(view, parent, following);
    }
    if (view.kind === "text") {
      if (entry.node.data !== view.value) entry.node.data = view.value;
    } else if (view.kind === "element") {
      setAttributes(entry, view);
      setProperties(entry, view);
      syncEvents(entry, view);
      entry.children = patchChildren(entry.children, view.children, entry.node, null);
      setControl(entry, view);
      if (entry.draft) {
        entry.draft.value = entry.node.value;
        entry.draft.checked = !!entry.node.checked;
        entry.draft.selectedValues = entry.node.localName === "select" ? [...entry.node.selectedOptions].map(option => option.value) : [];
        entry.draft.selection = selection(entry.node);
      }
    } else if (view.kind === "foreign") {
      setAttributes(entry, view);
      setProperties(entry, view);
      if (!entry.hydrationPending) view.implementation.update?.(entry.handle, view.props, entry.node, entry.api);
    } else if (view.kind === "raw") {
      setAttributes(entry, view);
      if (!hydrating) setRaw(entry, view);
    } else if (view.kind === "keyed") patchKeyed(entry, view, parent);
    else if (view.kind === "fragment") entry.children = patchChildren(entry.children, view.children, parent, entry.end);
    else if (view.kind === "conditional" && entry.view.condition !== view.condition) {
      disposeEntry(entry.child);
      entry.child = mount(view.view, parent, entry.end);
    } else entry.child = patch(entry.child, view.view, parent, entry.end);
    entry.view = view;
    return entry;
  }

  function templateContexts(view, parent) {
    const checked = checkedTemplateParents.get(view);
    if (checked?.namespace === parent.namespace && checked?.tag === parent.tag) return;
    if (view.template?.parent && (view.template.parent.namespace !== parent.namespace || view.template.parent.tag !== parent.tag))
      throw new DomError("template-context", "A static template has a different insertion parent", view.path, view.source);
    const childParent = view.kind === "element" ? { namespace: view.namespace, tag: view.tag } : parent;
    for (const child of view.children ?? []) templateContexts(child.view ?? child, childParent);
    if (view.view) templateContexts(view.view, childParent);
    checkedTemplateParents.set(view, parent);
  }

  function prepareSparse(update, before, path = [], source = null) {
    source = before?.source ?? source;
    const invalid = message => { throw new DomError("invalid-patch", message, path, source); };
    if (!update || typeof update !== "object" || typeof update.kind !== "string") invalid("A patch needs a kind");
    if (update.kind === "keep") {
      if (!before) invalid("A retained subtree must exist");
      return freeze({ kind: "keep", view: before });
    }
    if (update.kind === "replace") return freeze({ kind: "replace", view: normalize(update.view, adapters, path, source, new Set(), document.baseURI) });
    before ??= normalize({ kind: "fragment", children: [] }, adapters, path, source);
    if (update.kind === "control" || update.kind === "form") {
      const child = prepareSparse(update.patch, before, path, source);
      if (child.view.kind !== "element") invalid("A semantic binding patch needs an element");
      const fields = normalize({ ...child.view, [update.kind]: update.binding, children: [], template: undefined }, adapters, path, source, new Set(), document.baseURI);
      if (before[update.kind]?.identity !== fields[update.kind]?.identity) invalid("A semantic binding identity change needs a replacement");
      const view = freeze({ ...child.view, [update.kind]: fields[update.kind], template: undefined });
      return freeze({ kind: update.kind, child, view });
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
        fields = freeze(Object.fromEntries(["attributes", "properties", "events"].filter(name => own(update, name)).map(name => [name, update[name]])));
        const checked = Object.keys(fields).length ? normalize({ ...base, ...fields, children: [] }, adapters, path, source, new Set(), document.baseURI) : base;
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
    } else if (["component", "conditional"].includes(update.kind)) {
      child = prepareSparse(update.patch, before.view, [...path, update.kind], source);
      view = freeze({ ...base, view: child.view });
    } else invalid("This node requires a replacement patch");
    return freeze({ kind: update.kind, view, children, child, fields });
  }

  function applySparse(entry, update, parent, before) {
    if (!entry) return mount(update.view, parent, before);
    if (update.kind === "keep") { work.kept++; return entry; }
    work.patches++;
    if (update.kind === "replace") return patch(entry, update.view, parent, before);
    if (update.kind === "control" || update.kind === "form") {
      const previous = entry.view;
      entry = applySparse(entry, update.child, parent, before);
      if (update.kind === "control") {
        entry.view = { ...entry.view, control: previous.control };
        setControl(entry, update.view);
      }
      entry.view = update.view;
      return entry;
    }
    if (update.kind === "text") {
      if (entry.node.data !== update.view.value) entry.node.data = update.view.value;
    } else if (update.kind === "element" || update.kind === "fragment") {
      const target = update.kind === "element" ? entry.node : parent;
      const end = update.kind === "element" ? null : entry.end;
      if (update.kind === "element") {
        if (own(update.fields, "attributes")) { setAttributes(entry, update.view); work.fields++; }
        if (own(update.fields, "properties")) { setProperties(entry, update.view); work.fields++; }
        if (own(update.fields, "events")) { syncEvents(entry, update.view); work.fields++; }
      }
      const previous = entry.children;
      const components = new Map(previous.map(item => [componentKey(item.view), item]).filter(([key]) => key !== null));
      const retained = new Set();
      const matched = update.children.map((item, index) => {
        const key = componentKey(item.view);
        const candidate = key === null ? previous[index] : components.get(key);
        const old = candidate && !retained.has(candidate) && (key !== null || componentKey(candidate.view) === null) ? candidate : null;
        if (old) retained.add(old);
        return old;
      });
      for (const removed of previous) if (!retained.has(removed)) disposeEntry(removed);
      entry.children = update.children.map((item, index) => applySparse(matched[index], item, target, end));
      if (previous.length !== entry.children.length || entry.children.some((item, index) => item !== previous[index])) arrange(entry.children, target, end);
    } else if (update.kind === "keyed") {
      const old = new Map(entry.children.map(item => [item.key, item.entry]));
      const keys = new Set(update.children.map(item => item.key));
      for (const [key, removed] of old) if (!keys.has(key)) disposeEntry(removed);
      const desired = update.children.map(item => ({ key: item.key, entry: applySparse(old.get(item.key), item.patch, parent, entry.end) }));
      const reordered = desired.length !== entry.children.length || desired.some((item, index) => item.key !== entry.children[index].key || item.entry !== entry.children[index].entry);
      const sameKeys = old.size === desired.length && desired.every(item => old.has(item.key));
      if (reordered && sameKeys && options.composition !== "replace" && !canPreserve(parent, desired.map(item => item.entry)) && desired.some(item => hasComposition(item.entry))) {
        const byKey = new Map(desired.map(item => [item.key, item]));
        entry.children = entry.children.map(item => byKey.get(item.key));
        entry.pendingOrder = desired.map(item => item.key);
        pendingOrders.add(entry);
        notifyDraft();
      } else {
        entry.children = desired;
        entry.pendingOrder = null;
        pendingOrders.delete(entry);
        if (reordered) arrange(desired.map(item => item.entry), parent, entry.end);
      }
    } else entry.child = applySparse(entry.child, update.child, parent, entry.end);
    entry.view = update.view;
    return entry;
  }

  function expectedNodes(entry) {
    if (entry.node) return [entry.node];
    const children = entry.child ? [entry.child] : (entry.children ?? []).map((child) => child.entry ?? child);
    return [entry.start, ...children.flatMap(expectedNodes), entry.end];
  }

  function checkChildren(parent, entries, view) {
    const expected = entries.flatMap(expectedNodes);
    const actual = [...parent.childNodes];
    if (actual.length !== expected.length || actual.some((node, index) => node !== expected[index])) throw new DomError("detached-boundary", "Owned children were changed outside their renderer", view.path, view.source);
    const inspect = (entry) => {
      if (entry.kind === "element") checkChildren(entry.node, entry.children, entry.view);
      else {
        for (const child of entry.children ?? []) inspect(child.entry ?? child);
        if (entry.child) inspect(entry.child);
      }
    };
    for (const entry of entries) inspect(entry);
  }

  function checkAttached(entry, parent) {
    if (observer?.takeRecords().length) checkedStructure = null;
    if (observer && checkedStructure === entry) return;
    checkChildren(parent, [entry], entry.view);
    checkedStructure = entry;
  }

  function prepare(view) {
    ensureLive();
    if (view?.kind === "patch" && !current) throw new DomError("missing-patch-base", "A sparse patch needs a mounted view");
    const sparse = view?.kind === "patch" ? prepareSparse(view.patch, current.view, [], current.view.source) : null;
    const normalized = sparse?.view ?? normalize(view, adapters, [], null, new Set(), document.baseURI);
    validateComponents(normalized);
    templateContexts(normalized, { namespace: host.namespaceURI, tag: host.localName });
    if (current) checkAttached(current, host);
    prepareRawViews(normalized);
    const value = freeze({ view: normalized, patch: sparse, version });
    prepared.add(value);
    return value;
  }

  function prepareRawViews(view) {
    for (const raw of rawSummaries.get(view) ?? noRawViews) {
      if (rawValues.has(raw)) continue;
      try { rawValues.set(raw, prepareRawHtml(raw.raw, options.rawHtml, document.defaultView)); }
      catch (error) { throw new DomError(error.code ?? "raw-html-preparation", error.message, raw.path, raw.source, error); }
    }
  }

  function setRaw(entry, view) {
    const value = rawValues.get(view);
    if (!value) throw new DomError("raw-html-preparation", "Raw HTML was not prepared", view.path, view.source);
    rawEntries.add(entry);
    if (!entry.rawMounted || entry.rawText !== value.text) {
      entry.node.innerHTML = value.value;
      entry.rawText = value.text;
      entry.rawMounted = true;
    }
    entry.rawPending = false;
  }

  function preflightHydration(view, hydrationOptions = {}) {
    ensureLive();
    if (current) throw new HydrationError("already-mounted");
    const value = prepare(view);
    prepared.delete(value);
    const verified = verifyHydration(host, value.view, hydrationOptions);
    const token = freeze({ view: value.view, controls: freeze(verified.controls.map(freeze)), forms: freeze(verified.forms.map(freeze)),
      paths: freeze(hydrationPaths(value.view).map(freeze)), version });
    hydrationChecks.set(token, { verified, options: hydrationOptions });
    return token;
  }

  function prepareHydration(token, view) {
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

  function setupForeign(entry, adoption) {
    const view = entry.view;
    foreignEntries.add(entry);
    entry.api = freeze({ owner: view.owner ?? context?.root,
      onCleanup(fn) {
        if (!live(entry)) throw new DomError("inactive-foreign", "The foreign boundary is inactive", view.path, view.source);
        if (typeof fn !== "function") throw new DomError("invalid-cleanup", "A cleanup must be callable", view.path, view.source);
        return cleanup(entry, fn);
      },
      emit(message) {
        if (!live(entry) || !host.contains(entry.node)) return false;
        if (context?.enqueue) return context.enqueue({ target: entry.view.owner ?? context.root, message });
        options.enqueue?.(message, entry.view.owner);
        return true;
      },
      isLive: () => live(entry) && host.contains(entry.node),
    });
    try {
      entry.handle = (adoption ? view.implementation.hydrate ?? view.implementation.mount : view.implementation.mount)(entry.node, view.props, entry.api);
      cleanup(entry, () => view.implementation.dispose(entry.handle, entry.node));
      entry.hydrationPending = null;
    } catch (error) { disposeEntry(entry); throw error; }
  }

  function adoptEntry(entry, hydrationOptions) {
    if (entry.kind === "text") {
      if (!entry.node) {
        entry.node = document.createTextNode("");
        entry.parent.insertBefore(entry.node, entry.emptyBefore);
        delete entry.parent;
        delete entry.emptyBefore;
      }
      return;
    }
    if (entry.kind === "raw") { entry.rawPending = true; return; }
    if (entry.kind !== "element" && entry.kind !== "foreign") return;
    for (const name of Object.keys(entry.view.properties)) entry.defaults[name] = entry.node[name];
    if (entry.kind === "foreign") {
      entry.hydrationPending = "hydrate";
      return;
    }
    setupDraft(entry);
    if (entry.draft && entry.hydrationSnapshot) entry.draft.composing = entry.hydrationSnapshot.composition !== "inactive";
    delete entry.hydrationSnapshot;
    entry.controlMounted = hydrationOptions.drafts !== "replace";
    if (entry.node.localName === "form") {
      formEntries.add(entry);
      cleanup(entry, () => formEntries.delete(entry));
      setupForm(entry);
    }
    syncEvents(entry, entry.view);
  }

  function commitHydration(value, nextContext, beginCommit = () => {}) {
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
        if (entry.node.localName === "form") setupForm(entry);
        syncEvents(entry, entry.view);
      });
      nested(current, syncReset);
      nested(current, entry => { if (entry.rawPending) setRaw(entry, entry.view); });
      nested(current, entry => { if (entry.hydrationPending) setupForeign(entry, entry.hydrationPending === "hydrate"); });
      version++;
      return inspectDrafts();
    } catch (error) { hydrating = false; fail(error); throw error; }
  }

  function commit(value, nextContext) {
    ensureLive();
    if (!prepared.has(value) || value.version !== version) throw new DomError("stale-preparation", "The prepared view does not match this renderer state");
    prepared.delete(value);
    if (nextContext !== undefined) context = nextContext;
    try {
      if (current) checkAttached(current, host);
      else host.replaceChildren();
      current = cleanupGroup(() => value.patch ? applySparse(current, value.patch, host, null) : patch(current, value.view, host, null));
      nested(current, syncReset);
      version++;
      return inspectDrafts();
    } catch (error) { fail(error); throw error; }
  }

  function inspectDrafts() {
    return freeze({
      inputs: freeze([...drafts.values()].map(draftSnapshot)),
      orders: freeze([...pendingOrders].map((entry) => freeze({ identity: entry.view.identity, path: entry.view.path, rendered: freeze(entry.children.map((child) => child.key)), pending: freeze([...entry.pendingOrder]) }))),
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

  function draftSnapshot(draft) {
    return freeze({
      id: draft.id, path: draft.entry.view.path, composing: draft.composing, revision: draft.revision,
      value: draft.value, checked: draft.checked, selectedValues: freeze([...draft.selectedValues]), selection: draft.selection,
      capabilities: controlCapabilities(draft.entry.node), pending: draft.pending ? freeze({ ...draft.pending }) : null,
    });
  }

  function reconcileDrafts() {
    ensureLive();
    let changed = false;
    for (const entry of [...pendingOrders]) {
      if (entry.children.some((child) => hasComposition(child.entry))) continue;
      const children = new Map(entry.children.map((child) => [child.key, child]));
      entry.children = entry.pendingOrder.map((key) => children.get(key));
      arrange(entry.children.map((child) => child.entry), entry.start.parentNode, entry.end);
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
    prepare, commit, preflightHydration, prepareHydration, commitHydration, inspectDrafts, reconcileDrafts, inspectResources,
    inspectWork: () => freeze({ ...work }),
    dispose() {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      cleanupGroup(() => {
        if (current) disposeEntry(current);
        for (const entry of [...foreignEntries]) disposeEntry(entry);
        for (const entry of [...rawEntries]) disposeEntry(entry);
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
