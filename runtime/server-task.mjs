import { setImmediate } from "node:timers/promises";
import { ServerFailure } from "./server.mjs";
import { createEffectRegistry } from "./capability.mjs";

const positive = (value, name) => {
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`Invalid ${name}`);
  return value;
};

function result(api, value) {
  const values = api.serverResultValues(value), errors = api.serverResultErrors(value);
  if (!Array.isArray(values) || !Array.isArray(errors) || values.length + errors.length !== 1) {
    throw new TypeError("Invalid compiled server result");
  }
  if (errors.length) throw new ServerFailure(errors[0]);
  return values[0];
}

export function createServerTaskRunner(api, options = {}) {
  const operations = positive(options.maxOperations ?? 10000, "server task operation limit");
  const yieldEvery = positive(options.yieldEvery ?? 64, "server task yield interval");
  const registry = createEffectRegistry(api, options);
  for (const name of ["serverTaskKind", "serverTaskValues", "serverTaskRequests", "serverTaskOperation",
    "serverTaskSuccess", "serverTaskError"]) {
    if (typeof api?.[name] !== "function") throw new TypeError("Compiled server task bridge mismatch");
  }
  return Object.freeze({
    async run(task, scope) {
      let count = 0;
      for (;;) {
        scope.check();
        const kind = api.serverTaskKind(task);
        if (kind === "pure") {
          const values = api.serverTaskValues(task);
          if (!Array.isArray(values) || values.length !== 1) throw new TypeError("Invalid compiled task value");
          return values[0];
        }
        if (kind !== "request") throw new TypeError("Invalid compiled task kind");
        if (count === operations) throw new Error("WEB_SERVER_TASK_LIMIT");
        if (count > 0 && count % yieldEvery === 0) {
          await scope.race(setImmediate(undefined, { signal: scope.signal }));
          scope.check();
        }
        count++;
        const requests = api.serverTaskRequests(task);
        if (!Array.isArray(requests) || requests.length !== 1) throw new TypeError("Invalid compiled task request");
        const request = requests[0];
        const operation = api.serverTaskOperation(request);
        const interpreter = typeof registry === "function" ? registry(operation) : registry?.resolve?.(operation);
        if (!interpreter || typeof interpreter.run !== "function") throw new TypeError("A server effect interpreter is required");
        const pending = interpreter.run(operation, Object.freeze({ scope, signal: scope.signal }));
        let outcome;
        if (pending && Object.hasOwn(pending, "promise")) {
          if (typeof pending.cancel !== "function") throw new TypeError("A server effect must return a cancellable promise");
          const release = scope.acquire(() => pending.cancel());
          try {
            const promise = pending.promise;
            if (!promise || typeof promise.then !== "function") throw new TypeError("A server effect must return a cancellable promise");
            outcome = await scope.race(promise);
          }
          finally { await release(); }
        }
        else outcome = pending;
        scope.check();
        if (!outcome || typeof outcome.ok !== "boolean") throw new TypeError("Invalid server effect outcome");
        task = outcome.ok ? api.serverTaskSuccess(request, outcome.value) : api.serverTaskError(request, outcome.error);
      }
    },
  });
}

export function createServerTaskHandler(api, handler, options = {}) {
  if (typeof handler !== "function") throw new TypeError("A compiled task handler is required");
  const runner = createServerTaskRunner(api, options);
  return async (scope, authority, request) => result(api, await runner.run(handler(authority, request), scope));
}

export function createServerEndpointHandler(api, description, handler, options = {}) {
  if (typeof handler !== "function") throw new TypeError("A compiled endpoint handler is required");
  const runner = createServerTaskRunner(api, options);
  const duration = api.serverEndpointTimeout(description);
  if (typeof duration !== "bigint" || duration < 1n || duration > 2147483647n) throw new TypeError("Invalid endpoint deadline");
  return async (scope, authority, request) => {
    scope.check();
    const input = result(api, api.serverEndpointInput(description, authority, request));
    const timer = setTimeout(() => { void scope.close("timeout"); }, Number(duration));
    const release = scope.acquire(() => clearTimeout(timer));
    try {
      const value = await runner.run(handler(authority, input, request), scope);
      return result(api, api.serverEndpointResponse(description, value));
    } finally { await release(); }
  };
}
