const bounded = (value, name, maximum) => {
  if (!Number.isSafeInteger(value) || value < 1 || value > maximum) throw new RangeError(`Invalid inspector ${name}`);
  return value;
};
const message = error => { try { return String(error?.message ?? error).slice(0, 500); } catch { return "Projection failed"; } };

export function combineTraces(...traces) {
  if (!traces.length || traces.some(trace => typeof trace?.project !== "function")) throw new TypeError("Trace composition requires projections");
  const capacity = Math.max(...traces.map(trace => bounded(trace.capacity ?? 256, "trace capacity", 100000)));
  return Object.freeze({ capacity, project(event) { return traces.map(trace => trace.project(event)); } });
}

function projectSnapshot(value, limits) {
  let nodes = 0;
  let bytes = 0;
  const seen = new Set();
  const visit = (value, depth) => {
    if (++nodes > limits.nodes || depth > limits.depth) throw new Error("Projection exceeds structural limits");
    if (typeof value === "bigint") value = value.toString() + "n";
    if (typeof value === "string") {
      if (value.length > limits.bytes) throw new Error("Projection exceeds byte limit");
      bytes += new TextEncoder().encode(value).length;
      if (bytes > limits.bytes) throw new Error("Projection exceeds byte limit");
      return value;
    }
    if (value === null || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
    if (!value || typeof value !== "object" || (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
      throw new Error("Projection requires plain data");
    }
    if (seen.has(value)) throw new Error("Projection contains a cycle");
    seen.add(value);
    let result;
    if (Array.isArray(value)) {
      if (value.length > limits.nodes) throw new Error("Projection exceeds structural limits");
      result = value.map(item => visit(item, depth + 1));
    }
    else {
      result = Object.create(null);
      for (const key of Object.keys(value).sort()) {
        visit(key, depth + 1);
        result[key] = visit(value[key], depth + 1);
      }
    }
    seen.delete(value);
    return Object.freeze(result);
  };
  const result = visit(value, 0);
  if (new TextEncoder().encode(JSON.stringify(result)).length > limits.bytes) throw new Error("Projection exceeds byte limit");
  return result;
}

export function createInspector(options = {}) {
  if (typeof options.projectInput !== "function" || typeof options.projectState !== "function") {
    throw new TypeError("The inspector requires explicit input and state projections");
  }
  if (options.projectView !== undefined && typeof options.projectView !== "function") throw new TypeError("View projection must be callable");
  const capacity = bounded(options.capacity ?? 100, "capacity", 10000);
  const limits = { nodes: bounded(options.maxNodes ?? 1024, "node limit", 100000),
    depth: bounded(options.maxDepth ?? 12, "depth limit", 64), bytes: bounded(options.maxBytes ?? 16384, "byte limit", 1048576) };
  const entries = [];
  const listeners = new Set();
  let order = 0n;
  let dropped = 0;
  let paused = false;
  let disposed = false;
  let application;
  let previousRegions = Object.create(null);
  const snapshot = value => projectSnapshot(value, limits);
  const owner = value => value ? { session: value.session, generation: value.generation } : null;
  const token = value => value ? { owner: owner(value.owner), key: value.key, revision: value.revision } : null;
  const notify = () => {
    for (const listener of [...listeners]) if (listeners.has(listener)) { try { listener(); } catch {} }
  };
  const append = value => {
    const entry = Object.freeze({ order: String(order++), ...value });
    entries.push(entry);
    if (entries.length > capacity) { entries.shift(); dropped++; }
    notify();
    return entry;
  };
  const project = event => {
    if (disposed || paused) return null;
    try {
      if (event.kind === "input") return append(snapshot({ kind: "input", sequence: event.sequence,
        owner: owner(event.target), completion: token(event.completion), input: options.projectInput(event.message, event) }));
      if (event.kind === "render") {
        const state = snapshot(options.projectState(event.state, event));
        let invalidated = [];
        if (options.projectView) {
          const regions = snapshot(options.projectView(event.view, event));
          if (!regions || typeof regions !== "object" || Array.isArray(regions)) throw new Error("View projection requires named regions");
          invalidated = [...new Set([...Object.keys(previousRegions), ...Object.keys(regions)])]
            .filter(key => JSON.stringify(previousRegions[key]) !== JSON.stringify(regions[key]));
          previousRegions = regions;
        }
        return append(snapshot({ kind: "render", state, owners: event.scopes.map(owner), invalidated }));
      }
      return null;
    } catch (error) {
      return append(Object.freeze({ kind: "projection-error", message: message(error) }));
    }
  };
  const current = () => {
    if (!application) return { status: "unattached", scopes: [] };
    try {
      const value = application.inspect();
      return snapshot({ status: value.status, pending: value.pending, scopes: value.scopes.map(scope => ({
        owner: owner(scope.owner), resources: scope.resources, operations: scope.operations.map(token),
      })) });
    } catch (error) { return { status: "unavailable", message: message(error), scopes: [] }; }
  };
  const inspector = {
    trace: Object.freeze({ capacity, project }),
    connect(value) {
      if (!value || typeof value.inspect !== "function") throw new TypeError("An inspectable application is required");
      if (disposed) return () => {};
      application = value;
      notify();
      return () => { if (application === value) { application = undefined; notify(); } };
    },
    snapshot: () => Object.freeze({ entries: [...entries], dropped, paused, current: current() }),
    error(error) {
      if (disposed || paused) return;
      try {
        const source = error?.source;
        append(snapshot({ kind: "error", phase: String(error?.phase ?? "application"), message: String(error?.message ?? error),
          source: source ? { module: source.module, name: source.name, line: source.line, column: source.column,
            endLine: source.endLine ?? source.line, endColumn: source.endColumn ?? source.column } : null }));
      } catch { append({ kind: "error", message: "Diagnostic exceeds inspector limits" }); }
    },
    pause(value = true) { paused = !!value; notify(); },
    clear() { entries.length = 0; dropped = 0; previousRegions = Object.create(null); notify(); },
    subscribe(listener) {
      if (typeof listener !== "function") throw new TypeError("Inspector listener must be callable");
      if (disposed) return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispose() { disposed = true; entries.length = 0; previousRegions = Object.create(null); application = undefined; listeners.clear(); },
  };
  return Object.freeze(inspector);
}

export function mountInspector(host, inspector) {
  if (!host?.ownerDocument || typeof inspector?.snapshot !== "function") throw new TypeError("An inspector host and controller are required");
  const document = host.ownerDocument;
  const panel = document.createElement("details");
  panel.open = true;
  panel.setAttribute("data-web-inspector", "");
  const title = document.createElement("summary"); title.textContent = "Application inspector";
  const status = document.createElement("p"); status.setAttribute("role", "status");
  const pause = document.createElement("button"); pause.type = "button";
  const clear = document.createElement("button"); clear.type = "button"; clear.textContent = "Clear history";
  const ownership = document.createElement("pre"); ownership.setAttribute("aria-label", "Task ownership");
  const history = document.createElement("ol"); history.setAttribute("aria-label", "Input and render history");
  panel.append(title, status, pause, clear, ownership, history);
  host.append(panel);
  let disposed = false;
  const render = () => {
    if (disposed) return;
    const value = inspector.snapshot();
    status.textContent = `${value.current.status}; ${value.entries.length} entries; ${value.dropped} discarded`;
    pause.textContent = value.paused ? "Resume capture" : "Pause capture";
    ownership.textContent = JSON.stringify(value.current.scopes, null, 2);
    history.replaceChildren(...value.entries.map(entry => {
      const item = document.createElement("li");
      const text = document.createElement("pre"); text.textContent = JSON.stringify(entry, null, 2);
      item.append(text); return item;
    }));
  };
  pause.addEventListener("click", () => inspector.pause(!inspector.snapshot().paused));
  clear.addEventListener("click", () => inspector.clear());
  const unsubscribe = inspector.subscribe(render);
  const timer = setInterval(render, 250);
  render();
  return Object.freeze({ dispose() { if (disposed) return; disposed = true; clearInterval(timer); unsubscribe(); panel.remove(); } });
}
