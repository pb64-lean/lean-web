import type { ComponentApi } from "./mount.mjs";

export interface BrowserApplicationApi extends ComponentApi {
  application(...args: unknown[]): unknown;
  applicationHost(...args: unknown[]): string;
  applicationModalBackground(...args: unknown[]): string;
  applicationModalBodyClass(...args: unknown[]): string;
  applicationEnvironment(...args: unknown[]): unknown;
  applicationRoute(...args: unknown[]): unknown;
  applicationRouteFocus(...args: unknown[]): string;
  applicationCommandKind(...args: unknown[]): string;
  applicationCommandMessages(...args: unknown[]): unknown[];
  applicationCommandFirst(...args: unknown[]): string;
  applicationCommandSecond(...args: unknown[]): string;
  applicationPresentation(...args: unknown[]): unknown;
  applicationTitle(...args: unknown[]): string;
  applicationDialogs(...args: unknown[]): unknown[];
  applicationDialogKey(...args: unknown[]): string;
  applicationDialogSelector(...args: unknown[]): string;
  applicationDialogInitialFocus(...args: unknown[]): string;
  applicationDialogFallbackFocus(...args: unknown[]): string;
  applicationKeyboard(...args: unknown[]): unknown;
  applicationOnKeyboard(...args: unknown[]): unknown;
  applicationPreventDefault(...args: unknown[]): unknown;
  applicationStopPropagation(...args: unknown[]): unknown;
  applicationCommands(...args: unknown[]): unknown[];
  applicationHttpProviders(...args: unknown[]): string[];
  applicationProps(...args: unknown[]): unknown;
  applicationOutput(...args: unknown[]): unknown[];
  applicationPreferenceKeys(...args: unknown[]): string[];
  applicationRestorePreference(...args: unknown[]): unknown[];
}
export interface BrowserApplicationOptions {
  window?: Window & Pick<typeof globalThis, "Date" | "URL">;
  effects?: { [name: string]: object };
  onError?(error: unknown): unknown;
}
interface DialogState {
  key: string;
  node: HTMLElement;
  initial: string;
  fallback: string;
  returnFocus: HTMLElement | null;
}

import { mountComponent } from "./mount.mjs";
import { createRouter } from "./router.mjs";
import { stringFromJs } from "./strings.mjs";

const bit = (value: unknown) => value ? 1 : 0;
const focusable = (node: Element): HTMLElement[] => [...node.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')]
  .filter(item => !item.closest("[inert]") && item.getClientRects().length);

export function startBrowserApplication(api: BrowserApplicationApi, options: BrowserApplicationOptions = {}) {
  const window = options.window ?? globalThis.window;
  const document = window.document;
  const description = api.application();
  const host = document.querySelector(api.applicationHost(description));
  if (!host) throw new Error("The browser application host is missing");
  const errors: string[] = [];
  const report = (error: unknown) => { errors.push(String(error)); options.onError?.(error); };
  const background = api.applicationModalBackground(description);
  const bodyClass = api.applicationModalBodyClass(description);
  const originalBodyClass = bodyClass && document.body.classList.contains(bodyClass);
  const inert = new Map<HTMLElement, boolean>();
  let stack: DialogState[] = [];
  let revision = 0;
  let disposed = false;
  let current: unknown;
  let pendingRoute: bigint | undefined;
  let app: ReturnType<typeof mountComponent>;
  let stopRouter: (() => void) | undefined;
  const afterCommit = (callback: () => void) => {
    const expected = revision;
    window.queueMicrotask(() => { if (!disposed && expected === revision) callback(); });
  };
  const query = (selector: string) => selector ? document.querySelector<HTMLElement>(selector) : null;
  const setInert = (node: HTMLElement, value: boolean) => {
    if (!inert.has(node)) inert.set(node, node.inert);
    node.inert = value;
  };
  const clearInert = () => {
    for (const [node, value] of inert) node.inert = value;
    inert.clear();
  };
  const environment = (path: string) => {
    const date = new window.Date();
    return api.applicationEnvironment(stringFromJs(path), BigInt(date.getFullYear()), BigInt(date.getMonth() + 1), BigInt(date.getDate()));
  };
  const router = createRouter(window, {
    parse: path => ({ ok: true, value: api.applicationRoute(description, stringFromJs(path)) ? path : null }),
    focus: () => query(api.applicationRouteFocus(description)), onError: report,
  });
  const execute = (commands: unknown[]) => {
    for (const command of commands) {
      switch (api.applicationCommandKind(command)) {
        case "send": for (const message of api.applicationCommandMessages(command)) app.send(message); break;
        case "focus": query(api.applicationCommandFirst(command))?.focus(); break;
        case "navigate": router.navigate(api.applicationCommandFirst(command)); break;
        case "store":
          try { window.localStorage.setItem(api.applicationCommandFirst(command), api.applicationCommandSecond(command)); } catch {}
          break;
        default: throw new Error("Unknown browser application command");
      }
    }
  };
  const committed = (state: unknown) => {
    current = state;
    const value = api.applicationPresentation(description, state);
    document.title = api.applicationTitle(value);
    const descriptions = api.applicationDialogs(value);
    const keys = descriptions.map(dialog => api.applicationDialogKey(dialog));
    if (new Set(keys).size !== keys.length) throw new Error("Dialog keys must be unique");
    let common = 0;
    while (common < stack.length && common < keys.length && stack[common].key === keys[common]) common++;
    const removed = stack.slice(common);
    const active = document.activeElement as HTMLElement | null;
    const next = descriptions.map((dialog, index) => {
      const selector = api.applicationDialogSelector(dialog);
      const node = query(selector);
      if (!node || !host.contains(node)) throw new Error("A declared dialog is missing from its application");
      return { key: keys[index], node, initial: api.applicationDialogInitialFocus(dialog),
        fallback: api.applicationDialogFallbackFocus(dialog), returnFocus: index < common ? stack[index].returnFocus : active };
    });
    const added = next.length > common;
    if (added || removed.length) revision++;
    stack = next;
    clearInert();
    const top = stack.at(-1);
    if (bodyClass) document.body.classList.toggle(bodyClass, Boolean(top));
    if (background && top) for (const node of document.querySelectorAll<HTMLElement>(background)) setInert(node, true);
    for (const dialog of stack) setInert(dialog.node, dialog !== top);
    if (added) afterCommit(() => {
      (top!.initial ? top!.node.querySelector<HTMLElement>(top!.initial) : focusable(top!.node)[0])?.focus();
    });
    else if (removed.length) afterCommit(() => {
      const saved = removed[0].returnFocus;
      if (saved?.isConnected && (!top || top.node.contains(saved))) saved.focus();
      else (top ? focusable(top.node)[0] : query(removed[0].fallback))?.focus();
    });
    if (pendingRoute !== undefined) { router.commit(pendingRoute); pendingRoute = undefined; }
  };
  const keydown = (event: KeyboardEvent) => {
    if (disposed || app.status !== "running") return;
    const top = stack.at(-1);
    if (top && event.key === "Tab" && !event.isComposing) {
      const targets = focusable(top.node);
      const first = targets[0], last = targets.at(-1);
      if (!targets.length) event.preventDefault();
      else if (event.shiftKey && (document.activeElement === first || !top.node.contains(document.activeElement))) {
        event.preventDefault(); last!.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !top.node.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    }
    const input = api.applicationKeyboard(stringFromJs(event.key), bit(event.ctrlKey), bit(event.metaKey), bit(event.altKey),
      bit(event.shiftKey), bit((event.target as Element | null)?.closest?.("input,textarea,select,[contenteditable=true]")), bit(event.isComposing), bit(event.repeat));
    const result = api.applicationOnKeyboard(description, current, input);
    if (api.applicationPreventDefault(result)) event.preventDefault();
    if (api.applicationStopPropagation(result)) event.stopPropagation();
    execute(api.applicationCommands(result));
  };
  const releaseHost = () => {
    if (disposed) return;
    disposed = true;
    revision++;
    document.removeEventListener("keydown", keydown, true);
    window.removeEventListener("pagehide", pagehide);
    stopRouter?.();
    router.dispose();
    clearInert();
    if (bodyClass) document.body.classList.toggle(bodyClass, Boolean(originalBodyClass));
  };
  const dispose = () => { releaseHost(); app?.dispose(); };
  const pagehide = (event: PageTransitionEvent) => { if (!event.persisted) dispose(); };
  try {
    const effects = { ...options.effects };
    for (const name of api.applicationHttpProviders(description)) effects[name] = {
      baseURL: window.location.origin, allowedOrigins: [window.location.origin], credentials: "same-origin", ...effects[name],
    };
    app = mountComponent(host, api, api.applicationProps(description, environment(window.location.pathname)), {
      effects, decodeProps: value => ({ ok: true, value }), onCommit: committed, onDispose: releaseHost,
      onOutput: value => execute(api.applicationOutput(description, current, value)), onError: report,
    });
    if (disposed) return Object.freeze({ app, errors, dispose });
    for (const key of api.applicationPreferenceKeys(description)) {
      let value;
      try { value = window.localStorage.getItem(key); } catch {}
      for (const message of api.applicationRestorePreference(description, key, value == null ? [] : [stringFromJs(value)])) app.send(message);
    }
    stopRouter = router.subscribe(location => {
      pendingRoute = location.sequence;
      app.updateProps(api.applicationProps(description, environment(location.target)));
    });
    document.addEventListener("keydown", keydown, true);
    window.addEventListener("pagehide", pagehide);
    return Object.freeze({ app, errors, dispose });
  } catch (error) { dispose(); throw error; }
}
