interface Context {capture(): ((value: unknown) => boolean) & {release?(): void};}
const adapter = {
  mount(node: Element, props: unknown, context: Context) {
    node.textContent = String(props);
    const state = window as unknown as {captureForeign: () => void; emitForeign: (value: string) => boolean};
    state.captureForeign = () => {state.emitForeign = context.capture();};
    return null;
  },
  update(_handle: unknown, props: unknown, node: Element) {node.textContent = String(props);},
  dispose(_handle: unknown, node: Element) {node.replaceChildren();},
};
export default function createHost() {
  const state = window as unknown as {timerMetrics: {started: number[]; cancelled: number; disposed: number}};
  state.timerMetrics = {started: [], cancelled: 0, disposed: 0};
  const timer = {sleep(milliseconds: number, context?: {signal?: AbortSignal; scope?: {defer(cleanup: () => void): unknown}}) {
    state.timerMetrics.started.push(milliseconds);
    context?.scope?.defer(() => {state.timerMetrics.disposed++;});
    return new Promise<void>((_resolve, reject) => {
      const cancel = () => {state.timerMetrics.cancelled++; reject(context?.signal?.reason);};
      if (context?.signal?.aborted) cancel();
      else context?.signal?.addEventListener("abort", cancel, {once: true});
    });
  }};
  return {capabilities: {timer}, renderer: {foreignAdapters: {"fixture.retained": adapter}}};
}
