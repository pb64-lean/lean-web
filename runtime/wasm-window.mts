import { replaceHistoryUrl } from "./router.mjs";

export const WASM_WINDOW_EXTENSION = "web.window";

interface SubscriptionContext {
  readonly signal: AbortSignal;
  emit(payload: unknown): void;
  fail(error: {code: "hostException"; message: string}): void;
}

interface WindowLike {
  readonly location: {
    hash: string;
    readonly href: string;
    assign(url: string): void;
    replace(url: string): void;
  };
  readonly history: Pick<History, "state" | "replaceState">;
  readonly document: {
    querySelector(selector: string): Element | null;
  };
  readonly navigator?: {
    readonly clipboard?: {
      writeText?(text: string): Promise<void>;
    };
  };
  addEventListener(type: string, listener: () => void): void;
  removeEventListener(type: string, listener: () => void): void;
  requestAnimationFrame?(callback: () => void): number;
  cancelAnimationFrame?(handle: number): void;
}

function isSafeNavigationUrl(url: string): boolean {
  if (url.length === 0 || /[\u0000-\u001f\u007f]/.test(url)) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  if (trimmed.startsWith("#") || trimmed.startsWith("?")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function createWasmWindow(win: WindowLike = globalThis.window) {
  const nextFrame = (signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (!win.requestAnimationFrame) return queueMicrotask(resolve);
    let frame: number;
    const abort = () => {
      win.cancelAnimationFrame?.(frame);
      reject(signal.reason);
    };
    signal.addEventListener("abort", abort, {once: true});
    try {
      frame = win.requestAnimationFrame(() => {
        signal.removeEventListener("abort", abort);
        resolve();
      });
    } catch (error) {
      signal.removeEventListener("abort", abort);
      reject(error);
    }
  });

  const extension = async (payload: string, context: {signal: AbortSignal}): Promise<string> => {
    context.signal.throwIfAborted();
    const request = JSON.parse(payload);
    if (!Array.isArray(request) || request.length === 0 || typeof request[0] !== "string") {
      throw new TypeError("Invalid browser window request");
    }
    const op = request[0];
    if (op === "hash.get" && request.length === 1) {
      return JSON.stringify(win.location.hash || "");
    }
    if (op === "hash.set" && request.length === 3 && typeof request[1] === "string" && typeof request[2] === "boolean") {
      const next = request[1].startsWith("#") ? request[1] : `#${request[1]}`;
      if (win.location.hash !== next) {
        if (request[2]) {
          const url = new URL(win.location.href);
          url.hash = next;
          replaceHistoryUrl(win.history, url);
        } else {
          win.location.hash = next;
        }
      }
      return JSON.stringify(win.location.hash || "");
    }
    if ((op === "location.assign" || op === "location.replace") && request.length === 2 && typeof request[1] === "string") {
      if (!isSafeNavigationUrl(request[1])) {
        throw new TypeError("Unsupported navigation URL");
      }
      if (op === "location.assign") win.location.assign(request[1]);
      else win.location.replace(request[1]);
      return "null";
    }
    if (op === "clipboard.writeText" && request.length === 2 && typeof request[1] === "string") {
      try {
        if (typeof win.navigator?.clipboard?.writeText === "function") {
          await win.navigator.clipboard.writeText(request[1]);
          return "true";
        }
        return "false";
      } catch {
        return "false";
      }
    }
    if (op === "time.timezoneOffsetMinutes" && request.length === 1) {
      return JSON.stringify(new Date().getTimezoneOffset());
    }
    if ((op === "dom.scrollToBottom" || op === "dom.focus") && request.length === 2 && typeof request[1] === "string") {
      await nextFrame(context.signal);
      context.signal.throwIfAborted();
      const element = win.document.querySelector(request[1]);
      if (element) {
        if (op === "dom.focus") (element as HTMLElement).focus();
        else element.scrollTop = element.scrollHeight;
      }
      return "true";
    }
    throw new TypeError(`Unknown browser window operation ${op}`);
  };

  const subscription = (payload: string, context: SubscriptionContext) => {
    context.signal.throwIfAborted();
    if (payload !== "hashchange") {
      throw new TypeError(`Unknown browser window subscription ${payload}`);
    }
    const emit = () => {
      if (!context.signal.aborted) context.emit(win.location.hash || "");
    };
    win.addEventListener("hashchange", emit);
    emit();
    return () => {
      win.removeEventListener("hashchange", emit);
    };
  };

  return Object.freeze({
    hostModule: {
      extensions: new Map([[WASM_WINDOW_EXTENSION, extension]]),
      subscriptions: new Map([[WASM_WINDOW_EXTENSION, subscription]]),
    },
  });
}
