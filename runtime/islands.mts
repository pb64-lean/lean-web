import type { HydrateOptions, HydrationApi } from "./hydrate.mjs";

export interface IslandConfiguration extends HydrateOptions {
  load(): HydrationApi | { api: HydrationApi } | Promise<HydrationApi | { api: HydrationApi }>;
  envelope: string | Promise<string> | (() => string | Promise<string>);
  strategy?: "eager" | "visible" | "idle" | "manual";
}
export interface IslandApplication { dispose(): void | Promise<void>; readonly status?: string; }
export interface AsyncIslandConfiguration<App extends IslandApplication> {
  mount(signal: AbortSignal): App | Promise<App>;
  release?(): void | Promise<void>;
  strategy?: "eager" | "visible" | "idle" | "manual";
  onError?(error: unknown): void;
}
export interface AsyncIslandHandle<App extends IslandApplication> {
  activate(): Promise<App | null>;
  dispose(): Promise<void>;
  readonly status: string;
  readonly application: App | null;
}
export type IslandHandle = AsyncIslandHandle<ReturnType<typeof hydrateComponent>>;

import { createEarlyFormTracker } from "./dom.mjs";
import { hydrateComponent } from "./hydrate.mjs";
import { HydrationError } from "./hydration-dom.mjs";

const registered = new WeakSet<Element>();

export function createIslandManager<App extends IslandApplication>(document: Document) {
  const islands = new Map<string, AsyncIslandHandle<App>>();
  let disposed = false;
  let closing: Promise<void> | undefined;
  function register(host: Element, options: AsyncIslandConfiguration<App>): AsyncIslandHandle<App> {
    if (disposed) throw new HydrationError("inactive-islands");
    if (!host || host.ownerDocument !== document || !host.id || islands.has(host.id) || registered.has(host)) throw new HydrationError("duplicate-island");
    if ([...document.querySelectorAll("[id]")].filter(node => node.id === host.id).length !== 1) throw new HydrationError("duplicate-root-id");
    if (typeof options?.mount !== "function") throw new HydrationError("missing-loader");
    const strategy = options.strategy ?? "eager";
    if (!["eager", "visible", "idle", "manual"].includes(strategy)) throw new HydrationError("island-strategy");
    const id = host.id;
    const controller = new AbortController();
    let released = false;
    const release = async () => { if (!released) { released = true; await options.release?.(); } };
    let status = "waiting";
    let pending: Promise<App | null> | undefined;
    let mounted: App | undefined;
    let closing: Promise<void> | undefined;
    let cancel = () => {};
    let connected = host.isConnected;
    let removalObserver: MutationObserver | undefined;
    const report = (error: unknown) => { try { options.onError?.(error); } catch {} };
    const handle: AsyncIslandHandle<App> = Object.freeze({
      activate() {
        if (connected && !host.isConnected) handle.dispose();
        if (status === "disposed") return Promise.resolve(null);
        if (pending) return pending;
        status = "loading";
        cancel();
        pending = Promise.resolve().then(() => {
          if (controller.signal.aborted) return null;
          return options.mount(controller.signal);
        }).then(async application => {
          if (connected && !host.isConnected) void handle.dispose();
          if (!application) return null;
          if (controller.signal.aborted) { await application.dispose(); return null; }
          mounted = application;
          status = application.status ?? "running";
          return mounted;
        }).catch(error => {
          if (status === "disposed") return null;
          status = "failed";
          void release().catch(report);
          report(error);
          return null;
        });
        return pending;
      },
      dispose() {
        if (closing) return closing;
        status = "disposed";
        controller.abort();
        cancel();
        removalObserver?.disconnect();
        host.removeEventListener("web:activate", activate);
        registered.delete(host);
        islands.delete(id);
        closing = Promise.allSettled([release(), Promise.resolve().then(() => mounted?.dispose()), pending]).then(results => {
          for (const result of results) if (result.status === "rejected") report(result.reason);
        });
        return closing;
      },
      get status() { return status === "disposed" ? status : mounted?.status ?? status; },
      get application() { return mounted ?? null; },
    });
    const activate = () => { void handle.activate(); };
    host.addEventListener("web:activate", activate);
    registered.add(host);
    islands.set(id, handle);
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
      const window = document.defaultView!;
      if (typeof window.requestIdleCallback === "function") {
        const id = window.requestIdleCallback(() => handle.activate());
        cancel = () => window.cancelIdleCallback(id);
      } else {
        const id = setTimeout(() => handle.activate(), 0);
        cancel = () => clearTimeout(id);
      }
    }
    if (strategy === "visible") {
      const Observer = document.defaultView!.IntersectionObserver;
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
    if (closing) return closing;
    disposed = true;
    closing = Promise.all([...islands.values()].map(island => island.dispose())).then(() => {});
    return closing;
  }, inspect: () => Object.freeze([...islands.entries()].map(([id, island]) => Object.freeze({ id, status: island.status }))) });
}

export function createIslands(document: Document, defaults: Partial<IslandConfiguration> = {}) {
  const manager = createIslandManager<ReturnType<typeof hydrateComponent>>(document);
  return Object.freeze({ ...manager, register(host: Element, configuration: IslandConfiguration): IslandHandle {
    const options = {...defaults, ...configuration};
    if (typeof options.load !== "function") throw new HydrationError("missing-loader");
    const tracker = createEarlyFormTracker(host);
    try {
      return manager.register(host, {
        strategy: options.strategy, onError: options.onError,
        release: () => tracker.dispose(),
        async mount(signal) {
          const module = await options.load();
          if (signal.aborted) throw signal.reason;
          const api = (module as {api?: HydrationApi}).api ?? module as HydrationApi;
          const text = await (typeof options.envelope === "function" ? options.envelope() : options.envelope);
          if (signal.aborted) throw signal.reason;
          return hydrateComponent(host, api, text, {...options, tracker});
        },
      });
    } catch (error) { tracker.dispose(); throw error; }
  }});
}
