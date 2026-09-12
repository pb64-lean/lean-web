const modes = ["counter", "list", "search", "widget"];
const nextTask = () => new Promise(done => setTimeout(done, 0));

export async function runLifetime(benchmark, count) {
  for (let index = 0; index < count; index++) {
    const mode = modes[index % modes.length];
    benchmark.mount(mode);
    if (mode === "search") {
      const input = document.getElementById("search");
      input.value = "pending";
      input.dispatchEvent(new InputEvent("input", {
        bubbles: true, data: "pending", inputType: "insertText",
      }));
    }
    benchmark.dispose();
    await nextTask();
    const resources = benchmark.resources();
    if ([resources.widgets, resources.listeners, resources.scopes, resources.scopeResources,
      resources.elements, ...Object.values(resources.renderer)].some(value => value !== 0)) return resources;
    if (benchmark.errors.length) return { errors: [...benchmark.errors] };
  }
  await nextTask();
  return null;
}
