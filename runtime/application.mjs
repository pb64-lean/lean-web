import { mountComponent } from "./mount.mjs";
import { createRouter } from "./router.mjs";
import { stringFromJs } from "./strings.mjs";

const bit = value => value ? 1 : 0;
const focusable = node => [...node.querySelectorAll('button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]')]
  .filter(item => !item.closest("[inert]") && item.getClientRects().length);

export function startBrowserApplication(api, options = {}) {
  const window = options.window ?? globalThis.window;
  const document = window.document;
  const description = api.application();
  const host = document.querySelector(api.applicationHost(description));
  if (!host) throw new Error("The browser application host is missing");
  const errors = [];
  const report = error => { errors.push(String(error)); options.onError?.(error); };
  const background = api.applicationModalBackground(description);
  const bodyClass = api.applicationModalBodyClass(description);
  const originalBodyClass = bodyClass && document.body.classList.contains(bodyClass);
  const inert = new Map();
  let stack = [];
  let revision = 0;
  let disposed = false;
  let current;
  let pendingRoute;
  let app;
  let stopRouter;
  const afterCommit = callback => {
    const expected = revision;
    window.queueMicrotask(() => { if (!disposed && expected === revision) callback(); });
  };
  const query = selector => selector ? document.querySelector(selector) : null;
  const setInert = (node, value) => {
    if (!inert.has(node)) inert.set(node, node.inert);
    node.inert = value;
  };
  const clearInert = () => {
    for (const [node, value] of inert) node.inert = value;
    inert.clear();
  };
  const environment = path => {
    const date = new window.Date();
    return api.applicationEnvironment(stringFromJs(path), BigInt(date.getFullYear()), BigInt(date.getMonth() + 1), BigInt(date.getDate()));
  };
  const router = createRouter(window, {
    parse: path => ({ ok: true, value: api.applicationRoute(description, stringFromJs(path)) ? path : null }),
    focus: () => query(api.applicationRouteFocus(description)), onError: report,
  });
  const execute = commands => {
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
  const committed = state => {
    current = state;
    const value = api.applicationPresentation(description, state);
    document.title = api.applicationTitle(value);
    const descriptions = api.applicationDialogs(value);
    const keys = descriptions.map(dialog => api.applicationDialogKey(dialog));
    if (new Set(keys).size !== keys.length) throw new Error("Dialog keys must be unique");
    let common = 0;
    while (common < stack.length && common < keys.length && stack[common].key === keys[common]) common++;
    const removed = stack.slice(common);
    const active = document.activeElement;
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
    if (background && top) for (const node of document.querySelectorAll(background)) setInert(node, true);
    for (const dialog of stack) setInert(dialog.node, dialog !== top);
    if (added) afterCommit(() => {
      (top.initial ? top.node.querySelector(top.initial) : focusable(top.node)[0])?.focus();
    });
    else if (removed.length) afterCommit(() => {
      const saved = removed[0].returnFocus;
      if (saved?.isConnected && (!top || top.node.contains(saved))) saved.focus();
      else (top ? focusable(top.node)[0] : query(removed[0].fallback))?.focus();
    });
    if (pendingRoute !== undefined) { router.commit(pendingRoute); pendingRoute = undefined; }
  };
  const keydown = event => {
    if (disposed || app.status !== "running") return;
    const top = stack.at(-1);
    if (top && event.key === "Tab" && !event.isComposing) {
      const targets = focusable(top.node);
      const first = targets[0], last = targets.at(-1);
      if (!targets.length) event.preventDefault();
      else if (event.shiftKey && (document.activeElement === first || !top.node.contains(document.activeElement))) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !top.node.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    }
    const input = api.applicationKeyboard(stringFromJs(event.key), bit(event.ctrlKey), bit(event.metaKey), bit(event.altKey),
      bit(event.shiftKey), bit(event.target?.closest?.("input,textarea,select,[contenteditable=true]")), bit(event.isComposing), bit(event.repeat));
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
  const pagehide = event => { if (!event.persisted) dispose(); };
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
