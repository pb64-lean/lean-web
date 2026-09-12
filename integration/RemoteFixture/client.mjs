import * as api from "./program.mjs";
import { createBridge } from "../../runtime/bridge.mjs";
import { createEffectRegistry } from "../../runtime/capability.mjs";

export { api };

export function client(baseURL, configuration = {}) {
  const registry = createEffectRegistry(api, { effects: { "Web.Remote.provider": {
    baseURL, allowedOrigins: [new URL(baseURL).origin], credentials: "omit",
    allowedHeaders: ["authorization"], authentication: () => [["Authorization", "Bearer accepted"]], ...configuration,
  } } });
  const adapter = createBridge(api).taskAdapter;
  return async (mode, count = 9007199254740993n, key = "", context = {}) => {
    let task = api.task(mode, count, key);
    for (let step = 0; step < 8; step++) {
      const current = adapter.inspect(task);
      if (current.kind === "pure") return current.value;
      const result = await registry(current.operation).run(current.operation, context).promise;
      task = current.resume(result);
    }
    throw new Error("remote fixture task did not terminate");
  };
}
