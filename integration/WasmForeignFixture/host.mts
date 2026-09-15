interface ForeignContext {
  emit(value: unknown): boolean;
  capture(): (value: unknown) => boolean;
  isLive(): boolean;
}

interface PickerProps {
  version: string;
  label: string;
}

interface PickerHandle {
  node: Element;
  props: PickerProps;
  context: ForeignContext;
  heading: HTMLElement;
}

function props(value: unknown): PickerProps {
  if (value === null || typeof value !== "object") throw new TypeError("Picker props must be an object");
  const input = value as Record<string, unknown>;
  if (typeof input.version !== "string" || typeof input.label !== "string") {
    throw new TypeError("Picker props fields must be text");
  }
  return { version: input.version, label: input.label };
}

function mountControls(handle: PickerHandle) {
  const action = (identity: string, label: string, run: () => void) => {
    const button = document.createElement("button");
    button.id = identity;
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", run);
    return button;
  };
  const result = (kind: string) => ({ kind, value: handle.props.version });
  handle.node.replaceChildren(handle.heading,
    action("adapter-sync", "Send result", () => { handle.context.emit(result("sync")); }),
    action("adapter-delay", "Send delayed result", () => {
      const emit = handle.context.capture();
      const value = result("delay");
      setTimeout(() => { document.body.dataset.delayedAccepted = String(emit(value)); }, 80);
    }),
    action("adapter-stale", "Send stale result", () => {
      const emit = handle.context.capture();
      const value = result("stale");
      setTimeout(() => { document.body.dataset.staleAccepted = String(emit(value)); }, 200);
    }),
    action("adapter-hide", "Remove boundary", () => {
      const context = handle.context;
      const emit = context.capture();
      const value = result("late");
      context.emit(result("hide"));
      setTimeout(() => { document.body.dataset.removedAccepted = String(emit(value)); }, 200);
    }));
}

const picker = {
  mount(node: Element, value: unknown, context: ForeignContext): PickerHandle {
    if (new URLSearchParams(location.search).get("failure") === "mount") throw new Error("Picker mount failed");
    const heading = document.createElement("h2");
    heading.id = "adapter-title";
    const handle = { node, props: props(value), context, heading };
    heading.textContent = handle.props.label;
    mountControls(handle);
    return handle;
  },
  update(handle: PickerHandle, value: unknown, _node: Element, context: ForeignContext) {
    if (new URLSearchParams(location.search).get("failure") === "update" && props(value).version !== "0")
      throw new Error("Picker update failed");
    handle.props = props(value);
    handle.context = context;
    handle.heading.textContent = handle.props.label;
  },
  dispose(handle: PickerHandle) { handle.node.replaceChildren(); },
};

export default function createHost() {
  return { renderer: { foreignAdapters: { "fixture.picker": picker } } };
}
