import { stringFromJs } from "./strings.mjs";

const activeWindows = new WeakMap();
const stateKey = "__leanWebRouter";

export class RouterError extends Error {
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "RouterError";
    this.code = code;
  }
}

export function createRouter(window, options = {}) {
  if (!window?.history || typeof options.parse !== "function") throw new TypeError("A window and route parser are required");
  const listeners = new Set();
  const notifications = [];
  let notifying = false;
  const positions = new Map();
  const session = window.crypto.getRandomValues(new Uint32Array(4)).join("-");
  const capacity = options.historyCapacity ?? 1000;
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new RangeError("Invalid history capacity");
  let sequence = 0n;
  let entrySequence = 0n;
  let disposed = false;
  let attached = false;
  let originalScroll;
  let lastSeen;
  let current;
  let visibleEntry;
  const report = error => { try { (options.onError ?? console.error)(error); } catch {} };
  const metadata = () => {
    const value = window.history.state?.[stateKey];
    return value?.version === 1 && typeof value.session === "string" && typeof value.entry === "string" &&
      Object.hasOwn(window.history.state, "userState") ? value : null;
  };
  const entry = () => {
    const value = metadata();
    return value?.session === session ? value.entry : null;
  };
  const state = key => ({
    [stateKey]: { version: 1, session, entry: key },
    userState: metadata() ? window.history.state.userState : window.history.state,
  });
  const parse = url => {
    let fragment = null;
    try {
      const marker = url.href.indexOf("#");
      if (marker >= 0) fragment = stringFromJs(decodeURIComponent(url.href.slice(marker + 1)));
    } catch (cause) {
      return { result: { ok: false, error: new RouterError("invalid-fragment", "Invalid URL fragment", cause) }, fragment: null };
    }
    let result;
    try { result = options.parse(stringFromJs(url.pathname + url.search)); }
    catch (cause) { throw new RouterError("parser-failed", "The route parser failed", cause); }
    if (!result || typeof result.ok !== "boolean" || (result.ok && !Object.hasOwn(result, "value"))) {
      throw new RouterError("invalid-parser", "The route parser must return an explicit success or failure");
    }
    return { result, fragment };
  };
  const snapshot = (action, decoded) => {
    const url = new window.URL(window.location.href);
    return Object.freeze({ sequence, action, href: url.href, target: url.pathname + url.search, ...(decoded ?? parse(url)) });
  };
  const fingerprint = () => `${window.location.href}\n${entry() ?? ""}`;
  const publish = (action, decoded) => {
    const seen = fingerprint();
    if (seen === lastSeen) return current;
    lastSeen = seen;
    visibleEntry = entry();
    sequence++;
    try { current = snapshot(action, decoded); }
    catch (error) {
      current = snapshot(action, { result: { ok: false, error }, fragment: null });
      report(error);
    }
    const published = current;
    notifications.push({ value: published, recipients: [...listeners] });
    if (!notifying) {
      notifying = true;
      try {
        while (notifications.length) {
          const { value, recipients } = notifications.shift();
          for (const subscription of recipients) if (listeners.has(subscription)) {
            try { subscription.listener(value); } catch (error) { report(error); }
          }
        }
      } finally { notifying = false; }
    }
    return published;
  };
  const remember = (key = entry()) => {
    if (key !== null) {
      positions.delete(key);
      positions.set(key, { x: window.scrollX, y: window.scrollY, focus: window.document.activeElement?.id ?? "" });
      if (positions.size > capacity) positions.delete(positions.keys().next().value);
    }
  };
  const resolve = (target, fragment) => {
    const url = new window.URL(stringFromJs(target), window.location.href);
    if (url.origin !== window.location.origin || !["http:", "https:"].includes(url.protocol) || url.username || url.password) {
      throw new RouterError("external-navigation", "Router navigation requires a same-origin HTTP URL");
    }
    if (fragment !== undefined) url.hash = fragment === null ? "" : "#" + encodeURIComponent(stringFromJs(fragment));
    return url;
  };
  const navigate = (target, configuration = {}) => {
    if (disposed || !attached) return { ok: false, error: new RouterError("inactive-router", "The router is not active") };
    try {
      const mode = configuration.mode ?? "push";
      if (mode !== "push" && mode !== "replace") throw new RouterError("invalid-mode", "Unknown navigation mode");
      const url = resolve(target, configuration.fragment);
      const decoded = parse(url);
      if (!decoded.result.ok) return decoded.result;
      remember();
      const key = mode === "replace" ? entry() ?? String(entrySequence++) : String(entrySequence++);
      window.history[mode === "push" ? "pushState" : "replaceState"](state(key), "", url.href);
      if (mode === "replace") lastSeen = undefined;
      return { ok: true, value: publish(mode, decoded) };
    } catch (cause) {
      return { ok: false, error: cause instanceof RouterError ? cause : new RouterError("navigation-failed", "Navigation failed", cause) };
    }
  };
  const guarded = (event, action) => {
    const contexts = [...new Set([...listeners].map(subscription => subscription.context).filter(Boolean))];
    const enter = index => {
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
  const onHistory = event => guarded(event, () => {
    if (attached && !disposed && fingerprint() !== lastSeen) {
      remember(visibleEntry);
      publish(event.type === "popstate" ? "traverse" : "fragment");
    }
  });
  const onClick = event => guarded(event, () => {
    if (event.defaultPrevented || !event.cancelable || event.button !== 0 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const path = event.composedPath();
    const anchor = path.find(node => node?.localName === "a" && node.namespaceURI === "http://www.w3.org/1999/xhtml");
    if (!anchor || !anchor.hasAttribute("href") || !anchor.hasAttribute("data-web-route") ||
        anchor.hasAttribute("download") || anchor.hasAttribute("ping") ||
        anchor.relList.contains("external") || (options.host && !path.includes(options.host))) return;
    if (path.some(node => node?.getAttribute?.("data-web-router") === "off")) return;
    const target = anchor.getAttribute("target") || window.document.querySelector("base[target]")?.getAttribute("target") || "_self";
    if (target.toLowerCase() !== "_self") return;
    try {
      const url = resolve(anchor.href);
      const decoded = parse(url);
      if (!decoded.result.ok || decoded.result.value === null) return;
      const outcome = navigate(url.href);
      if (outcome.ok) event.preventDefault();
      else report(outcome.error);
    } catch (error) { if (error.code !== "external-navigation") report(error); }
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
    activeWindows.delete(window);
  };
  const attach = () => {
    if (attached) return;
    if (activeWindows.has(window)) throw new RouterError("owned-history", "Share the existing router for this window");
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
      attached = true;
      activeWindows.set(window, true);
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
    href: (target, fragment) => resolve(target, fragment).href,
    navigate,
    subscribe(listener, context) {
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
    commit(id) {
      if (!attached || disposed || id !== current.sequence) return false;
      const saved = current.action === "traverse" ? positions.get(entry()) : null;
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

export function createNavigationInterpreter(api, router) {
  const location = value => api.routeLocationMake(value.sequence, stringFromJs(value.target),
    stringFromJs(value.fragment ?? ""), value.fragment === null ? 0 : 1);
  const outcome = value => value.result.ok ? { ok: true, value: location(value) }
    : { ok: false, error: stringFromJs(String(value.result.error?.message ?? value.result.error)) };
  return Object.freeze({
    run(operation) {
      switch (api.routeNavigationKind(operation)) {
        case "current": return Promise.resolve(outcome(router.current()));
        case "navigate": {
          const fragment = api.routeNavigationFragment(operation);
          const result = router.navigate(api.routeNavigationTarget(operation), {
            mode: api.routeNavigationMode(operation), fragment: fragment.length ? fragment[0] : null,
          });
          return Promise.resolve(result.ok ? { ok: true, value: 0 }
            : { ok: false, error: stringFromJs(result.error.message ?? String(result.error)) });
        }
        case "committed":
          router.commit(api.routeNavigationSequence(operation));
          return Promise.resolve({ ok: true, value: 0 });
        default: throw new RouterError("invalid-operation", "This navigation operation requires a subscription");
      }
    },
    subscribe(operation, emit, context) {
      if (api.routeNavigationKind(operation) !== "changes") throw new RouterError("invalid-operation", "Only location changes can be subscribed");
      return router.subscribe(value => emit(outcome(value)), context);
    },
  });
}
