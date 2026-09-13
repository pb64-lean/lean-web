export function createProvider(_api: unknown, configuration: {activations?: unknown}) {
  const activations = configuration?.activations;
  if (!Array.isArray(activations)) throw new TypeError("Activation provider requires its result array");
  return { run(root: string) {
    activations.push(root);
    return { promise: Promise.resolve({ ok: true, value: "" }) };
  } };
}
