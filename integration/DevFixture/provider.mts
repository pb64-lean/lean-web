interface Clock {
  setTimeout(callback: () => void, milliseconds: number): unknown;
  clearTimeout(timer: unknown): void;
}

export function createInterpreter(_api: unknown, configuration: { delayMs?: number } = {}) {
  const delay = configuration.delayMs ?? 300;
  if (!Number.isSafeInteger(delay) || delay < 0) throw new TypeError("The development timer requires a nonnegative delay");
  return { run(operation: string, context: { clock: Clock }) {
    if (operation !== "unit") throw new TypeError("Unknown development operation");
    let finish!: (outcome: { ok: true; value: string }) => void;
    const promise = new Promise<{ ok: true; value: string }>(resolve => { finish = resolve; });
    const timer = context.clock.setTimeout(() => finish({ ok: true, value: "1" }), delay);
    return { promise, cancel: () => context.clock.clearTimeout(timer) };
  } };
}
