export function createActivationProvider() {
  return { run(value: string) {
    if (value !== "null") throw new TypeError("Invalid activation operation");
    return { promise: Promise.resolve({ ok: true, value: "null" }), cancel() {} };
  } };
}
