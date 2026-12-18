import { createEarlyFormTracker, createRenderer, formOwnerKey } from "./dom.mjs";
import type { EarlyFormTracker, HostView, RendererOptions } from "./dom-types.mjs";
import { HydrationError } from "./hydration-dom.mjs";
import { decodeWasmView, type WasmBindingSender } from "./wasm-view.mjs";
import { adoptionMessages } from "./hydration-adoption.mjs";
import type { Owner } from "./effects.mjs";
import type { EventFileHandle } from "./event-snapshot.mjs";
import { ABI_VERSION, VIEW_FORMAT } from "./version.mjs";

export interface WasmHydration {
  readonly host: Element;
  readonly source: string;
  readonly paths: readonly (readonly string[])[];
  readonly tracker: EarlyFormTracker;
  readonly renderer?: ReturnType<typeof createRenderer>;
  connect?(view: unknown, send: WasmBindingSender, options: RendererOptions, decoded?: HostView): void;
  dispose(): void;
}

export function prepareWasmHydration(host: Element, maxBytes = 1048576, maxQueuedBindings = 1024, rendererOptions: RendererOptions = {}): WasmHydration | undefined {
  const root = host.getRootNode() as Document | ShadowRoot | Element;
  const envelopes = [...root.querySelectorAll("script[data-web-envelope]")]
    .filter(node => node.getAttribute("data-web-envelope") === host.id);
  if (!envelopes.length && !host.hasAttribute("data-web-root")) return undefined;
  if (!host.id || envelopes.length !== 1 || envelopes[0].getAttribute("type") !== "application/json") {
    throw new HydrationError("payload");
  }
  if ([...root.querySelectorAll("[id]")].filter(node => node.id === host.id).length + (root === host ? 1 : 0) !== 1) {
    throw new HydrationError("duplicate-root-id");
  }
  const source = envelopes[0].textContent ?? "";
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || source.length > maxBytes ||
      new TextEncoder().encode(source).length > maxBytes) throw new HydrationError("payload-size");
  let value: unknown;
  try { value = JSON.parse(source); }
  catch { throw new HydrationError("payload"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HydrationError("payload");
  const { identity, paths } = value as { identity?: unknown; paths?: unknown };
  if (!identity || typeof identity !== "object" || Array.isArray(identity)) throw new HydrationError("identity");
  const fields = identity as { [name: string]: unknown };
  for (const key of ["root", "build", "abi", "protocol", "schema", "template", "view"] as const) {
    if (typeof fields[key] !== "string" || !fields[key] || host.getAttribute(`data-web-${key}`) !== fields[key]) {
      throw new HydrationError(`identity-${key}`);
    }
  }
  if (fields.root !== host.id || fields.abi !== String(ABI_VERSION) || fields.protocol !== "1" ||
      fields.view !== String(VIEW_FORMAT)) throw new HydrationError("identity");
  if (!Array.isArray(paths) || paths.some(path => !Array.isArray(path) || path.some(part => typeof part !== "string"))) {
    throw new HydrationError("paths");
  }
  const tracker = createEarlyFormTracker(host);
  const bindings = (value as { bindings?: unknown }).bindings;
  if (bindings !== undefined) {
    try {
      return captureHydration(host, source, paths as string[][], bindings, tracker, maxQueuedBindings, rendererOptions);
    } finally {
      tracker.dispose();
    }
  }
  return Object.freeze({ host, source, paths: Object.freeze(paths.map(path => Object.freeze([...path]))),
    tracker, dispose: () => tracker.dispose() });
}


type Fields = { [name: string]: unknown };

function canonical(value: unknown): string {
  const ordered = (value: unknown): unknown => Array.isArray(value) ? value.map(ordered) :
    value !== null && typeof value === "object" ? Object.fromEntries(Object.entries(value)
      .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
      .map(([key, value]) => [key, ordered(value)])) : value;
  return JSON.stringify(ordered(value));
}

function viewOwners(input: unknown, owners: Map<string, Owner>): unknown {
  const view = input as Fields;
  const output = { ...view };
  if (view.owner !== undefined) {
    const owner = view.owner as Owner;
    const path = canonical(owner.path ?? []);
    const previous = owners.get(path);
    if (previous && formOwnerKey(previous) !== formOwnerKey(owner)) throw new HydrationError("owner");
    owners.set(path, owner);
    delete output.owner;
  }
  if (view.control !== undefined) {
    const control = {...view.control as Fields};
    delete control.serial;
    delete control.revision;
    output.control = control;
  }
  const child = (input: unknown) => viewOwners(input, owners);
  if (view.kind === "element" || view.kind === "fragment") output.children = (view.children as unknown[]).map(child);
  else if (view.kind === "keyed") output.children = (view.children as Fields[]).map(entry => ({ ...entry, view: child(entry.view) }));
  else if (view.kind === "conditional") {
    output.whenTrue = child(view.whenTrue);
    output.whenFalse = child(view.whenFalse);
  } else if (view.kind === "component" || view.kind === "located") output.view = child(view.view);
  return output;
}

function captureHydration(host: Element, source: string, paths: readonly (readonly string[])[],
  bindings: unknown, tracker: EarlyFormTracker, maximum: number, rendererOptions: RendererOptions): WasmHydration {
  if (!Number.isSafeInteger(maximum) || maximum <= 0) throw new RangeError("Invalid startup binding limit");
  const pending: string[] = [];
  const files = new Map<number, {file?: File; owner?: Owner; handle?: EventFileHandle}>();
  const owners = new Map<string, Owner>();
  let nextFile = 1;
  let failure: unknown;
  let connected = false;
  let disposed = false;
  let deliver: WasmBindingSender | undefined;
  let retainFile: RendererOptions["retainFile"];
  const fail = (error: unknown) => { failure ??= error; };
  const send: WasmBindingSender = input => {
    if (disposed) return;
    if (deliver) return deliver(input);
    if (failure) throw failure;
    if (pending.length >= maximum) {
      failure = new RangeError("Startup bindings exceed the queue limit");
      throw failure;
    }
    pending.push(input);
  };
  const retain: NonNullable<RendererOptions["retainFile"]> = (file, owner) => {
    if (retainFile) return retainFile(file, owner);
    for (const [slot, entry] of files) if (entry.file === file && formOwnerKey(entry.owner) === formOwnerKey(owner)) {
      return {slot, generation: 0};
    }
    if (files.size >= 4096) throw new RangeError("Startup files exceed the retention limit");
    const slot = nextFile++;
    files.set(slot, {file, owner});
    return {slot, generation: 0};
  };
  const renderer = createRenderer(host, {...rendererOptions, deferResources: true, onError: fail, retainFile: retain});
  let expected: string;
  try {
    const view = decodeWasmView(bindings, send, {onError: fail});
    expected = canonical(viewOwners(bindings, owners));
    const token = renderer.preflightHydration(view, {tracker, drafts: "adopt"});
    if (canonical(token.paths) !== canonical(paths)) throw new HydrationError("paths");
    adoptionMessages(token);
    renderer.commitHydration(renderer.prepareHydration(token, view));
  } catch (error) {
    renderer.dispose({preserveDom: true});
    throw error;
  }
  return Object.freeze({host, source, paths, tracker, renderer,
    connect(actual: unknown, nextSend: WasmBindingSender, options: RendererOptions, decoded?: HostView) {
      if (disposed || connected) throw new HydrationError("startup-state");
      if (failure) throw failure;
      const currentOwners = new Map<string, Owner>();
      if (canonical(viewOwners(actual, currentOwners)) !== expected) throw new HydrationError("bindings");
      const currentOwner = (owner: Owner | undefined): Owner | undefined => {
        if (!owner) return undefined;
        const current = currentOwners.get(canonical(owner.path ?? []));
        if (!current) throw new HydrationError("owner");
        return current;
      };
      const ownerKeys = new Map([...owners.values()].map(owner => [formOwnerKey(owner), formOwnerKey(currentOwner(owner))]));
      const fileList = (values: unknown) => (values as Fields[] | undefined)?.map(value => {
        const handle = value.handle as EventFileHandle | null;
        if (!handle) return value;
        const file = files.get(handle.slot);
        if (!file || handle.generation !== 0 || !options.retainFile) throw new HydrationError("file");
        if (!file.handle) throw new HydrationError("file");
        return {...value, handle: file.handle};
      });
      const event = (value: Fields): Fields => ({...value, files: fileList(value.files),
        clipboard: value.clipboard ? {...value.clipboard as Fields, files: fileList((value.clipboard as Fields).files)} : null,
        dataTransfer: value.dataTransfer ? {...value.dataTransfer as Fields, files: fileList((value.dataTransfer as Fields).files)} : null});
      const control = (value: Fields): Fields => ({...value,
        snapshot: {...value.snapshot as Fields, files: fileList((value.snapshot as Fields).files)}});
      const translate = (input: string): string => {
        const value = JSON.parse(input) as Fields;
        const payload = value.payload as Fields;
        if (value.kind === "event") value.payload = event(payload);
        else if (value.kind === "immediate") value.payload = {...payload, event: event(payload.event as Fields)};
        else if (value.kind === "control") value.payload = control(payload);
        else if (value.kind === "form") value.payload = {...payload,
          controls: (payload.controls as Fields[]).map(entry => ({...entry,
            ...(entry.owner === undefined ? {} : {owner: ownerKeys.get(entry.owner as string)}),
            observation: control(entry.observation as Fields)}))};
        return JSON.stringify(value);
      };
      for (const file of files.values()) {
        if (!options.retainFile || !file.file) throw new HydrationError("file");
        file.handle = options.retainFile(file.file, currentOwner(file.owner));
        delete file.file;
      }
      deliver = input => nextSend(translate(input));
      retainFile = options.retainFile;
      for (const input of pending.splice(0)) deliver(input);
      renderer.activateResources(decoded ?? decodeWasmView(actual, nextSend, {onError: options.onError}), options);
      connected = true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      tracker.dispose();
      renderer.dispose({preserveDom: !connected});
      files.clear();
      pending.length = 0;
    },
  });
}
