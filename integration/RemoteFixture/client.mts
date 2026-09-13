import type { EffectContext, EffectHandle, Outcome } from "../../runtime/effects.mjs";
import * as api from "./program.mjs";
import { createBridge } from "../../runtime/bridge.mjs";
import { createEffectRegistry } from "../../runtime/capability.mjs";

type RemoteRegistry = (operation: unknown) => {
  run(operation: unknown, context: EffectContext): EffectHandle<Outcome>;
};

export { api };

export function client(baseURL: string, configuration: { authentication?: () => [string, string][] } = {}) {
  const registry = createEffectRegistry(api, { effects: { "Web.Remote.provider": {
    baseURL, allowedOrigins: [new URL(baseURL).origin], credentials: "omit",
    allowedHeaders: ["authorization"], authentication: () => [["Authorization", "Bearer accepted"]], ...configuration,
  } } }) as RemoteRegistry;
  const adapter = createBridge(api).taskAdapter;
  return async (mode: string, count = 9007199254740993n, key = "", context: EffectContext = {}): Promise<string[]> => {
    let task = api.task(mode, count, key);
    for (let step = 0; step < 8; step++) {
      const current = adapter.inspect(task);
      if (current.kind === "pure") return current.value as string[];
      const result = await registry(current.operation).run(current.operation, context).promise;
      task = current.resume(result);
    }
    throw new Error("remote fixture task did not terminate");
  };
}
