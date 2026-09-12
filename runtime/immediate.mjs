export class ImmediateError extends Error {
  constructor(kind, message = "") {
    super(message);
    this.name = "ImmediateError";
    this.kind = kind;
  }
}

export function immediateError(error) {
  if (error instanceof ImmediateError) return error;
  return new ImmediateError(["NotAllowedError", "SecurityError"].includes(error?.name) ? "denied" : "failed",
    error instanceof Error ? error.message : String(error));
}

function extensionResult(result) {
  if (!result || typeof result.ok !== "boolean" || typeof (result.ok ? result.value : result.error) !== "string") {
    throw new ImmediateError("invalidResult", "An immediate extension must return text in an explicit success or failure");
  }
  if (!result.ok) throw new ImmediateError("application", result.error);
  return result.value;
}

export function initiateImmediate(operation, context, registry = {}) {
  if (!context.isLive()) throw new ImmediateError("denied", "The action owner is inactive");
  const host = context.host;
  const document = host.ownerDocument;
  const window = document.defaultView;
  try {
    switch (operation.kind) {
      case "focus": {
        const target = operation.target === "current" ? context.currentTarget
          : [...host.querySelectorAll("[id]")].find(node => node.id === operation.value);
        if (!target || !host.contains(target)) throw new ImmediateError("targetMissing", "The focus target is outside the mounted root or absent");
        if (typeof target.focus !== "function") throw new ImmediateError("unsupported", "The target has no focus method");
        target.focus({ preventScroll: !!operation.preventScroll });
        if (target.getRootNode().activeElement !== target) throw new ImmediateError("denied", "The browser did not focus the target");
        return "";
      }
      case "openWindow": {
        let url;
        try { url = new URL(operation.value, document.baseURI); }
        catch { throw new ImmediateError("invalidArgument", "The new window URL is invalid"); }
        if (!["http:", "https:"].includes(url.protocol)) throw new ImmediateError("invalidArgument", "A new window URL must use HTTP or HTTPS");
        if (typeof window?.open !== "function") throw new ImmediateError("unsupported", "Opening a window is unavailable");
        // Opening with noopener returns null even on success; isolate the blank context before navigation.
        let opened;
        try { opened = window.open("about:blank", "_blank"); }
        catch (error) {
          if (error?.name === "InvalidAccessError") throw new ImmediateError("denied", error.message);
          throw error;
        }
        if (!opened) throw new ImmediateError("denied", "The browser did not open a window");
        try {
          opened.opener = null;
          opened.location.replace(url.href);
        } catch (error) {
          opened.close();
          throw error;
        }
        return "";
      }
      case "writeClipboard": {
        const clipboard = window?.navigator.clipboard;
        if (typeof clipboard?.writeText !== "function") throw new ImmediateError("unsupported", "Clipboard writing is unavailable");
        return Promise.resolve(clipboard.writeText(operation.value)).then(() => "", error => { throw immediateError(error); });
      }
      case "extension": {
        const interpreter = registry instanceof Map ? registry.get(operation.name)
          : Object.hasOwn(registry, operation.name) ? registry[operation.name] : undefined;
        if (typeof interpreter !== "function") throw new ImmediateError("unsupported", `Immediate extension ${operation.name} is not installed`);
        const result = interpreter(operation.value, Object.freeze({ host, currentTarget: context.currentTarget,
          owner: context.owner, isLive: context.isLive, onCleanup: context.onCleanup }));
        return result && typeof result.then === "function" ? Promise.resolve(result).then(extensionResult,
          error => { throw immediateError(error); }) : extensionResult(result);
      }
      default: throw new ImmediateError("unsupported", "Unknown immediate action");
    }
  } catch (error) { throw immediateError(error); }
}
