export class ScopeClosedError extends Error {
  constructor(reason) { super("WEB_REQUEST_CLOSED"); this.name = "ScopeClosedError"; this.reason = reason; }
}

export function createRequestScope(options = {}) {
  const controller = new AbortController();
  const resources = [];
  let reason = null;
  const pending = new Set();
  let closing;
  let resolveClosed;
  const closed = new Promise(resolve => { resolveClosed = resolve; });
  const report = error => { try { options.onCleanupError?.(error); } catch {} };
  const release = resource => {
    if (resource.promise) return resource.promise;
    resource.active = false;
    const index = resources.indexOf(resource);
    if (index !== -1) resources.splice(index, 1);
    const cleanup = resource.cleanup;
    resource.cleanup = null;
    resource.promise = Promise.resolve().then(cleanup).catch(report).finally(() => { pending.delete(resource.promise); });
    pending.add(resource.promise);
    return resource.promise;
  };
  const scope = Object.freeze({
    signal: controller.signal,
    closed,
    get reason() { return reason; },
    get isClosed() { return reason !== null; },
    check() { if (reason !== null) throw new ScopeClosedError(reason); },
    acquire(cleanup) {
      if (typeof cleanup !== "function") throw new TypeError("A cleanup function is required");
      const resource = { cleanup, active: true, promise: null };
      if (reason === null) resources.push(resource);
      else void release(resource);
      return () => release(resource);
    },
    race(value) {
      const promise = Promise.resolve(value);
      if (reason !== null) { promise.catch(() => {}); return Promise.reject(new ScopeClosedError(reason)); }
      return new Promise((resolve, reject) => {
        const aborted = () => { controller.signal.removeEventListener("abort", aborted); reject(new ScopeClosedError(reason)); };
        controller.signal.addEventListener("abort", aborted, { once: true });
        promise.then(value => {
          controller.signal.removeEventListener("abort", aborted);
          if (reason === null) resolve(value); else reject(new ScopeClosedError(reason));
        }, error => { controller.signal.removeEventListener("abort", aborted); reject(error); });
      });
    },
    close(why = "cancelled") {
      if (closing) return closing;
      if (!["completed", "failed", "timeout", "cancelled", "disconnected", "shutdown"].includes(why)) {
        throw new TypeError("Invalid request close reason");
      }
      reason = why;
      closing = Promise.resolve().then(async () => {
        while (resources.length) await release(resources.pop());
        while (pending.size) await Promise.all([...pending]);
      }).finally(resolveClosed);
      controller.abort(why);
      return closing;
    },
    inspect() { return Object.freeze({ reason, resources: resources.length, pendingCleanup: pending.size }); },
  });
  return scope;
}
