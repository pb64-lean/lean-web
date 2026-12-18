import { stringFromJs } from "./strings.mjs";

import type { Outcome } from "./effects.mjs";

export interface RouteResult<Value> { result: Outcome<Value>; fragment: string | null; }
export interface RouteSnapshot<Value> extends RouteResult<Value> {
  sequence: bigint; action: string; href: string; target: string;
}
export interface RouterContext {
  isActive(): boolean;
  dispatch(event: Event, description: {snapshot(): object; message(): null; immediate(): void}): unknown;
}
export interface RouterOptions<Value> {
  parse?: (target: string) => Outcome<Value>;
  historyCapacity?: number;
  onError?: (error: unknown) => void;
  host?: Element | null;
  focus?: (value: RouteSnapshot<Value>) => HTMLElement | null;
  scroll?: "restore" | "manual";
  deferHistory?: boolean;
}
export interface NavigationOptions {mode?: string; fragment?: string | null;}
export interface Router<Value = unknown> {
  current(): RouteSnapshot<Value>;
  href(target: string, fragment?: string | null): string;
  navigate(target: string, configuration?: NavigationOptions): Outcome<RouteSnapshot<Value>>;
  subscribe(listener: (value: RouteSnapshot<Value>) => unknown, context?: RouterContext): () => void;
  commit(id: bigint): boolean;
  reject(id: bigint): boolean;
  dispose(): void;
  readonly active: boolean;
}
export interface NavigationApi<Operation, Location> {
  routeNavigationKind(operation: Operation): string;
  routeLocationMake(sequence: bigint, target: string, fragment: string, hasFragment: number): Location;
  routeNavigationFragment?(operation: Operation): string[];
  routeNavigationTarget?(operation: Operation): string;
  routeNavigationMode?(operation: Operation): string;
  routeNavigationSequence?(operation: Operation): bigint;
}
type RouterWindow = Window & {URL: typeof URL};
interface HistoryMetadata {version: number; session: string; entry: string; position?: number;}
type RouterHistory = Pick<History, "state" | "replaceState">;
const activeHistories = new WeakMap<RouterHistory, () => void>();
const stateKey = "__leanWebRouter";

export function replaceHistoryUrl(history: RouterHistory, url: URL) {
  history.replaceState(history.state, "", url.href);
  activeHistories.get(history)?.();
}

export class RouterError extends Error {
  declare code: string;
  constructor(code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "RouterError";
    this.code = code;
  }
}

export function createRouter<Value = unknown>(window: RouterWindow, options: RouterOptions<Value> = {}): Router<Value> {
  if (!window?.history || typeof options.parse !== "function") throw new TypeError("A window and route parser are required");
  type Subscription = {listener: (value: RouteSnapshot<Value>) => unknown; context?: RouterContext};
  const listeners = new Set<Subscription>();
  const notifications: {value: RouteSnapshot<Value>; recipients: Subscription[]}[] = [];
  let notifying = false;
  const positions = new Map<string, {x: number; y: number; focus: string}>();
  const session = window.crypto.getRandomValues(new Uint32Array(4)).join("-");
  const capacity = options.historyCapacity ?? 1000;
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("Invalid history capacity");
  let sequence = 0n;
  let entrySequence = 0n;
  let disposed = false;
  let attached = false;
  let originalScroll: ScrollRestoration | undefined;
  let lastSeen: string | undefined;
  let current: RouteSnapshot<Value>;
  let visibleEntry: string | null;
  let committed: { value: RouteSnapshot<Value>; state: unknown; entry: string | null; position: number };
  let pending: { sequence: bigint; url: URL; mode: "push" | "replace" } | undefined;
  let restoring: { href: string; entry: string | null } | undefined;
  const report = (error: unknown) => { try { (options.onError ?? console.error)(error); } catch {} };
  const metadata = (): HistoryMetadata | null => {
    const value = window.history.state?.[stateKey];
    return value?.version === 1 && typeof value.session === "string" && typeof value.entry === "string" &&
      Object.hasOwn(window.history.state, "userState") ? value : null;
  };
  const entry = () => {
    const value = metadata();
    return value?.session === session ? value.entry : null;
  };
  const position = () => {
    const value = metadata();
    return value?.session === session && Number.isSafeInteger(value.position) ? value.position! : 0;
  };
  const state = (key: string, offset = position()) => ({
    [stateKey]: { version: 1, session, entry: key, position: offset },
    userState: metadata() ? window.history.state.userState : window.history.state,
  });
  const parse = (url: URL): RouteResult<Value> => {
    let fragment: string | null = null;
    try {
      const marker = url.href.indexOf("#");
      if (marker >= 0) fragment = stringFromJs(decodeURIComponent(url.href.slice(marker + 1)));
    } catch (cause) {
      return { result: { ok: false, error: new RouterError("invalid-fragment", "Invalid URL fragment", cause) }, fragment: null };
    }
    let result;
    try { result = options.parse!(stringFromJs(url.pathname + url.search)); }
    catch (cause) { throw new RouterError("parser-failed", "The route parser failed", cause); }
    if (!result || typeof result.ok !== "boolean" || (result.ok && !Object.hasOwn(result, "value"))) {
      throw new RouterError("invalid-parser", "The route parser must return an explicit success or failure");
    }
    return { result, fragment };
  };
  const snapshot = (action: string, decoded?: RouteResult<Value>): RouteSnapshot<Value> => {
    const url = new window.URL(window.location.href);
    return Object.freeze({ sequence, action, href: url.href, target: url.pathname + url.search, ...(decoded ?? parse(url)) });
  };
  const fingerprint = () => `${window.location.href}\n${entry() ?? ""}`;
  const notify = (published: RouteSnapshot<Value>) => {
    notifications.push({ value: published, recipients: [...listeners] });
    if (!notifying) {
      notifying = true;
      try {
        while (notifications.length) {
          const { value, recipients } = notifications.shift()!;
          for (const subscription of recipients) if (listeners.has(subscription)) {
            try { subscription.listener(value); } catch (error) { report(error); }
          }
        }
      } finally { notifying = false; }
    }
    return published;
  };
  const publish = (action: string, decoded?: RouteResult<Value>) => {
    const seen = fingerprint();
    if (seen === lastSeen) return current;
    lastSeen = seen;
    pending = undefined;
    visibleEntry = entry();
    sequence++;
    try { current = snapshot(action, decoded); }
    catch (error) {
      current = snapshot(action, { result: { ok: false, error }, fragment: null });
      report(error);
    }
    return notify(current);
  };
  const remember = (key = entry()) => {
    if (key !== null) {
      positions.delete(key);
      positions.set(key, { x: window.scrollX, y: window.scrollY, focus: window.document.activeElement?.id ?? "" });
      if (positions.size > capacity) positions.delete(positions.keys().next().value!);
    }
  };
  const resolve = (target: string, fragment?: string | null) => {
    const url = new window.URL(stringFromJs(target), window.location.href);
    if (url.origin !== window.location.origin || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new RouterError("external-navigation", "Router navigation requires a same-origin HTTP URL");
    }
    if (fragment !== undefined) url.hash = fragment === null ? "" : "#" + encodeURIComponent(stringFromJs(fragment));
    return url;
  };
  const navigate = (target: string, configuration: NavigationOptions = {}): Outcome<RouteSnapshot<Value>> => {
    if (disposed || !attached) return { ok: false, error: new RouterError("inactive-router", "The router is not active") };
    try {
      const mode = configuration.mode ?? "push";
      if (mode !== "push" && mode !== "replace") throw new RouterError("invalid-mode", "Unknown navigation mode");
      const url = resolve(target, configuration.fragment);
      const decoded = parse(url);
      if (!decoded.result.ok) return decoded.result;
      remember();
      if (options.deferHistory) {
        current = Object.freeze({ sequence: ++sequence, action: mode, href: url.href,
          target: url.pathname + url.search, ...decoded });
        pending = { sequence, url, mode };
        return { ok: true, value: notify(current) };
      }
      const key = mode === "replace" ? entry() ?? String(entrySequence++) : String(entrySequence++);
      window.history[mode === "push" ? "pushState" : "replaceState"](
        state(key, position() + (mode === "push" ? 1 : 0)), "", url.href);
      if (mode === "replace") lastSeen = undefined;
      return { ok: true, value: publish(mode, decoded) };
    } catch (cause) {
      return { ok: false, error: cause instanceof RouterError ? cause : new RouterError("navigation-failed", "Navigation failed", cause) };
    }
  };
  const guarded = (event: Event, action: () => void) => {
    const contexts = [...new Set([...listeners].map(subscription => subscription.context).filter((value): value is RouterContext => Boolean(value)))];
    const enter = (index: number): void => {
      const context = contexts[index];
      if (!context) { action(); return; }
      if (!context.isActive()) { enter(index + 1); return; }
      let entered = false;
      context.dispatch(event, {
        snapshot: () => ({}), message: () => null,
        immediate: () => { entered = true; enter(index + 1); },
      });
      if (!entered) enter(index + 1);
    };
    enter(0);
  };
  const onHistory = (event: Event) => guarded(event, () => {
    if (restoring) {
      const restored = window.location.href === restoring.href && entry() === restoring.entry;
      restoring = undefined;
      if (restored) {
        lastSeen = fingerprint();
        visibleEntry = entry();
        notify(current);
        return;
      }
    }
    if (attached && !disposed && fingerprint() !== lastSeen) {
      remember(visibleEntry);
      if (entry() === visibleEntry && window.location.href !== current.href) {
        window.history.replaceState(state(String(entrySequence++), position() + 1), "", window.location.href);
      }
      publish(event.type === "popstate" ? "traverse" : "fragment");
    }
  });
  const onClick = (event: MouseEvent) => guarded(event, () => {
    if (event.defaultPrevented || !event.cancelable || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const path = event.composedPath();
    const anchor = path.find((node): node is HTMLAnchorElement => (node as Element)?.localName === "a" && (node as Element).namespaceURI === "http://www.w3.org/1999/xhtml");
    if (!anchor || !anchor.hasAttribute("href") || !anchor.hasAttribute("data-web-route") ||
        anchor.hasAttribute("download") || anchor.hasAttribute("ping") ||
        anchor.relList.contains("external") || (options.host && !path.includes(options.host))) return;
    if (path.some(node => (node as Element)?.getAttribute?.("data-web-router") === "off")) return;
    const target = anchor.getAttribute("target") || window.document.querySelector("base[target]")?.getAttribute("target") || "_self";
    if (target.toLowerCase() !== "_self") return;
    try {
      const url = resolve(anchor.href);
      const decoded = parse(url);
      if (!decoded.result.ok || decoded.result.value === null) return;
      const outcome = navigate(url.href);
      if (outcome.ok) event.preventDefault();
      else report(outcome.error);
    } catch (error) { if ((error as {code?: string}).code !== "external-navigation") report(error); }
  });
  const detach = () => {
    if (!attached) return;
    attached = false;
    window.removeEventListener("popstate", onHistory);
    window.removeEventListener("hashchange", onHistory);
    window.document.removeEventListener("click", onClick);
    if (originalScroll !== undefined && window.history.scrollRestoration === "manual") {
      window.history.scrollRestoration = originalScroll;
    }
    activeHistories.delete(window.history);
  };
  const attach = () => {
    if (attached) return;
    if (activeHistories.has(window.history)) throw new RouterError("owned-history", "Share the existing router for this window");
    const initial = snapshot("initial");
    const previousState = window.history.state;
    const key = entry() ?? String(entrySequence++);
    try {
      window.history.replaceState(state(key), "", window.location.href);
      if ((options.scroll ?? "restore") === "restore") {
        originalScroll = window.history.scrollRestoration;
        window.history.scrollRestoration = "manual";
      }
      lastSeen = fingerprint();
      visibleEntry = entry();
      current = Object.freeze({ ...initial, sequence: ++sequence });
      committed = { value: current, state: window.history.state, entry: entry(), position: position() };
      attached = true;
      activeHistories.set(window.history, () => publish("replace"));
      window.addEventListener("popstate", onHistory);
      window.addEventListener("hashchange", onHistory);
      window.document.addEventListener("click", onClick);
    } catch (cause) {
      attached = true;
      detach();
      window.history.replaceState(previousState, "", window.location.href);
      throw new RouterError("attachment-failed", "The router could not attach", cause);
    }
  };
  current = snapshot("initial");
  return Object.freeze({
    current: () => attached ? current : snapshot("initial"),
    href: (target: string, fragment?: string | null) => resolve(target, fragment).href,
    navigate,
    subscribe(listener: (value: RouteSnapshot<Value>) => unknown, context?: RouterContext) {
      if (disposed) throw new RouterError("inactive-router", "The router is disposed");
      if (typeof listener !== "function") throw new TypeError("A location listener must be callable");
      if (context && (typeof context.isActive !== "function" || typeof context.dispatch !== "function")) {
        throw new TypeError("A subscription context requires scoped event dispatch");
      }
      attach();
      const subscription = { listener, context };
      listeners.add(subscription);
      try { listener(current); } catch (error) { listeners.delete(subscription); if (!listeners.size) detach(); throw error; }
      let removed = false;
      return () => {
        if (removed) return;
        removed = true;
        listeners.delete(subscription);
        if (!listeners.size) detach();
      };
    },
    commit(id: bigint) {
      if (!attached || disposed || id !== current.sequence || restoring !== undefined) return false;
      if (pending?.sequence === id) {
        const key = pending.mode === "replace" ? entry() ?? String(entrySequence++) : String(entrySequence++);
        window.history[pending.mode === "push" ? "pushState" : "replaceState"](
          state(key, position() + (pending.mode === "push" ? 1 : 0)), "", pending.url.href);
        pending = undefined;
        lastSeen = fingerprint();
        visibleEntry = entry();
      }
      committed = { value: current, state: window.history.state, entry: entry(), position: position() };
      const saved = current.action === "traverse" || current.action === "rollback" ? positions.get(entry()!) : null;
      const focus = saved?.focus ? window.document.getElementById(saved.focus)
        : typeof options.focus === "function" ? options.focus(current) : null;
      focus?.focus({ preventScroll: true });
      if ((options.scroll ?? "restore") === "restore") {
        if (saved) window.scrollTo(saved.x, saved.y);
        else if (current.fragment !== null) {
          const target = window.document.getElementById(current.fragment);
          if (target) target.scrollIntoView(); else if (current.fragment === "") window.scrollTo(0, 0);
        } else if (current.action !== "initial") window.scrollTo(0, 0);
      }
      return true;
    },
    reject(id: bigint) {
      if (!attached || disposed || id !== current.sequence || current.action === "rollback") return false;
      pending = undefined;
      const from = entry();
      const to = committed.entry;
      if (current.action === "traverse" && from !== null && to !== null && from !== to) {
        const distance = committed.position - position();
        if (Number.isSafeInteger(distance) && distance !== 0) {
          restoring = { href: committed.value.href, entry: to };
          window.history.go(distance);
        } else window.history.replaceState(committed.state, "", committed.value.href);
      } else if (window.location.href !== committed.value.href || entry() !== to) {
        window.history.replaceState(committed.state, "", committed.value.href);
      }
      current = Object.freeze({ ...committed.value, sequence: ++sequence, action: "rollback" });
      lastSeen = fingerprint();
      visibleEntry = to;
      if (!restoring) notify(current);
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      listeners.clear();
      notifications.length = 0;
      detach();
      positions.clear();
    },
    get active() { return attached && !disposed; },
  });
}

export function createNavigationInterpreter<Operation, Location, Value>(api: NavigationApi<Operation, Location>, router: Router<Value>) {
  const location = (value: RouteSnapshot<Value>) => api.routeLocationMake(value.sequence, stringFromJs(value.target),
    stringFromJs(value.fragment ?? ""), value.fragment === null ? 0 : 1);
  const outcome = (value: RouteSnapshot<Value>): Outcome<Location, string> => value.result.ok ? { ok: true, value: location(value) }
    : { ok: false, error: stringFromJs(String((value.result.error as {message?: unknown} | null)?.message ?? value.result.error)) };
  return Object.freeze({
    run(operation: Operation): Promise<Outcome<Location | 0, string>> {
      switch (api.routeNavigationKind(operation)) {
        case "current": return Promise.resolve(outcome(router.current()));
        case "navigate": {
          const fragment = api.routeNavigationFragment!(operation);
          const result = router.navigate(api.routeNavigationTarget!(operation), {
            mode: api.routeNavigationMode!(operation), fragment: fragment.length ? fragment[0] : null,
          });
          return Promise.resolve(result.ok ? { ok: true, value: 0 }
            : { ok: false, error: stringFromJs((result.error as {message?: string}).message ?? String(result.error)) });
        }
        case "committed":
          router.commit(api.routeNavigationSequence!(operation));
          return Promise.resolve({ ok: true, value: 0 });
        default: throw new RouterError("invalid-operation", "This navigation operation requires a subscription");
      }
    },
    subscribe(operation: Operation, emit: (value: Outcome<Location, string>) => unknown, context?: RouterContext) {
      if (api.routeNavigationKind(operation) !== "changes") throw new RouterError("invalid-operation", "Only location changes can be subscribed");
      return router.subscribe(value => emit(outcome(value)), context);
    },
  });
}
