export function createInterpreter(_api, configuration = {}) {
  const delay = configuration.delayMs ?? 300;
  if (!Number.isSafeInteger(delay) || delay < 0) throw new TypeError("The development timer requires a nonnegative delay");
  return { run(operation, context) {
    if (operation !== "unit") throw new TypeError("Unknown development operation");
    let finish;
    const promise = new Promise(resolve => { finish = resolve; });
    const timer = context.clock.setTimeout(() => finish({ ok: true, value: "1" }), delay);
    return { promise, cancel: () => context.clock.clearTimeout(timer) };
  } };
}
