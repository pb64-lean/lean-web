import { createNavigationProvider } from "./router-provider.mjs";
import type { Router } from "./router.mjs";

export const WASM_NAVIGATION_EXTENSION = "web.navigation";

interface SubscriptionContext {
  readonly signal: AbortSignal;
  emit(payload: unknown): void;
  fail(error: {code: "hostException"; message: string}): void;
}

export function createWasmNavigation() {
  let provider: ReturnType<typeof createNavigationProvider> | undefined;
  const subscriptions = new Map<() => void, AbortSignal>();
  const current = () => {
    if (!provider) throw new Error("The application router is not connected");
    return provider;
  };
  const hostModule = {
    extensions: new Map([[WASM_NAVIGATION_EXTENSION, async (payload: string, context: {signal: AbortSignal}) => {
      context.signal.throwIfAborted();
      const result = await current().run(payload).promise;
      if (!result.ok) throw new Error(JSON.parse(result.error) as string);
      return result.value;
    }]]),
    subscriptions: new Map([[WASM_NAVIGATION_EXTENSION, (payload: string, context: SubscriptionContext) => {
      context.signal.throwIfAborted();
      const stop = current().subscribe(payload, outcome => {
        if (context.signal.aborted) return;
        if (outcome.ok) context.emit(JSON.parse(outcome.value));
        else context.fail({code: "hostException", message: JSON.parse(outcome.error) as string});
      });
      const cleanup = () => { subscriptions.delete(cleanup); stop(); };
      subscriptions.set(cleanup, context.signal);
      return cleanup;
    }]]),
  };
  return Object.freeze({
    hostModule,
    connect(router: Router) {
      if (provider) throw new Error("The application router is already connected");
      provider = createNavigationProvider(undefined, {router});
    },
    disconnect() {
      for (const stop of [...subscriptions.keys()]) stop();
      provider = undefined;
    },
    get explicitCommit() { return [...subscriptions.values()].some(signal => !signal.aborted); },
  });
}

export type WasmNavigation = ReturnType<typeof createWasmNavigation>;
