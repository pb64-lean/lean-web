export interface DocumentStreamOptions {
  readonly maxBoundaries?: number;
  readonly maxChunkBytes?: number;
  readonly maxPendingChunks?: number;
  readonly onError?: (error: unknown) => void;
  readonly onBoundaryError?: (boundary: {id: string; key: string; code: string}) => void;
}

interface Boundary {
  readonly id: string;
  readonly parent: string;
  readonly start: Comment;
  end?: Comment;
  applied: boolean;
  retired: boolean;
}
interface Chunk {readonly id: string; readonly template: HTMLTemplateElement; readonly ready: Comment;}
export interface DocumentStream {
  dispose(): void;
  inspect(): {boundaries: number; pending: number; applied: number; retired: number};
}

const streams = new WeakMap<Document, DocumentStream>();

export function startDocumentStream(document: Document, options: DocumentStreamOptions = {}): DocumentStream {
  const previous = streams.get(document);
  if (previous) return previous;
  const configured = (name: string, fallback: number) => {
    const value = document.body?.getAttribute(name);
    if (value === null || value === undefined) return fallback;
    if (!/^[1-9][0-9]*$/.test(value) || value.length > 16) throw new RangeError("Invalid document stream limit");
    return Number(value);
  };
  const maximum = options.maxBoundaries ?? configured("data-web-stream-boundaries", 4096);
  const maxBytes = options.maxChunkBytes ?? configured("data-web-stream-chunk-bytes", 1048576);
  const maxPending = options.maxPendingChunks ?? maximum;
  for (const limit of [maximum, maxBytes, maxPending]) {
    if (!Number.isSafeInteger(limit) || limit <= 0) throw new RangeError("Document stream limits must be positive integers");
  }
  const window = document.defaultView!;
  const report = (error: unknown) => {try {(options.onError ?? console.error)(error);} catch {}};
  const boundaries = new Map<string, Boundary>();
  const queued = new Set<Comment>();
  const pending: Chunk[] = [];
  let disposed = false;
  let draining = false;
  let applied = 0;
  let ended = false;
  const id = (value: unknown, root = false): value is string => typeof value === "string" &&
    /^(0|[1-9][0-9]*)$/.test(value) && value.length <= 16 && Number.isSafeInteger(Number(value)) &&
    Number(value) <= maximum && (root || value !== "0");
  const retire = () => {
    for (const boundary of boundaries.values()) {
      if (!boundary.start.isConnected || (boundary.end && !boundary.end.isConnected)) boundary.retired = true;
    }
  };
  const scanComment = (node: Comment) => {
    if (node.data === "web:stream:done") {ended = true; return;}
    const start = /^web:stream:([0-9]+):([0-9]+):start$/.exec(node.data);
    if (start) {
      if (!id(start[1]) || !id(start[2], true)) throw new TypeError("Invalid streamed boundary identity");
      const existing = boundaries.get(start[1]);
      if (existing?.start === node) return;
      if (existing || boundaries.size >= maximum) throw new TypeError("Duplicate or excessive streamed boundaries");
      boundaries.set(start[1], {id: start[1], parent: start[2], start: node, applied: false, retired: false});
      return;
    }
    const end = /^web:stream:([0-9]+):end$/.exec(node.data);
    if (end) {
      const boundary = boundaries.get(end[1]);
      if (!boundary || (boundary.end && boundary.end !== node)) throw new TypeError("Unmatched streamed boundary end");
      boundary.end = node;
      return;
    }
    const ready = /^web:stream-chunk:([0-9]+):ready$/.exec(node.data);
    if (!ready || queued.has(node)) return;
    if (!id(ready[1]) || pending.length >= maxPending) throw new RangeError("Pending document stream chunks exceed their limit");
    const template = node.previousSibling;
    if (!(template instanceof window.HTMLTemplateElement) || template.getAttribute("data-web-stream-chunk") !== ready[1]) {
      throw new TypeError("A completed stream chunk requires its preceding template");
    }
    queued.add(node);
    pending.push({id: ready[1], template, ready: node});
  };
  const scan = (root: Node) => {
    if (root.nodeType === 8) scanComment(root as Comment);
    const walker = document.createTreeWalker(root, 128);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) scanComment(node as Comment);
  };
  const inside = (parent: Boundary, child: Boundary) => parent.end && child.end &&
    !!(parent.start.compareDocumentPosition(child.start) & 4) &&
    !!(child.end.compareDocumentPosition(parent.end) & 4);
  const remove = (chunk: Chunk) => {chunk.template.remove(); chunk.ready.remove(); queued.delete(chunk.ready);};
  const apply = (chunk: Chunk): boolean => {
    const boundary = boundaries.get(chunk.id);
    if (!boundary || !boundary.end) return false;
    if (boundary.retired || !boundary.start.isConnected || !boundary.end.isConnected) {
      boundary.retired = true;
      remove(chunk);
      return true;
    }
    if (boundary.applied) throw new TypeError("A streamed boundary completed more than once");
    if (boundary.start.parentNode !== boundary.end.parentNode || !(boundary.start.compareDocumentPosition(boundary.end) & 4)) {
      throw new TypeError("A streamed boundary changed its parent");
    }
    if (boundary.parent !== "0") {
      const parent = boundaries.get(boundary.parent);
      if (!parent || parent.retired || !inside(parent, boundary)) {
        boundary.retired = true;
        remove(chunk);
        return true;
      }
    }
    if ([...chunk.template.content.childNodes].some(node => node.nodeType !== 3)) {
      throw new TypeError("Stream chunk templates must contain only JSON text");
    }
    const text = chunk.template.content.textContent ?? "";
    if (new TextEncoder().encode(text).byteLength > maxBytes) throw new RangeError("Stream chunk exceeds its byte limit");
    const payload: unknown = JSON.parse(text);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new TypeError("A stream chunk must be an object");
    const fields = payload as Record<string, unknown>;
    if (Object.keys(fields).sort().join(",") !== "error,html,id,key,parent,version" || fields.version !== 1 ||
        fields.id !== boundary.id || fields.parent !== boundary.parent || typeof fields.html !== "string" ||
        typeof fields.key !== "string" || fields.key.length > 256 || (fields.error !== null && typeof fields.error !== "string")) {
      throw new TypeError("A stream chunk has invalid fields or ownership");
    }
    const range = document.createRange();
    range.setStartAfter(boundary.start);
    range.setEndBefore(boundary.end);
    const fragment = range.createContextualFragment(fields.html);
    for (const script of fragment.querySelectorAll("script")) {
      if (script.namespaceURI !== "http://www.w3.org/1999/xhtml" || script.type !== "application/json" ||
          !script.hasAttribute("data-web-envelope") || script.hasAttribute("src")) {
        throw new TypeError("Deferred document content cannot execute scripts");
      }
    }
    if (!boundary.start.isConnected || !boundary.end.isConnected) {boundary.retired = true; remove(chunk); return true;}
    const inserted = [...fragment.childNodes];
    range.deleteContents();
    range.insertNode(fragment);
    boundary.applied = true;
    applied++;
    retire();
    for (const node of inserted) scan(node);
    remove(chunk);
    if (fields.error !== null) {
      const error = {id: boundary.id, key: fields.key, code: fields.error};
      options.onBoundaryError?.(error);
      document.dispatchEvent(new window.CustomEvent("web:stream-error", {detail: error}));
    }
    return true;
  };
  const drain = () => {
    if (disposed || draining) return;
    draining = true;
    try {
      retire();
      for (let index = 0; index < pending.length;) {
        const chunk = pending[index];
        try {
          if (!apply(chunk)) {index++; continue;}
        } catch (error) {remove(chunk); report(error);}
        pending.splice(index, 1);
      }
      if (ended) {
        if (pending.length || [...boundaries.values()].some(boundary => !boundary.applied && !boundary.retired)) {
          report(new Error("Document stream ended with incomplete boundaries"));
        }
        for (const chunk of pending) remove(chunk);
        handle.dispose();
      }
    } finally {draining = false;}
  };
  const observer = new window.MutationObserver(changes => {
    for (const change of changes) for (const node of change.addedNodes) {
      try {scan(node);} catch (error) {report(error);}
    }
    drain();
  });
  const handle: DocumentStream = Object.freeze({
    dispose() {
      if (disposed) return;
      disposed = true;
      observer.disconnect();
      window.removeEventListener("pagehide", pagehide);
      boundaries.clear(); pending.length = 0; queued.clear();
      if (!ended) streams.delete(document);
    },
    inspect: () => ({boundaries: boundaries.size, pending: pending.length, applied,
      retired: [...boundaries.values()].filter(boundary => boundary.retired).length}),
  });
  const pagehide = (event: PageTransitionEvent) => {if (!event.persisted) handle.dispose();};
  streams.set(document, handle);
  observer.observe(document.documentElement, {childList: true, subtree: true});
  window.addEventListener("pagehide", pagehide);
  try {scan(document);} catch (error) {report(error);}
  drain();
  return handle;
}
