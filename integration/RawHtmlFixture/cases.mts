import { createRenderer } from "../../runtime/dom.mjs";
import { hydrationMarker } from "../../runtime/hydration-dom.mjs";
import type { RawHtmlOptions } from "../../runtime/raw-html.mjs";

export type RawOptions = RawHtmlOptions;
interface Failure extends Error { code: string; source: {file: string}; path: string[]; }

const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const rejects = (action: () => unknown, code: string) => {
  try { action(); } catch (cause) {
    const error = cause as Failure;
    check(error.code === code, `Expected ${code}, received ${error.code}: ${error.message}`);
    return error;
  }
  throw new Error(`Expected ${code}`);
};
const raw = (value = '<i data-test="">raw</i>', fields: {[name: string]: unknown} = {}) => ({ kind: "raw" as const, identity: "raw",
  tag: "div", namespace: "html", raw: { mode: "trusted" as const, value }, ...fields });

export async function runCases({ policy, rawHtml }: {policy?: Pick<TrustedTypePolicy, "createHTML">; rawHtml: RawOptions}) {
  const completed: string[] = [];
  const run = async (name: string, action: (host: HTMLElement, renderer: ReturnType<typeof createRenderer>) => unknown, options: RawOptions = rawHtml) => {
    const host = document.createElement("div");
    document.body.append(host);
    const renderer = createRenderer(host, { rawHtml: options });
    try { await action(host, renderer); completed.push(name); }
    finally {
      renderer.dispose();
      check(Object.values(renderer.inspectResources()).every(value => value === 0), "Raw disposal retained resources");
      host.remove();
    }
  };
  await run("trust, opacity, equality, copying", (host, renderer) => {
    const view = raw('<i data-test="">raw</i><input value="unmanaged"><form></form>');
    const prepared = renderer.prepare(view);
    view.raw.value = "changed after preparation";
    check(!host.childNodes.length, "Preparation changed the host");
    renderer.commit(prepared);
    const child = host.querySelector("i"), input = host.querySelector("input")!;
    input.value = "live draft";
    renderer.commit(renderer.prepare(raw('<i data-test="">raw</i><input value="unmanaged"><form></form>')));
    check(host.querySelector("i") === child && input.value === "live draft", "Equal content replaced opaque descendants");
    const counts = renderer.inspectResources();
    check(counts.rawRegions === 1 && counts.entries === 1 && counts.drafts === 0 && counts.forms === 0 && counts.eventBindings === 0,
      "Raw descendants became managed controls or bindings");
    renderer.commit(renderer.prepare(raw('<i data-test="">replacement</i>')));
    check(host.querySelector("i") !== child && !input.isConnected, "Changed raw content was not replaced");
  });
  await run("complete validation before sanitizer", (host, renderer) => {
    renderer.commit(renderer.prepare(raw()));
    const before = host.firstChild;
    const invalid = { kind: "fragment", children: [raw("input", { raw: { mode: "sanitize", sanitizer: "count", value: "input" } }),
      { kind: "element", tag: "script", children: [] }] };
    rejects(() => renderer.prepare(invalid), "active-content");
    check(host.firstChild === before && sanitizerCalls === 0, "Invalid sibling caused sanitizer work or DOM mutation");
  }, { trustedTypesPolicy: policy, sanitizers: { count() { sanitizerCalls++; return '<i data-test="">safe</i>'; } } });
  await run("invalid sources and host boundaries", (_host, renderer) => {
    for (const value of [undefined, {}, { mode: "trusted" as const, value: new String("markup") },
      { mode: "trusted" as const, value: Promise.resolve("markup") }, { mode: "sanitize", sanitizer: "", value: "markup" }])
      rejects(() => renderer.prepare(raw("", { raw: value })), "raw-html-source");
    for (const tag of ["input", "img", "textarea", "title", "style", "template", "select", "custom-tag"])
      rejects(() => renderer.prepare(raw("", { tag })), "raw-html-host");
    for (const namespace of ["svg", "mathml", "urn:custom"])
      rejects(() => renderer.prepare(raw("", { namespace })), "raw-html-host");
    rejects(() => renderer.prepare(raw("", { children: [{ kind: "text", value: "owned" }] })), "raw-html-boundary");
    rejects(() => renderer.prepare(raw("", { template: { identity: "cache" } })), "raw-html-boundary");
    rejects(() => renderer.prepare(raw("", { attributes: [{ name: "onclick", value: "alert(1)" }] })), "active-content");
    rejects(() => renderer.prepare(raw("", { properties: { innerHTML: "markup" } })), "owned-property");
    rejects(() => renderer.prepare({ kind: "element", tag: "div", properties: { innerHTML: "markup" } }), "owned-property");
  });
  await run("sanitizer rejection preserves committed DOM and source", (host, renderer) => {
    renderer.commit(renderer.prepare(raw()));
    const before = host.firstChild!, child = before.firstChild;
    for (const [name, code] of [["absent", "raw-html-sanitizer"], ["throw", "raw-html-rejected"],
      ["object", "raw-html-result"], ["promise", "raw-html-result"], ["rejection", "raw-html-result"]]) {
      const error = rejects(() => renderer.prepare({ kind: "located", source: { file: "RawExample.lean", line: 7, column: 4 },
        view: raw("", { raw: { mode: "sanitize", sanitizer: name, value: "input" } }) }), code);
      check(error.source.file === "RawExample.lean" && error.path[0] === "located", "Raw failure lost its source location");
      check(host.firstChild === before && before.firstChild === child, "Rejected preparation changed live DOM");
    }
  }, { trustedTypesPolicy: policy, sanitizers: {
    throw() { throw new Error("rejected"); }, object: () => ({ toString: () => "markup" }),
    promise: () => Promise.resolve("markup"), rejection: () => Promise.reject(new Error("async rejection")),
  } });
  await run("keyed raw hosts retain opaque child identity", (host, renderer) => {
    const view = (order: string[]) => ({ kind: "keyed", identity: "list", children: order.map(key => ({ key,
      view: raw(`<i data-test="">${key}</i>`, { identity: key }) })) });
    renderer.commit(renderer.prepare(view(["a", "b"])));
    const [a, b] = host.querySelectorAll("i");
    renderer.commit(renderer.prepare(view(["b", "a"])));
    const next = host.querySelectorAll("i");
    check(next[0] === b && next[1] === a, "Keyed raw movement recreated children");
  });
  await run("component scopes retain raw preparation", (host, renderer) => {
    const component = (slot: string) => ({ kind: "component", slot, componentType: "article", key: "one", view: raw() });
    renderer.commit(renderer.prepare({ kind: "fragment", children: [component("left"), component("right")] }));
    check(host.querySelectorAll("i").length === 2 && renderer.inspectResources().rawRegions === 2,
      "Component scope traversal lost a raw boundary");
  });
  await run("placeholder preparation rechecks live DOM", (host, renderer) => {
    const view = raw(undefined, { server: "placeholder" });
    host.append(document.createComment(hydrationMarker("raw", ["raw"])), document.createElement("div"));
    const token = renderer.preflightHydration(view);
    const prepared = renderer.prepareHydration(token, view);
    const original = host.lastChild as HTMLElement;
    original.append(document.createTextNode("external change"));
    let failed = false;
    try { renderer.commitHydration(prepared); } catch (error) { failed = (error as Error).name === "HydrationError"; }
    check(failed && host.lastChild === original && original.textContent === "external change", "Hydration changed a stale placeholder");
  });
  await run("rendered content preserves opaque drafts and verifies structure", (host, renderer) => {
    const view = raw('<i data-test="">raw</i><!-- omitted by the server --><input value="initial">', { server: "render" });
    const node = document.createElement("div");
    const label = document.createElement("i"); label.dataset.test = ""; label.textContent = "raw";
    const input = document.createElement("input"); input.setAttribute("value", "initial"); input.value = "edited";
    node.append(label, input);
    host.append(document.createComment(hydrationMarker("raw", ["raw"])), node);
    const token = renderer.preflightHydration(view);
    renderer.commitHydration(renderer.prepareHydration(token, view));
    check(host.firstChild === node && node.firstChild === label && input.value === "edited", "Raw hydration replaced matching server descendants");
    renderer.commit(renderer.prepare(view));
    check(node.firstChild === label && input.value === "edited", "The first raw update erased an opaque draft");
  });
  await run("rendered mismatch fails without modifying the page", (host, renderer) => {
    const node = document.createElement("div"); node.append(document.createTextNode("wrong content"));
    host.append(document.createComment(hydrationMarker("raw", ["raw"])), node);
    rejects(() => renderer.preflightHydration(raw(undefined, { server: "render" })), "raw-html-content");
    check(host.lastChild === node && node.textContent === "wrong content", "Mismatch mutated server content");
  });
  await run("rendered subtree mutation invalidates preparation", (host, renderer) => {
    const node = document.createElement("div");
    const label = document.createElement("i"); label.dataset.test = ""; label.textContent = "raw"; node.append(label);
    host.append(document.createComment(hydrationMarker("raw", ["raw"])), node);
    const view = raw(undefined, { server: "render" });
    const token = renderer.preflightHydration(view);
    const prepared = renderer.prepareHydration(token, view);
    label.firstChild!.textContent = "changed during preparation";
    rejects(() => renderer.commitHydration(prepared), "changed-during-preparation");
    check(node.firstChild === label && label.textContent === "changed during preparation", "Failed preparation mutated raw descendants");
  });
  if (window.trustedTypes) {
    let sinkRejected = false, nameRejected = false;
    try { document.createElement("div").innerHTML = '<i data-test="">untyped</i>'; }
    catch (error) { sinkRejected = error instanceof TypeError; }
    try { window.trustedTypes!.createPolicy("unlisted-fixture", { createHTML: value => value }); }
    catch (error) { nameRejected = error instanceof TypeError; }
    check(sinkRejected && nameRejected, "Trusted Types CSP was not enforced");
    await run("application policy can be required", (_host, renderer) => {
      rejects(() => renderer.prepare(raw()), "raw-html-policy");
    }, {requireTrustedTypes: true});
    await run("CSP rejects untyped raw sinks", (_host, renderer) => {
      const prepared = renderer.prepare(raw());
      let rejected = false;
      try { renderer.commit(prepared); } catch (error) { rejected = error instanceof TypeError; }
      check(rejected, "An untyped raw sink bypassed Trusted Types CSP");
    }, {});
    for (const [name, result] of [["forgery", () => Object.create(window.TrustedHTML.prototype)],
      ["string", () => '<i data-test="">fake</i>'], ["promise", () => Promise.resolve("markup")],
      ["rejection", () => Promise.reject(new Error("async policy"))]] as const) {
      await run(`policy ${name} rejected`, (_host, renderer) => {
        rejects(() => renderer.prepare(raw()), "raw-html-policy-result");
      }, { trustedTypesPolicy: { createHTML: result as TrustedTypePolicy["createHTML"] } });
    }
    await run("policy rejection precedes DOM mutation", (host, renderer) => {
      const before = document.createTextNode("static"); host.append(before);
      rejects(() => renderer.prepare(raw("<script>unsafe</script>")), "raw-html-policy-rejected");
      check(host.firstChild === before, "Policy rejection changed static content");
    });
    check(window.trustedTypes!.defaultPolicy === null, "A default policy was installed");
  } else {
    await run("native Trusted Types can be required", (_host, renderer) => {
      rejects(() => renderer.prepare(raw()), "raw-html-trusted-types");
    }, { requireTrustedTypes: true });
  }
  await new Promise(done => setTimeout(done, 0));
  return completed;
}

let sanitizerCalls = 0;
