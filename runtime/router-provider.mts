import type { Outcome } from "./effects.mjs";
import { createNavigationInterpreter, type Router, type RouterContext, type NavigationApi } from "./router.mjs";

type Operation = {kind: "current" | "changes"} | {kind: "committed"; sequence: bigint} | {kind: "navigate"; mode: string; target: string; fragment: string[]};

function operation(text: string): Operation {
  if (typeof text !== "string") throw new TypeError("Navigation provider expects an encoded operation");
  const value = JSON.parse(text);
  if (!Array.isArray(value)) throw new TypeError("Invalid navigation provider operation");
  if (value.length === 1 && ["current", "changes"].includes(value[0])) return { kind: value[0] };
  if (value.length === 2 && value[0] === "committed" && typeof value[1] === "string" && /^(?:0|[1-9][0-9]*)$/.test(value[1])) {
    return { kind: "committed", sequence: BigInt(value[1]) };
  }
  if (value.length === 4 && value[0] === "navigate" && ["push", "replace"].includes(value[1]) &&
      typeof value[2] === "string" && Array.isArray(value[3]) && value[3].length <= 1 && value[3].every(item => typeof item === "string")) {
    return { kind: "navigate", mode: value[1], target: value[2], fragment: value[3] };
  }
  throw new TypeError("Invalid navigation provider operation");
}

const transport: NavigationApi<Operation, string> = Object.freeze({
  routeNavigationKind: (value: Operation) => value.kind,
  routeNavigationMode: (value: Operation) => (value as Extract<Operation, {kind: "navigate"}>).mode,
  routeNavigationTarget: (value: Operation) => (value as Extract<Operation, {kind: "navigate"}>).target,
  routeNavigationFragment: (value: Operation) => (value as Extract<Operation, {kind: "navigate"}>).fragment,
  routeNavigationSequence: (value: Operation) => (value as Extract<Operation, {kind: "committed"}>).sequence,
  routeLocationMake: (sequence: bigint, target: string, fragment: string, hasFragment: number) => JSON.stringify([String(sequence), [target, hasFragment ? [fragment] : []]]),
});
const outcome = (value: Outcome<string | 0, string>): Outcome<string, string> => {
  if (!value || typeof value.ok !== "boolean") throw new TypeError("Invalid navigation outcome");
  if (!value.ok) {
    if (typeof value.error !== "string") throw new TypeError("Invalid navigation error");
    return { ok: false, error: JSON.stringify(value.error) };
  }
  if (typeof value.value !== "string" && value.value !== 0) throw new TypeError("Invalid navigation value");
  return { ok: true, value: value.value === 0 ? "null" : value.value };
};

export function createNavigationProvider(_api: unknown, configuration: {router?: Router}) {
  const router = configuration?.router;
  if (!router || (["current", "navigate", "commit", "subscribe"] as const).some(name => typeof router[name] !== "function")) {
    throw new TypeError("Navigation provider requires a router");
  }
  const interpreter = createNavigationInterpreter(transport, router);
  return Object.freeze({
    run(encoded: string) {
      return { promise: interpreter.run(operation(encoded)).then(outcome), cancel() {} };
    },
    subscribe(encoded: string, emit: (value: Outcome<string, string>) => unknown, context?: RouterContext) {
      return interpreter.subscribe(operation(encoded), value => emit(outcome(value)), context);
    },
    equals(left: unknown, right: unknown) { return left === right; },
  });
}
