import { createRenderer } from "./dom.mjs";
import { createRouter } from "./router.mjs";
import { decodeRouteSchema, matchesRouteSchema } from "./route-schema.mjs";
import type { RouteSchema } from "./route-schema.mjs";
import { decodeWasmView } from "./wasm-view.mjs";
import type { RendererOptions } from "./dom-types.mjs";

interface ApplicationFrame<View = unknown, Output = unknown> {
  readonly revision: string;
  readonly view: View;
  readonly outputs: readonly Output[];
}

interface ApplicationClientOptions<View, Output> {
  readonly root: ParentNode;
  readonly onFrame: (frame: ApplicationFrame<View, Output>) => void;
  readonly onOutput: (output: Output, frame: ApplicationFrame<View, Output>) => void;
  readonly onError: (error: unknown) => void;
  readonly maxQueuedCommands?: number;
  readonly maxWaitingCompletions?: number;
  readonly maxJsonChars?: number;
  readonly maxSubscriptions?: number;
  readonly maxEffects?: number;
  readonly maxOutputs?: number;
}

interface ApplicationClient<View, Output> {
  initialize(payload: unknown): Promise<ApplicationFrame<View, Output>>;
  dispatch(payload: unknown): Promise<ApplicationFrame<View, Output>>;
  dispose(reason?: unknown): Promise<void>;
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

interface DialogDescription {
  readonly key: string;
  readonly selector: string;
  readonly initialFocus: string;
  readonly fallbackFocus: string;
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

interface DialogState extends DialogDescription {
  readonly node: HTMLElement;
  readonly returnFocus: HTMLElement | null;
}

export interface WasmBrowserApplicationOptions {
  readonly host?: string;
  readonly window?: Window & Pick<typeof globalThis, "Date" | "URL">;
  readonly maxQueuedCommands?: number;
  readonly maxWaitingCompletions?: number;
  readonly maxJsonChars?: number;
  readonly maxSubscriptions?: number;
  readonly maxEffects?: number;
  readonly maxOutputs?: number;
  readonly onError?: (error: unknown) => void;
  readonly renderer?: Pick<RendererOptions, "foreignAdapters" | "rawHtml" | "immediateRegistry" | "movement" | "composition">;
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
    for (const key of ["movement", "composition"] as const) {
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

const focusable = (node: Element): HTMLElement[] => [...node.querySelectorAll<HTMLElement>(
  'button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]',
)].filter(item => !item.closest("[inert]") && item.getClientRects().length > 0);

export async function startWasmBrowserApplication(
  bootstrap: WasmApplicationBootstrap<WasmApplicationView, WasmClientCommand>,
  options: WasmBrowserApplicationOptions = {},
) {
  const window = options.window ?? globalThis.window;
  const document = window.document;
  const hostSelector = options.host ?? "#app";
  const host = document.querySelector(hostSelector);
  if (host === null) throw new Error(`The Wasm application host ${hostSelector} is missing`);
  const report = (error: unknown) => {
    try {
      if (options.onError) options.onError(error);
      else console.error(error);
    } catch {}
  };
  const renderer = createRenderer(host, { ...options.renderer, onError: report });
  const inert = new Map<HTMLElement, boolean>();
  let dialogs: DialogState[] = [];
  let currentView: WasmApplicationView | undefined;
  let bodyClass = "";
  let originalBodyClass = false;
  let version = 0;
  let disposed = false;
  let router: ReturnType<typeof createRouter<string>> | undefined;
  let stopRouter: (() => void) | undefined;
  let pendingRoute: bigint | undefined;
  const waitingOutputs: WasmClientCommand[] = [];
  const runtime = decodeWasmRuntimeInfo(bootstrap.runtimeInfo);
  const query = (selector: string) => selector ? document.querySelector<HTMLElement>(selector) : null;
  const afterCommit = (callback: () => void) => {
    const expected = version;
    window.queueMicrotask(() => { if (!disposed && expected === version) callback(); });
  };
  const setInert = (node: HTMLElement, value: boolean) => {
    if (!inert.has(node)) inert.set(node, node.inert);
    node.inert = value;
  };
  const clearInert = () => {
    for (const [node, value] of inert) node.inert = value;
    inert.clear();
  };
  const environment = (path = window.location.pathname + window.location.search) => {
    const now = new window.Date();
    return { path, year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(), runtime };
  };
  let client: ApplicationClient<WasmApplicationView, WasmClientCommand>;
  const present = (value: WasmApplicationView) => {
    if (value.host !== hostSelector) throw new Error(`Lean selected host ${value.host}, but the browser entry uses ${hostSelector}`);
    const queuedLimit = options.maxQueuedCommands ?? 1024;
    if (queuedLimit + 1 > value.maxRetainedViews) {
      throw new RangeError(`The Wasm application retains ${value.maxRetainedViews} binding views, but its browser queue requires ${queuedLimit + 1}`);
    }
    const send = (payload: string) => client.dispatch({
      kind: "binding",
      generation: value.bindingGeneration,
      value: JSON.parse(payload),
    });
    renderer.commit(renderer.prepare(decodeWasmView(value.html, send, { onError: report })));
    version++;
    document.title = value.title;
    if (currentView === undefined) {
      bodyClass = value.modalBodyClass;
      originalBodyClass = bodyClass !== "" && document.body.classList.contains(bodyClass);
    } else if (bodyClass !== value.modalBodyClass || currentView.modalBackground !== value.modalBackground) {
      throw new Error("Wasm application modal settings changed after initialization");
    }
    const keys = value.dialogs.map(dialog => dialog.key);
    if (new Set(keys).size !== keys.length) throw new Error("Dialog keys must be unique");
    let common = 0;
    while (common < dialogs.length && common < keys.length && dialogs[common].key === keys[common]) common++;
    const removed = dialogs.slice(common);
    const active = document.activeElement as HTMLElement | null;
    const next = value.dialogs.map((dialog, index) => {
      const node = query(dialog.selector);
      if (node === null || !host.contains(node)) throw new Error("A declared dialog is missing from its application host");
      return { ...dialog, node, returnFocus: index < common ? dialogs[index].returnFocus : active };
    });
    const added = next.length > common;
    dialogs = next;
    clearInert();
    const top = dialogs.at(-1);
    if (bodyClass) document.body.classList.toggle(bodyClass, top !== undefined);
    if (value.modalBackground && top) {
      for (const node of document.querySelectorAll<HTMLElement>(value.modalBackground)) setInert(node, true);
    }
    for (const dialog of dialogs) setInert(dialog.node, dialog !== top);
    if (added) afterCommit(() => {
      (top!.initialFocus ? top!.node.querySelector<HTMLElement>(top!.initialFocus) : focusable(top!.node)[0])?.focus();
    });
    else if (removed.length > 0) afterCommit(() => {
      const saved = removed[0].returnFocus;
      if (saved?.isConnected && (!top || top.node.contains(saved))) saved.focus();
      else (top ? focusable(top.node)[0] : query(removed[0].fallbackFocus))?.focus();
    });
    currentView = value;
    if (pendingRoute !== undefined) {
      router?.commit(pendingRoute);
      pendingRoute = undefined;
    }
  };
  const execute = (input: WasmClientCommand) => {
    const command = decodeWasmClientCommand(input);
    switch (command.kind) {
      case "focus": afterCommit(() => query(command.selector)?.focus()); break;
      case "navigate": {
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
  client = bootstrap.createClient({
    root: host,
    maxQueuedCommands: options.maxQueuedCommands,
    maxWaitingCompletions: options.maxWaitingCompletions,
    maxJsonChars: options.maxJsonChars,
    maxSubscriptions: options.maxSubscriptions,
    maxEffects: options.maxEffects,
    maxOutputs: options.maxOutputs,
    onFrame: frame => present(decodeWasmApplicationView(frame.view)),
    onOutput: output => execute(output),
    onError: report,
  });
  const keydown = (event: KeyboardEvent) => {
    if (disposed) return;
    const top = dialogs.at(-1);
    if (top && event.key === "Tab" && !event.isComposing) {
      const targets = focusable(top.node);
      const first = targets[0], last = targets.at(-1);
      if (targets.length === 0) event.preventDefault();
      else if (event.shiftKey && (document.activeElement === first || !top.node.contains(document.activeElement))) {
        event.preventDefault(); last!.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !top.node.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    }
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
    document.removeEventListener("keydown", keydown, true);
    window.removeEventListener("pagehide", pagehide);
    stopRouter?.();
    router?.dispose();
    clearInert();
    if (bodyClass) document.body.classList.toggle(bodyClass, originalBodyClass);
    renderer.dispose();
  };
  const dispose = async (reason?: unknown) => {
    if (disposed) return;
    disposed = true;
    releaseBrowser();
    const graceful = client.dispose(reason);
    if (bootstrap.runtimeInfo?.execution === "worker") {
      const results = await Promise.allSettled([
        graceful,
        Promise.resolve().then(() => bootstrap.close()),
      ]);
      if (results[1].status === "rejected") throw results[1].reason;
      if (results[0].status === "rejected") throw results[0].reason;
      return;
    }
    try { await graceful; }
    finally { await bootstrap.close(); }
  };
  const pagehide = (event: PageTransitionEvent) => { if (!event.persisted) void dispose().catch(report); };
  try {
    await client.initialize(environment());
    router = createRouter(window, {
      host,
      parse: path => isWasmRouteAccepted(currentView!.routes, path)
        ? { ok: true, value: path }
        : { ok: false, error: new Error(`Unsupported application route ${path}`) },
      focus: () => query(currentView?.routeFocus ?? ""),
      onError: report,
    });
    let initialRoute = true;
    stopRouter = router.subscribe(location => {
      if (initialRoute) { initialRoute = false; return; }
      pendingRoute = location.sequence;
      void client.dispatch({ kind: "receive", value: environment(location.target) }).catch(report);
    });
    for (const command of waitingOutputs.splice(0)) execute(command);
    for (const key of currentView?.preferenceKeys ?? []) {
      let value: string | null = null;
      try { value = window.localStorage.getItem(key); } catch {}
      await client.dispatch({ kind: "restore", key, value });
    }
    document.addEventListener("keydown", keydown, true);
    window.addEventListener("pagehide", pagehide);
    return Object.freeze({ client, dispose, get view() { return currentView; } });
  } catch (error) {
    try { await dispose(error); }
    catch (cleanupError) { report(cleanupError); }
    throw error;
  }
}
