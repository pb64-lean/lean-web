import { createIslandManager, type AsyncIslandConfiguration, type IslandApplication } from "./islands.mjs";

export function startWasmIslands<App extends IslandApplication>(document: Document, selector: string,
  strategy: NonNullable<AsyncIslandConfiguration<App>["strategy"]>,
  prepare: (host: Element) => Pick<AsyncIslandConfiguration<App>, "mount" | "release">) {
  const manager = createIslandManager<App>(document);
  const hosts = new Map<Element, ReturnType<typeof manager.register> | null>();
  let disposed = false;
  let closing: Promise<void> | undefined;
  const report = (error: unknown) => console.error(error);
  const register = (host: Element) => {
    if (disposed) throw new Error("The islands are disposed");
    const previous = hosts.get(host);
    if (previous && previous.status !== "disposed") return previous;
    hosts.set(host, null);
    const prepared = prepare(host);
    try {
      const activation = host.getAttribute("data-web-activation") ?? strategy;
      const handle = manager.register(host, {...prepared, strategy: activation as typeof strategy, onError: report});
      hosts.set(host, handle);
      return handle;
    } catch (error) { void Promise.resolve(prepared.release?.()).catch(report); throw error; }
  };
  const discover = () => {
    if (disposed) return;
    for (const [host] of hosts) if (!host.isConnected) hosts.delete(host);
    for (const host of document.querySelectorAll(selector)) {
      if (document.body?.hasAttribute("data-web-stream") && host.hasAttribute("data-web-root")) {
        const envelope = host.nextSibling;
        const ready = envelope?.nextSibling;
        if (!(envelope instanceof document.defaultView!.HTMLScriptElement) ||
            envelope.getAttribute("data-web-envelope") !== host.id || ready?.nodeType !== 8 ||
            (ready as Comment).data !== "web:hydrated:ready") continue;
      }
      if (!hosts.has(host)) try { register(host); } catch (error) { report(error); }
    }
  };
  discover();
  const observer = new document.defaultView!.MutationObserver(discover);
  observer.observe(document.documentElement, {childList: true, subtree: true});
  const dispose = () => {
    if (closing) return closing;
    disposed = true;
    observer.disconnect();
    document.defaultView?.removeEventListener("pagehide", pagehide);
    hosts.clear();
    closing = manager.dispose();
    return closing;
  };
  const pagehide = (event: PageTransitionEvent) => { if (!event.persisted) void dispose(); };
  document.defaultView?.addEventListener("pagehide", pagehide);
  return Object.freeze({register, dispose, inspect: manager.inspect});
}
