import { createRenderer } from "./dom.mjs";

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const element = (tag, options = {}) => ({ kind: "element", tag, children: [], ...options });
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

export async function runImmediateDomTests() {
  const passed = [];
  const run = async (name, test) => {
    const host = document.createElement("div");
    document.body.append(host);
    const renderers = [];
    try {
      await test(host, options => {
        const renderer = createRenderer(host, options);
        renderers.push(renderer);
        return renderer;
      });
      passed.push(name);
    } finally { for (const renderer of renderers) renderer.dispose(); host.remove(); }
  };
  await run("optional immediate outcomes and rendering do not create messages", (host, create) => {
    const messages = [];
    let calls = 0;
    const renderer = create({ enqueue: message => messages.push(message), immediateRegistry: {
      example: () => { calls++; return { ok: true, value: "" }; },
    } });
    const view = selected => element("button", { events: [{ type: "click", handler: () => 0, action: () => selected
      ? { operation: { kind: "extension", name: "example", value: "" }, outcome: () => null } : null }] });
    renderer.commit(renderer.prepare(view(false)));
    host.firstChild.click();
    assert(calls === 0 && messages.length === 1 && messages[0] === 0, "An absent request preserves numeric zero and emits no result");
    renderer.commit(renderer.prepare(view(true)));
    assert(calls === 0, "Rendering an action cannot initiate it");
    host.firstChild.click();
    assert(calls === 1 && messages.length === 2, "An absent outcome message stays absent");
  });
  await run("a throwing action selector fails its root", (host, create) => {
    const errors = [];
    const renderer = create({ onError: error => errors.push(error) });
    renderer.commit(renderer.prepare(element("button", { events: [{ type: "click", handler: () => null,
      action: () => { throw new Error("selector failure"); } }] })));
    host.firstChild.click();
    assert(errors.length === 1 && errors[0].message === "selector failure", "Pure selector failures cannot disappear as absent outcomes");
  });
  await run("focus stays inside its owned host and reports native refusal", (host, create) => {
    const messages = [];
    const outside = document.createElement("input");
    outside.id = "outside-immediate-target";
    document.body.append(outside);
    const renderer = create({ enqueue: message => messages.push(message) });
    const view = value => element("div", { children: [
      element("button", { events: [{ type: "click", handler: () => null, action: () => ({
        operation: { kind: "focus", target: "id", value }, outcome: value => value,
      }) }] }),
      element("input", { attributes: [{ name: "id", value: "disabled-immediate-target" }, { name: "disabled", value: "" }] }),
    ] });
    try {
      renderer.commit(renderer.prepare(view(outside.id)));
      host.querySelector("button").click();
      assert(messages[0].error.kind === "targetMissing", "A root cannot focus an external target");
      renderer.commit(renderer.prepare(view("disabled-immediate-target")));
      host.querySelector("button").click();
      assert(messages[1].error.kind === "denied", "A disabled target is not reported focused");
    } finally { outside.remove(); }
  });
  await run("malformed extension output is typed and late output is discarded", async (host, create) => {
    const messages = [];
    let resolve;
    let cleaned = 0;
    const renderer = create({ enqueue: message => messages.push(message), immediateRegistry: {
      invalid: () => ({ ok: true, value: 7 }),
      pending(_value, context) {
        context.onCleanup(() => { cleaned++; });
        return new Promise(done => { resolve = done; });
      },
    } });
    const view = name => element("button", { events: [{ type: "click", handler: () => null, action: () => ({
      operation: { kind: "extension", name, value: "" }, outcome: result => result,
    }) }] });
    renderer.commit(renderer.prepare(view("invalid")));
    host.firstChild.click();
    assert(messages[0].error.kind === "invalidResult", "A host object cannot enter a typed response decoder");
    renderer.commit(renderer.prepare(view("pending")));
    host.firstChild.click();
    renderer.dispose();
    resolve({ ok: true, value: "late" });
    await tick();
    assert(cleaned === 1 && messages.length === 1, "Disposal releases the action resource and suppresses its completion");
  });
  return passed;
}
