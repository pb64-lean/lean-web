import type { Owner, Outcome } from "./effects.mjs";

export type ImmediateOperation =
  | { kind: "focus"; target: "current" | "id"; value: string; preventScroll?: boolean }
  | { kind: "openWindow" | "writeClipboard"; value: string }
  | { kind: "extension"; name: string; value: string }
  | { kind: "preventDefault" }
  | { kind: "stopPropagation"; immediate: boolean }
  | { kind: "setTransferData"; target: "drag" | "clipboard"; format: string; value: string }
  | { kind: "clearTransferData"; target: "drag" | "clipboard"; format: string | null }
  | { kind: "setDropEffect"; value: DataTransfer["dropEffect"] }
  | { kind: "setDragEffect"; value: DataTransfer["effectAllowed"] }
  | { kind: "pointerCapture"; capture: boolean }
  | { kind: "sequence"; operations: readonly ImmediateOperation[] };
export interface ImmediateContext {
  host: Element | DocumentFragment;
  currentTarget: Element;
  nativeEvent?: Event;
  passive?: boolean;
  owner?: Owner | null;
  isLive(): boolean;
  onCleanup(cleanup: () => void): unknown;
}
export type ImmediateExtension = (value: string, context: ImmediateContext) => unknown;
export type ImmediateRegistry = Map<string, ImmediateExtension> | { [name: string]: ImmediateExtension };

export class ImmediateError extends Error {
  declare kind: string;
  constructor(kind: string, message = "") {
    super(message);
    this.name = "ImmediateError";
    this.kind = kind;
  }
}

export function immediateError(error: unknown) {
  if (error instanceof ImmediateError) return error;
  return new ImmediateError(["NotAllowedError", "SecurityError"].includes((error as { name?: string } | null)?.name as string) ? "denied" : "failed",
    error instanceof Error ? error.message : String(error));
}

function extensionResult(input: unknown) {
  const result = input as Outcome<string, string>;
  if (!result || typeof result.ok !== "boolean" || typeof (result.ok ? result.value : result.error) !== "string") {
    throw new ImmediateError("invalidResult", "An immediate extension must return text in an explicit success or failure");
  }
  if (!result.ok) throw new ImmediateError("application", result.error);
  return result.value;
}

export function initiateImmediate(operation: ImmediateOperation, context: ImmediateContext, registry: ImmediateRegistry = {}): string | Promise<string> {
  if (!context.isLive()) throw new ImmediateError("denied", "The action owner is inactive");
  const host = context.host;
  const document = host.ownerDocument;
  const window = document.defaultView;
  try {
    const event = () => {
      if (!context.nativeEvent || context.nativeEvent.eventPhase === Event.NONE) {
        throw new ImmediateError("denied", "The native event is no longer being dispatched");
      }
      return context.nativeEvent;
    };
    const transfer = (target: "drag" | "clipboard") => {
      const current = event() as DragEvent & ClipboardEvent;
      const value = target === "drag" ? current.dataTransfer : current.clipboardData;
      if (!value) throw new ImmediateError("unsupported", `The event has no ${target} data`);
      return value;
    };
    switch (operation.kind) {
      case "preventDefault": {
        const current = event();
        if (context.passive || !current.cancelable) throw new ImmediateError("denied", "The event cannot be cancelled");
        current.preventDefault();
        if (!current.defaultPrevented) throw new ImmediateError("denied", "The browser did not cancel the event");
        return "";
      }
      case "stopPropagation": {
        const current = event();
        if (operation.immediate) current.stopImmediatePropagation(); else current.stopPropagation();
        return "";
      }
      case "setTransferData": {
        const current = event();
        if ((operation.target === "drag" && current.type !== "dragstart") ||
            (operation.target === "clipboard" && current.type !== "copy" && current.type !== "cut")) {
          throw new ImmediateError("denied", "Event data can only be changed while starting a drag, copy, or cut");
        }
        transfer(operation.target).setData(operation.format, operation.value);
        return "";
      }
      case "clearTransferData": {
        const current = event();
        if ((operation.target === "drag" && current.type !== "dragstart") ||
            (operation.target === "clipboard" && current.type !== "copy" && current.type !== "cut")) {
          throw new ImmediateError("denied", "Event data can only be changed while starting a drag, copy, or cut");
        }
        const data = transfer(operation.target);
        if (operation.format === null) data.clearData(); else data.clearData(operation.format);
        return "";
      }
      case "setDropEffect": {
        const current = event();
        if (current.type !== "dragenter" && current.type !== "dragover") throw new ImmediateError("denied", "Drop feedback requires dragenter or dragover");
        transfer("drag").dropEffect = operation.value;
        return "";
      }
      case "setDragEffect": {
        if (event().type !== "dragstart") throw new ImmediateError("denied", "Allowed drag effects require dragstart");
        transfer("drag").effectAllowed = operation.value;
        return "";
      }
      case "pointerCapture": {
        const current = event() as PointerEvent;
        if (!Number.isInteger(current.pointerId)) throw new ImmediateError("unsupported", "The event has no pointer");
        const target = context.currentTarget;
        if (operation.capture) target.setPointerCapture(current.pointerId); else target.releasePointerCapture(current.pointerId);
        return "";
      }
      case "sequence": {
        const results: (string | Promise<string>)[] = [];
        try {
          for (const value of operation.operations) results.push(initiateImmediate(value, context, registry));
        } catch (error) {
          void Promise.allSettled(results);
          throw error;
        }
        return results.some(value => typeof value !== "string") ? Promise.all(results).then(() => "") : "";
      }
      case "focus": {
        const target = (operation.target === "current" ? context.currentTarget
          : [...host.querySelectorAll("[id]")].find(node => node.id === operation.value)) as (Element & { focus?: (options: FocusOptions) => void }) | undefined;
        if (!target || !host.contains(target)) throw new ImmediateError("targetMissing", "The focus target is outside the mounted root or absent");
        if (typeof target.focus !== "function") throw new ImmediateError("unsupported", "The target has no focus method");
        target.focus({ preventScroll: !!operation.preventScroll });
        if ((target.getRootNode() as Document | ShadowRoot).activeElement !== target) throw new ImmediateError("denied", "The browser did not focus the target");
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
          if ((error as { name?: string } | null)?.name === "InvalidAccessError") throw new ImmediateError("denied", (error as Error).message);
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
          owner: context.owner, nativeEvent: context.nativeEvent, passive: context.passive, isLive: context.isLive, onCleanup: context.onCleanup }));
        return result && typeof (result as PromiseLike<unknown>).then === "function" ? Promise.resolve(result).then(extensionResult,
          error => { throw immediateError(error); }) : extensionResult(result);
      }
      default: throw new ImmediateError("unsupported", "Unknown immediate action");
    }
  } catch (error) { throw immediateError(error); }
}
