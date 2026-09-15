interface Context {
  onCleanup(cleanup: () => unknown): () => unknown;
  isLive(): boolean;
}

const widget = {
  mount(node: Element, props: unknown, context: Context) {
    const [key] = props as [string, string];
    context.onCleanup(() => { document.body.dataset[`released${key}`] = "true"; });
    if (key === "bad") throw new Error("Widget mount failed");
    node.textContent = `Widget ${key}`;
    return { key, context };
  },
  update(handle: { key: string; context: Context }, props: unknown) {
    const [, version] = props as [string, string];
    if (version !== "0") {
      queueMicrotask(() => { document.body.dataset.failedWidgetLive = String(handle.context.isLive()); });
      throw new Error("Widget update failed");
    }
  },
  dispose(_handle: unknown, node: Element) { node.replaceChildren(); },
};

export default function createHost() {
  return { renderer: { foreignAdapters: { "fixture.widget": widget } } };
}
