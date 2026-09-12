export function createEchoProvider() {
  const outcome = value => {
    if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) throw new TypeError("Expected a natural operation");
    return { ok: true, value };
  };
  return {
    run: outcome,
    subscribe(operation, emit) { emit(outcome(operation)); return () => {}; },
    equals: (left, right) => left === right,
  };
}
