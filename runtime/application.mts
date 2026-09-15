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
import { mountComponent } from "./mount.mjs";
import { createRouter } from "./router.mjs";
import { createDialogManager } from "./dialogs.mjs";
import { stringFromJs } from "./strings.mjs";

const bit = (value: unknown) => value ? 1 : 0;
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
  const dialogs = createDialogManager(host);
  let disposed = false;
  let current: unknown;
  let pendingRoute: bigint | undefined;
  let app: ReturnType<typeof mountComponent>;
  let stopRouter: (() => void) | undefined;
  const query = (selector: string) => selector ? document.querySelector<HTMLElement>(selector) : null;
  const environment = (path: string) => {
    const date = new window.Date();
    return api.applicationEnvironment(stringFromJs(path), BigInt(date.getFullYear()), BigInt(date.getMonth() + 1), BigInt(date.getDate()));
  };
  const router = createRouter(window, {
    deferHistory: true,
    parse: path => api.applicationRoute(description, stringFromJs(path))
      ? { ok: true, value: path }
      : { ok: false, error: new Error(`Unsupported application route ${path}`) },
    focus: () => query(api.applicationRouteFocus(description)), onError: report,
  });
  const execute = (commands: unknown[]) => {
    for (const command of commands) {
      switch (api.applicationCommandKind(command)) {
        case "send": for (const message of api.applicationCommandMessages(command)) app.send(message); break;
        case "focus": query(api.applicationCommandFirst(command))?.focus(); break;
        case "navigate": {
          const result = router.navigate(api.applicationCommandFirst(command));
          if (!result.ok) report(result.error);
          break;
        }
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
    dialogs.update(api.applicationDialogs(value).map(dialog => ({
      key: api.applicationDialogKey(dialog),
      selector: api.applicationDialogSelector(dialog),
      initialFocus: api.applicationDialogInitialFocus(dialog),
      fallbackFocus: api.applicationDialogFallbackFocus(dialog),
    })), background, bodyClass);
    if (pendingRoute !== undefined) { router.commit(pendingRoute); pendingRoute = undefined; }
  };
  const keydown = (event: KeyboardEvent) => {
    if (disposed || app.status !== "running") return;
    const input = api.applicationKeyboard(stringFromJs(event.key), bit(event.ctrlKey), bit(event.metaKey), bit(event.altKey),
      bit(event.shiftKey), bit((event.target as Element | null)?.closest?.("input,textarea,select") || (event.target as HTMLElement | null)?.isContentEditable), bit(event.isComposing), bit(event.repeat));
    const result = api.applicationOnKeyboard(description, current, input);
    if (api.applicationPreventDefault(result)) event.preventDefault();
    if (api.applicationStopPropagation(result)) event.stopPropagation();
    execute(api.applicationCommands(result));
  };
  const releaseHost = () => {
    if (disposed) return;
    disposed = true;
    document.removeEventListener("keydown", keydown, true);
    window.removeEventListener("pagehide", pagehide);
    stopRouter?.();
    router.dispose();
    dialogs.dispose();
  };
  const dispose = () => { releaseHost(); app?.dispose(); };
  const pagehide = (event: PageTransitionEvent) => { if (!event.persisted) dispose(); };
  try {
    const effects = { ...options.effects };
    for (const name of api.applicationHttpProviders(description)) effects[name] = {
      baseURL: window.location.origin, allowedOrigins: [window.location.origin], credentials: "same-origin", ...effects[name],
    };
    app = mountComponent(host, api, api.applicationProps(description, environment(window.location.pathname + window.location.search)), {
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
      if (!location.result.ok) {
        router.reject(location.sequence);
        report(location.result.error);
        return;
      }
      pendingRoute = location.sequence;
      try {
        if (!app.updateProps(api.applicationProps(description, environment(location.target)))) {
          pendingRoute = undefined;
          router.reject(location.sequence);
        }
      } catch (error) {
        pendingRoute = undefined;
        router.reject(location.sequence);
        report(error);
      }
    });
    document.addEventListener("keydown", keydown, true);
    window.addEventListener("pagehide", pagehide);
    return Object.freeze({ app, errors, dispose });
  } catch (error) { dispose(); throw error; }
}
