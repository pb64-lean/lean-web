export function createEchoProvider() {
  const outcome = (value: string) => {
    if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) throw new TypeError("Expected a natural operation");
    return { ok: true as const, value };
  };
  return {
    run: outcome,
    subscribe(operation: string, emit: (value: {ok: true; value: string}) => unknown) { emit(outcome(operation)); return () => {}; },
    equals: (left: unknown, right: unknown) => left === right,
  };
}
