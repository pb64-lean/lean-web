import { createNavigationInterpreter } from "./router.mjs";

function operation(text) {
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

const transport = Object.freeze({
  routeNavigationKind: value => value.kind,
  routeNavigationMode: value => value.mode,
  routeNavigationTarget: value => value.target,
  routeNavigationFragment: value => value.fragment,
  routeNavigationSequence: value => value.sequence,
  routeLocationMake: (sequence, target, fragment, hasFragment) => JSON.stringify([String(sequence), [target, hasFragment ? [fragment] : []]]),
});
const outcome = value => {
  if (!value || typeof value.ok !== "boolean") throw new TypeError("Invalid navigation outcome");
  if (!value.ok) {
    if (typeof value.error !== "string") throw new TypeError("Invalid navigation error");
    return { ok: false, error: JSON.stringify(value.error) };
  }
  if (typeof value.value !== "string" && value.value !== 0) throw new TypeError("Invalid navigation value");
  return { ok: true, value: value.value === 0 ? "null" : value.value };
};

export function createNavigationProvider(_api, configuration) {
  const router = configuration?.router;
  if (!router || ["current", "navigate", "commit", "subscribe"].some(name => typeof router[name] !== "function")) {
    throw new TypeError("Navigation provider requires a router");
  }
  const interpreter = createNavigationInterpreter(transport, router);
  return Object.freeze({
    run(encoded) {
      return { promise: interpreter.run(operation(encoded)).then(outcome), cancel() {} };
    },
    subscribe(encoded, emit, context) {
      return interpreter.subscribe(operation(encoded), value => emit(outcome(value)), context);
    },
    equals(left, right) { return left === right; },
  });
}
