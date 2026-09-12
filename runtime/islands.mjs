import { createEarlyFormTracker } from "./dom.mjs";
import { hydrateComponent } from "./hydrate.mjs";
import { HydrationError } from "./hydration-dom.mjs";

const registered = new WeakMap();

export function createIslands(document, defaults = {}) {
  const islands = new Map();
  let disposed = false;
  function register(host, configuration) {
    if (disposed) throw new HydrationError("inactive-islands");
    if (!host || host.ownerDocument !== document || !host.id || islands.has(host.id) || registered.has(host)) throw new HydrationError("duplicate-island");
    if ([...document.querySelectorAll("[id]")].filter(node => node.id === host.id).length !== 1) throw new HydrationError("duplicate-root-id");
    if (typeof configuration?.load !== "function") throw new HydrationError("missing-loader");
    const options = { ...defaults, ...configuration };
    const strategy = options.strategy ?? "eager";
    if (!["eager", "visible", "idle", "manual"].includes(strategy)) throw new HydrationError("island-strategy");
    const tracker = createEarlyFormTracker(host);
    let status = "waiting";
    let pending;
    let mounted;
    let cancel = () => {};
    let connected = host.isConnected;
    let removalObserver;
    const report = error => { try { options.onError?.(error); } catch {} };
    const handle = Object.freeze({
      activate() {
        if (pending) return pending;
        if (connected && !host.isConnected) handle.dispose();
        if (status === "disposed") return Promise.resolve(null);
        status = "loading";
        cancel();
        pending = Promise.resolve().then(() => options.load()).then(module => {
          if (connected && !host.isConnected) handle.dispose();
          if (status === "disposed") return null;
          const api = module.api ?? module;
          const envelope = typeof options.envelope === "function" ? options.envelope() : options.envelope;
          return Promise.resolve(envelope).then(text => {
            if (connected && !host.isConnected) handle.dispose();
            if (status === "disposed") return null;
            mounted = hydrateComponent(host, api, text, { ...options, tracker });
            removalObserver?.disconnect();
            status = mounted.status === "running" ? "running" : "failed";
            if (status === "failed") tracker.dispose();
            return mounted;
          });
        }).catch(error => {
          if (status === "disposed") return null;
          status = "failed";
          removalObserver?.disconnect();
          tracker.dispose();
          report(error);
          return null;
        });
        return pending;
      },
      dispose() {
        if (status === "disposed") return;
        status = "disposed";
        cancel();
        removalObserver?.disconnect();
        tracker.dispose();
        mounted?.dispose();
        registered.delete(host);
        islands.delete(host.id);
      },
      get status() { return status === "disposed" ? status : mounted?.status ?? status; },
      get application() { return mounted ?? null; },
    });
    registered.set(host, handle);
    islands.set(host.id, handle);
    const RemovalObserver = document.defaultView?.MutationObserver;
    if (RemovalObserver && document.documentElement) {
      removalObserver = new RemovalObserver(() => {
        if (host.isConnected) connected = true;
        else if (connected) handle.dispose();
      });
      removalObserver.observe(document.documentElement, { childList: true, subtree: true });
    }
    if (strategy === "eager") queueMicrotask(() => { if (status === "waiting") handle.activate(); });
    if (strategy === "idle") {
      const window = document.defaultView;
      if (typeof window.requestIdleCallback === "function") {
        const id = window.requestIdleCallback(() => handle.activate());
        cancel = () => window.cancelIdleCallback(id);
      } else {
        const id = setTimeout(() => handle.activate(), 0);
        cancel = () => clearTimeout(id);
      }
    }
    if (strategy === "visible") {
      const Observer = document.defaultView.IntersectionObserver;
      if (!Observer) {
        queueMicrotask(() => { if (status === "waiting") handle.activate(); });
      } else {
        const observer = new Observer(entries => { if (entries.some(entry => entry.isIntersecting)) handle.activate(); });
        observer.observe(host);
        cancel = () => observer.disconnect();
      }
    }
    return handle;
  }
  return Object.freeze({ register, dispose() {
    if (disposed) return;
    disposed = true;
    for (const island of [...islands.values()]) island.dispose();
  }, inspect: () => Object.freeze([...islands.entries()].map(([id, island]) => Object.freeze({ id, status: island.status }))) });
}
