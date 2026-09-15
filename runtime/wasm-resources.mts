export const WASM_RESOURCES_EXTENSION = "web.resources";

interface ResourceScope {
  readonly active: boolean;
  isWithin(owner: ResourceScope): boolean;
  defer(cleanup: () => void): () => void;
}

interface ResourceContext {
  readonly signal: AbortSignal;
  readonly scope: ResourceScope;
}

export interface WasmResourceCodecs {
  encodeJsonPacket(value: unknown): Uint8Array;
  decodeJsonPacket(value: Uint8Array): unknown;
}

export function createWasmResources(codecs: WasmResourceCodecs) {
  const resources = new Map<string, {url: string; owner: ResourceScope; release(): void}>();
  const urls = new Map<string, string>();
  let disposed = false;
  const resolveResourceUrl = (value: string): string | undefined => {
    const entry = resources.get(urls.get(value) ?? value);
    return !disposed && entry?.owner.active ? entry.url : undefined;
  };
  const bytes = (payload: Uint8Array, context: ResourceContext): Uint8Array => {
    context.signal.throwIfAborted();
    if (disposed || !context.scope.active) throw new Error("The browser resources scope is inactive");
    const request = codecs.decodeJsonPacket(payload);
    if (!Array.isArray(request) || request.length !== 2 || !Array.isArray(request[0]) ||
        request[0].length !== 2 || !request[0].every(value => typeof value === "string") ||
        !(request[1] instanceof Uint8Array)) throw new TypeError("Invalid browser resource request");
    const [[operation, value], contents] = request as [[string, string], Uint8Array];
    if (operation === "create") {
      if (value.length > 1024 || /[^\x20-\x7e]/.test(value)) throw new TypeError("Invalid resource MIME type");
      const token = "web-resource:" + Array.from(crypto.getRandomValues(new Uint8Array(16)),
        value => value.toString(16).padStart(2, "0")).join("");
      const url = URL.createObjectURL(new Blob([new Uint8Array(contents)], {type: value}));
      let detach = () => {};
      const release = () => {
        if (!resources.delete(token)) return;
        urls.delete(url);
        detach();
        URL.revokeObjectURL(url);
      };
      resources.set(token, {url, owner: context.scope, release});
      urls.set(url, token);
      detach = context.scope.defer(release);
      try { return codecs.encodeJsonPacket(token); }
      catch (error) { release(); throw error; }
    }
    if (operation === "release" && contents.length === 0) {
      const entry = resources.get(value);
      if (!entry || !context.scope.isWithin(entry.owner)) throw new Error("The browser resource is unavailable in this scope");
      entry.release();
      return codecs.encodeJsonPacket(null);
    }
    throw new TypeError("Unknown browser resource operation");
  };
  return Object.freeze({
    hostModule: {
      extensions: new Map([[WASM_RESOURCES_EXTENSION, {bytes}]]),
      renderer: {resolveResourceUrl},
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of [...resources.values()]) entry.release();
    },
  });
}
