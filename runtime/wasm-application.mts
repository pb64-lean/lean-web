import type { EventFileHandle } from "./event-snapshot.mjs";
import { createRenderer } from "./dom.mjs";
import { createRouter } from "./router.mjs";
import type { WasmNavigation } from "./wasm-route.mjs";
export { startDocumentStream } from "./document-stream.mjs";
export { startWasmIslands } from "./wasm-islands.mjs";
export { createWasmResources } from "./wasm-resources.mjs";
export { createWasmNavigation } from "./wasm-route.mjs";
export { createWasmWindow } from "./wasm-window.mjs";
import { createDialogManager, type DialogDescription } from "./dialogs.mjs";
import { decodeRouteSchema, matchesRouteSchema } from "./route-schema.mjs";
import type { RouteSchema } from "./route-schema.mjs";
import { createWasmViewDecoder } from "./wasm-view.mjs";
import {createBindingCaptures} from "./binding-captures.mjs";
import { WasmViewStore, WasmViewBaseError } from "./wasm-view-update.mjs";
import { diffWasmView } from "./wasm-view-patch.mjs";
import type { RendererOptions } from "./dom-types.mjs";
import { adoptionMessages } from "./hydration-adoption.mjs";
import { HydrationError } from "./hydration-dom.mjs";
import { prepareWasmHydration, type WasmHydration } from "./wasm-hydration.mjs";
export { prepareWasmHydration } from "./wasm-hydration.mjs";

interface ApplicationFrame<View = unknown, Output = unknown> {
  readonly revision: string;
  readonly view: View;
  readonly outputs: readonly Output[];
}

interface ApplicationClientOptions<View, Output> {
  readonly root: ParentNode;
  readonly onFrame: (frame: ApplicationFrame<View, Output>) => void;
  readonly recoverView?: (frame: ApplicationFrame<View, Output>, error: unknown) => {readonly payload: unknown; decode(payload: unknown): View} | null;
  readonly onOutput: (output: Output, frame: ApplicationFrame<View, Output>) => void;
  readonly onError: (error: unknown) => void;
  readonly maxQueuedCommands?: number;
  readonly maxWaitingCompletions?: number;
  readonly maxJsonChars?: number;
  readonly maxSubscriptions?: number;
  readonly maxEffects?: number;
  readonly maxResourceScopes?: number;
  readonly maxOutputs?: number;
}

interface ApplicationClient<View, Output> {
  readonly canControl?: boolean;
  readonly canQuerySync?: boolean;
  querySync?(payload: unknown): unknown;
  control?(payload: unknown): Promise<unknown>;
  initialize(payload: unknown): Promise<ApplicationFrame<View, Output>>;
  dispatch(payload: unknown): Promise<ApplicationFrame<View, Output>>;
  dispose(reason?: unknown): Promise<void>;
  retainFile?(file: File, resourceScope?: string | null): EventFileHandle;
}

export interface WasmApplicationBootstrap<View = unknown, Output = unknown> {
  createClient(options: ApplicationClientOptions<View, Output>): ApplicationClient<View, Output>;
  readonly runtimeInfo?: WasmApplicationRuntimeInfo;
  close(): void | Promise<void>;
}

export interface WasmApplicationRuntimeInfo {
  readonly leanVersion: string;
  readonly target: string;
  readonly wordBits: number;
  readonly memoryBytes: number;
  readonly threads: boolean;
  readonly moduleCount: number;
  readonly revision: string;
  readonly execution: "main" | "worker";
}

export interface WasmApplicationView {
  readonly html: unknown;
  readonly bindingGeneration: string;
  readonly maxRetainedViews: number;
  readonly host: string;
  readonly title: string;
  readonly dialogs: readonly DialogDescription[];
  readonly routeFocus: string;
  readonly routes: WasmRoutePolicy;
  readonly keyboardRules: readonly KeyboardRule[];
  readonly preferenceKeys: readonly string[];
  readonly modalBackground: string;
  readonly modalBodyClass: string;
}

export type WasmRouteSegment = {readonly kind: "literal"; readonly value: string} |
  {readonly kind: "parameter"};
export interface WasmRoutePattern {
  readonly segments: readonly WasmRouteSegment[];
  readonly allowRemainder: boolean;
}
export type WasmRoutePolicy = {readonly kind: "any"} |
  {readonly kind: "patterns"; readonly patterns: readonly WasmRoutePattern[]} |
  {readonly kind: "schema"; readonly schema: RouteSchema};

interface KeyboardRule {
  readonly keys: readonly string[];
  readonly control: boolean | null;
  readonly metaKey: boolean | null;
  readonly alt: boolean | null;
  readonly shift: boolean | null;
  readonly editing: boolean | null;
  readonly composing: boolean | null;
  readonly repeated: boolean | null;
  readonly preventDefault: boolean;
  readonly stopPropagation: boolean;
}

export type WasmClientCommand =
  {readonly kind: "focus"; readonly selector: string} |
  {readonly kind: "navigate"; readonly path: string} |
  {readonly kind: "store"; readonly key: string; readonly value: string};



export interface WasmBrowserApplicationOptions {
  readonly host?: string | Element;
  readonly documentOwner?: boolean;
  readonly signal?: AbortSignal;
  readonly window?: Window & Pick<typeof globalThis, "Date" | "URL">;
  readonly maxQueuedCommands?: number;
  readonly maxWaitingCompletions?: number;
  readonly maxJsonChars?: number;
  readonly maxSubscriptions?: number;
  readonly maxEffects?: number;
  readonly maxResourceScopes?: number;
  readonly maxOutputs?: number;
  readonly onError?: (error: unknown) => void;
  readonly hydration?: WasmHydration;
  readonly navigation?: WasmNavigation;
  readonly renderer?: Pick<RendererOptions, "foreignAdapters" | "rawHtml" | "immediateRegistry" | "movement" | "composition" | "retainFile" | "resolveResourceUrl">;
  readonly maxCapturedBindings?: number;
}

export type WasmRendererOptions = NonNullable<WasmBrowserApplicationOptions["renderer"]>;

function mergeRegistries<Value>(registries: readonly (Map<string, Value> | { [name: string]: Value } | undefined)[]): Map<string, Value> {
  const result = new Map<string, Value>();
  for (const registry of registries) {
    for (const [name, value] of registry instanceof Map ? registry : Object.entries(registry ?? {})) {
      if (result.has(name)) throw new TypeError(`duplicate renderer registration ${name}`);
      result.set(name, value);
    }
  }
  return result;
}

export function combineWasmRendererOptions(modules: readonly (WasmRendererOptions | undefined)[]): WasmRendererOptions {
  const result: WasmRendererOptions = {
    foreignAdapters: mergeRegistries(modules.map(module => module?.foreignAdapters)),
    immediateRegistry: mergeRegistries(modules.map(module => module?.immediateRegistry)),
    rawHtml: { sanitizers: mergeRegistries(modules.map(module => module?.rawHtml?.sanitizers)) },
  };
  for (const module of modules) {
    for (const key of ["movement", "composition", "resolveResourceUrl"] as const) {
      if (module?.[key] === undefined) continue;
      if (result[key] !== undefined && result[key] !== module[key]) throw new TypeError(`conflicting renderer option ${key}`);
      Object.assign(result, { [key]: module[key] });
    }
    for (const key of ["trustedTypesPolicy", "requireTrustedTypes"] as const) {
      if (module?.rawHtml?.[key] === undefined) continue;
      if (result.rawHtml![key] !== undefined && result.rawHtml![key] !== module.rawHtml[key]) throw new TypeError(`conflicting raw HTML option ${key}`);
      Object.assign(result.rawHtml!, { [key]: module.rawHtml[key] });
    }
  }
  return result;
}

export function decodeWasmApplicationView(input: unknown): WasmApplicationView {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new TypeError("The Wasm application view must be an object");
  const value = input as { [name: string]: unknown };
  const text = (name: string) => {
    const field = value[name];
    if (typeof field !== "string") throw new TypeError(`The Wasm application view field ${name} must be text`);
    return field;
  };
  const naturalText = (name: string) => {
    const field = text(name);
    if (!/^(0|[1-9][0-9]*)$/.test(field)) {
      throw new TypeError(`The Wasm application view field ${name} must be a natural decimal string`);
    }
    return field;
  };
  if (!Array.isArray(value.dialogs) || !Array.isArray(value.keyboardRules) || !Array.isArray(value.preferenceKeys)) {
    throw new TypeError("The Wasm application view arrays are invalid");
  }
  const dialogs = value.dialogs.map((input, index) => {
    if (input === null || typeof input !== "object" || Array.isArray(input)) throw new TypeError(`Dialog ${index} must be an object`);
    const dialog = input as { [name: string]: unknown };
    for (const name of ["key", "selector", "initialFocus", "fallbackFocus"]) {
      if (typeof dialog[name] !== "string") throw new TypeError(`Dialog ${index} field ${name} must be text`);
    }
    return dialog as unknown as DialogDescription;
  });
  const keyboardRules = value.keyboardRules.map((input, index) => {
    if (input === null || typeof input !== "object" || Array.isArray(input)) throw new TypeError(`Keyboard rule ${index} must be an object`);
    const rule = input as { [name: string]: unknown };
    if (!Array.isArray(rule.keys) || rule.keys.length === 0 || !rule.keys.every(key => typeof key === "string")) {
      throw new TypeError(`Keyboard rule ${index} keys must be a nonempty text array`);
    }
    for (const name of ["control", "metaKey", "alt", "shift", "editing", "composing", "repeated"]) {
      if (rule[name] !== null && typeof rule[name] !== "boolean") throw new TypeError(`Keyboard rule ${index} field ${name} must be boolean or null`);
    }
    for (const name of ["preventDefault", "stopPropagation"]) {
      if (typeof rule[name] !== "boolean") throw new TypeError(`Keyboard rule ${index} field ${name} must be boolean`);
    }
    return rule as unknown as KeyboardRule;
  });
  if (!value.preferenceKeys.every(item => typeof item === "string")) throw new TypeError("Preference keys must be text");
  const routes = decodeWasmRoutePolicy(value.routes);
  const bindingGeneration = naturalText("bindingGeneration");
  const maxRetainedViewsText = naturalText("maxRetainedViews");
  const maxRetainedViews = Number(maxRetainedViewsText);
  if (!Number.isSafeInteger(maxRetainedViews) || maxRetainedViews <= 0) {
    throw new TypeError("The Wasm application retained view limit must be a positive safe integer");
  }
  return Object.freeze({
    html: value.html,
    bindingGeneration,
    maxRetainedViews,
    host: text("host"),
    title: text("title"),
    dialogs: Object.freeze(dialogs),
    routeFocus: text("routeFocus"),
    routes,
    keyboardRules: Object.freeze(keyboardRules),
    preferenceKeys: Object.freeze([...value.preferenceKeys] as string[]),
    modalBackground: text("modalBackground"),
    modalBodyClass: text("modalBodyClass"),
  });
}

export function decodeWasmClientCommand(input: unknown): WasmClientCommand {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new TypeError("A Wasm client command must be an object");
  const value = input as { [name: string]: unknown };
  const exact = (fields: readonly string[]) => {
    const names = Object.keys(value);
    if (names.length !== fields.length || names.some(name => !fields.includes(name))) {
      throw new TypeError("A Wasm client command contains an unknown or missing field");
    }
  };
  if (value.kind === "focus") {
    exact(["kind", "selector"]);
    if (typeof value.selector !== "string") throw new TypeError("A Wasm focus command selector must be text");
    return value as WasmClientCommand;
  }
  if (value.kind === "navigate") {
    exact(["kind", "path"]);
    if (typeof value.path !== "string") throw new TypeError("A Wasm navigate command path must be text");
    return value as WasmClientCommand;
  }
  if (value.kind === "store") {
    exact(["kind", "key", "value"]);
    if (typeof value.key !== "string" || typeof value.value !== "string") {
      throw new TypeError("A Wasm store command key and value must be text");
    }
    return value as WasmClientCommand;
  }
  throw new TypeError("A Wasm client command kind is unsupported");
}

export function decodeWasmRoutePolicy(input: unknown): WasmRoutePolicy {
  if (input === null || typeof input !== "object" || Array.isArray(input)) {
    throw new TypeError("The Wasm route policy must be an object");
  }
  const value = input as { [name: string]: unknown };
  const exact = (subject: { [name: string]: unknown }, fields: readonly string[], label: string) => {
    const names = Object.keys(subject);
    if (names.length !== fields.length || names.some(name => !fields.includes(name))) {
      throw new TypeError(`${label} contains an unknown or missing field`);
    }
  };
  if (value.kind === "any") {
    exact(value, ["kind"], "The Wasm route policy");
    return Object.freeze({ kind: "any" });
  }
  if (value.kind === "schema") {
    exact(value, ["kind", "schema"], "The Wasm route policy");
    return Object.freeze({ kind: "schema", schema: decodeRouteSchema(value.schema) });
  }
  if (value.kind !== "patterns" || !Array.isArray(value.patterns)) {
    throw new TypeError("The Wasm route policy kind is unsupported");
  }
  exact(value, ["kind", "patterns"], "The Wasm route policy");
  const patterns = value.patterns.map((input, patternIndex) => {
    if (input === null || typeof input !== "object" || Array.isArray(input)) {
      throw new TypeError(`Route pattern ${patternIndex} must be an object`);
    }
    const pattern = input as { [name: string]: unknown };
    exact(pattern, ["segments", "allowRemainder"], `Route pattern ${patternIndex}`);
    if (!Array.isArray(pattern.segments) || typeof pattern.allowRemainder !== "boolean") {
      throw new TypeError(`Route pattern ${patternIndex} is invalid`);
    }
    const segments = pattern.segments.map((input, segmentIndex): WasmRouteSegment => {
      if (input === null || typeof input !== "object" || Array.isArray(input)) {
        throw new TypeError(`Route pattern ${patternIndex} segment ${segmentIndex} must be an object`);
      }
      const segment = input as { [name: string]: unknown };
      if (segment.kind === "parameter") {
        exact(segment, ["kind"], `Route pattern ${patternIndex} segment ${segmentIndex}`);
        return Object.freeze({ kind: "parameter" });
      }
      if (segment.kind === "literal" && typeof segment.value === "string" &&
          segment.value.length > 0 && !segment.value.includes("/") && ![".", ".."].includes(segment.value)) {
        exact(segment, ["kind", "value"], `Route pattern ${patternIndex} segment ${segmentIndex}`);
        return Object.freeze({ kind: "literal", value: segment.value });
      }
      throw new TypeError(`Route pattern ${patternIndex} segment ${segmentIndex} is invalid`);
    });
    return Object.freeze({ segments: Object.freeze(segments), allowRemainder: pattern.allowRemainder });
  });
  return Object.freeze({ kind: "patterns", patterns: Object.freeze(patterns) });
}

export function isWasmRouteAccepted(policy: WasmRoutePolicy, target: string): boolean {
  if (policy.kind === "any") return true;
  if (policy.kind === "schema") return matchesRouteSchema(policy.schema, target);
  const path = target.split("?", 1)[0];
  if (!path.startsWith("/")) return false;
  let segments: string[];
  try { segments = path === "/" ? [] : path.slice(1).split("/").map(decodeURIComponent); }
  catch { return false; }
  if (segments.some(segment => segment.length === 0 || segment.includes("/") || segment === "." || segment === "..")) return false;
  return policy.patterns.some(pattern =>
    (pattern.allowRemainder || pattern.segments.length === segments.length) &&
    pattern.segments.length <= segments.length &&
    pattern.segments.every((expected, index) =>
      expected.kind === "parameter" ? segments[index].length > 0 : expected.value === segments[index]));
}

export function decodeWasmRuntimeInfo(input: WasmApplicationRuntimeInfo | undefined): WasmApplicationRuntimeInfo | null {
  if (input === undefined) return null;
  for (const field of ["leanVersion", "target", "revision"] as const) {
    if (typeof input[field] !== "string") throw new TypeError(`Wasm runtime information ${field} must be text`);
  }
  for (const field of ["wordBits", "memoryBytes", "moduleCount"] as const) {
    if (!Number.isSafeInteger(input[field]) || input[field] < 0) {
      throw new TypeError(`Wasm runtime information ${field} must be a non-negative safe integer`);
    }
  }
  if (typeof input.threads !== "boolean" || !["main", "worker"].includes(input.execution)) {
    throw new TypeError("Wasm runtime information contains an invalid field");
  }
  return Object.freeze({ ...input });
}

export async function startWasmBrowserApplication(
  bootstrap: WasmApplicationBootstrap<WasmApplicationView, WasmClientCommand>,
  options: WasmBrowserApplicationOptions = {},
) {
  const window = options.window ?? globalThis.window;
  const document = window.document;
  const hostSelector = typeof options.host === "string" ? options.host : "#app";
  const host = typeof options.host === "object" ? options.host : document.querySelector(hostSelector);
  const documentOwner = options.documentOwner ?? true;
  if (options.signal?.aborted) throw options.signal.reason;
  if (host === null) throw new Error(`The Wasm application host ${hostSelector} is missing`);
  let hydration = options.hydration;
  if (hydration && hydration.host !== host) throw new HydrationError("root");
  let disposed = false;
  const shutdownCancellation = (error: unknown): boolean => {
    if (!(error instanceof Error) || !("code" in error)) return false;
    return (error.name === "ApplicationQueueError" && error.code === "disposed") ||
      (error.name === "WorkerProtocolError" && (error.code === "closed" || error.code === "shutdown-timeout"));
  };
  const report = (error: unknown) => {
    if (disposed && shutdownCancellation(error)) return;
    try {
      if (options.onError) options.onError(error);
      else console.error(error);
    } catch {}
  };
  const rendererOptions: RendererOptions = { ...options.renderer, onError: report,
    onBoundaryError(error, owner) {
      const message = { kind: "hostError", owner: owner ? {
        session: String(owner.session), generation: String(owner.generation), path: owner.path ?? [],
      } : null, message: error instanceof Error ? error.message : String(error) };
      if (awaitingActivation) initialHostErrors.push(message);
      else void client.dispatch(message).catch(report);
    },
    retainFile: options.renderer?.retainFile ?? ((file, owner) => {
      if (!client.retainFile) throw new Error("The application client cannot retain files");
      return client.retainFile(file, owner
        ? `component:${owner.session}:${owner.generation}` : "component:root");
    }),
  };
  let renderer: ReturnType<typeof createRenderer>;
  let dialogs: ReturnType<typeof createDialogManager>;
  let currentView: WasmApplicationView | undefined;
  let version = 0;
  let awaitingActivation = true;
  let hydrated = false;
  let initialBindingError: Error | undefined;
  const initialBindings: { generation: string; value: unknown }[] = [];
  const initialHostErrors: { kind: string; owner: unknown; message: string }[] = [];
  let router: ReturnType<typeof createRouter<string>> | undefined;
  let stopRouter: (() => void) | undefined;
  const waitingOutputs: WasmClientCommand[] = [];
  const runtime = decodeWasmRuntimeInfo(bootstrap.runtimeInfo);
  const query = (selector: string) => selector ? (documentOwner ? document : host).querySelector<HTMLElement>(selector) : null;
  const afterCommit = (callback: () => void) => {
    const expected = version;
    window.queueMicrotask(() => { if (!disposed && expected === version) callback(); });
  };
  const environment = (path = window.location.pathname + window.location.search, initial = false) => {
    const now = new window.Date();
    return { path, year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(), runtime,
      hostId: host.id, bootstrap: initial ? hydration?.source ?? null : null };
  };
  let client: ApplicationClient<WasmApplicationView, WasmClientCommand>;
  let bindingGeneration = "0";
  const captures = createBindingCaptures({
    canControl: () => client.canControl ?? true,
    control: payload => {
      if (!client.control) return Promise.reject(new Error("The application client cannot retain browser bindings"));
      return client.control(payload);
    },
    dispatch: payload => client.dispatch(payload),
  }, options.maxCapturedBindings ?? 1024, report);
  let acknowledgement: Promise<void> | undefined;
  let acknowledgementRetry: ReturnType<typeof setTimeout> | undefined;
  let acknowledgeGeneration = "0";
  let acknowledgedGeneration = "0";
  const acknowledge = () => {
    if (!client.control || acknowledgement || disposed || acknowledgeGeneration === acknowledgedGeneration) return;
    const generation = acknowledgeGeneration;
    acknowledgement = client.control({kind: "presented", generation}).then(() => {
      acknowledgedGeneration = generation;
    }).catch(error => {
      if (!disposed && error !== null && typeof error === "object" && "code" in error && error.code === "overflow") {
        acknowledgementRetry ??= setTimeout(() => {acknowledgementRetry = undefined; acknowledge();}, 10);
      } else if (!disposed) report(error);
    }).finally(() => {
      acknowledgement = undefined;
      if (acknowledgedGeneration === generation && acknowledgeGeneration !== generation) acknowledge();
    });
  };
  const sendAt = (generation: string, payload: string) => {
    const queuedLimit = options.maxQueuedCommands ?? 1024;
    const binding = {generation, value: JSON.parse(payload) as unknown};
    if (awaitingActivation) {
      if (initialBindings.length >= queuedLimit) {
        initialBindingError = new RangeError("Initial application bindings exceed the queue limit");
        throw initialBindingError;
      }
      initialBindings.push(binding);
      return;
    }
    return client.dispatch({kind: "binding", ...binding});
  };
  const captureSender = () => {
    const generation = bindingGeneration;
    return (payload: string) => sendAt(generation, payload);
  };
  const views = new WasmViewStore(createWasmViewDecoder(payload => sendAt(bindingGeneration, payload), {
    onError: report, captureSender,
    captureBinding: (binding, once) => captures.capture(bindingGeneration, binding, once),
    ...(runtime?.execution === "main" ? {selectImmediate(binding: string, event: unknown) {
      if (!client.canQuerySync || !client.querySync) throw new Error("Synchronous Lean queries are unavailable");
      return client.querySync({kind: "immediate", generation: bindingGeneration, binding, event});
    }} : {}),
  }));
  const present = (value: WasmApplicationView) => {
    if (typeof options.host !== "object" && value.host !== hostSelector) throw new Error(`Lean selected host ${value.host}, but the browser entry uses ${hostSelector}`);
    if (typeof options.host === "object" && !host.matches(value.host)) throw new Error(`The application host does not match ${value.host}`);
    const queuedLimit = options.maxQueuedCommands ?? 1024;
    if (queuedLimit + 1 > value.maxRetainedViews) {
      throw new RangeError(`The Wasm application retains ${value.maxRetainedViews} binding views, but its browser queue requires ${queuedLimit + 1}`);
    }
    const prepared = views.prepare(value.html, value.bindingGeneration);
    const view = prepared.view;
    renderer.flushPendingResets();
    const previousGeneration = bindingGeneration;
    bindingGeneration = value.bindingGeneration;
    try {
      if (hydration?.connect && !hydrated) {
        hydration.connect(prepared.source, captureSender(), rendererOptions, view);
        if (initialBindingError) throw initialBindingError;
        hydrated = true;
      } else if (hydration && !hydrated) {
        const token = renderer.preflightHydration(view, { tracker: hydration.tracker, drafts: "adopt" });
        if (JSON.stringify(token.paths) !== JSON.stringify(hydration.paths)) throw new HydrationError("paths");
        adoptionMessages(token);
        if (initialBindingError) throw initialBindingError;
        renderer.commitHydration(renderer.prepareHydration(token, view));
        hydrated = true;
        hydration.dispose();
      } else if (prepared.previous === undefined) renderer.commit(renderer.prepare(view));
      else renderer.commit(renderer.prepare({kind: "patch", patch: diffWasmView(prepared.previous, view)}));
      prepared.commit();
    } catch (error) { bindingGeneration = previousGeneration; throw error; }
    version++;
    if (documentOwner) document.title = value.title;
    currentView = value;
    captures.retryReleases();
    acknowledgeGeneration = bindingGeneration;
    acknowledge();
    dialogs.update(value.dialogs, documentOwner ? value.modalBackground : "", documentOwner ? value.modalBodyClass : "");
  };
  const execute = (input: WasmClientCommand) => {
    const command = decodeWasmClientCommand(input);
    switch (command.kind) {
      case "focus": afterCommit(() => query(command.selector)?.focus()); break;
      case "navigate": {
        if (!documentOwner) { report(new Error("Island navigation requires a document-owned router")); break; }
        if (router === undefined) waitingOutputs.push(command);
        else {
          const result = router.navigate(command.path);
          if (!result.ok) report(result.error);
        }
        break;
      }
      case "store":
        try { window.localStorage.setItem(command.key, command.value); } catch {}
        break;
      default: throw new Error("Unknown Wasm client command");
    }
  };
  const createClient = () => bootstrap.createClient({
    root: host,
    maxQueuedCommands: options.maxQueuedCommands,
    maxWaitingCompletions: options.maxWaitingCompletions,
    maxJsonChars: options.maxJsonChars,
    maxSubscriptions: options.maxSubscriptions,
    maxEffects: options.maxEffects,
    maxResourceScopes: options.maxResourceScopes,
    maxOutputs: options.maxOutputs,
    onFrame: frame => { if (!disposed) present(decodeWasmApplicationView(frame.view)); },
    recoverView: (_frame, error) => error instanceof WasmViewBaseError ? {
      payload: {kind: "resync"},
      decode: payload => {
        const full = decodeWasmApplicationView(payload);
        if (full.html !== null && typeof full.html === "object" && "kind" in full.html && full.html.kind === "viewPatch") {
          throw new TypeError("A full view recovery cannot contain a patch");
        }
        return payload as WasmApplicationView;
      },
    } : null,
    onOutput: output => { if (!disposed) execute(output); },
    onError: report,
  });
  const keydown = (event: KeyboardEvent) => {
    if (disposed) return;
    const keyboard = {
      key: event.key, control: event.ctrlKey, metaKey: event.metaKey, alt: event.altKey,
      shift: event.shiftKey, editing: Boolean((event.target as Element | null)?.closest?.("input,textarea,select") ||
        (event.target as HTMLElement | null)?.isContentEditable),
      composing: event.isComposing, repeated: event.repeat,
    };
    const rule = currentView?.keyboardRules.find(candidate => candidate.keys.includes(keyboard.key) &&
      (candidate.control === null || candidate.control === keyboard.control) &&
      (candidate.metaKey === null || candidate.metaKey === keyboard.metaKey) &&
      (candidate.alt === null || candidate.alt === keyboard.alt) &&
      (candidate.shift === null || candidate.shift === keyboard.shift) &&
      (candidate.editing === null || candidate.editing === keyboard.editing) &&
      (candidate.composing === null || candidate.composing === keyboard.composing) &&
      (candidate.repeated === null || candidate.repeated === keyboard.repeated));
    if (!rule || !currentView) return;
    if (rule.preventDefault) event.preventDefault();
    if (rule.stopPropagation) event.stopPropagation();
    void client.dispatch({
      kind: "keyboard",
      generation: currentView.bindingGeneration,
      value: keyboard,
    }).catch(report);
  };
  const releaseBrowser = () => {
    hydration?.dispose();
    (documentOwner ? document : host).removeEventListener("keydown", keydown as EventListener, true);
    options.signal?.removeEventListener("abort", aborted);
    window.removeEventListener("pagehide", pagehide);
    stopRouter?.();
    options.navigation?.disconnect();
    router?.dispose();
    dialogs?.dispose();
    renderer?.dispose();
  };
  let closing: Promise<void> | undefined;
  const dispose = (reason?: unknown): Promise<void> => {
    if (closing) return closing;
    disposed = true;
    captures.dispose();
    if (acknowledgementRetry !== undefined) clearTimeout(acknowledgementRetry);
    closing = Promise.resolve().then(async () => {
      releaseBrowser();
      const graceful = client?.dispose(reason);
      if (bootstrap.runtimeInfo?.execution === "worker") {
        const results = await Promise.allSettled([
          graceful,
          Promise.resolve().then(() => bootstrap.close()),
        ]);
        if (results[1].status === "rejected") throw results[1].reason;
        if (results[0].status === "rejected" && !shutdownCancellation(results[0].reason)) throw results[0].reason;
        return;
      }
      try { await graceful; }
      finally { await bootstrap.close(); }
    });
    return closing;
  };
  const aborted = () => { void dispose(options.signal?.reason).catch(report); };
  const pagehide = (event: PageTransitionEvent) => { if (!event.persisted) void dispose().catch(report); };
  try {
    hydration ??= prepareWasmHydration(host, undefined, undefined, options.renderer);
    renderer = hydration?.renderer ?? createRenderer(host, rendererOptions);
    dialogs = createDialogManager(host);
    client = createClient();
    options.signal?.throwIfAborted();
    options.signal?.addEventListener("abort", aborted, {once: true});
    await client.initialize(environment(undefined, true));
    options.signal?.throwIfAborted();
    if (initialBindingError) throw initialBindingError;
    while (initialHostErrors.length) {
      const errors = initialHostErrors.splice(0);
      for (const error of errors) await client.dispatch(error);
    }
    if (documentOwner) {
    router = createRouter(window, {
      host,
      deferHistory: true,
      parse: path => isWasmRouteAccepted(currentView!.routes, path)
        ? { ok: true, value: path }
        : { ok: false, error: new Error(`Unsupported application route ${path}`) },
      focus: () => query(currentView?.routeFocus ?? ""),
      onError: report,
    });
    let initialRoute = true;
    stopRouter = router.subscribe(location => {
      if (initialRoute) { initialRoute = false; return; }
      if (!location.result.ok) {
        router?.reject(location.sequence);
        report(location.result.error);
        return;
      }
      void client.dispatch({ kind: "receive", value: environment(location.target) }).then(() => {
        if (!disposed && !options.navigation?.explicitCommit) router?.commit(location.sequence);
      }).catch(error => {
        if (!disposed) router?.reject(location.sequence);
        report(error);
      });
    });
    options.navigation?.connect(router);
    }
    awaitingActivation = false;
    await client.dispatch({ kind: "activate", bindings: initialBindings.splice(0) });
    for (const command of waitingOutputs.splice(0)) execute(command);
    for (const key of currentView?.preferenceKeys ?? []) {
      let value: string | null = null;
      try { value = window.localStorage.getItem(key); } catch {}
      await client.dispatch({ kind: "restore", key, value });
    }
    if (options.signal?.aborted) throw options.signal.reason;
    (documentOwner ? document : host).addEventListener("keydown", keydown as EventListener, true);
    window.addEventListener("pagehide", pagehide);
    return Object.freeze({ client, dispose, get status() { return disposed ? "disposed" : "running"; }, get view() { return currentView; } });
  } catch (error) {
    try { await dispose(error); }
    catch (cleanupError) { report(cleanupError); }
    throw error;
  }
}
