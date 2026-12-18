import { diffWasmView } from "./wasm-view-patch.mjs";
import type { WasmApplicationView } from "./wasm-application.mjs";
import type { DraftSnapshot, ElementView, FormInput, HostView } from "./dom-types.mjs";
import type { createPatchBridge } from "./patch.mjs";
import { canMoveBefore, controlCapabilities, createEarlyFormTracker, createRenderer, DomError, snapshotControl } from "./dom.mjs";
import { createScheduler } from "./scheduler.mjs";
import { hydrationMarker } from "./hydration-dom.mjs";

type MovingElement = HTMLElement & {moveBefore?: (node: Node, child: Node | null) => void};
type Renderer = ReturnType<typeof createRenderer>;
type RendererOptions = Parameters<typeof createRenderer>[1];
type Snapshot = ReturnType<typeof snapshotControl>;
interface Observation {kind: string; serial: bigint; snapshot: Snapshot;}
interface FormObservation {controls: {observation: Observation}[]; submitter: {name: string; value: string; action: string; method: string; enctype: string; target: string};}
interface EventSnapshot {value: string; selection: {start: number; stop: number; direction: string}; target: {value: string};}
interface ForeignContext {emit(value: unknown): boolean; capture(): (value: unknown) => boolean; onCleanup(cleanup: () => void): void;}

const text = (value: string) => ({ kind: "text" as const, value });
const element = <Child = never, Extra extends object = {}>(tag: string, children: Child[] = [], rest: Extra = {} as Extra) => ({ kind: "element" as const, tag, children, ...rest });
const keyed = (children: [string, unknown][]) => ({ kind: "keyed" as const, identity: "items", children: children.map(([key, view]) => ({ key, view })) });
const assert = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const equal = (actual: unknown, expected: unknown, message: string) => assert(Object.is(actual, expected), `${message}: ${String(actual)} !== ${String(expected)}`);
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const control = (identity: string, value: string, handler: (value: Observation) => unknown, rest: {[name: string]: unknown} = {}) => ({ identity, serial: 0n, revision: 0n,
  composition: "defer", reconciliation: "user",
  snapshot: { kind: "text" as const, value, checked: false, selectedValues: [], selection: null, composition: "inactive" }, handler, ...rest });
const selectBinding = (identity: string, value: string, observations?: Observation[]): NonNullable<ElementView["control"]> => ({
  identity, serial: 0n, revision: 0n, handler: input => { observations?.push(input); },
  snapshot: {kind: "options", value, selectedValues: value ? [value] : [], checked: false,
    selection: null, capabilities: null, composition: "inactive"},
});
const managedSelect = (identity: string, value: string, observations: Observation[]) =>
  element("select", ["a", "b"].map(label => element("option", [text(label)])),
    {control: selectBinding(identity, value, observations)});

function renderUpdate(renderer: Renderer, sparse: boolean, before: HostView, after: HostView) {
  renderer.commit(renderer.prepare(sparse ? {kind: "patch", patch: diffWasmView(before, after)} : after));
}

export function testCompiledInputs(api: {inputView(type: string): unknown; viewPatch(before: unknown, after: unknown): unknown},
  bridge: ReturnType<typeof createPatchBridge>) {
  const host = document.createElement("div");
  const renderer = createRenderer(host);
  try {
    let before = api.inputView("text");
    renderer.commit(renderer.prepare(bridge.view(before)));
    for (const type of ["file", "text"]) {
      const after = api.inputView(type);
      const patch = bridge.patch(api.viewPatch(before, after));
      equal(patch.kind, "replace", "Compiled Lean replaces the entire control");
      const old = host.querySelector("input")!;
      renderer.commit(renderer.prepare({kind: "patch", patch}));
      const input = host.querySelector("input")!;
      assert(input !== old, "Compiled incompatible controls have distinct nodes");
      equal(input.type, type, "Compiled input type");
      equal(input.value, type === "text" ? "draft" : "", "Compiled input value");
      before = after;
    }
  } finally { renderer.dispose(); }
}

export async function runDomTests(clickSubmit?: (selector: string) => Promise<void>) {
  const passed: string[] = [];
  async function test(name: string, run: (host: MovingElement, renderer: (options?: RendererOptions) => Renderer) => unknown) {
    const host = document.createElement("div");
    document.body.append(host);
    const renderers: Renderer[] = [];
    const renderer = (options?: RendererOptions) => {
      const value = createRenderer(host, options);
      renderers.push(value);
      return value;
    };
    try { await run(host, renderer); passed.push(name); }
    finally { for (const value of renderers) value.dispose(); host.remove(); }
  }

  await test("owned browser resources resolve in attributes, properties, srcsets, and sparse updates", (host, renderer) => {
    const token = "web-resource:0123456789abcdef0123456789abcdef";
    const url = URL.createObjectURL(new Blob(["resource"], {type: "text/plain"}));
    let live = true;
    try {
      const r = renderer({resolveResourceUrl: value => live && [token, url].includes(value) ? url : undefined});
      const view = element("a", [], {attributes: [{name: "href", value: token},
        {name: "ping", value: `${token}  /ordinary`}], properties: {href: token}});
      r.commit(r.prepare(view));
      equal(host.firstElementChild!.getAttribute("href"), url, "Owned href resolves");
      equal(host.firstElementChild!.getAttribute("ping"), `${url}  /ordinary`, "URL lists preserve separators");
      r.commit(r.prepare({kind: "patch", patch: {kind: "element", properties: {title: "updated"}, children: []}}));
      equal(host.firstElementChild!.getAttribute("href"), url, "Sparse fields revalidate an owned URL");
      r.commit(r.prepare({kind: "patch", patch: {kind: "replace", view: element("img", [], {
        attributes: [{name: "src", value: token}, {name: "srcset", value: `${token} 1x, /other.png 2x`}],
      })}}));
      equal(host.firstElementChild!.getAttribute("src"), url, "Sparse replacement resolves resources");
      equal(host.firstElementChild!.getAttribute("srcset"), `${url} 1x, /other.png 2x`, "Srcset retains descriptors");
      for (const value of ["blob:https://example.test/unowned", "data:text/html,unsafe", "javascript:alert(1)"]) {
        let rejected = false;
        try { r.prepare(element("a", [], {attributes: [{name: "href", value}]})); }
        catch { rejected = true; }
        assert(rejected, "Unknown or active URL was accepted");
      }
      live = false;
      for (const value of [token, url]) {
        let rejected = false;
        try { r.prepare(element("a", [], {attributes: [{name: "href", value}]})); }
        catch { rejected = true; }
        assert(rejected, "Released resource was accepted");
      }
    } finally { URL.revokeObjectURL(url); }
  });

  await test("named event reads copy live properties and refresh on retained listeners", (host, renderer) => {
    const snapshots: unknown[] = [];
    const r = renderer();
    const view = (path: string[]) => element("div", [], {attributes: [{name: "id", value: "live"}], events: [{
      type: "sample", reads: [{name: "value", path}], handler: (snapshot: {properties: unknown}) => { snapshots.push(snapshot.properties); },
    }]});
    r.commit(r.prepare(view(["detail", "item"])));
    const node = host.firstElementChild!;
    const detail = {item: {name: "copied", tags: [1, true]}};
    node.dispatchEvent(new CustomEvent("sample", {detail}));
    detail.item.name = "changed";
    equal(JSON.stringify(snapshots[0]), JSON.stringify({value: {name: "copied", tags: [1, true]}}), "Dispatch copies nested values");
    r.commit(r.prepare(view(["currentTarget", "id"])));
    equal(host.firstElementChild, node, "Changing reads retains the element");
    node.dispatchEvent(new Event("sample"));
    equal(JSON.stringify(snapshots[1]), JSON.stringify({value: "live"}), "Retained listeners use current reads");
    let rejected = false;
    try { r.prepare(view(["constructor"])); } catch { rejected = true; }
    assert(rejected, "Reserved event paths must fail before installation");
  });

  await test("literal text, namespace transitions, attributes, and properties", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(element("div", [
      text("<script>throw 'bad'</script>"),
      element("svg", [element("a", [element("foreignObject", [element("input", [], {
        attributes: [{ name: "value", value: "initial" }], properties: { value: "🦆abc", checked: true },
      })], { namespace: "svg" })], {
        namespace: "svg", attributes: [{ name: "xlink:href", namespace: "http://www.w3.org/1999/xlink", value: "#target" }],
      })], { namespace: "svg" }),
      element("math", [element("mi", [text("x")], { namespace: "mathml" })], { namespace: "mathml" }),
    ], { attributes: [{ name: "data-empty", value: "" }, { name: "hidden", value: null }] })));
    equal(host.querySelector("script")!, null, "Text cannot create markup");
    equal(host.querySelector("svg")!.namespaceURI, "http://www.w3.org/2000/svg", "SVG namespace");
    equal(host.querySelector("input")!.namespaceURI, "http://www.w3.org/1999/xhtml", "HTML namespace transition");
    equal(host.querySelector("mi")!.namespaceURI, "http://www.w3.org/1998/Math/MathML", "MathML namespace");
    equal(host.querySelector("svg a")!.getAttributeNS("http://www.w3.org/1999/xlink", "href"), "#target", "Namespaced attribute");
    equal((host.firstChild as HTMLElement).getAttribute("data-empty"), "", "Empty attribute retained");
    equal((host.firstChild as HTMLElement).hasAttribute("hidden"), false, "Absent attribute retained");
    equal(host.querySelector("input")!.value, "🦆abc", "Live value set");
    equal(host.querySelector("input")!.getAttribute("value"), "initial", "The live property differs from the explicit default attribute");
  });

  for (const namespace of ["svg", "urn:test"]) {
    await test(`${namespace} form control names behave as generic elements`, (host, renderer) => {
      const r = renderer();
      const view = (value: string, type: string) => element("form", [
        element("select", [element("option", [], {namespace})], {namespace, attributes: [{name: "value", value}]}),
        element("input", [], {namespace, attributes: [{name: "type", value: type}]}),
        element("textarea", [], {namespace, properties: {defaultValue: value}}),
      ], {namespace});
      const before = view("a", "text"), after = view("b", "file");
      r.commit(r.prepare(before));
      const [select, input, textarea] = host.firstElementChild!.children;
      r.commit(r.prepare(before));
      r.commit(r.prepare({kind: "patch", patch: diffWasmView(before, after)}));
      equal(host.firstElementChild!.firstElementChild, select, "The select is retained");
      equal(select.getAttribute("value"), "b", "The value attribute updates");
      equal(snapshotControl(select).selectedValues.length, 0, "A generic select has no native selection");
      equal(input.getAttribute("type"), "file", "The input type changes in place");
      equal(Reflect.get(textarea, "defaultValue"), "b", "The textarea property updates normally");
      equal(r.inspectDrafts().inputs.length, 0, "No native drafts are created");
      equal(r.inspectResources().forms, 0, "No native forms are registered");
    });
  }

  await test("an HTML select ignores foreign options when assigning reset defaults", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(element("form", [element("select", [
      element("option", [], {namespace: "svg", properties: {value: "b"}}),
      element("option", [text("a")]), element("option", [text("b")]),
    ], {attributes: [{name: "value", value: "b"}]})])));
    const select = host.querySelector("select")!;
    equal("defaultSelected" in select.firstElementChild!, false, "The SVG option receives no native default");
    select.value = "a";
    select.form!.reset();
    equal(select.value, "b", "The matching HTML option supplies the reset value");
  });

  await test("preparation rejects nested duplicates before any DOM mutation", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(element("p", [text("stable")])));
    const existing = host.firstChild;
    let error: unknown;
    try { r.prepare(element("section", [keyed([["same", text("a")], ["same", text("b")]])])); }
    catch (value) { error = value; }
    assert(error instanceof DomError && (error as DomError).code === "duplicate-key", "Duplicate key diagnostic");
    equal(host.firstChild, existing, "Existing node retained after preparation failure");
    equal(host.textContent, "stable", "Existing text retained after preparation failure");
    const pending = element("p", [text("copied")]);
    const prepared = r.prepare(pending);
    pending.children[0].value = "mutated";
    r.commit(prepared);
    equal(host.textContent, "copied", "Prepared descriptors are copied");
    let stale: unknown;
    try { r.commit(prepared); } catch (value) { stale = value; }
    equal((stale as {code?: string} | undefined)?.code, "stale-preparation", "A prepared update commits once");
  });

  await test("ordinary views reject active content before mutating the DOM", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(text("unchanged")));
    const existing = host.firstChild;
    const unsafeUrls = ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " java\tscript:alert(1)", "\u0000\u001f\nJava\r\nScript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)"];
    const views = [
      element("script", [text("globalThis.unexpected = true")]),
      element("svg:script", [text("globalThis.unexpected = true")], { namespace: "svg" }),
      element("button", [], { attributes: [{ name: "oNcLiCk", value: "alert(1)" }] }),
      element("button", [], { properties: { onclick: "alert(1)" } }),
      element("iframe", [], { attributes: [{ name: "srcdoc", value: "<script>alert(1)</script>" }] }),
      element("iframe", [], { properties: { srcdoc: "<script>alert(1)</script>" } }),
      element("meta", [], { attributes: [{ name: "http-equiv", value: "refresh" }, { name: "content", value: "0; url=https://example.com" }] }),
      element("html:meta", [], { properties: { httpEquiv: "refresh", content: "0; url=https://example.com" } }),
      ...[" \tReFrEsH\n", "\u00a0refresh\u00a0", "\u3000refresh\u3000"].flatMap(value => [
        element("meta", [], { attributes: [{ name: "http-equiv", value }] }),
        element("meta", [], { properties: { httpEquiv: value } }),
      ]),
      element("meta", [], { attributes: [{ name: "http-equiv", value: "refresh" }], properties: { httpEquiv: "content-type" } }),
      element("set", [], { namespace: "svg", attributes: [{ name: "attributeName", value: "href" }, { name: "to", value: "javascript:alert(1)" }] }),
      element("set", [], { namespace: "http://www.w3.org/2000/svg", attributes: [{ name: "attributeName", value: "href" }, { name: "to", value: "javascript:alert(1)" }] }),
      ...unsafeUrls.flatMap(value => [
        element("a", [], { attributes: [{ name: "href", value }] }),
        element("a", [], { properties: { href: value } }),
        element("a", [], { namespace: "svg", attributes: [{ name: "xlink:href", namespace: "http://www.w3.org/1999/xlink", value }] }),
      ]),
    ];
    for (const view of views) {
      let error: unknown;
      try { r.prepare(view); } catch (value) { error = value; }
      assert(error instanceof DomError && ["active-content", "unsupported-url-scheme"].includes(error.code), "Active content has an explicit preparation failure");
      equal(host.firstChild, existing, "Rejected content does not mutate the existing DOM");
    }
    const links = ["https://example.com/path", "/relative", "../route", "#fragment", "mailto:person@example.com", "tel:+1234567", "1:2", "2026-09-11:report", "a b:c", ":name", "é:part", "https\\relative:part"];
    r.commit(r.prepare(element("nav", links.map(value => element("a", [text(value)], { attributes: [{ name: "href", value }] })))));
    equal([...host.querySelectorAll("a")].map(node => node.getAttribute("href")).join("|"), links.join("|"), "Ordinary links keep native URL semantics");
  });

  await test("attribute duplicates use their DOM names before preparation", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(text("unchanged")));
    for (const view of [
      element("meta", [], { attributes: [{ name: "http-equiv", value: "content-type" }, { name: "HTTP-EQUIV", value: "refresh" }] }),
      element("a", [], { namespace: "svg", attributes: [
        { name: "a:href", namespace: "http://www.w3.org/1999/xlink", value: "/first" },
        { name: "b:href", namespace: "http://www.w3.org/1999/xlink", value: "/second" },
      ] }),
    ]) {
      let error: unknown;
      try { r.prepare(view); } catch (value) { error = value; }
      equal((error as {code?: string} | undefined)?.code, "duplicate-attribute", "DOM-equivalent attributes cannot bypass preparation");
      equal(host.textContent, "unchanged", "Rejected duplicates leave the DOM untouched");
    }
    r.commit(r.prepare(element("svg", [], { namespace: "svg", attributes: [{ name: "viewBox", value: "0 0 10 10" }, { name: "viewbox", value: "distinct" }] })));
    equal((host.firstChild as HTMLElement).getAttribute("viewBox"), "0 0 10 10", "SVG attribute names preserve case");
    equal((host.firstChild as HTMLElement).getAttribute("viewbox"), "distinct", "Distinct SVG case variants remain distinct");
  });

  await test("srcset URL tokenization retains commas and checks every later candidate", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(text("unchanged")));
    const safe = [
      "https://example.com/a,b:c.png 1x, /large.png 2x", "/a.png, /b.png", "/a.png,,\t/b.png 2x",
      ", , /a.png descriptor(unused,javascript:ignored), /b.png 2x",
      "/a.png ((ignored), /b.png 2x", "/a.png (unterminated, javascript:ignored",
    ];
    const unsafe = [
      "/a.png 1x, javascript:alert(1) 2x", "/a.png, javascript:alert(1)", "/a.png,, \tjavascript:alert(1)",
      "/a.png calc(a,b), javascript:alert(1)", "/a.png ((a), javascript:alert(1)", "/a.png 1x,, JaVaScript:alert(1)",
    ];
    for (const name of ["srcset", "imagesrcset"]) {
      for (const property of [false, true]) {
        const view = (value: string) => element("img", [], property ? { properties: { [name]: value } } : { attributes: [{ name, value }] });
        for (const value of safe) r.prepare(view(value));
        for (const value of unsafe) {
          let error: unknown;
          try { r.prepare(view(value)); } catch (failure) { error = failure; }
          equal((error as {code?: string} | undefined)?.code, "unsupported-url-scheme", "Executable later candidates remain visible after descriptor parsing");
        }
      }
    }
    equal(host.textContent, "unchanged", "URL validation leaves the existing DOM untouched");
  });

  await test("event snapshots, policies, and changing mappings", (host, renderer) => {
    const messages: {label: string; snapshot: EventSnapshot}[] = [];
    const r = renderer({ enqueue: (message: unknown) => messages.push(message as typeof messages[number]) });
    const view = (label: string) => element("input", [], {
      properties: { value: "a🦆b" }, events: [{ type: "input", preventDefault: true, handler: (snapshot: EventSnapshot) => ({ label, snapshot }) }],
    });
    r.commit(r.prepare(view("first")));
    const input = host.firstChild as HTMLInputElement;
    input.setSelectionRange(1, 3, "backward");
    const event = new InputEvent("input", { bubbles: true, cancelable: true, inputType: "insertText", data: "🦆" });
    input.dispatchEvent(event);
    assert(event.defaultPrevented, "Default action prevented during dispatch");
    input.value = "different";
    equal(messages[0].snapshot.value, "a🦆b", "Snapshot retains copied draft");
    equal(messages[0].snapshot.selection.stop, 3, "Selection uses UTF-16 offsets");
    equal(messages[0].snapshot.selection.direction, "backward", "Selection direction copied");
    assert(Object.isFrozen(messages[0].snapshot) && Object.isFrozen(messages[0].snapshot.selection), "Snapshots are immutable");
    const target = messages[0].snapshot.target;
    assert(target !== input && !(target instanceof Node) && Object.isFrozen(target), "Target observations contain immutable copied fields");
    equal(target.value, "a🦆b", "The target observation survives later native edits");
    r.commit(r.prepare(view("second")));
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    equal(messages.length, 2, "Listener is not duplicated");
    equal(messages[1].label, "second", "Listener uses updated mapping");
    const invalid = view("invalid");
    Object.assign(invalid.events[0], {passive: true});
    let rejected = false;
    try { r.prepare(invalid); } catch (error) { rejected = (error as DomError).code === "passive-default"; }
    assert(rejected, "Invalid passive policy rejected before patching");
    r.dispose();
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    equal(messages.length, 2, "Disposed listener is removed");
  });

  await test("rich editing sanitizes replacements and retains native markup observations", (host, renderer) => {
    const observations: Observation[] = [];
    let sanitized = 0;
    const r = renderer({rawHtml: {sanitizers: {editable(value) {
      sanitized++; return `<strong>${value}</strong>`;
    }}}});
    const binding = (snapshot: Snapshot, serial = 0n, externalRevision = 0n) =>
      control("rich", snapshot.value, input => { observations.push(input); return null; }, {
        surface: {kind: "rich", policy: {mode: "sanitize", sanitizer: "editable"}}, snapshot, serial, externalRevision,
      });
    const initial: Snapshot = {kind: "markup", value: "initial", checked: false, selectedValues: [], files: [],
      selection: null, composition: "inactive", capabilities: {draft: "markup", selection: "none"}};
    r.commit(r.prepare(element("div", [], {control: binding(initial)})));
    const node = host.firstElementChild as HTMLElement;
    equal(node.innerHTML, "<strong>initial</strong>", "Initial markup is sanitized");
    const inserted = document.createElement("em"); inserted.textContent = "native"; node.append(inserted);
    node.focus();
    document.getSelection()!.setBaseAndExtent(inserted.firstChild!, 1, inserted.firstChild!, 3);
    node.dispatchEvent(new InputEvent("input", {bubbles: true, inputType: "insertFromPaste"}));
    const observed = observations.at(-1)!;
    equal(observed.snapshot.kind, "markup", "Rich contents are copied as markup data");
    assert(Object.isFrozen(observed.snapshot.domSelection!.anchor.path), "Selection paths are immutable");
    document.getSelection()!.setBaseAndExtent(inserted.firstChild!, 2, inserted.firstChild!, 5);
    r.commit(r.prepare(element("div", [], {control: binding(initial)})));
    equal(node.lastChild, inserted, "A stale frame preserves native children");
    r.commit(r.prepare(element("div", [], {control: binding(observed.snapshot, observed.serial)})));
    equal(sanitized, 1, "Observed browser markup does not pass through an injection sink");
    equal(node.lastChild, inserted, "Acknowledged markup preserves native children");
    equal(document.getSelection()!.anchorOffset, 2, "An acknowledgement preserves a newer native selection before its event");
    equal(document.getSelection()!.focusOffset, 5, "An acknowledgement preserves the newer selection end");
    r.commit(r.prepare({kind: "patch", patch: {kind: "control", binding: binding({
      ...observed.snapshot, value: "replacement", domSelection: null,
    }, observed.serial, 1n), patch: {kind: "keep"}}}));
    equal(node.innerHTML, "<strong>replacement</strong>", "Sparse replacement prepares the new source");
    equal(sanitized, 2, "Explicit replacement uses its sanitizer");
    const formatted = {...observed.snapshot, value: node.innerHTML, domSelection: {
      anchor: {path: [0, 0], offset: 1}, focus: {path: [0, 0], offset: 4},
    }};
    r.commit(r.prepare(element("div", [], {control: binding(formatted, observed.serial, 1n)})));
    r.commit(r.prepare(element("div", [], {control: binding({...formatted, value: "formatted text"}, observed.serial, 1n)})));
    equal(node.innerHTML, "<strong>formatted text</strong>", "Formatted markup replaces the contents");
    equal(document.getSelection()!.anchorOffset, 1, "Formatting restores the unchanged requested selection");
    equal(document.getSelection()!.focusOffset, 4, "Formatting restores its requested endpoint");
  });

  await test("rich observation matching follows component identities across movement", (host, renderer) => {
    const observations = new Map<string, Observation>();
    let sanitized = 0;
    const r = renderer({movement: "fallback", rawHtml: {sanitizers: {editable(value) {
      sanitized++;
      if (value.includes("<")) throw new Error("Browser markup must remain data");
      return `<strong>${value}</strong>`;
    }}}});
    const view = (keys: string[]) => ({kind: "fragment" as const, children: keys.map(key => {
      const observation = observations.get(key);
      const snapshot: Snapshot = observation?.snapshot ?? {kind: "markup", value: key, checked: false,
        selectedValues: [], files: [], selection: null, composition: "inactive",
        capabilities: {draft: "markup", selection: "none"}};
      return {kind: "component" as const, slot: "editor", componentType: "rich", key,
        view: element("div", [], {attributes: [{name: "data-editor", value: key}],
          control: control("shared", snapshot.value, value => {observations.set(key, value); return null;}, {
            surface: {kind: "rich", policy: {mode: "sanitize", sanitizer: "editable"}},
            snapshot, serial: observation?.serial ?? 0n,
          })})};
    })});
    r.commit(r.prepare(view(["first", "second"])));
    const first = host.querySelector('[data-editor="first"]')!;
    const inserted = document.createElement("em"); inserted.textContent = " native"; first.append(inserted);
    (first as HTMLElement).focus();
    document.getSelection()!.setBaseAndExtent(inserted.firstChild!, 5, inserted.firstChild!, 1);
    first.dispatchEvent(new InputEvent("input", {bubbles: true}));
    r.commit(r.prepare(view(["second", "first"])));
    equal(sanitized, 2, "Moved components retain their own observed markup");
    equal(host.querySelector('[data-editor="first"]'), first, "The moved editable keeps its host");
    equal(first.lastChild, inserted, "Moving preserves native editable descendants");
    equal(document.activeElement, first, "Fallback movement restores the focused editor");
    equal(document.getSelection()!.anchorNode, inserted.firstChild, "Fallback movement retains selection text");
    equal(document.getSelection()!.anchorOffset, 5, "Fallback movement retains a backward selection anchor");
    equal(document.getSelection()!.focusOffset, 1, "Fallback movement retains a backward selection focus");
  });

  for (const mode of ["open", "closed"] as const) {
    await test(`editable selections round-trip through nested ${mode} shadow roots`, host => {
      const outer = host.attachShadow({mode});
      const shell = document.createElement("div"); outer.append(shell);
      const inner = shell.attachShadow({mode});
      const mount = document.createElement("div"); inner.append(mount);
      const r = createRenderer(mount);
      const observations: Observation[] = [];
      const view = (snapshot?: Snapshot, serial = 0n) => element("pre", [], {
        control: control("shadow", "shadow edit", value => {observations.push(value); return null;}, {
          surface: {kind: "plain"}, ...(snapshot ? {snapshot} : {}), serial,
        }),
      });
      try {
        r.commit(r.prepare(view()));
        const editor = mount.firstElementChild as HTMLElement;
        editor.focus();
        document.getSelection()!.setBaseAndExtent(editor.firstChild!, 6, editor.firstChild!, 1);
        editor.dispatchEvent(new InputEvent("input", {bubbles: true}));
        const observed = observations.at(-1)!;
        equal(JSON.stringify(observed.snapshot.domSelection), JSON.stringify({
          anchor: {path: [0], offset: 6}, focus: {path: [0], offset: 1},
        }), "A shadow selection keeps its actual direction and endpoints");
        r.commit(r.prepare(view({...observed.snapshot, domSelection: {
          anchor: {path: [0], offset: 2}, focus: {path: [0], offset: 4},
        }}, observed.serial)));
        const actual = snapshotControl(editor).domSelection!;
        equal(actual.anchor.offset, 2, "A requested shadow selection anchor applies");
        equal(actual.focus.offset, 4, "A requested shadow selection focus applies");
      } finally { r.dispose(); }
    });
  }

  await test("ordinary editable attributes retain normal child ownership", (host, renderer) => {
    const r = renderer();
    const view = element("div", [text("owned")], {attributes: [{name: "contenteditable", value: "true"}]});
    r.commit(r.prepare(view));
    host.firstElementChild!.append(document.createElement("b"));
    let rejected = false;
    try { r.prepare(view); } catch { rejected = true; }
    assert(rejected, "Opaque native contents require an explicit semantic surface");
  });

  await test("semantic controls distinguish equal-value accepted edits from intentions and composition", (host, renderer) => {
    const observations: Observation[] = [];
    const r = renderer();
    r.commit(r.prepare(element("input", [], { control: control("draft", "same", input => { observations.push(input); return null; }) })));
    const input = host.firstChild as HTMLInputElement;
    input.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertText", data: "s", cancelable: true }));
    input.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: "s" }));
    input.dispatchEvent(new InputEvent("input", { inputType: "insertReplacementText", data: "same" }));
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    input.value = "完成";
    input.dispatchEvent(new InputEvent("input", { inputType: "insertCompositionText", isComposing: true }));
    input.dispatchEvent(new CompositionEvent("compositionend", { data: "完成" }));
    equal(observations.filter(value => value.kind === "edit").length, 3, "Every input is delivered even when its value is unchanged");
    equal(observations[0].kind, "intent", "Beforeinput remains an intention");
    equal(observations.at(-1)!.kind, "compositionEnd", "The final composition snapshot has a distinct input kind");
    equal(observations.at(-1)!.snapshot.value, "完成", "Composition completion carries the final exposed draft");
    equal(observations.at(-1)!.snapshot.composition, "inactive", "Completion ends composition in the copied snapshot");
    assert(observations.every((value, index) => value.serial === BigInt(index + 1)), "Observation identifiers increase monotonically");
    assert(Object.isFrozen(observations[0].snapshot), "Semantic observations are immutable");
  });

  await test("delayed controlled frames preserve newer browser edits and selection", (host, renderer) => {
    const observations: Observation[] = [];
    const handler = (value: Observation) => { observations.push(value); return null; };
    const r = renderer();
    const view = (snapshot: Snapshot, serial: bigint, externalRevision = 0n) =>
      element("input", [], { control: control("draft", snapshot.value ?? "", handler, { snapshot, serial, externalRevision }) });
    r.commit(r.prepare(element("input", [], { control: control("draft", "initial", handler) })));
    const input = host.firstChild as HTMLInputElement;
    input.focus();
    input.value = "older edit";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    const older = observations.at(-1)!;
    input.value = "newer 🦀 edit";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    input.setSelectionRange(2, 8, "backward");
    input.dispatchEvent(new Event("select", { bubbles: true }));
    const latest = observations.at(-1)!;

    r.commit(r.prepare(view(older.snapshot, older.serial)));
    equal(input.value, "newer 🦀 edit", "An older acknowledgement cannot erase pending input");
    equal(input.selectionStart, 2, "An older acknowledgement cannot move the selection start");
    equal(input.selectionEnd, 8, "An older acknowledgement cannot move the selection end");
    equal(input.selectionDirection, "backward", "An older acknowledgement cannot change selection direction");
    equal(document.activeElement, input, "The focused control remains mounted");

    r.commit(r.prepare(view(latest.snapshot, latest.serial)));
    equal(input.value, "newer 🦀 edit", "The latest acknowledgement retains the edited value");
    r.commit(r.prepare(view({ ...latest.snapshot, value: "canonical", selection: { start: 1, stop: 4, direction: "forward" } }, latest.serial, 1n)));
    equal(input.value, "canonical", "A replacement based on the latest observation still applies");
    equal(input.selectionStart, 1, "A current explicit selection applies");
    equal(input.selectionEnd, 4, "A current explicit selection end applies");
  });

  for (const sparse of [false, true]) {
    await test(`a ${sparse ? "sparse" : "full"} password reveal preserves a newer selection`, (host, renderer) => {
      const r = renderer();
      const observations: Observation[] = [];
      const binding = control("password", "secret", value => observations.push(value));
      r.commit(r.prepare(element("input", [], {properties: {type: "password"}, control: binding})));
      const input = host.querySelector("input")!;
      input.focus();
      input.setSelectionRange(0, 0);
      input.dispatchEvent(new Event("select"));
      const {serial, snapshot} = observations.at(-1)!;
      equal(snapshot.selection?.stop, 0, "The observation precedes select all");
      input.setSelectionRange(0, input.value.length);
      const properties = {type: "text"}, acknowledged = {...binding, serial, snapshot};
      r.commit(r.prepare(sparse ? {kind: "patch", patch: {kind: "control", binding: acknowledged,
        patch: {kind: "element", properties, children: []}}} : element("input", [], {properties, control: acknowledged})));
      equal(input.type, "text", "The password is visible");
      equal(input.selectionStart, 0, "The full selection starts at zero");
      equal(input.selectionEnd, 6, "The acknowledgement preserves select all");
    });
  }

  for (const hydrated of [false, true]) for (const tag of ["input", "textarea"] as const) {
    await test(`${hydrated ? "hydrated" : "mounted"} ${tag === "input" ? "controls" : "textareas"} preserve selections awaiting browser events`, (host, renderer) => {
      const observations: Observation[] = [];
      const r = renderer();
      const view = (snapshot?: Snapshot, serial = 0n, externalRevision = 0n) => element(tag, [], {
        control: control("draft", "server A", value => observations.push(value), {
          ...(snapshot ? {snapshot} : {}), serial, externalRevision,
        }),
      });
      let observed: Observation;
      if (hydrated) {
        host.innerHTML = tag === "input" ? '<input value="server A">' : '<textarea>server A</textarea>';
        host.prepend(document.createComment(hydrationMarker("control", ["draft"])));
        const input = host.querySelector(tag)!;
        input.setSelectionRange(0, 0);
        const initial = view();
        const token = r.preflightHydration(initial, {drafts: "adopt"});
        observed = {kind: "hydrateAdopt", serial: 1n, snapshot: token.controls[0].snapshot};
        r.commitHydration(r.prepareHydration(token, initial));
      } else {
        r.commit(r.prepare(view()));
        const input = host.querySelector(tag)!;
        input.setSelectionRange(0, 0);
        input.dispatchEvent(new Event("select"));
        observed = observations.at(-1)!;
      }
      const input = host.querySelector(tag)!;
      input.focus();
      input.setSelectionRange(0, input.value.length);
      const initialSelection = observed.snapshot.selection!;
      const acknowledged = view({...observed.snapshot, selection: {
        direction: initialSelection.direction, stop: initialSelection.stop, start: initialSelection.start,
      }}, observed.serial);
      if (tag === "textarea") {
        r.commit(r.prepare({kind: "patch", patch: {kind: "control", binding: acknowledged.control,
          patch: {kind: "element", properties: {title: "updated"}, children: []}}}));
        equal(input.title, "updated", "The sparse acknowledgement updates the title");
      } else r.commit(r.prepare(acknowledged));
      equal(input.selectionStart, 0, "An acknowledgement retains the selection start");
      equal(input.selectionEnd, 8, "An acknowledgement cannot collapse a selection awaiting its event");
      const selection = {start: 1, stop: 4, direction: "forward" as const};
      r.commit(r.prepare(view({...observed.snapshot, selection}, observed.serial)));
      equal(input.selectionStart, 1, "A subsequent application selection applies");
      r.commit(r.prepare(view(observed.snapshot, observed.serial)));
      equal(input.selectionEnd, 0, "An old observation does not suppress subsequent application selections");
      input.setSelectionRange(0, 8);
      input.dispatchEvent(new Event("select"));
      observed = observations.at(-1)!;
      r.commit(r.prepare(view({...observed.snapshot, value: "formatted text"}, observed.serial)));
      equal(input.value, "formatted text", "Application formatting applies");
      equal(input.selectionEnd, 8, "Formatting restores the requested selection after assigning the value");
      r.commit(r.prepare(view({...observed.snapshot, value: "more formatted text"}, observed.serial)));
      equal(input.selectionEnd, 8, "Further formatting preserves an unchanged requested selection");
      input.setSelectionRange(2, 6);
      r.commit(r.prepare(view({...observed.snapshot, value: "replacement"}, observed.serial, 1n)));
      equal(input.selectionStart, 0, "An explicit replacement restores its selection start");
      equal(input.selectionEnd, 8, "An explicit replacement restores its selection end");
    });
  }

  for (const commit of [false, true]) {
    await test(commit ? "a retained commit flushes a semantic form reset" : "semantic form reset delivers one batch after its default action", async (host, renderer) => {
      const deliveries: FormObservation[] = [];
      const individual: Observation[] = [];
      const drafts: string[] = [];
      const r = renderer({onDraftChange: state => drafts.push(state.inputs.map(input => input.value).join("|"))});
      r.commit(r.prepare(element("form", [
        element("input", [], { attributes: [{ name: "value", value: "first default" }], control: control("first", "first draft", value => individual.push(value)) }),
        commit ? element("textarea", [text("second default")], { control: control("second", "second draft", value => individual.push(value)) })
          : element("input", [], { attributes: [{ name: "value", value: "second default" }], control: control("second", "second draft", value => individual.push(value)) }),
      ], { form: { identity: "form", mode: "intercept", handler(value: FormObservation) { deliveries.push(value); return null; } } })));
      const form = host.firstChild as HTMLFormElement;
      form.addEventListener("reset", () => r.flushPendingResets(), {once: true});
      form.reset();
      equal(r.inspectResources().resetTimers, 1, "A flush during reset waits for the default action");
      equal(deliveries.length, 0, "Reset values are not read during the reset event");
      if (commit) r.commit(r.prepare({kind: "patch", patch: {kind: "keep"}}));
      else await tick();
      equal(r.inspectDrafts().inputs.map(input => input.value).join("|"), "first default|second default", "Retained drafts reflect reset");
      equal(r.inspectResources().resetTimers, 0, "Completion releases the pending reset timer");
      equal(drafts.at(-1), "first default|second default", "Reset publishes the resulting drafts");
      await tick();
      equal(deliveries.length, 1, "One semantic reset is delivered for the form");
      equal(deliveries[0].controls.map(value => value.observation.snapshot.value).join("|"), "first default|second default", "All resulting values are copied into one batch");
      equal(individual.filter(value => value.kind === "reset").length, 0, "Form reset is not also delivered through each control binding");
      (form.elements[0] as HTMLInputElement).value = "retained";
      form.addEventListener("reset", event => event.preventDefault(), { once: true });
      form.reset();
      await tick();
      equal(deliveries.length, 1, "Cancelled reset produces no adoption input");
      equal((form.elements[0] as HTMLInputElement).value, "retained", "Cancelled reset retains native values");
      form.reset();
      r.dispose();
      equal(r.inspectResources().resetForms, 0, "Disposal releases the form");
      equal(r.inspectResources().resetTimers, 0, "Disposal cancels the reset timer");
      await tick();
      equal(deliveries.length, 1, "Disposal cancels a pending reset observation");
    });
  }

  await test("reset restores plain and rich editors before delivering the form batch", async (host, renderer) => {
    const batches: FormInput[] = [];
    const r = renderer();
    const plain = control("plain", "initial", () => null, {surface: {kind: "plain"}});
    const rich = control("rich", "", () => null, {surface: {kind: "rich", policy: {mode: "trusted"}},
      snapshot: {...plain.snapshot, kind: "markup", value: "<b>formatted</b>"}});
    r.commit(r.prepare(element("form", [element("pre", [], {control: plain}), element("div", [], {control: rich})], {
      form: {identity: "editors", mode: "intercept", handler: (input: FormInput) => { batches.push(input); }},
    })));
    const form = host.querySelector("form")!;
    for (const editor of form.children) editor.textContent = "edited";
    form.reset();
    await tick();
    equal(form.querySelector("pre")!.textContent, "initial", "Plain text is restored");
    equal(form.querySelector("b")!.textContent, "formatted", "Rich markup is restored");
    equal(batches[0].controls.map(item => item.observation.snapshot.value).join("|"), "initial|<b>formatted</b>", "The batch sees both defaults");
    equal(r.inspectDrafts().inputs.map(input => input.value).join("|"), "initial|<b>formatted</b>", "Both drafts match the batch");
  });

  await test("a semantic form with only a submit button receives an empty reset batch", async (host, renderer) => {
    const r = renderer();
    const batches: FormInput[] = [];
    r.commit(r.prepare(element("form", [element("button")], {
      form: {identity: "form", mode: "intercept", handler: (input: FormInput) => { batches.push(input); }},
    })));
    host.querySelector("form")!.reset();
    await tick();
    equal(batches.map(batch => batch.kind).join(), "reset", "One reset reaches the form");
    equal(batches[0].controls.length, 0, "The batch has no controls");
  });

  await test("immediate submission follows a reset that ends acknowledged composition", (host, renderer) => {
    const r = renderer();
    const observations: Observation[] = [];
    const binding = control("field", "draft", input => observations.push(input));
    const view = (ack?: Observation) => element("form", [element("input", [], {
      control: ack ? {...binding, serial: ack.serial, snapshot: ack.snapshot} : binding,
    })], {form: {identity: "form", mode: "intercept", handler(input: FormInput) {
      observations.push(input.controls[0].observation);
    }}});
    r.commit(r.prepare(view()));
    const input = host.querySelector("input")!;
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    r.commit(r.prepare(view(observations[0])));
    equal(r.inspectDrafts().inputs[0].composing, true, "The active composition was acknowledged");
    input.form!.reset();
    input.form!.requestSubmit();
    equal(observations.map(item => item.kind).join(), "compositionStart,reset,change", "Submission follows reset");
    const [, reset, submission] = observations;
    equal(submission.serial, reset.serial + 1n, "The submission is the next observation");
    equal(reset.snapshot.composition, "inactive", "Reset ends composition");
    equal(submission.snapshot.composition, "inactive", "The submission keeps composition inactive");
  });

  await test("managed reset ends composition and releases a deferred keyed move", async (host, renderer) => {
    const published: boolean[] = [];
    const r = renderer({movement: "fallback", onDraftChange: state => published.push(state.inputs[0].composing)});
    const view = (keys: string[]) => element("form", [keyed(keys.map(key =>
      [key, element("input", [], {control: control(key, key, () => null)})]))]);
    r.commit(r.prepare(view(["a", "b"])));
    const input = host.querySelector("input")!;
    input.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
    r.commit(r.prepare(view(["b", "a"])));
    equal(r.inspectDrafts().orders.length, 1, "Composition defers the move");
    equal(published.at(-1), true, "The deferred move reports active composition");
    input.form!.reset();
    r.commit(r.prepare({kind: "patch", patch: {kind: "keep"}}));
    equal(r.inspectDrafts().inputs[0].composing, false, "The retained draft is no longer composing");
    equal(published.at(-1), false, "Reset publishes inactive composition");
    await tick();
    equal(r.inspectDrafts().orders.length, 0, "Reset releases the pending move");
    equal(input.form!.lastElementChild, input, "The retained input moves without a compositionend event");
  });

  await test("composition starting after reset keeps a keyed move deferred across a keep commit", async (host, renderer) => {
    const r = renderer({movement: "fallback"});
    const view = (keys: string[]) => element("form", [keyed(keys.map(key =>
      [key, element("input", [], {control: control(key, key, () => null)})]))]);
    r.commit(r.prepare(view(["a", "b"])));
    const input = host.querySelector("input")!;
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    r.commit(r.prepare(view(["b", "a"])));
    input.form!.reset();
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    r.commit(r.prepare({kind: "patch", patch: {kind: "keep"}}));
    equal(r.inspectDrafts().inputs[0].composing, true, "Reset cannot end the newer composition");
    await tick();
    equal(r.inspectDrafts().orders.length, 1, "The move still waits for compositionend");
    equal(input.form!.firstElementChild, input, "The composing input stays in place");
    input.dispatchEvent(new CompositionEvent("compositionend"));
    await tick();
    equal(input.form!.lastElementChild, input, "The move follows the newer composition");
  });

  for (const batched of [false, true]) {
    await test(`managed composition follows the ${batched ? "form" : "control"} reset before a keep commit`, async (host, renderer) => {
      const observations: Observation[] = [];
      const r = renderer();
      const form = batched ? {identity: "form", mode: "intercept", handler(input: FormObservation) {
        observations.push(...input.controls.map(item => item.observation));
      }} : undefined;
      r.commit(r.prepare(element("form", [element("input", [], {
        attributes: [{name: "value", value: "default"}],
        control: control("field", "draft", input => observations.push(input)),
      })], {form})));
      const input = host.querySelector("input")!;
      equal(input.value, "draft", "The draft differs from the reset value");
      input.form!.reset();
      input.dispatchEvent(new CompositionEvent("compositionstart"));
      equal(observations.map(item => item.kind).join(), "reset,compositionStart", "Reset reaches the model before composition");
      const [reset, start] = observations;
      equal(reset.snapshot.value, "default", "Reset supplies the new draft");
      equal(reset.snapshot.composition, "inactive", "Reset ends the old composition");
      equal(start.serial, reset.serial + 1n, "Composition follows reset exactly once");
      equal(start.snapshot.composition, "active", "The next observation begins composition");
      r.commit(r.prepare({kind: "patch", patch: {kind: "keep"}}));
      await tick();
      equal(observations.filter(item => item.kind === "reset").length, 1, "Reset is not delivered again");
      equal(input.value, reset.snapshot.value, "The browser retains the reset draft");
      equal(r.inspectDrafts().inputs[0].composing, true, "The new composition remains active");
    });
  }

  await test("a new unmanaged composition follows the reset edit before a keep commit", async (host, renderer) => {
    const edits: DraftSnapshot[] = [];
    const r = renderer();
    r.commit(r.prepare(element("form", [element("input", [], {
      attributes: [{name: "value", value: "initial"}], draft: {onEdit: (draft: DraftSnapshot) => { edits.push(draft); }},
    })])));
    const input = host.querySelector("input")!;
    input.value = "edited";
    input.dispatchEvent(new InputEvent("input"));
    input.form!.reset();
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    equal(edits.length, 2, "The reset publishes its own edit before the next render");
    equal(edits[1].value, "initial", "The reset edit carries the default value");
    equal(edits[1].revision, edits[0].revision + 1n, "Reset advances the draft revision");
    equal(edits[1].composing, false, "The reset edit precedes the new composition");
    r.commit(r.prepare({kind: "patch", patch: {kind: "keep"}}));
    await tick();
    equal(edits.length, 2, "Reset is delivered once");
    equal(r.inspectDrafts().inputs[0].revision, edits[1].revision, "Composition retains the reset revision");
    equal(r.inspectDrafts().inputs[0].composing, true, "The newer composition remains active");
  });

  for (const type of ["input", "change"]) {
    await test(`unmanaged ${type} after reset releases a move deferred by the old composition`, async (host, renderer) => {
      const r = renderer({movement: "fallback"});
      const view = (keys: string[]) => element("form", [keyed(keys.map(key => [key, element("input")]))]);
      r.commit(r.prepare(view(["a", "b"])));
      const input = host.querySelector("input")!;
      input.dispatchEvent(new CompositionEvent("compositionstart"));
      r.commit(r.prepare(view(["b", "a"])));
      equal(r.inspectDrafts().orders.length, 1, "The active composition defers the move");
      input.form!.reset();
      input.value = "new edit";
      input.dispatchEvent(type === "input" ? new InputEvent(type, {isComposing: false}) : new Event(type));
      equal(r.inspectDrafts().inputs[0].composing, false, "The edit ends stale composition before commit");
      r.commit(r.prepare({kind: "patch", patch: {kind: "keep"}}));
      await tick();
      equal(r.inspectDrafts().inputs[0].value, "new edit", "The post-reset edit survives");
      equal(input.form!.lastElementChild, input, "The move completes without compositionend");
    });
  }

  await test("native output reset retains renderer consistency and form association", async (host, renderer) => {
    const resets: FormObservation[] = [];
    const r = renderer();
    const view = (value: string) => element("section", [
      element("form", [], { attributes: [{ name: "id", value: "output-form" }],
        form: { identity: "output-form", mode: "intercept", handler(input: FormObservation) { resets.push(input); return null; } } }),
      element("output", [element("strong", [text(value)])], { attributes: [{ name: "form", value: "output-form" }] }),
    ]);
    r.commit(r.prepare(view("initial")));
    const form = host.querySelector("form")!;
    const output = host.querySelector("output")!;
    form.reset();
    r.commit(r.prepare(view("next")));
    equal(output.querySelector("strong")?.textContent, "next", "A render immediately after native reset remains valid");
    await tick();
    equal(resets.length, 1, "A form without editable controls still reports its reset");
    equal(resets[0].controls.length, 0, "Output elements are not editable form observations");

    const strong = output.firstChild;
    form.addEventListener("reset", event => event.preventDefault(), { once: true });
    form.reset();
    await tick();
    equal(output.firstChild, strong, "A cancelled reset keeps its children");
    equal(resets.length, 1, "A cancelled reset is not delivered");
    form.reset();
    await tick();
    r.commit(r.prepare({kind: "patch", patch: {kind: "element", children: [
      {kind: "keep"}, {kind: "element", children: [{kind: "element", children: [text("after deferred reset")]}]},
    ]}}));
    equal(output.textContent, "after deferred reset", "An associated output outside the form can apply a sparse update after reset");
    equal(output.querySelector("strong")?.textContent, "after deferred reset", "A sparse update restores the semantic child structure");
    const retained = r.prepare({kind: "patch", patch: {kind: "keep"}});
    form.reset();
    r.commit(retained);
    equal(output.textContent, "after deferred reset", "An unchanged sparse view survives reset between preparation and commit");
    equal(output.querySelector("strong")?.textContent, "after deferred reset", "An unchanged sparse view restores its child structure");
    await tick();

    output.replaceChildren(document.createTextNode("external"));
    let error: unknown;
    try { r.prepare(view("external")); } catch (value) { error = value; }
    assert(error instanceof DomError && error.code === "detached-boundary", "Unrelated output mutations remain detectable");
  });

  await test("revealing a password retains the focused draft and selection", (host, renderer) => {
    const r = renderer();
    const field = (type: string) => element("input", [], {attributes: [{name: "type", value: type}]});
    const hidden = field("password"), visible = field("text");
    r.commit(r.prepare(hidden));
    const input = host.querySelector("input")!;
    input.focus();
    input.value = "my draft";
    input.dispatchEvent(new Event("input", {bubbles: true}));
    input.setSelectionRange(1, 5, "backward");
    const reveal = diffWasmView(hidden, visible);
    equal(reveal.kind, "element", "Revealing a password patches the input in place");
    for (const type of ["text", "password"]) {
      r.commit(r.prepare(type === "text" ? {kind: "patch", patch: reveal} : hidden));
      equal(host.firstElementChild, input, "The input retains its identity");
      equal(input.type, type, "The input type changes");
      equal(input.value, "my draft", "The draft survives the toggle");
      equal(document.activeElement, input, "The input stays focused");
      equal(input.selectionStart, 1, "Selection start survives the toggle");
      equal(input.selectionEnd, 5, "Selection end survives the toggle");
      equal(input.selectionDirection, "backward", "Selection direction survives the toggle");
    }
  });

  for (const edited of [true, false]) {
    await test(`a sparse password toggle with a retained value preserves ${edited ? "an edit" : "autofill"}`, (host, renderer) => {
      const r = renderer(), properties = {value: ""};
      const field = (type: string) => element("input", [], {properties, attributes: [{name: "type", value: type}]});
      let before = field("password");
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      input.focus();
      input.value = "my draft";
      if (edited) input.dispatchEvent(new Event("input", {bubbles: true}));
      input.setSelectionRange(1, 5, "backward");
      for (const type of ["text", "password"]) {
        const after = field(type);
        renderUpdate(r, true, before, after);
        const draft = r.inspectDrafts().inputs[0];
        equal(input.type, type, "The input changes type in place");
        equal(input.value, "my draft", "The retained property leaves the live value alone");
        equal(draft.value, input.value, "The draft follows the live value");
        equal(draft.revision, edited ? 1n : 0n, "Only the input event advances the revision");
        equal(input.selectionStart, 1, "Selection start survives the toggle");
        equal(input.selectionEnd, 5, "Selection end survives the toggle");
        equal(draft.selection?.direction, "backward", "The draft keeps the selection direction");
        before = after;
      }
    });
  }

  await test("a sparse password reveal preserves autofill during reset", (host, renderer) => {
    const r = renderer(), properties = {value: ""};
    const view = (type: string, values = properties) => element("form", [element("input", [], {
      properties: values, attributes: [{name: "type", value: type}],
    })]);
    const before = view("password"), revealed = view("text");
    r.commit(r.prepare(before));
    const input = host.querySelector("input")!;
    input.form!.reset();
    input.value = "my draft";
    r.flushPendingResets();
    equal(r.inspectDrafts().inputs[0].value, "my draft", "Reset completion sees the autofill");
    renderUpdate(r, true, before, revealed);
    equal(input.type, "text", "The password is revealed in place");
    equal(input.value, "my draft", "The reveal keeps the autofill");
    equal(r.inspectDrafts().inputs[0].value, "my draft", "The draft keeps the autofill");
    renderUpdate(r, true, revealed, view("password", {value: "replacement"}));
    equal(input.value, "replacement", "A changed value property overrides autofill");
  });

  for (const [from, to, edited] of [
    ["text", "email", true], ["text", "email", false], ["email", "text", false], ["password", "email", false],
  ] as const) {
    await test(`a sparse switch from ${from} to ${to} preserves ${edited ? "an edit" : "autofill"}`, (host, renderer) => {
      const r = renderer(), properties = {value: ""};
      const field = (type: string) => element("input", [], {properties, attributes: [{name: "type", value: type}]});
      const before = field(from);
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      input.value = "a@b.com";
      if (edited) input.dispatchEvent(new Event("input", {bubbles: true}));
      renderUpdate(r, true, before, field(to));
      equal(input.type, to, "The input changes type in place");
      equal(input.value, "a@b.com", "The live value survives the type change");
      equal(r.inspectDrafts().inputs[0].value, input.value, "The draft keeps the live value");
    });
  }

  for (const edited of [true, false]) {
    await test(`a sparse email switch after a class update preserves ${edited ? "an edit" : "autofill"} with a value attribute`, (host, renderer) => {
      const r = renderer();
      const attributes = (type: string) => [{name: "type", value: type}, {name: "value", value: "default"}];
      const before = element("input", [], {attributes: attributes("text")});
      const styled = {...before, properties: {className: "x"}};
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      input.value = "typed";
      if (edited) input.dispatchEvent(new Event("input", {bubbles: true}));
      r.commit(r.prepare(styled));
      equal(input.value, "typed", "The class change keeps the live value");
      const changes = new MutationObserver(() => {});
      changes.observe(input, {attributeFilter: ["value"]});
      renderUpdate(r, true, styled, {...styled, attributes: attributes("email")});
      equal(input.type, "email", "The input changes type in place");
      equal(input.value, "typed", "The type change keeps the live value");
      equal(r.inspectDrafts().inputs[0].value, "typed", "The draft keeps the live value");
      equal(changes.takeRecords().length, 0, "The type change leaves the value attribute untouched");
      changes.disconnect();
    });
  }

  for (const observed of [false, true]) {
    await test(`a sparse switch from range to text preserves an ${observed ? "edit back to the maximum" : "unobserved edit"}`, (host, renderer) => {
      const r = renderer(), properties = {value: "200"};
      const field = (type: string) => element("input", [], {properties, attributes: [{name: "type", value: type}]});
      const before = field("range");
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      equal(input.value, "100", "The browser clamps the declaration");
      input.value = "40";
      if (observed) {
        input.dispatchEvent(new Event("input"));
        input.value = "100";
        input.dispatchEvent(new Event("input"));
      }
      renderUpdate(r, true, before, field("text"));
      equal(input.value, observed ? "100" : "40", "The edit supersedes the clamped value");
    });
  }

  await test("a sparse switch from text to hidden submits a cleared draft", (host, renderer) => {
    const r = renderer(), properties = {value: ""};
    const view = (type: string) => element("form", [element("input", [], {properties, attributes: [
      {name: "type", value: type}, {name: "name", value: "field"}, {name: "value", value: "a"},
    ]})]);
    const before = view("text");
    r.commit(r.prepare(before));
    const input = host.querySelector("input")!;
    for (const value of ["x", ""]) {
      input.value = value;
      input.dispatchEvent(new Event("input", {bubbles: true}));
    }
    equal(r.inspectDrafts().inputs[0].revision, 2n, "Both edits were observed");
    renderUpdate(r, true, before, view("hidden"));
    equal(input.type, "hidden", "The input becomes hidden in place");
    equal(new FormData(input.form!).get("field"), "", "The hidden input submits the cleared value");
    equal(r.inspectDrafts().inputs[0].value, "", "The draft stays empty");
  });

  await test("sparse attribute changes reapply retained properties on inputs", (host, renderer) => {
    const r = renderer();
    const properties = {disabled: false, readOnly: true, title: "retained"};
    const before = element("input", [], {properties, attributes: [{name: "readonly", value: ""}]});
    const after = element("input", [], {properties, attributes: [{name: "disabled", value: ""}, {name: "title", value: "changed"}]});
    r.commit(r.prepare(before));
    const input = host.querySelector("input")!;
    r.commit(r.prepare({kind: "patch", patch: diffWasmView(before, after)}));
    equal(input.disabled, false, "The disabled property overrides the added attribute");
    equal(input.readOnly, true, "The readOnly property survives attribute removal");
    equal(input.title, "retained", "The title property overrides the changed attribute");
  });

  await test("a sparse title change preserves a checkbox draft and its next edit", (host, renderer) => {
    const r = renderer();
    const edits: boolean[] = [];
    const draft = {onEdit: ({checked}: {checked: boolean}) => { edits.push(checked); }};
    const properties = {checked: false};
    const view = (title: string) => element("input", [], {draft, properties,
      attributes: [{name: "type", value: "checkbox"}, {name: "title", value: title}]});
    const before = view("before");
    r.commit(r.prepare(before));
    const input = host.querySelector("input")!;
    input.click();
    r.commit(r.prepare({kind: "patch", patch: diffWasmView(before, view("after"))}));
    equal(input.title, "after", "The title changes in place");
    equal(input.checked, true, "The checked state survives the title change");
    equal(r.inspectDrafts().inputs[0].checked, true, "The draft agrees with the checkbox");
    equal(r.inspectDrafts().inputs[0].revision, 1n, "Only the click advances the revision");
    input.click();
    equal(edits.join(), "true,false", "Both clicks deliver an edit");
    equal(r.inspectDrafts().inputs[0].revision, 2n, "The second click advances the revision");
  });

  for (const tag of ["input", "textarea"]) {
    await test(`sparse ${tag} attributes reapply only the corresponding property`, (host, renderer) => {
      const r = renderer();
      const properties = {value: "model", disabled: false};
      const view = (title: string, value: string) => element(tag, [], {properties,
        attributes: [{name: "title", value: title}, {name: "value", value}, {name: "disabled", value: ""}]});
      const before = view("before", "default"), after = view("after", "default");
      r.commit(r.prepare(before));
      const input = host.querySelector("input, textarea") as HTMLInputElement | HTMLTextAreaElement;
      input.value = "edited";
      input.dispatchEvent(new Event("input"));
      r.commit(r.prepare({kind: "patch", patch: diffWasmView(before, after)}));
      equal(input.value, "edited", "An unchanged value attribute leaves the draft alone");
      equal(input.disabled, false, "An unchanged attribute cannot displace a reflected property");
      r.commit(r.prepare({kind: "patch", patch: diffWasmView(after, view("after", "changed"))}));
      equal(input.value, "model", "A changed value attribute reapplies the value property");
      equal(r.inspectDrafts().inputs[0].value, "model", "The draft follows the applied value");
    });
  }

  for (const shadowed of [true, false]) {
    await test(`a sparse ${shadowed ? "shadowed" : "equivalent"} type change preserves an edited value`, (host, renderer) => {
      const r = renderer();
      const properties: ElementView["properties"] = shadowed ? {type: "text", value: "model"} : {value: "model"};
      const before = element("input", [], {properties});
      const after = {...before, attributes: [{name: "type", value: shadowed ? "file" : "TEXT"}]};
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      input.value = "edited";
      input.dispatchEvent(new Event("input"));
      for (const [from, to] of [[before, after], [after, before]]) {
        r.commit(r.prepare({kind: "patch", patch: diffWasmView(from, to)}));
        equal(input.type, "text", "The effective type is unchanged");
        equal(input.value, "edited", "The edit survives the attribute change");
        equal(r.inspectDrafts().inputs[0].value, "edited", "The draft keeps the edit");
      }
    });
  }

  for (const path of ["mount", "full update", "sparse update"]) {
    await test(`text input ${path} applies value before the declared selection`, (host, renderer) => {
      const r = renderer();
      const attributes = [{name: "type", value: "text"}];
      const after = element("input", [], {attributes, properties: {value: "abcd", selectionStart: 1, selectionEnd: 3}});
      if (path === "mount") r.commit(r.prepare(after));
      else {
        const before = element("input", [], {attributes, properties: {value: "x"}});
        r.commit(r.prepare(before));
        renderUpdate(r, path === "sparse update", before, after);
      }
      const input = host.querySelector("input")!;
      const {selection} = r.inspectDrafts().inputs[0];
      equal(input.value, "abcd", "The declared value applies");
      equal(input.selectionStart, 1, "Selection start");
      equal(input.selectionEnd, 3, "Selection end");
      equal(selection?.start, 1, "Draft selection start");
      equal(selection?.stop, 3, "Draft selection end");
    });
  }

  for (const [path, max] of [["mount"], ["mount", "100"], ["mount", "300"], ["full"], ["sparse"]]) {
    await test(`${path} attribute-only range applies value with ${max ? "max " + max : "no max"}`, (host, renderer) => {
      const r = renderer();
      const field = (value: string, max?: string) => element("input", [], {attributes: [
        {name: "type", value: "range"}, {name: "value", value}, ...(max ? [{name: "max", value: max}] : []),
      ]});
      const after = field("80", max);
      if (path === "mount") r.commit(r.prepare(after));
      else {
        const before = field("20", "30");
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, "20", "The initial value fits the maximum");
        renderUpdate(r, path === "sparse", before, after);
        equal(host.firstElementChild, input, "The range is retained");
      }
      const input = host.querySelector("input")!;
      equal(input.max, max ?? "", "The resulting maximum applies");
      equal(input.value, "80", "The range accepts the declared value");
      equal(r.inspectDrafts().inputs[0].value, "80", "The draft follows the range");
    });
  }

  await test("a range mount applies the max property before the value attribute", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(element("input", [], {attributes: [{name: "value", value: "180"}], properties: {max: "300", type: "range"}})));
    const input = host.querySelector("input")!;
    equal(input.type, "range", "The range type applies");
    equal(input.max, "300", "The maximum property applies");
    equal(input.value, "180", "The value exceeds the native maximum");
    equal(r.inspectDrafts().inputs[0].value, "180", "The draft keeps the declared value");
  });

  const range = (properties: ElementView["properties"], max?: string) => element("input", [], {properties,
    attributes: [{name: "type", value: "range"}, ...(max ? [{name: "max", value: max}] : [])]});
  await test("a pristine range mount applies max before defaultValue in either order", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(element("div", [range({max: "300", defaultValue: "180"}), range({defaultValue: "180", max: "300"})])));
    for (const input of host.querySelectorAll("input")) equal(input.value, "180", "The default exceeds the native maximum");
    equal(r.inspectDrafts().inputs.map(draft => draft.value).join(), "180,180", "Both drafts follow their defaults");
  });

  const numericUpdates: [string, ElementView["properties"], ElementView["properties"]][] = [
    ["removes value before applying valueAsNumber", {value: "20"}, {valueAsNumber: 80}],
    ["removes max before restoring defaultValue", {value: "20", max: "30"}, {defaultValue: "80"}],
    ["relaxes max before restoring defaultValue", {value: "20", max: "30"}, {max: "100", defaultValue: "80"}],
    ["removes max before changing a pristine default", {max: "30", defaultValue: "20"}, {defaultValue: "80"}],
    ["relaxes max before changing a pristine default", {max: "30", defaultValue: "20"}, {max: "100", defaultValue: "80"}],
  ];
  const textBinding = (value: string, observations?: Observation[]): NonNullable<ElementView["control"]> => ({
    identity: "field", serial: 0n, revision: 0n, handler: input => { observations?.push(input); },
    snapshot: {kind: "text", value, checked: false, selectedValues: [], selection: null, capabilities: null, composition: "inactive"},
  });
  for (const sparse of [false, true]) {
    const path = sparse ? "sparse" : "full";
    for (const [from, to, value, oldMax, max] of [
      ["number", "range", "180", undefined, "300"], ["range", "number", "20", "30", "10"],
    ] as const) {
      await test(`a ${path} switch from ${from} to ${to} preserves a pristine value across max changes`, (host, renderer) => {
        const r = renderer();
        const field = (type: string, limit?: string) => element("input", [], {attributes: [
          ...(limit ? [{name: "max", value: limit}] : []), {name: "type", value: type}, {name: "value", value},
        ]});
        const before = field(from, oldMax), after = field(to, max);
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, value, "The input starts with the declared value");
        renderUpdate(r, sparse, before, after);
        equal(host.firstElementChild, input, "The input is retained");
        equal(input.type, to, "The input changes type");
        equal(input.max, max, "The new maximum applies");
        equal(input.value, value, "The value avoids an intermediate clamp");
        equal(r.inspectDrafts().inputs[0].value, value, "The draft keeps the declared value");
      });
    }

    await test(`a ${path} switch to number drops text selection properties`, (host, renderer) => {
      const r = renderer();
      const before = element("input", [], {properties: {type: "text", value: "abcd", selectionStart: 1, selectionEnd: 3}});
      const after = element("input", [], {properties: {type: "number", value: "80"}});
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      renderUpdate(r, sparse, before, after);
      equal(input.type, "number", "The input changes type in place");
      equal(input.value, "80", "The numeric value applies");
      const draft = r.inspectDrafts().inputs[0];
      equal(draft.value, "80", "The draft follows the number");
      equal(draft.selection, null, "The numeric draft has no text selection");
    });

    for (const [from, type, expected, value] of [
      ["number", "text", "abcd", "abcd"], ["number", "text", ""], ["number", "number", ""], ["number", "range", "50"],
      ["range", "date", ""], ["range", "range", "50"],
    ]) {
      await test(`a ${path} ${from} to ${type} update drops valueAsNumber ${value ? "with" : "without"} a new value`, (host, renderer) => {
        const r = renderer();
        const before = element("input", [], {properties: {type: from, valueAsNumber: 80}});
        const after = element("input", [], {properties: {type, ...(value ? {value} : {})}});
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, "80", "The numeric property sets the initial value");
        renderUpdate(r, sparse, before, after);
        equal(host.firstElementChild, input, "The input is retained");
        equal(input.type, type, "The target type applies");
        equal(input.value, expected, "The input uses the new value or its default");
        equal(r.inspectDrafts().inputs[0].value, expected, "The draft follows the input");
      });
    }

    for (const [type, autofill, intervening] of [
      ["password", "autofilled", false], ["password", "autofilled", true], ["email", "user@example.com", false],
    ] as const) {
      await test(`a ${path} ${type} toggle preserves autofill${intervening ? " after a title update" : ""}`, (host, renderer) => {
        const r = renderer(), control = textBinding("");
        const view = (type: string, title = "") => element("input", [], {properties: {type, title}, control});
        const before = view(type), original = intervening ? view(type, "updated") : before;
        const visible = view("text", original.properties.title);
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        input.value = autofill;
        if (intervening) renderUpdate(r, sparse, before, original);
        renderUpdate(r, sparse, original, visible);
        equal(input.type, "text", "The input changes type in place");
        equal(input.value, autofill, "The unobserved value survives the type change");
        renderUpdate(r, sparse, visible, original);
        equal(input.type, type, "The original type is restored");
        equal(input.value, autofill, "The return to the original type keeps the draft");
        const updated = intervening ? {...control, externalRevision: 1n} : textBinding("model");
        renderUpdate(r, sparse, original, {...original, control: updated});
        equal(input.value, updated.snapshot.value, "An explicit replacement overrides autofill");
      });
    }

    for (const [type, value, normalized] of [["range", "200", "100"], ["color", "", "#000000"], ["number", "abc", ""]]) {
      await test(`a ${path} switch from ${type} to text keeps the native value until an explicit replacement`, (host, renderer) => {
        const r = renderer(), control = textBinding(value);
        const view = (type: string) => element("input", [], {properties: {type}, control});
        const before = view(type), after = view("text");
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, normalized, "The browser normalizes the model");
        renderUpdate(r, sparse, before, after);
        equal(input.value, normalized, "The unchanged model leaves the live value alone");
        renderUpdate(r, sparse, after, {...after, control: {...control, externalRevision: 1n}});
        equal(input.value, value, "Text accepts the original model value");
      });
    }

    for (const type of ["number", "range"]) for (const [change, initial, next] of numericUpdates) {
      await test(`a ${path} ${type} update ${change}`, (host, renderer) => {
        const r = renderer();
        const attributes = [{name: "type", value: type}];
        const before = element("input", [], {attributes, properties: initial});
        const after = element("input", [], {attributes, properties: next});
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, "20", "The initial value applies");
        renderUpdate(r, sparse, before, after);
        equal(input.value, "80", "The new value applies");
        equal(r.inspectDrafts().inputs[0].value, "80", "The draft follows the input");
      });
    }

    for (const type of ["range", "text", "hidden"]) for (const replace of [false, true]) {
      await test(`a ${path} range update applies a new ${replace ? "external revision" : "model value"} to ${type}`, (host, renderer) => {
        const r = renderer(), control = textBinding("80");
        const before = element("input", [], {properties: {type: "range", max: "30"}, control});
        const next = replace ? {...control, externalRevision: 1n} : textBinding("70");
        const after = element("input", [], {properties: {type, max: "100"}, control: next});
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, "30", "The initial maximum clamps the value");
        renderUpdate(r, sparse, before, after);
        equal(host.firstElementChild, input, "The input is retained");
        equal(input.value, next.snapshot.value, "The explicit update applies");
        equal(r.inspectDrafts().inputs[0].value, next.snapshot.value, "The draft follows the input");
      });
    }

    for (const [change, next] of [
      ["changes min and removes step", {min: "1"}],
      ["changes min and step", {min: "1", step: "7"}],
    ] as const) {
      await test(`a ${path} attribute-only range update ${change} with a pristine value`, (host, renderer) => {
        const r = renderer();
        const field = (limits: {[name: string]: string}) => element("input", [], {attributes: [
          {name: "type", value: "range"}, ...Object.entries(limits).map(([name, value]) => ({name, value})), {name: "value", value: "50"},
        ]});
        const before = field({min: "0", step: "10"}), after = field(next);
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, "50", "The initial limits apply");
        renderUpdate(r, sparse, before, after);
        equal(host.firstElementChild, input, "The range is retained");
        equal(input.value, "50", "The final limits allow the declared value");
        equal(r.inspectDrafts().inputs[0].value, "50", "The draft follows the range");
      });
    }

    for (const [change, initial, next, max] of [
      ["removes max", {max: "30", value: "20"}, {value: "80"}],
      ["removes min", {min: "90", value: "95"}, {value: "80"}],
      ["removes step", {step: "30", value: "60"}, {value: "80"}],
      ["relaxes max with value first", {max: "30", value: "20"}, {value: "80", max: "100"}],
      ["relaxes max with max first", {max: "30", value: "20"}, {max: "100", value: "80"}],
      ["restores the max attribute", {max: "30", value: "20"}, {value: "80"}, "100"],
    ] as const) {
      await test(`a ${path} range update ${change}`, (host, renderer) => {
        const r = renderer();
        const before = range(initial, max), after = range(next, max);
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, initial.value, "The initial value fits the constraint");
        if ("max" in initial) equal(input.max, initial.max, "The maximum property applies");
        renderUpdate(r, sparse, before, after);
        equal(host.querySelector("input"), input, "The range is retained");
        equal(input.max, "max" in next ? next.max : max ?? "", "The resulting maximum applies");
        equal(input.value, next.value, "The old constraint does not clamp the new value");
        equal(r.inspectDrafts().inputs[0].value, next.value, "The draft follows the range");
      });
    }

    await test(`a ${path} range mount applies max before value regardless of property order`, (host, renderer) => {
      const r = renderer(), before = element("div");
      const after = element("div", [range({value: "80", max: "300"}), range({value: "180", max: "300"})]);
      r.commit(r.prepare(before));
      renderUpdate(r, sparse, before, after);
      const [first, second] = host.querySelectorAll("input");
      equal(first.value, "80", "The first range keeps its value");
      equal(second.value, "180", "The second range exceeds the native maximum");
    });

    for (const [name, value, normalized] of [["max", "30", "30"], ["min", "90", "90"], ["step", "30", "90"]] as const) {
      await test(`a ${path} render removes both range ${name} declarations`, (host, renderer) => {
        const r = renderer(), control = textBinding("80");
        const properties: ElementView["properties"] = name === "step" ? {type: "range", min: "0"} : {type: "range"};
        const before = element("input", [], {control, attributes: [{name, value}], properties: {...properties, [name]: value}});
        const after = element("input", [], {control: {...control, externalRevision: 1n}, properties});
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, normalized, "The constraint normalizes the model");
        renderUpdate(r, sparse, before, after);
        equal(host.querySelector("input"), input, "The range is retained");
        equal(input.getAttribute(name), null, "The constraint is removed");
        equal(input[name], "", "The reflected property is empty");
        equal(input.value, "80", "The range accepts the model");
        equal(r.inspectDrafts().inputs[0].value, "80", "The draft follows the model");
        r.dispose();
        const fresh = renderer();
        fresh.commit(fresh.prepare(after));
        equal(host.querySelector("input")!.value, input.value, "A fresh range has the same value");
      });
    }

    await test(`a ${path} render restores the range max attribute after property removal`, (host, renderer) => {
      const r = renderer(), control = textBinding("80");
      const after = element("input", [], {control, attributes: [{name: "max", value: "30"}], properties: {type: "range"}});
      const before = {...after, properties: {...after.properties, max: "50"}};
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      equal(input.getAttribute("max"), "50", "The property overrides the attribute");
      equal(input.value, "50", "The property clamps the model");
      renderUpdate(r, sparse, before, after);
      equal(input.getAttribute("max"), "30", "The retained attribute is restored");
      equal(input.value, "30", "The attribute clamps the model");
      equal(r.inspectDrafts().inputs[0].value, "30", "The draft follows the restored maximum");
    });

    for (const observed of [false, true]) {
      await test(`a ${path} render keeps an ${observed ? "observed" : "unobserved"} edit when a range maximum relaxes`, (host, renderer) => {
        const r = renderer(), edits: Observation[] = [];
        const control = textBinding("200", edits);
        const before = element("input", [], {properties: {type: "range", max: "100"}, control});
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, "100", "The model starts clamped");
        input.value = "40";
        if (observed) input.dispatchEvent(new Event("input"));
        renderUpdate(r, sparse, before, element("input", [], {properties: {type: "range", max: "300"},
          control: observed ? {...control, serial: edits[0].serial} : control}));
        equal(input.value, "40", "The edit supersedes the clamped model");
        equal(r.inspectDrafts().inputs[0].value, "40", "The draft keeps the edit");
      });
    }

    await test(`a ${path} class change preserves the selection in normalized text`, (host, renderer) => {
      const r = renderer(), before = element("input", [], {control: textBinding("a\nb")});
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      equal(input.value, "ab", "The text input strips the newline");
      input.setSelectionRange(0, 1);
      renderUpdate(r, sparse, before, {...before, attributes: [{name: "class", value: "x"}]});
      equal(input.selectionStart, 0, "The start stays in place");
      equal(input.selectionEnd, 1, "The end stays in place");
    });

    for (const [staleType, type, target] of [
      ["range", "text", "200"], ["range", "hidden", "200"], ["text", "text", "200"], ["hidden", "hidden", "200"],
      ["range", "range", "40"],
    ]) {
      await test(`a ${path} blur acknowledgement applies ${target} to ${type} after a stale ${staleType} render`, (host, renderer) => {
        const r = renderer(), observations: Observation[] = [];
        const before = element("input", [], {properties: {type: "range", max: "100"}, control: textBinding("180", observations)});
        const stale = element("input", [], {properties: {type: staleType, max: "50"}, control: textBinding(target)});
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, "100", "The browser clamps the model");
        input.dispatchEvent(new Event("blur"));
        equal(observations[0].serial, 1n, "Blur advances the serial");
        renderUpdate(r, sparse, before, stale);
        equal(input.type, staleType, "The stale render applies the type");
        equal(input.value, staleType === "range" ? "50" : "100", "The stale render keeps the live value within bounds");
        const binding = {...stale.control, serial: observations[0].serial};
        if (sparse && type === staleType) {
          r.commit(r.prepare({kind: "patch", patch: {kind: "control", binding, patch: {kind: "keep"}}}));
        } else renderUpdate(r, sparse, stale, element("input", [], {properties: {type, max: "50"}, control: binding}));
        equal(input.type, type, "The input is retained");
        equal(input.value, target, "The input accepts the acknowledged model");
        equal(r.inspectDrafts().inputs[0].value, target, "The draft follows the model");
      });
    }

    await test(`a ${path} blur acknowledgement preserves the live value after a stale switch to range`, (host, renderer) => {
      const r = renderer(), observations: Observation[] = [];
      const control = textBinding("200", observations);
      const before = element("input", [], {properties: {type: "text"}, control});
      const stale = element("input", [], {properties: {type: "range", max: "50"}, control});
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      input.dispatchEvent(new Event("blur"));
      renderUpdate(r, sparse, before, stale);
      equal(input.value, "50", "The stale switch clamps the model");
      const acknowledged = {...stale, control: {...control, serial: observations[0].serial}};
      renderUpdate(r, sparse, stale, acknowledged);
      equal(input.value, "50", "The range still clamps the model");
      renderUpdate(r, sparse, acknowledged, {...before, control: acknowledged.control});
      equal(input.value, "50", "The unchanged model keeps the live value on return to text");
    });

    await test(`a ${path} stale clamp preserves an edit back to the range maximum`, (host, renderer) => {
      const r = renderer(), edits: Observation[] = [];
      const control = textBinding("200", edits);
      const before = element("input", [], {properties: {type: "range", max: "100"}, control});
      const stale = element("input", [], {properties: {type: "range", max: "50"}, control});
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      for (const value of ["40", "100"]) {
        input.value = value;
        input.dispatchEvent(new Event("input"));
      }
      renderUpdate(r, sparse, before, stale);
      equal(input.value, "50", "The new maximum clamps the edit");
      const acknowledged = {...control, serial: edits[1].serial};
      renderUpdate(r, sparse, stale, element("input", [], {properties: {type: "text"}, control: acknowledged}));
      equal(input.type, "text", "The input switches to text");
      equal(input.value, "50", "Returning to the original maximum still counts as an edit");
    });

    await test(`a ${path} password reveal preserves autofill after blur and a stale render`, (host, renderer) => {
      const r = renderer(), observations: Observation[] = [];
      const control = textBinding("", observations);
      const before = element("input", [], {properties: {type: "password"}, control});
      const stale = {...before, properties: {type: "password", title: "updated"}};
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      input.value = "autofilled";
      input.dispatchEvent(new Event("blur"));
      renderUpdate(r, sparse, before, stale);
      const acknowledged = {...control, serial: observations[0].serial};
      renderUpdate(r, sparse, stale, element("input", [], {properties: {type: "text"}, control: acknowledged}));
      equal(input.type, "text", "The password is revealed");
      equal(input.value, "autofilled", "The reveal keeps the autofilled value");
    });

    await test(`a ${path} switch to text preserves an unobserved range edit`, (host, renderer) => {
      const r = renderer(), control = textBinding("200");
      const before = element("input", [], {properties: {type: "range"}, control});
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      equal(input.value, "100", "The browser clamps the model");
      input.value = "40";
      renderUpdate(r, sparse, before, element("input", [], {properties: {type: "text"}, control}));
      equal(input.value, "40", "The edit supersedes the clamped value");
    });

    await test(`a stale ${sparse ? "sparse" : "full"} text to hidden change submits the edit`, (host, renderer) => {
      const r = renderer(), edits: Observation[] = [];
      const binding: ElementView["control"] = {
        identity: "field", serial: 0n, revision: 0n, handler: value => { edits.push(value); },
        snapshot: {kind: "text", value: "old", checked: false, selectedValues: [], selection: null, capabilities: null, composition: "inactive"},
      };
      const view = (type: string) => element("form", [element("input", [], {control: binding, attributes: [
        {name: "type", value: type}, {name: "name", value: "field"}, {name: "value", value: "old"},
      ]})]);
      const before = view("text"), after = view("hidden");
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      input.value = "new";
      input.dispatchEvent(new Event("input", {bubbles: true}));
      equal(edits[0].snapshot.value, "new", "The renderer observed the edit");
      renderUpdate(r, sparse, before, after);
      equal(input.type, "hidden", "The retained input becomes hidden");
      equal(new FormData(input.form!).get("field"), "new", "The hidden input submits the edit");
      equal(r.inspectDrafts().inputs[0].value, "new", "The draft keeps the edit");
    });
  }

  for (const [path, source] of [
    ["mount", "attribute"], ["mount", "managed default"], ["mount", "managed snapshot"], ["full", "attribute"],
  ]) {
    await test(`${path} hidden inputs submit the ${source}`, (host, renderer) => {
      const r = renderer();
      const binding: ElementView["control"] = {
        identity: "n", serial: 0n, revision: 0n, handler: () => null,
        snapshot: {kind: "text", value: "200", checked: false, selectedValues: [], selection: null, capabilities: null, composition: "inactive"},
      };
      const properties = source === "managed default" ? {defaultValue: "200"} : undefined;
      const view = (type: string) => element("form", [element("input", [], {
        attributes: [{name: "type", value: type}, {name: "name", value: "n"},
          ...(source === "attribute" ? [{name: "value", value: "200"}] : [])],
        properties, control: source === "attribute" ? undefined : binding,
      })]);
      const before = view("range"), after = view("hidden");
      if (path !== "mount") r.commit(r.prepare(before));
      const range = host.querySelector("input");
      if (range) equal(range.value, "100", "The browser clamps the range");
      r.commit(r.prepare(after));
      const input = host.querySelector("input")!;
      if (range) equal(input, range, "The input is retained");
      equal(input.getAttribute("value"), "200", "The hidden value reflects the declaration");
      equal(new FormData(input.form!).get("n"), "200", "The hidden input submits the declared value");
      equal(r.inspectDrafts().inputs[0].value, "200", "The draft follows the hidden value");
    });
  }

  for (const [path, type] of [["mount", "hidden"], ["mount", "text"], ["full", "hidden"]]) {
    await test(`${path} ${type} inputs submit their declared values`, (host, renderer) => {
      const r = renderer();
      const fields: ElementView["properties"][] = [undefined, {defaultValue: "200"}, {value: "150", defaultValue: "200"}];
      const view = (type: string) => element("form", fields.map(properties => element("input", [], {properties,
        attributes: [{name: "name", value: "n"}, {name: "type", value: type},
          ...(properties ? [] : [{name: "value", value: "200"}])]})));
      const before = view("range"), after = view(type);
      if (path !== "mount") {
        r.commit(r.prepare(before));
        equal(host.querySelector("input")!.value, "100", "The range clamps the live value");
      }
      r.commit(r.prepare(after));
      equal(new FormData(host.querySelector("form")!).getAll("n").join(), "200,200,150", "The explicit value takes precedence over the default");
    });
  }

  for (const [type, source] of [["hidden", "attribute"], ["text", "defaultValue"]]) {
    await test(`a full switch to ${type} submits the ${source} after a range edit and reset`, (host, renderer) => {
      const r = renderer();
      const properties = source === "defaultValue" ? {defaultValue: "200"} : undefined;
      const view = (type: string) => element("form", [element("input", [], {properties, attributes: [
        {name: "type", value: type}, {name: "name", value: "n"}, ...(properties ? [] : [{name: "value", value: "200"}]),
      ]})]);
      const before = view("range");
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      equal(input.value, "100", "The browser clamps the range");
      input.value = "40";
      input.dispatchEvent(new Event("input"));
      equal(r.inspectDrafts().inputs[0].value, "40", "The draft follows the edit");
      input.form!.reset();
      r.flushPendingResets();
      equal(input.value, "100", "Reset restores the clamped value");
      r.commit(r.prepare(view(type)));
      equal(input.type, type, "The retained input changes type");
      equal(new FormData(input.form!).get("n"), "200", "The input submits the declared value");
    });
  }

  for (const sparse of [false, true]) {
    const path = sparse ? "sparse" : "full";
    for (const [name, value, edited] of [["value", "80", false], ["value", "80", true], ["valueAsNumber", 80, true]] as const) {
      await test(`a ${path} range update removes ${name}${edited ? " after an edit" : ""}`, (host, renderer) => {
        const r = renderer();
        const after = element("input", [], {attributes: [
          {name: "type", value: "range"}, {name: "max", value: "30"}, {name: "value", value: "80"},
        ]});
        const before = {...after, properties: {[name]: value}};
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        if (edited) {
          input.value = "20";
          input.dispatchEvent(new Event("input"));
          equal(r.inspectDrafts().inputs[0].value, "20", "The draft follows the edit");
        }
        renderUpdate(r, sparse, before, after);
        equal(host.firstElementChild, input, "The range is retained");
        equal(input.defaultValue, "80", "The attribute retains the declaration");
        equal(input.value, "30", "The maximum clamps the restored default");
        equal(r.inspectDrafts().inputs[0].value, "30", "The draft follows the range");
      });
    }

    for (const source of ["attribute", "defaultValue"]) {
      await test(`a ${path} update preserves a silent edit back to the range maximum (${source})`, (host, renderer) => {
        const r = renderer();
        const properties = source === "defaultValue" ? {defaultValue: "80"} : undefined;
        const field = (max: string) => element("input", [], {properties, attributes: [
          {name: "type", value: "range"}, {name: "max", value: max}, ...(properties ? [] : [{name: "value", value: "80"}]),
        ]});
        const before = field("30");
        r.commit(r.prepare(before));
        const input = host.querySelector("input")!;
        equal(input.value, "30", "The maximum clamps the default");
        input.value = "20";
        input.value = "30";
        renderUpdate(r, sparse, before, field("100"));
        equal(host.firstElementChild, input, "The range is retained");
        equal(input.defaultValue, "80", "The declared default is retained");
        equal(input.value, "30", "The silent edit survives the relaxed maximum");
        equal(r.inspectDrafts().inputs[0].value, "30", "The draft keeps the edit");
      });
    }

    for (const type of ["checkbox", "radio"]) {
      await test(`a ${sparse ? "sparse" : "full"} update changes a focused hydrated ${type} submission`, (host, renderer) => {
        const r = renderer();
        const view = (value: string) => element("form", [element("input", [], {properties: {value},
          attributes: [{name: "type", value: type}, {name: "name", value: "choice"}, {name: "checked", value: ""}]})]);
        host.innerHTML = `<form><input type="${type}" name="choice" checked value="a"></form>`;
        const input = host.querySelector("input")!;
        input.focus();
        equal(document.activeElement, input, "The input has focus");
        const before = view("a"), after = view("b");
        r.commitHydration(r.prepareHydration(r.preflightHydration(before), before));
        renderUpdate(r, sparse, before, after);
        equal(new FormData(input.form!).get("choice"), "b", "Submission follows the updated property");
        equal(r.inspectDrafts().inputs[0].composing, false, "Checked inputs cannot compose text");
        input.form!.reset();
        r.flushPendingResets();
        equal(input.value, "b", "Reset retains the reflected value");
      });
    }

    await test(`a ${sparse ? "sparse" : "full"} type change reapplies a retained empty value`, (host, renderer) => {
      const r = renderer();
      const properties = {value: ""};
      const view = (type: string) => element("form", [element("input", [], {properties, attributes: [
        {name: "type", value: type}, {name: "name", value: "field"}, {name: "value", value: "a"}, {name: "checked", value: ""},
      ]})]);
      let before = view("text");
      r.commit(r.prepare(before));
      for (const type of ["hidden", "text", "checkbox", "text", "radio", "text"]) {
        const after = view(type);
        renderUpdate(r, sparse, before, after);
        const input = host.querySelector("input")!;
        equal(input.value, "", `${type} live value`);
        equal(input.defaultValue, type === "text" ? "a" : "", `${type} reset value`);
        equal(new FormData(input.form!).get("field"), "", `${type} submission`);
        before = after;
      }
    });

    await test(`${sparse ? "sparse" : "full"} reflected input values update submission and removal`, (host, renderer) => {
      const r = renderer();
      const types = ["checkbox", "radio", "hidden", "submit", "image", "reset", "button"];
      const view = (properties: ElementView["properties"]) => element("form", types.map(type => element("input", [], {
        attributes: [{name: "type", value: type}, {name: "name", value: type}], properties: {checked: true, ...properties},
      })));
      let before = view({value: "a"});
      r.commit(r.prepare(before));
      const inputs = host.querySelectorAll("input");
      const update = (properties: ElementView["properties"], expected: string | null) => {
        const after = view(properties);
        renderUpdate(r, sparse, before, after);
        before = after;
        const data = new FormData(inputs[0].form!);
        for (const input of inputs) {
          equal(input.getAttribute("value"), expected, `${input.type} reflects the declared value`);
          if (["checkbox", "radio", "hidden"].includes(input.type)) {
            equal(data.get(input.type), expected ?? (input.type === "hidden" ? "" : "on"), `${input.type} submission`);
          }
        }
      };
      update({value: "b"}, "b");
      update({value: "c", defaultValue: "d"}, "c");
      update({defaultValue: ""}, "");
      update({defaultValue: "d"}, "d");
      update({defaultValue: "d", value: ""}, "");
      update({}, null);
    });
  }

  await test("the input type determines how an empty value interacts with its default", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(element("form", ["checkbox", "file"].map(type => element("input", [], {
      properties: {value: "", defaultValue: "d", type},
    })))));
    const [check, file] = host.querySelectorAll("input");
    equal(check.value, "", "The empty checkbox value overrides the default");
    equal(file.value, "", "No filename is assigned");
    equal(file.defaultValue, "d", "The file value does not replace its attribute");
  });

  for (const value of ["b", ""]) for (const sparse of [true, false]) {
    await test(`a ${sparse ? "sparse" : "full"} value attribute ${value ? "change" : "removal"} preserves a pristine managed input`, (host, renderer) => {
      const r = renderer();
      const binding: ElementView["control"] = {
        identity: "field", serial: 0n, revision: 0n, handler: () => null,
        snapshot: {kind: "text", value: "a", checked: false, selectedValues: [], selection: null, capabilities: null, composition: "inactive"},
      };
      const view = (value: string) => element("form", [element("input", [], {
        attributes: value ? [{name: "value", value}] : [], control: binding,
      })]);
      const before = view("a"), after = view(value);
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      renderUpdate(r, sparse, before, after);
      equal(host.querySelector("input"), input, "The input is retained");
      equal(input.value, "a", "The live value follows the unchanged snapshot");
      equal(r.inspectDrafts().inputs[0].value, "a", "The draft keeps the managed value");
      equal(input.defaultValue, value, "The attribute supplies the reset default");
      input.form!.reset();
      equal(input.value, value, "Reset applies the new default");
    });
  }

  const checkedBinding: ElementView["control"] = {
    identity: "choice", serial: 0n, revision: 0n, handler: () => null,
    snapshot: {kind: "checked", value: "on", checked: true, selectedValues: [], selection: null, capabilities: null, composition: "inactive"},
  };
  for (const path of ["full", "sparse", "binding-only sparse"]) {
    const sparse = path !== "full", bindingOnly = path === "binding-only sparse";
    const form = (field: ElementView) => element("form", [field]);
    const acknowledge = (r: Renderer, before: ElementView, after: ElementView) => {
      if (bindingOnly) r.commit(r.prepare({kind: "patch", patch: {kind: "element", children: [
        {kind: "control", binding: after.control!, patch: {kind: "keep"}},
      ]}}));
      else renderUpdate(r, sparse, form(before), form(after));
    };

    await test(`a ${path} acknowledgement applies a skipped select replacement`, (host, renderer) => {
      const r = renderer(), observations: Observation[] = [];
      const options = ["a", "b", "b"].map(value => element("option", [text(value)]));
      const view = (multiple: boolean, control: NonNullable<ElementView["control"]>) =>
        element("select", options, {properties: {name: "choice", multiple}, control});
      const before = view(false, selectBinding("choice", "a", observations));
      const replacement = {...selectBinding("choice", "b"), externalRevision: 1n};
      const stale = view(bindingOnly, replacement);
      r.commit(r.prepare(form(before)));
      const select = host.querySelector("select")!;
      select.dispatchEvent(new Event("blur"));
      equal(observations[0].serial, 1n, "Blur advances the serial");
      renderUpdate(r, sparse, form(before), form(stale));
      equal(select.value, "a", "The stale replacement leaves the selection alone");
      acknowledge(r, stale, view(true, {...replacement, serial: observations[0].serial}));
      equal(select.multiple, true, "Multiple selection is enabled");
      equal(select.selectedOptions.length, 2, "Both matching options are selected");
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["b","b"]', "Both matches submit");
    });

    for (const [type, field, initial, updated] of [
      ["text", "value", textBinding("initial"), "updated"], ["checkbox", "checked", checkedBinding, false],
    ] as const) {
      await test(`a ${path} acknowledgement applies a skipped ${type} update`, (host, renderer) => {
        const r = renderer(), observations: Observation[] = [];
        const before = element("input", [], {properties: {type}, control: {...initial,
          handler: (input: Observation) => { observations.push(input); }}});
        const stale = {...before, control: {...initial, snapshot: {...initial.snapshot, [field]: updated}}};
        r.commit(r.prepare(form(before)));
        const input = host.querySelector("input")!;
        input.dispatchEvent(new Event("blur"));
        renderUpdate(r, sparse, form(before), form(stale));
        equal(input[field], initial.snapshot[field], "The stale update is skipped");
        acknowledge(r, stale, {...stale, control: {...stale.control, serial: observations[0].serial}});
        equal(input[field], updated, "The acknowledged update applies");
      });
    }

    await test(`a ${path} acknowledgement applies a skipped rich text revision`, (host, renderer) => {
      const r = renderer(), observations: Observation[] = [];
      const binding = textBinding("<b>model</b>", observations);
      const control: ElementView["control"] = {...binding, surface: {kind: "rich", policy: {mode: "trusted"}},
        snapshot: {...binding.snapshot, kind: "markup"}};
      const before = element("div", [], {control}), stale = {...before, control: {...control, externalRevision: 1n}};
      r.commit(r.prepare(form(before)));
      const editor = host.querySelector("form div")!;
      editor.textContent = "edit";
      editor.dispatchEvent(new Event("blur"));
      renderUpdate(r, sparse, form(before), form(stale));
      equal(editor.textContent, "edit", "The stale revision preserves the edit");
      acknowledge(r, stale, {...stale, control: {...stale.control, serial: observations[0].serial}});
      equal(editor.innerHTML, binding.snapshot.value, "The new revision reapplies the same markup");
    });

    await test(`a ${path} acknowledgement applies a skipped range revision`, (host, renderer) => {
      const r = renderer(), observations: Observation[] = [];
      const control = textBinding("200", observations);
      const view = (max: string, externalRevision: bigint) => element("input", [], {properties: {type: "range", max},
        control: {...control, externalRevision}});
      const before = view("100", 0n), tight = view("50", 1n), relaxed = view("300", 1n);
      r.commit(r.prepare(form(before)));
      const input = host.querySelector("input")!;
      equal(input.value, "100", "The browser clamps the model");
      input.dispatchEvent(new Event("blur"));
      equal(observations[0].serial, 1n, "Blur advances the serial");
      renderUpdate(r, sparse, form(before), form(tight));
      equal(input.value, "50", "The stale maximum tightens the clamp");
      if (bindingOnly) {
        renderUpdate(r, sparse, form(tight), form(relaxed));
        equal(input.value, "50", "A stale relaxation waits for acknowledgement");
      }
      acknowledge(r, bindingOnly ? relaxed : tight, {...relaxed, control: {...relaxed.control, serial: observations[0].serial}});
      equal(input.value, "200", "The relaxed range accepts the model");
      equal(r.inspectDrafts().inputs[0].value, "200", "The draft follows the value");
    });

    for (const edited of [false, true]) {
      await test(`a ${path} acknowledgement preserves ${edited ? "a silent edit" : "the live value"} after two stale range updates`, (host, renderer) => {
        const r = renderer(), observations: Observation[] = [];
        const control = textBinding("80", observations);
        const field = (properties: ElementView["properties"]) => ({...range(properties), control});
        const min = edited ? "30" : "40";
        const before = field({max: "30"}), relaxed = field({max: "100"}), limited = field({max: "100", min});
        r.commit(r.prepare(form(before)));
        const input = host.querySelector("input")!;
        equal(input.value, "30", "The maximum clamps the model");
        input.dispatchEvent(new Event("blur"));
        equal(observations[0].serial, 1n, "Blur advances the serial");
        renderUpdate(r, sparse, form(before), form(relaxed));
        equal(input.value, "30", "The stale relaxation keeps the live value");
        if (edited) input.value = "20";
        renderUpdate(r, sparse, form(relaxed), form(limited));
        equal(input.value, min, "The stale minimum clamps the live value");
        acknowledge(r, limited, {...limited, control: {...control, serial: observations[0].serial}});
        equal(input.value, min, "Acknowledging the unchanged model preserves the live value");
        equal(r.inspectDrafts().inputs[0].value, input.value, "The draft follows the range");
      });
    }

    for (const event of ["change", "blur"]) {
      await test(`a ${path} acknowledgement keeps the duplicate chosen before ${event}`, (host, renderer) => {
        const r = renderer(), observations: Observation[] = [];
        const before = element("select", ["a", "b", "b"].map(value => element("option", [text(value)])),
          {properties: {multiple: true, name: "choice"}, control: selectBinding("choice", "a", observations)});
        r.commit(r.prepare(form(before)));
        const select = host.querySelector("select")!, chosen = select.options[1];
        select.selectedIndex = 1;
        select.dispatchEvent(new Event(event));
        const {serial, snapshot} = observations[0];
        equal(snapshot.selectedValues.join(), "b", "The observation includes only the chosen duplicate");
        acknowledge(r, before, {...before, control: {...before.control, serial, snapshot}});
        equal(select.selectedOptions[0], chosen, "The chosen option stays selected");
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["b"]', "Only the chosen option submits");
      });
    }
  }

  for (const sparse of [false, true]) {
    await test(`a ${sparse ? "sparse" : "full"} render removes managed defaults after replacing attributes with properties`, (host, renderer) => {
      const r = renderer();
      const checkbox = {...checkedBinding, snapshot: {...checkedBinding.snapshot, checked: false}};
      const field: ElementView["control"] = {...checkbox, identity: "field",
        snapshot: {...checkbox.snapshot, kind: "text", value: "live"}};
      const empty: ElementView["properties"] = {};
      const view = (source: string) => element("form", [
        element("input", [], {control: checkbox, attributes: [{name: "type", value: "checkbox"},
          ...(source === "attribute" ? [{name: "checked", value: ""}] : [])],
          properties: source === "property" ? {defaultChecked: true} : empty}),
        element("input", [], {control: field, attributes: source === "attribute" ? [{name: "value", value: "initial"}] : [],
          properties: source === "property" ? {defaultValue: "x"} : empty}),
      ]);
      const before = view("attribute"), middle = view("property"), after = view("none");
      r.commit(r.prepare(before));
      const [box, input] = host.querySelectorAll("input");
      assert(!box.checked && box.defaultChecked && input.defaultValue === "initial", "Attributes supply the initial defaults");
      renderUpdate(r, sparse, before, middle);
      assert(!box.checked && box.defaultChecked && input.defaultValue === "x", "Properties supply the replacement defaults");
      renderUpdate(r, sparse, middle, after);
      assert(!box.checked && input.value === "live", "Removing defaults preserves the live values");
      equal(input.defaultValue, "", "The text default is cleared");
      equal(box.defaultChecked, false, "The checkbox default is cleared");
      box.form!.reset();
      assert(!box.checked && input.value === "", "Reset leaves both inputs empty");
    });
  }

  for (const sparse of [false, true]) for (const type of ["checkbox", "radio"]) {
    await test(`a stale ${sparse ? "sparse" : "full"} rename preserves a managed ${type} click`, (host, renderer) => {
      const r = renderer();
      const binding = {...checkedBinding, snapshot: {...checkedBinding.snapshot, checked: false}};
      const view = (name: string) => element("form", [element("input", [], {control: binding,
        attributes: [{name: "type", value: type}, {name: "name", value: name}]})]);
      const before = view("a"), after = view("b");
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      input.click();
      equal(input.checked, true, "The click checks the input");
      renderUpdate(r, sparse, before, after);
      assert(input.checked && r.inspectDrafts().inputs[0].checked, "The input and draft keep the click");
      equal(new FormData(input.form!).get("b"), "on", "The renamed input submits");
    });
  }

  for (const value of ["a", null]) {
    await test(`a managed checkbox submits ${value ?? "on"} before and after hydration and on mount`, (host, renderer) => {
      const r = renderer();
      const view = element("form", [element("input", [], {control: checkedBinding, properties: {value: "b"},
        attributes: [{name: "type", value: "checkbox"}, {name: "name", value: "choice"}, {name: "value", value}]})]);
      host.innerHTML = `<form><!--${hydrationMarker("control", ["choice"])}--><input type="checkbox" name="choice"${value ? ' value="a"' : ""} checked=""></form>`;
      const check = (stage: string) => {
        const input = host.querySelector("input")!;
        equal(input.getAttribute("value"), value, `${stage} value attribute`);
        equal(new FormData(input.form!).get("choice"), value ?? "on", `${stage} submission`);
      };
      check("Server");
      r.commitHydration(r.prepareHydration(r.preflightHydration(view), view));
      check("Hydration");
      r.dispose();
      const fresh = renderer();
      fresh.commit(fresh.prepare(view));
      check("Mount");
    });
  }

  await test("a sparse checked attribute removal preserves the managed checkbox until reset", (host, renderer) => {
    const r = renderer();
    const view = (checked: boolean) => element("form", [element("input", [], {
      attributes: [{name: "type", value: "checkbox"}, ...(checked ? [{name: "checked", value: ""}] : [])], control: checkedBinding,
    })]);
    const before = view(true);
    r.commit(r.prepare(before));
    const input = host.querySelector("input")!;
    r.commit(r.prepare({kind: "patch", patch: diffWasmView(before, view(false))}));
    equal(input.checked, true, "The managed checkbox remains checked");
    equal(r.inspectDrafts().inputs[0].checked, true, "The draft remains checked");
    equal(input.defaultChecked, false, "The checked default is removed");
    input.form!.reset();
    equal(input.checked, false, "Reset clears the checkbox");
  });

  await test("matching type attribute and property preserve the explicit text selector", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(element("input", [], {attributes: [{name: "type", value: "text"}], properties: {type: "text"}})));
    const input = host.querySelector("input")!;
    equal(input.getAttribute("type"), "text", "The default input mode still has an explicit attribute");
    equal(host.querySelector('input[type="text"]'), input, "The attribute selector matches");
  });

  for (const sparse of [true, false]) {
    await test(`a ${sparse ? "sparse" : "full"} textarea value removal restores its child text`, (host, renderer) => {
      const r = renderer();
      const children = [text("initial")];
      const before = element("textarea", children, {properties: {value: "edited"}});
      const after = element("textarea", children, {attributes: [{name: "value", value: "attribute"}]});
      r.commit(r.prepare(before));
      const textarea = host.querySelector("textarea")!;
      equal(textarea.value, "edited", "The property supplies the live value");
      renderUpdate(r, sparse, before, after);
      equal(host.querySelector("textarea"), textarea, "The textarea is retained");
      equal(textarea.getAttribute("value"), "attribute", "The attribute remains available");
      equal(textarea.defaultValue, "initial", "Child text supplies the default");
      equal(textarea.value, "initial", "The live value follows the default");
      equal(r.inspectDrafts().inputs[0].value, "initial", "The draft follows the live value");
      const changed = element("textarea", [text("updated")], {attributes: after.attributes});
      r.commit(r.prepare(before));
      renderUpdate(r, sparse, before, changed);
      equal(textarea.value, "updated", "Removal reads the updated child text");
      const empty = element("textarea", [], {attributes: after.attributes});
      r.commit(r.prepare(before));
      renderUpdate(r, sparse, before, empty);
      equal(textarea.value, "", "Empty children do not inherit the removed value");
    });

    await test(`a ${sparse ? "sparse" : "full"} property removal distinguishes live and reflected input fields`, (host, renderer) => {
      const r = renderer();
      const before = element("input", [], {properties: {indeterminate: true, maxLength: 2}});
      const after = element("input", [], {attributes: [{name: "indeterminate", value: ""}, {name: "maxlength", value: "4"}]});
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      renderUpdate(r, sparse, before, after);
      equal(input.indeterminate, false, "An unrelated attribute cannot retain the live flag");
      equal(input.maxLength, 4, "The reflected limit comes from its attribute");
    });

    await test(`a ${sparse ? "sparse" : "full"} property removal exposes retained input attributes`, (host, renderer) => {
      const r = renderer();
      const attributes = [{name: "type", value: "checkbox"}, {name: "checked", value: ""},
        {name: "readonly", value: ""}, {name: "disabled", value: ""}, {name: "required", value: ""},
        {name: "class", value: "attribute"}];
      const before = element("input", [], {attributes,
        properties: {checked: false, readOnly: false, disabled: false, required: false, className: "property"}});
      const after = element("input", [], {attributes});
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      equal(input.checked, false, "The property controls the live checkbox");
      renderUpdate(r, sparse, before, after);
      equal(input.checked, true, "The checked attribute restores the live checkbox");
      equal(r.inspectDrafts().inputs[0].checked, true, "The draft follows the replacement attribute");
      assert(input.readOnly && input.disabled && input.required, "The boolean attributes take effect");
      equal(input.className, "attribute", "The class attribute takes over from className");
    });

    await test(`a ${sparse ? "sparse" : "full"} render drops reflected input flags with their attributes`, (host, renderer) => {
      const r = renderer();
      const properties = {disabled: false, readOnly: false, required: false, multiple: false};
      const attributes = Object.keys(properties).map(name => ({name: name.toLowerCase(), value: ""}));
      const before = element("input", [], {attributes, properties});
      const after = element("input");
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      renderUpdate(r, sparse, before, after);
      for (const {name} of attributes) equal(input.hasAttribute(name), false, `The ${name} attribute stays absent`);
    });

    await test(`a ${sparse ? "sparse" : "full"} input property removal uses the resulting defaults`, (host, renderer) => {
      const r = renderer();
      const checkbox = [{name: "type", value: "checkbox"}];
      const before = element("form", [
        element("input", [], {attributes: [...checkbox, {name: "checked", value: ""}], properties: {checked: false}}),
        element("input", [], {attributes: [{name: "value", value: "old"}], properties: {value: "live"}}),
        element("input", [], {attributes: checkbox, properties: {checked: false, value: "old"}}),
        element("input", [], {properties: {value: "initial"}}),
        element("input", [], {attributes: checkbox, properties: {checked: true, defaultChecked: true}}),
        element("input", [], {properties: {value: "live", defaultValue: "old"}}),
      ]);
      const after = element("form", [
        element("input", [], {attributes: checkbox}), element("input"),
        element("input", [], {attributes: checkbox, properties: {defaultChecked: true}}),
        element("input", [], {properties: {defaultValue: "new"}}),
        element("input", [], {attributes: checkbox, properties: {defaultChecked: false}}),
        element("input", [], {properties: {defaultValue: "updated"}}),
      ]);
      r.commit(r.prepare(before));
      const [check, field, other, text, box, input] = host.querySelectorAll("input");
      renderUpdate(r, sparse, before, after);
      const verify = () => {
        equal(check.checked, false, "The removed checked attribute stays absent");
        equal(field.value, "", "The removed value attribute stays absent");
        equal(other.checked, true, "The new checked default applies");
        equal(other.value, "on", "A checkbox without a value uses its native fallback");
        equal(text.value, "new", "The new value default applies");
        assert(!box.checked && !box.defaultChecked, "The changed checked default applies");
        equal(input.value, "updated", "The changed value default applies");
        equal(input.defaultValue, "updated", "The changed value is the reset value");
      };
      verify();
      equal(r.inspectDrafts().inputs[1].value, "", "The draft drops the removed value");
      check.form!.reset();
      verify();
    });

    await test(`${sparse ? "sparse" : "full"} input attributes cannot override the type property`, (host, renderer) => {
      const r = renderer();
      const properties = {type: "text"};
      const before = element("input", [], {properties});
      const after = element("input", [], {properties, attributes: [{name: "type", value: "file"}]});
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      input.value = "my draft";
      input.dispatchEvent(new Event("input", {bubbles: true}));
      renderUpdate(r, sparse, before, after);
      equal(host.firstElementChild, input, "The input is retained");
      equal(input.type, "text", "The type property remains authoritative");
      equal(input.getAttribute("type"), "text", "The attribute reflects the effective type");
      equal(input.value, "my draft", "The draft survives the attribute change");
      const attributes = [{name: "type", value: "password"}];
      const masked = element("input", [], {properties, attributes});
      const released = element("input", [], {attributes});
      renderUpdate(r, sparse, after, masked);
      renderUpdate(r, sparse, masked, released);
      equal(input.type, "password", "Removing the property exposes the retained attribute");
      equal(input.value, "my draft", "The draft survives the compatible type change");
    });
  }

  for (const path of ["Wasm", "sparse attributes", "sparse properties"]) {
    await test(`${path} input type changes replace a stable control with its new snapshot`, (host, renderer) => {
      const r = renderer();
      const input = (type: "text" | "file" | "checkbox"): ElementView => element("input", [], {
        ...(path === "sparse properties" ? {properties: {type}} : {attributes: [{name: "type", value: type}]}),
        control: {
          identity: "field", handler: () => null, serial: 0n, revision: 0n,
          snapshot: {kind: type === "file" ? "files" : type === "checkbox" ? "checked" : "text",
            value: type === "text" ? "draft" : "", files: [], checked: type === "checkbox",
            selectedValues: [], selection: null, capabilities: null, composition: "inactive" as const},
        },
      });
      let previous = input("text");
      r.commit(r.prepare(previous));
      for (const type of ["file", "text", "checkbox", "file", "text"] as const) {
        const next = input(type);
        const old = host.firstElementChild;
        const fields = next.properties ? {properties: next.properties} : {attributes: next.attributes};
        const patch = path === "Wasm" ? diffWasmView(previous, next) : {kind: "control", binding: next.control,
          patch: {kind: "element", ...fields, children: []}};
        if (path !== "Wasm" && type === "file") {
          let error: unknown;
          try { r.prepare({kind: "patch", patch: {...patch, binding: previous.control}}); }
          catch (caught) { error = caught; }
          assert(error instanceof DomError && error.code === "invalid-control", "An incompatible snapshot is rejected");
          equal(host.firstElementChild, old, "Failed validation leaves the input intact");
        }
        r.commit(r.prepare({kind: "patch", patch}));
        const current = host.firstElementChild as HTMLInputElement;
        assert(current !== old, "Incompatible input types must not share live state");
        equal(current.type, type, "New input type");
        if (type === "checkbox") equal(current.checked, true, "New checked state");
        else equal(current.value, type === "text" ? "draft" : "", "New input value");
        previous = next;
      }
    });
  }

  await test("select values survive option mounting and submission", (host, renderer) => {
    const r = renderer();
    const option = (value: string, selected = false) => element("option", [text(value)], {
      attributes: [{name: "value", value}, ...(selected ? [{name: "selected", value: ""}] : [])],
    });
    const options = [option("a"), option("b")];
    const group = [element("optgroup", options)];
    const both = [option("a", true), option("b", true)];
    const duplicates = [option("a", true), option("a", true)];
    const select = (name: string, children: ElementView[], properties: ElementView["properties"],
      expected: string[], attributes: ElementView["attributes"] = []) => ({
      name, expected, view: element("select", children, {attributes: [{name: "name", value: name}, ...attributes], properties}),
    });
    const cases = [
      select("single", options, {value: "b"}, ["b"]),
      select("group", group, {value: "b"}, ["b"]),
      select("multiple", group, {multiple: true, value: "b"}, ["b"]),
      select("attribute", group, {}, ["b"], [{name: "value", value: "b"}]),
      select("both", both, {multiple: true}, ["a", "b"]),
      select("firstValue", both, {multiple: true, value: "a"}, ["a"]),
      select("firstIndex", both, {multiple: true, selectedIndex: 0}, ["a"]),
      select("duplicateValue", duplicates, {multiple: true, value: "a"}, ["a"]),
      select("duplicateIndex", duplicates, {multiple: true, selectedIndex: 0}, ["a"]),
      select("none", options, {multiple: true}, []),
      select("list", options, {size: 2}, []),
      select("index", group, {selectedIndex: 1}, ["b"], [{name: "value", value: "a"}]),
      select("override", [option("a", true), option("b")], {value: "b"}, ["b"]),
      select("empty", [option("a"), option("")], {value: ""}, [""], [{name: "multiple", value: ""}]),
      select("duplicate", [option(""), option("")], {multiple: true, value: ""}, [""]),
    ];
    r.commit(r.prepare(element("form", cases.map(item => item.view))));
    const form = host.querySelector("form")!;
    equal(form.elements.length, cases.length, "All selects are part of the form");
    for (const {name, expected} of cases) {
      const field = form.elements.namedItem(name) as HTMLSelectElement;
      equal(field.value, expected[0] ?? "", `${name} live value`);
      equal(JSON.stringify([...field.selectedOptions].map(option => option.value)), JSON.stringify(expected), `${name} selection`);
      if (name === "duplicateValue" || name === "duplicateIndex") {
        equal(field.selectedOptions[0], field.options[0], `${name} selects the first matching option`);
      }
    }
    const submissions: FormData[] = [];
    form.addEventListener("submit", event => {
      event.preventDefault();
      submissions.push(new FormData(form));
    });
    form.requestSubmit();
    equal(submissions.length, 1, "Form submitted once");
    for (const {name, expected} of cases) {
      equal(JSON.stringify(submissions[0].getAll(name)), JSON.stringify(expected), `${name} submission`);
    }
  });

  await test("an explicit empty option value overrides its label on the server, hydration and mount", (host, renderer) => {
    const choice = (value: string, properties?: ElementView["properties"], attributes?: ElementView["attributes"]) =>
      element("form", [element("select", [
        element("option", [text("Label")], {properties, attributes}),
      ], {attributes: [{name: "name", value: "choice"}, {name: "multiple", value: ""}], properties: {value}})]);
    const view = choice("", {value: ""});
    const check = (stage: string, attribute: string | null = "") => {
      const option = host.querySelector("option")!;
      const value = attribute ?? "Label";
      equal(option.getAttribute("value"), attribute, `${stage} explicit value`);
      equal(option.value, value, `${stage} live value`);
      equal(option.label, "Label", `${stage} label`);
      equal(host.querySelector("select")!.value, value, `${stage} selection`);
      equal(JSON.stringify(new FormData(option.form!).getAll("choice")), JSON.stringify([value]), `${stage} submission`);
    };
    host.innerHTML = '<form><select name="choice" multiple=""><option selected="" value=""><!--web:text-->Label</option></select></form>';
    const option = host.querySelector("option")!;
    check("Server HTML");
    const r = renderer();
    r.commitHydration(r.prepareHydration(r.preflightHydration(view), view));
    equal(host.querySelector("option"), option, "Hydration retains the option");
    check("Hydration");
    r.dispose();
    for (const sparse of [false, true]) for (const attribute of [null, "explicit"]) {
      const attributes = attribute === null ? undefined : [{name: "value", value: attribute}];
      const before = choice("", {value: ""}, attributes);
      const after = choice(attribute ?? "Label", undefined, attributes);
      const mounted = renderer();
      mounted.commit(mounted.prepare(before));
      check("Fresh mount");
      const retained = host.querySelector("option");
      renderUpdate(mounted, sparse, before, after);
      equal(host.querySelector("option"), retained, "Removing the property retains the option");
      check(sparse ? "Sparse removal" : "Full removal", attribute);
      mounted.dispose();
      const fresh = renderer();
      fresh.commit(fresh.prepare(after));
      check("Fresh mount without the property", attribute);
      fresh.dispose();
    }
  });

  await test("a sparse attribute patch retains an empty option value property", (host, renderer) => {
    const r = renderer();
    const properties = {value: ""};
    const view = (title: string) => element("select", [element("option", [text("Label")], {
      attributes: [{name: "value", value: "explicit"}, {name: "title", value: title}], properties,
    })]);
    const before = view("before");
    r.commit(r.prepare(before));
    const option = host.querySelector("option")!;
    r.commit(r.prepare({kind: "patch", patch: diffWasmView(before, view("after"))}));
    equal(option.title, "after", "The retained option receives the new attribute");
    equal(option.value, "", "The property still overrides the value attribute");
  });

  for (const sparse of [true, false]) {
    await test(`a ${sparse ? "sparse" : "full"} render switches and removes select selection properties`, (host, renderer) => {
      const r = renderer();
      const options = ["a", "b", "c"].map(value => element("option", [text(value)]));
      const view = (properties: ElementView["properties"]) => element("select", options, {properties});
      const index = view({selectedIndex: 1}), value = view({value: "c"}), empty = view({});
      const before = element("div", [index, value, index, value]);
      const after = element("div", [value, index, empty, empty]);
      r.commit(r.prepare(before));
      const [toValue, toIndex, dropIndex, dropValue] = host.querySelectorAll("select");
      assert(toValue.value === "b" && toIndex.value === "c", "The initial properties select b and c");
      renderUpdate(r, sparse, before, after);
      equal(toValue.value, "c", "Value replaces the index");
      equal(toIndex.selectedIndex, 1, "Index replaces the value");
      equal(dropIndex.value, "a", "Removing the index restores the first option");
      equal(dropValue.value, "a", "Removing the value restores the first option");
    });

    const options = ["a", "b", "c"].map(value => element("option", [text(value)]));
    const both = options.slice(0, 2).map(option => ({...option, attributes: [{name: "selected", value: ""}]}));
    const name = {name: "name", value: "choice"};
    const index = {selectedIndex: 1}, value = {value: "b"};
    const attribute = {attributes: [name, {name: "value", value: "c"}]};
    const multiple = {attributes: [name, {name: "multiple", value: ""}]};
    for (const [label, children, initial, final, expected] of [
      ["selectedIndex with a value attribute", options, {attributes: [name], properties: index}, attribute, ["c"]],
      ["value with a value attribute", options, {attributes: [name], properties: value}, attribute, ["c"]],
      ["selectedIndex on a multiple select", both, {...multiple, properties: index}, multiple, ["a", "b"]],
    ] as const) {
      await test(`a ${sparse ? "sparse" : "full"} render removes ${label}`, (host, renderer) => {
        const r = renderer();
        const before = element("form", [element("select", children, initial)]);
        const after = element("form", [element("select", children, final)]);
        r.commit(r.prepare(before));
        const select = host.querySelector("select")!;
        const submitted = () => JSON.stringify(new FormData(select.form!).getAll("choice"));
        equal(submitted(), '["b"]', "The property selects only b");
        renderUpdate(r, sparse, before, after);
        equal(submitted(), JSON.stringify(expected), "Submission follows the current declarations");
        select.selectedIndex = -1;
        select.form!.reset();
        equal(submitted(), JSON.stringify(expected), "Reset restores the same selection");
      });
    }

    for (const initial of ["c", "missing"]) {
      await test(`a ${sparse ? "sparse" : "full"} render removes value="${initial}" while retaining selectedIndex`, (host, renderer) => {
        const view = (attributes: ElementView["attributes"]) => element("form", [element("select", options, {attributes, properties: index})]);
        const before = view([name, {name: "value", value: initial}]), after = view([name]);
        const r = renderer();
        r.commit(r.prepare(before));
        const select = host.querySelector("select")!;
        equal(select.value, "b", "The index selects b");
        equal(select.options[2].defaultSelected, initial === "c", "Only a matching value sets the default");
        renderUpdate(r, sparse, before, after);
        equal(select.value, "b", "The index still selects b");
        equal(select.options[2].defaultSelected, false, "Removing the value clears the default");
        select.form!.reset();
        r.flushPendingResets();
        equal(select.value, "a", "Reset selects the first option");
        equal(new FormData(select.form!).get("choice"), "a", "Reset submits a");
      });
    }

    await test(`a ${sparse ? "sparse" : "full"} render follows option defaults after resetting an adopted selection`, (host, renderer) => {
      host.innerHTML = '<form><select name="choice" multiple><option selected><!--web:text-->a</option>' +
        '<option selected><!--web:text-->b</option></select></form>';
      const select = host.querySelector("select")!;
      select.value = "a";
      const submitted = () => JSON.stringify(new FormData(select.form!).getAll("choice"));
      const r = renderer();
      const initial = element("form", [element("select", both, multiple)]);
      const indexed = element("form", [element("select", both, {...multiple, properties: index})]);
      const removed = element("form", [element("select", [options[0], both[1]], multiple)]);
      r.commitHydration(r.prepareHydration(r.preflightHydration(initial), initial));
      equal(submitted(), '["a"]', "Hydration adopts the early edit");
      select.form!.reset();
      r.flushPendingResets();
      equal(submitted(), '["a","b"]', "Reset restores both defaults");
      renderUpdate(r, sparse, initial, indexed);
      equal(submitted(), '["b"]', "The index selects b");
      renderUpdate(r, sparse, indexed, initial);
      equal(submitted(), '["a","b"]', "Removing the index restores both defaults");
      renderUpdate(r, sparse, initial, removed);
      equal(submitted(), '["b"]', "Only b retains its default");
    });

    const selected = {properties: {selected: true}};
    for (const [label, beforeB, a, b, expected] of [
      ["later selected attribute", options[1], {...options[0], ...selected}, both[1], "b"],
      ["later explicit selection", options[1], both[0], {...options[1], ...selected}, "b"],
      ["later explicit deselection", options[1], {...options[0], ...selected}, {...both[1], properties: {selected: false}}, "a"],
      ["later default removal", both[1], {...options[0], ...selected}, options[1], "a"],
    ] as const) {
      await test(`a ${sparse ? "sparse" : "full"} render matches a fresh dropdown with a ${label}`, (host, renderer) => {
        const view = (children: ElementView[]) => element("form", [element("select", children, {attributes: [name]})]);
        const before = view([options[0], beforeB]), after = view([a, b]);
        const submitted = () => new FormData(host.querySelector("form")!).get("choice");
        const r = renderer();
        r.commit(r.prepare(before));
        renderUpdate(r, sparse, before, after);
        const choice = submitted();
        equal(choice, expected, "The update respects explicit option selections");
        r.commit(r.prepare(after));
        equal(submitted(), choice, "An identical full render preserves the selection");
        r.dispose();
        const fresh = renderer();
        fresh.commit(fresh.prepare(after));
        equal(submitted(), choice, "A fresh mount submits the same choice");
      });
    }

    await test(`a ${sparse ? "sparse" : "full"} render restores the list default after removing an explicit selection`, (host, renderer) => {
      const view = (b: ElementView) => element("select", [both[0], b], {attributes: [{name: "size", value: "2"}]});
      const before = view({...options[1], ...selected}), after = view(options[1]);
      const r = renderer();
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      equal(select.value, "b", "The explicit selection overrides the default");
      renderUpdate(r, sparse, before, after);
      equal(select.value, "a", "The unchanged default selects a");
    });

    await test(`a ${sparse ? "sparse" : "full"} render follows the native dropdown choice when all options are disabled`, (host, renderer) => {
      const native = document.createElement("select");
      native.innerHTML = "<option disabled>a</option><option disabled>b</option>";
      const after = element("select", options.slice(0, 2).map(option => ({...option, properties: {disabled: true}})));
      const before = {...after, properties: index};
      const r = renderer();
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      equal(select.value, "b", "The parent selects b");
      renderUpdate(r, sparse, before, after);
      equal(select.selectedIndex, native.selectedIndex, "Releasing the index restores the browser default");
      r.commit(r.prepare(after));
      equal(select.selectedIndex, native.selectedIndex, "An identical full render keeps the browser default");
    });

    for (const mode of ["untouched", "untracked", "late tracker"]) {
      await test(`a ${sparse ? "sparse" : "full"} render updates an all-disabled dropdown after hydration (${mode})`, (host, renderer) => {
        host.innerHTML = '<form><select name="choice"><option disabled><!--web:text-->a</option>' +
          '<option disabled><!--web:text-->b</option></select></form>';
        const select = host.querySelector("select")!;
        const initial = select.selectedIndex;
        if (mode !== "untouched") select.selectedIndex = 0;
        const edited = select.selectedIndex !== initial;
        const tracker = mode === "late tracker" ? createEarlyFormTracker(host) : undefined;
        const view = (children: ElementView[]) => element("form", [element("select", children, {attributes: [name]})]);
        const before = view(options.slice(0, 2).map(option => ({...option, attributes: [{name: "disabled", value: ""}]})));
        const after = view([options[0], both[1]]);
        const r = renderer();
        try {
          r.commitHydration(r.prepareHydration(r.preflightHydration(before, {tracker, drafts: "preserve"}), before));
        } finally { tracker?.dispose(); }
        equal(select.selectedIndex, edited ? 0 : initial, "Hydration retains the selection");
        renderUpdate(r, sparse, before, after);
        equal(select.value, edited ? "a" : "b", "Only an early edit overrides the selected attribute");
        const submitted = new FormData(select.form!).get("choice");
        equal(submitted, select.value, "The enabled dropdown submits the live choice");
        if (edited) return;
        r.dispose();
        const fresh = renderer();
        fresh.commit(fresh.prepare(after));
        equal(new FormData(host.querySelector("form")!).get("choice"), submitted, "A fresh mount submits the same choice");
      });
    }

    for (const source of ["selected attribute", "defaultSelected"]) for (const edited of [false, true]) {
      await test(`a ${sparse ? "sparse" : "full"} render updates the ${source} after releasing selectedIndex ${edited ? "with" : "without"} an edit`, (host, renderer) => {
        const r = renderer();
        const a = source === "selected attribute" ? both[0] : {...options[0], properties: {defaultSelected: true}};
        const view = (first: ElementView, properties?: ElementView["properties"]) =>
          element("form", [element("select", [first, both[1]], {...multiple, properties})]);
        const before = view(a, index), released = view(a), removed = view(options[0]);
        r.commit(r.prepare(before));
        const select = host.querySelector("select")!;
        const submitted = () => JSON.stringify(new FormData(select.form!).getAll("choice"));
        equal(submitted(), '["b"]', "The index selects b");
        renderUpdate(r, sparse, before, released);
        equal(submitted(), '["a","b"]', "Both option defaults apply");
        if (edited) {
          select.value = "a";
          select.dispatchEvent(new Event("change", {bubbles: true}));
        }
        renderUpdate(r, sparse, released, removed);
        equal(select.options[0].defaultSelected, false, "The reset default is removed");
        equal(submitted(), edited ? '["a"]' : '["b"]', "Removing the default preserves an edit");
        renderUpdate(r, sparse, removed, released);
        equal(select.options[0].defaultSelected, true, "The reset default is restored");
        equal(submitted(), edited ? '["a"]' : '["a","b"]', "Restoring the default preserves an edit");
      });
    }

    await test(`a ${sparse ? "sparse" : "full"} render removes the last dropdown default after releasing selectedIndex`, (host, renderer) => {
      const r = renderer();
      const view = (selected: boolean, properties?: ElementView["properties"]) => element("select", [
        {...options[0], properties: {disabled: true}}, options[1], selected ? {...options[2], attributes: both[0].attributes} : options[2],
      ], {properties});
      const before = view(true, index), released = view(true);
      r.commit(r.prepare(before));
      renderUpdate(r, sparse, before, released);
      const select = host.querySelector("select")!;
      equal(select.value, "c", "The child default selects c");
      renderUpdate(r, sparse, released, view(false));
      equal(select.value, "b", "The first enabled option is selected");
    });

    await test(`a ${sparse ? "sparse" : "full"} select title change preserves live choices and reset defaults`, (host, renderer) => {
      const r = renderer();
      const options = ["a", "b", "b"].map(value => element("option", [text(value)]));
      const view = (title: string) => element("form", [
        element("select", options, {attributes: [{name: "title", value: title}], properties: {value: "b"}}),
        element("select", options, {attributes: [{name: "title", value: title}, {name: "value", value: "b"}]}),
        element("select", options, {attributes: [{name: "title", value: title}], control: selectBinding("field", "b")}),
        element("select", options, {attributes: [{name: "title", value: title}], properties: {selectedIndex: 2}}),
        element("select", [options[0], {...options[1], properties: {selected: true}}, options[2]], {attributes: [{name: "title", value: title}]}),
      ]);
      const before = view("before"), after = view("after");
      r.commit(r.prepare(before));
      const selects = host.querySelectorAll("select");
      const indices = [0, 2, 1, 1, 2];
      for (const [i, select] of selects.entries()) select.selectedIndex = indices[i];
      renderUpdate(r, sparse, before, after);
      for (const [i, select] of selects.entries()) {
        equal(select.title, "after", "The unrelated attribute changes");
        equal(select.selectedIndex, indices[i], "A live selection survives without an input event");
      }
      selects[0].form!.reset();
      equal(selects[0].selectedIndex, 1, "A scalar property resets to the first matching option");
      equal(selects[1].selectedIndex, 1, "A scalar attribute resets to the first matching option");
      equal(selects[2].selectedIndex, 2, "The managed default selects the last match");
      equal(selects[3].selectedIndex, 0, "An index does not change the reset default");
      equal(selects[4].selectedIndex, 0, "A live option property does not change the reset default");
    });
  }

  for (const sparse of [true, false]) for (const source of ["attribute", "property"]) {
    await test(`select reset default follows the value ${source} on a ${sparse ? "sparse" : "full"} render`, (host, renderer) => {
      const r = renderer();
      const properties = {selectedIndex: 0};
      const view = (value: string) => element("form", [element("select", ["a", "b"].map(label => element("option", [text(label)])),
        source === "attribute" ? {attributes: [{name: "value", value}], properties} : {properties: {value}})]);
      const before = view("a"), after = view("b");
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      renderUpdate(r, sparse, before, after);
      equal(select.value, source === "attribute" ? "a" : "b", "The live property controls the selection");
      select.value = "a";
      select.form!.reset();
      equal(select.value, "b", "Reset selects the updated parent value");
    });
  }

  for (const sparse of [true, false]) for (const source of ["value property", "value attribute with selectedIndex"]) {
    await test(`removing the select ${source} restores child defaults on a ${sparse ? "sparse" : "full"} render`, (host, renderer) => {
      const r = renderer();
      const children = [element("option", [text("a")]), element("option", [text("b")], {attributes: [{name: "selected", value: ""}]})];
      const view = (fields: Pick<ElementView, "attributes" | "properties">) => element("form", [element("select", children, fields)]);
      const before = view(source === "value property" ? {properties: {value: "a"}}
        : {attributes: [{name: "value", value: "a"}], properties: {selectedIndex: 0}});
      const after = view({});
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      equal(select.value, "a", "The parent value takes precedence");
      renderUpdate(r, sparse, before, after);
      select.value = "a";
      select.form!.reset();
      equal(select.value, "b", "Reset restores the explicitly selected child");
    });
  }

  for (const mode of ["mount", "hydrate", "edited", "managed"]) {
    await test(`option selected stays separate from the reset default on ${mode}`, async (host, renderer) => {
      const r = renderer();
      const managed = mode === "managed";
      const view = element("form", [element("select", [
        element("option", [], {attributes: [{name: "value", value: "a"}], properties: {selected: true}}),
      ], {attributes: [{name: "multiple", value: ""}], control: managed ? selectBinding("choice", "a") : undefined})]);
      if (mode === "mount") r.commit(r.prepare(view));
      else {
        const marker = managed ? `<!--${hydrationMarker("control", ["choice"])}-->` : "";
        host.innerHTML = `<form>${marker}<select multiple><option value="a" selected></option></select></form>`;
        if (mode === "edited") host.querySelector("option")!.selected = false;
        r.commitHydration(r.prepareHydration(r.preflightHydration(view), view));
      }
      const option = host.querySelector("option")!;
      equal(option.selected, mode !== "edited", "The live selection respects an early edit");
      equal(option.defaultSelected, managed, "Only the managed parent supplies a default");
      option.form!.reset();
      await tick();
      equal(option.selected, managed, "Reset uses the parent or option default");
    });
  }

  for (const hydrate of [false, true]) for (const liveFirst of [true, false]) {
    await test(`${hydrate ? "hydration" : "mount"} and patches apply ${liveFirst ? "live-first" : "default-first"} properties`, (host, renderer) => {
      const r = renderer();
      const view = () => element("form", [
        element("select", [element("option", [], {properties: liveFirst
          ? {selected: true, defaultSelected: false} : {defaultSelected: false, selected: true}})],
          {attributes: [{name: "multiple", value: ""}]}),
        element("input", [], {attributes: [{name: "type", value: "checkbox"}], properties: liveFirst
          ? {checked: true, defaultChecked: false} : {defaultChecked: false, checked: true}}),
        element("input", [], {properties: liveFirst ? {value: "x", defaultValue: "y"} : {defaultValue: "y", value: "x"}}),
      ]);
      const initial = view();
      if (hydrate) {
        host.innerHTML = '<form><select multiple><option selected></option></select><input type="checkbox" checked><input value="x"></form>';
        r.commitHydration(r.prepareHydration(r.preflightHydration(initial), initial));
      } else r.commit(r.prepare(initial));
      const option = host.querySelector("option")!;
      const [check, field] = host.querySelectorAll("input");
      const verify = () => {
        assert(option.selected && !option.defaultSelected, "The explicit selection survives the default");
        assert(check.checked && !check.defaultChecked, "The explicit checkedness survives the default");
        assert(field.value === "x" && field.defaultValue === "y", "The live text and reset value are independent");
        field.form!.reset();
        assert(!option.selected && !check.checked && field.value === "y", "Reset uses the declared defaults");
      };
      verify();
      const next = view();
      r.commit(r.prepare(next));
      verify();
      r.commit(r.prepare({kind: "patch", patch: diffWasmView(next, view())}));
      verify();
    });
  }

  for (const sparse of [true, false]) for (const property of ["selected", "defaultSelected"]) {
    await test(`removing a parent value on a ${sparse ? "sparse" : "full"} render respects child ${property}`, (host, renderer) => {
      const children = [element("option", [text("a")]), element("option", [text("b")], {properties: {[property]: true}})];
      const properties = {multiple: true};
      const view = (attributes: ElementView["attributes"]) => element("form", [element("select", children, {attributes, properties})]);
      const before = view([{name: "value", value: "a"}]), after = view([]);
      const r = renderer();
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      equal(select.value, "a", "The parent supplies the initial selection");
      renderUpdate(r, sparse, before, after);
      const check = (node: HTMLSelectElement) => {
        equal(node.value, "b", "The child property supplies the live selection");
        const byDefault = property === "defaultSelected";
        equal(node.options[1].defaultSelected, byDefault, "Only defaultSelected sets the reset default");
        node.form!.reset();
        equal(node.selectedIndex, byDefault ? 1 : -1, "Reset follows the child default");
      };
      check(select);
      r.dispose();
      const fresh = renderer();
      fresh.commit(fresh.prepare(after));
      check(host.querySelector("select")!);
    });
  }

  for (const source of ["property", "attribute"]) {
    await test(`scalar select ${source} selects only the first duplicate across hydration and mounting`, (host, renderer) => {
      const view = element("form", [element("select", [false, true].map(selected =>
        element("option", [text("a")], {attributes: [{name: "value", value: "a"}], properties: {selected}})), {
        attributes: [{name: "name", value: "choice"}, {name: "multiple", value: ""},
          ...(source === "attribute" ? [{name: "value", value: "a"}] : [])],
        properties: source === "property" ? {value: "a"} : {},
      })]);
      host.innerHTML = `<form><select name="choice" multiple=""${source === "attribute" ? ' value="a"' : ""}>` +
        '<option value="a" selected=""><!--web:text-->a</option><option value="a"><!--web:text-->a</option></select></form>';
      const server = host.querySelector("select")!;
      const check = (stage: string, select = server) => {
        equal(host.querySelector("select"), select, `${stage} select`);
        equal(select.selectedOptions.length, 1, `${stage} selection count`);
        equal(select.selectedOptions[0], select.options[0], `${stage} selects the first duplicate`);
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["a"]', `${stage} submission`);
      };
      check("Server HTML");
      const r = renderer({deferResources: true});
      r.commitHydration(r.prepareHydration(r.preflightHydration(view, {drafts: "adopt"}), view));
      check("Hydration");
      r.activateResources(view);
      check("Wasm activation");
      server.form!.reset();
      check("Reset");
      r.dispose();
      const fresh = renderer();
      fresh.commit(fresh.prepare(view));
      check("Fresh mount", host.querySelector("select")!);
    });
  }

  await test("a multiple select with an unmatched value hydrates without a draft", (host, renderer) => {
    const view = element("select", ["a", "b"].map(value => element("option", [], {attributes: [{name: "value", value}]})),
      {attributes: [{name: "multiple", value: ""}], properties: {value: "missing"}});
    host.innerHTML = '<select multiple><option value="a"></option><option value="b"></option></select>';
    const select = host.querySelector("select")!;
    const r = renderer();
    r.commitHydration(r.prepareHydration(r.preflightHydration(view), view));
    equal(host.querySelector("select"), select, "Hydration retains the server select");
    equal(select.selectedIndex, -1, "An unmatched value selects no option");
    equal(r.inspectDrafts().inputs[0].selectedValues.length, 0, "The hydrated draft is empty");
  });

  await test("a multiple select with an unmatched value detects a selection before hydration", (host, renderer) => {
    const view = element("select", [element("option", [], {properties: {value: ""}})],
      {attributes: [{name: "multiple", value: ""}], properties: {value: "missing"}});
    host.innerHTML = '<select multiple><option value=""></option></select>';
    host.querySelector("select")!.selectedIndex = 0;
    let code;
    try { renderer().preflightHydration(view); } catch (error) { code = (error as {code: string}).code; }
    equal(code, "unhandled-draft", "An empty string option is distinct from no selection");
  });

  for (const source of ["value", "selectedIndex", "attribute", "property"]) for (const early of [true, false]) {
    await test(`Wasm activation preserves an edit ${early ? "before" : "after"} hydration between duplicates selected by ${source}`, (host, renderer) => {
      const options = [true, false].map(first => element("option", [], {
        attributes: [{name: "value", value: "b"}, ...(first ? [{name: "disabled", value: ""}] : []),
          ...(first && source !== "value" && source !== "property" ? [{name: "selected", value: ""}] : [])],
        properties: source === "property" ? {selected: first} : {},
      }));
      const properties = source === "value" ? {value: "b"} : source === "selectedIndex" ? {selectedIndex: 0} : {};
      const view = element("form", [element("select", options, {attributes: [{name: "name", value: "choice"}], properties})]);
      host.innerHTML = '<form><select name="choice"><option value="b" disabled selected></option><option value="b"></option></select></form>';
      const select = host.querySelector("select")!;
      equal(select.selectedIndex, 0, "The server selects the disabled duplicate");
      if (early) select.selectedIndex = 1;
      const r = renderer({deferResources: true});
      const check = () => {
        equal(select.selectedIndex, 1, "The enabled duplicate remains selected");
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["b"]', "Only the enabled duplicate submits");
      };
      r.commitHydration(r.prepareHydration(r.preflightHydration(view), view));
      if (!early) {
        equal(select.selectedIndex, 0, "Hydration retains the server selection");
        select.selectedIndex = 1;
        select.dispatchEvent(new Event("change", {bubbles: true}));
      }
      check();
      r.activateResources(view);
      check();
      if (source === "value" || source === "selectedIndex") {
        const next = source === "value" ? {value: "missing"} : {selectedIndex: -1};
        r.commit(r.prepare(element("form", [{...view.children[0], properties: next}])));
        equal(select.selectedIndex, -1, "A changed selection property supersedes the edit");
      }
    });
  }

  await test("hydration detects a duplicate selection changed after preflight", (host, renderer) => {
    const view = element("select", [0, 1].map(() => element("option", [], {properties: {value: "b"}})), {properties: {value: "b"}});
    host.innerHTML = '<select><option value="b" selected></option><option value="b"></option></select>';
    const select = host.querySelector("select")!;
    const r = renderer();
    const prepared = r.prepareHydration(r.preflightHydration(view), view);
    select.selectedIndex = 1;
    let code;
    try { r.commitHydration(prepared); } catch (error) { code = (error as {code: string}).code; }
    equal(code, "changed-draft-during-preparation", "An index change invalidates the prepared selection");
    equal(select.selectedIndex, 1, "The edit remains intact");
  });

  for (const mode of ["initial", "preserve", "replace"] as const) {
    await test(`attribute-only select value hydrates with ${mode} draft handling`, (host, renderer) => {
      const view = element("form", [element("select", ["a", "b"].map(value =>
        element("option", [text(value)], {attributes: [{name: "value", value}]})),
        {attributes: [{name: "name", value: "choice"}, {name: "value", value: "b"}]})]);
      host.innerHTML = '<form><select name="choice" value="b"><option value="a"><!--web:text-->a</option>' +
        '<option value="b" selected=""><!--web:text-->b</option></select></form>';
      const select = host.querySelector("select")!;
      const check = (value: string) => {
        equal(select.value, value, "Live select value");
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), JSON.stringify([value]), "Select submission");
      };
      check("b");
      if (mode !== "initial") select.value = "a";
      const r = renderer();
      const token = r.preflightHydration(view, mode === "initial" ? {} : {drafts: mode});
      r.commitHydration(r.prepareHydration(token, view));
      equal(host.querySelector("select"), select, "Hydration retains the server select");
      check(mode === "preserve" ? "a" : "b");
      select.form!.reset();
      check("b");
    });
  }

  const attributeSelect = (value: string, draft?: ElementView["draft"]) => element("form", [element("select", ["a", "b"].map(option =>
    element("option", [], {attributes: [{name: "value", value: option}]})),
    {attributes: [{name: "name", value: "choice"}, {name: "value", value}], draft})]);

  const unmatchedDropdown = '<form><select name="choice" value="missing"><option data-web-empty-selection value="" selected disabled hidden></option>' +
    '<option value="a"></option><option value="b"></option></select></form>';

  for (const edited of [false, true]) for (const tracking of ["none", "early", "late"]) {
    await test(`hydration excludes the placeholder from selectedIndex (${edited ? "edited" : "untouched"}, tracker ${tracking})`, (host, renderer) => {
      host.innerHTML = unmatchedDropdown;
      const select = host.querySelector("select")!;
      const view = element("form", [{...attributeSelect("missing").children[0], properties: {selectedIndex: 1}}]);
      const r = renderer();
      let tracker = tracking === "early" ? createEarlyFormTracker(host) : undefined;
      try {
        if (edited) {
          select.value = "a";
          select.dispatchEvent(new Event("change", {bubbles: true}));
        }
        if (tracking === "late") tracker = createEarlyFormTracker(host);
        r.commitHydration(r.prepareHydration(r.preflightHydration(view, {tracker}), view));
      } finally { tracker?.dispose(); }
      equal(select.options.length, 2, "Hydration removes the placeholder");
      equal(select.value, edited ? "a" : "b", "Only an early edit takes precedence over the index");
    });
  }

  for (const sparse of [true, false]) for (const edited of [true, false]) {
    await test(`a ${sparse ? "sparse" : "full"} render updates an unmatched hydrated dropdown ${edited ? "with" : "without"} an early edit`, (host, renderer) => {
      host.innerHTML = unmatchedDropdown;
      const select = host.querySelector("select")!;
      if (edited) select.value = "a";
      const r = renderer(), before = attributeSelect("missing");
      r.commitHydration(r.prepareHydration(r.preflightHydration(before), before));
      equal(select.selectedIndex, edited ? 0 : -1, "Hydration restores the server selection or early edit");
      renderUpdate(r, sparse, before, attributeSelect("b"));
      equal(select.value, edited ? "a" : "b", "Only an early edit overrides the updated attribute");
    });
  }

  for (const mode of ["adopt", "preserve", "replace", "reset", "cancelled"] as const) {
    await test(`hydration handles early edits back to the default with ${mode}`, (host, renderer) => {
      host.innerHTML = '<form><select name="choice" value="b"><option value="a"></option><option value="b" selected></option></select></form>';
      const select = host.querySelector("select")!;
      const tracker = createEarlyFormTracker(host);
      const r = renderer();
      try {
        for (const value of ["a", "b"]) {
          select.value = value;
          select.dispatchEvent(new Event("change", {bubbles: true}));
        }
        if (mode === "cancelled") select.form!.addEventListener("reset", event => event.preventDefault());
        if (mode === "reset" || mode === "cancelled") select.form!.reset();
        const view = attributeSelect("b");
        const drafts = mode === "reset" || mode === "cancelled" ? "adopt" : mode;
        r.commitHydration(r.prepareHydration(r.preflightHydration(view, {tracker, drafts}), view));
      } finally { tracker.dispose(); }
      r.commit(r.prepare(attributeSelect("a")));
      equal(host.querySelector("select"), select, "Hydration retains the select");
      equal(select.value, mode === "replace" || mode === "reset" ? "a" : "b", "Selection after the attribute changes");
    });
  }

  for (const sparse of [false, true]) for (const source of ["defaultSelected", "attribute", "implicit"]) {
    await test(`a ${sparse ? "sparse" : "full"} render respects ${source} defaults on a managed multiple select`, (host, renderer) => {
      const r = renderer();
      const binding = selectBinding("choice", "b");
      const view = (initial: boolean) => element("form", [element("select", [
        element("option", [text("a")]),
        element("option", [text("b")], source === "defaultSelected" ? {properties: {defaultSelected: initial}}
          : {attributes: source === "attribute" && initial ? [{name: "selected", value: ""}] : []}),
      ], {properties: {name: "choice", multiple: true}, control: binding})]);
      const before = view(true), after = view(false);
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      equal(select.options[1].defaultSelected, true, "The initial default is b");
      renderUpdate(r, sparse, before, after);
      equal(select.options[1].defaultSelected, source === "implicit", "Only an implicit default retains b");
      equal(select.value, "b", "Changing a default preserves the live selection");
      select.value = "a";
      select.form!.reset();
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), source === "implicit" ? '["b"]' : "[]", "Reset follows the option defaults");
    });
  }

  for (const sparse of [false, true]) {
    for (const multiple of [false, true]) {
      await test(`a ${sparse ? "sparse" : "full"} render selects an earlier option in a dirty ${multiple ? "multiple" : "single"} select`, (host, renderer) => {
        const r = renderer();
        const view = (selected: boolean) => element("select", [
          element("option", [text("a")], {properties: {selected}}), element("option", [text("b")]),
        ], {properties: {multiple}});
        const before = view(false), after = view(true);
        r.commit(r.prepare(before));
        const select = host.querySelector("select")!;
        select.value = "b";
        select.dispatchEvent(new Event("change", {bubbles: true}));
        renderUpdate(r, sparse, before, after);
        equal(select.value, "a", "The changed option is selected");
        equal(select.options[1].selected, multiple, "Only a multiple select retains b");
      });
    }

    for (const deselect of [false, true]) {
      await test(`a ${sparse ? "sparse" : "full"} render replaces a dirty option ${deselect ? "with" : "without"} explicit deselection`, (host, renderer) => {
        const r = renderer();
        const view = (child: ElementView) => element("form", [element("select", [child], {properties: {name: "choice", multiple: true}})]);
        const b = element("option", [], {attributes: [{name: "value", value: "b"}]});
        const before = view(b), after = view(element("optgroup", [deselect ? {...b, properties: {selected: false}} : b]));
        r.commit(r.prepare(before));
        const select = host.querySelector("select")!;
        select.value = "b";
        select.dispatchEvent(new Event("change", {bubbles: true}));
        renderUpdate(r, sparse, before, after);
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), deselect ? "[]" : '["b"]', "Replacement submission");
      });
    }

    await test(`a ${sparse ? "sparse" : "full"} render merges changed option properties with a dirty selection`, (host, renderer) => {
      const r = renderer();
      const view = (title: string, selected: boolean, add = false) => element("form", [element("select", [
        element("option", [text("a")], {properties: {selected: false}}),
        element("option", [text("b")], {properties: {selected, title}}),
        ...(add ? [element("option", [text("c")], {properties: {selected: true}})] : []),
      ], {properties: {name: "choice", multiple: true}})]);
      let current = view("initial", false);
      r.commit(r.prepare(current));
      const select = host.querySelector("select")!;
      select.value = "a";
      select.dispatchEvent(new Event("change", {bubbles: true}));
      const update = (next: typeof current, expected: string[]) => {
        renderUpdate(r, sparse, current, next);
        current = next;
        equal(host.querySelector("select"), select, "The dirty select is retained");
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), JSON.stringify(expected), "Submitted choices");
        equal(JSON.stringify(r.inspectDrafts().inputs[0].selectedValues), JSON.stringify(expected), "Draft choices");
      };
      update(view("unrelated", false), ["a"]);
      update(view("unrelated", true), ["a", "b"]);
      update(view("unrelated", false, true), ["a", "c"]);
    });

    await test(`a ${sparse ? "sparse" : "full"} render merges selected property removal with a dirty selection`, (host, renderer) => {
      const r = renderer();
      const view = (title: string, initial = false) => element("form", [element("select", [
        element("option", [text("a")]),
        element("option", [], {attributes: [{name: "value", value: "b"}, {name: "selected", value: ""}],
          properties: {title, ...(initial ? {selected: false} : {})}}),
      ], {properties: {name: "choice", multiple: true}})]);
      let current = view("initial", true);
      r.commit(r.prepare(current));
      const select = host.querySelector("select")!;
      equal(select.options[1].selected, false, "The live property overrides the attribute");
      const edit = () => {
        select.value = "a";
        select.dispatchEvent(new Event("change", {bubbles: true}));
      };
      const update = (next: typeof current, expected: string[]) => {
        renderUpdate(r, sparse, current, next);
        current = next;
        equal(host.querySelector("select"), select, "The dirty select is retained");
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), JSON.stringify(expected), "Submitted choices");
        equal(JSON.stringify(r.inspectDrafts().inputs[0].selectedValues), JSON.stringify(expected), "Draft choices");
      };
      edit();
      update(view("initial"), ["a", "b"]);
      edit();
      update(view("unrelated"), ["a"]);
    });

    for (const parentValue of [undefined, "a", "b"]) {
      await test(`a ${sparse ? "sparse" : "full"} render removes selected with parent default ${parentValue ?? "absent"}`, (host, renderer) => {
        const r = renderer();
        const view = (initial: boolean) => element("form", [element("select", [
          element("option", [text("a")]),
          element("option", [text("b")], {properties: initial ? {selected: false} : {}}),
        ], {attributes: [{name: "value", value: initial ? "b" : parentValue ?? null}], properties: {name: "choice", multiple: true}})]);
        const before = view(true), after = view(false);
        r.commit(r.prepare(before));
        const select = host.querySelector("select")!;
        const b = select.options[1];
        equal(b.defaultSelected, true, "The parent supplies the reset default");
        select.value = "a";
        select.dispatchEvent(new Event("change", {bubbles: true}));
        renderUpdate(r, sparse, before, after);
        equal(select.options[1], b, "The option is retained");
        equal(b.defaultSelected, parentValue === "b", "The reset default follows the parent");
        const expected = parentValue === "b" ? '["a","b"]' : '["a"]';
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), expected, "Submission uses the resulting default");
        equal(JSON.stringify(r.inspectDrafts().inputs[0].selectedValues), expected, "The draft agrees with submission");
      });
    }

    await test(`a ${sparse ? "sparse" : "full"} render removes both selected fields from a dirty multiple select`, (host, renderer) => {
      const r = renderer();
      const view = (initial: boolean) => element("form", [element("select", [
        element("option", [text("a")]),
        element("option", [], {attributes: [{name: "value", value: "b"}, ...(initial ? [{name: "selected", value: ""}] : [])],
          properties: initial ? {selected: false} : {}}),
      ], {properties: {name: "choice", multiple: true}})]);
      const before = view(true), after = view(false);
      r.commit(r.prepare(before));
      const edit = () => {
        const select = host.querySelector("select")!;
        select.options[0].selected = true;
        select.dispatchEvent(new Event("change", {bubbles: true}));
        return select;
      };
      const select = edit();
      equal(select.options[1].selected, false, "The live property overrides the initial default");
      renderUpdate(r, sparse, before, after);
      equal(host.querySelector("select"), select, "The dirty select is retained");
      equal(select.options[1].defaultSelected, false, "The removed default stays absent");
      const choices = JSON.stringify(new FormData(select.form!).getAll("choice"));
      equal(choices, '["a"]', "Only the user's selection submits");
      equal(JSON.stringify(r.inspectDrafts().inputs[0].selectedValues), choices, "The draft agrees with submission");
      r.dispose();
      const fresh = renderer();
      fresh.commit(fresh.prepare(after));
      equal(JSON.stringify(new FormData(edit().form!).getAll("choice")), choices, "A fresh mount submits the same edit");
    });
  }

  for (const sparse of [false, true]) {
    await test(`a ${sparse ? "sparse" : "full"} single-select replacement selects the last matching option`, (host, renderer) => {
      const r = renderer();
      const binding = selectBinding("choice", "b");
      const option = (disabled: boolean) => element("option", [text("b")], {properties: {disabled}});
      const view = (grouped: boolean) => element("form", [element("select", [
        grouped ? element("optgroup", [option(true), option(false)]) : option(false),
      ], {attributes: [{name: "name", value: "choice"}], control: binding})]);
      const before = view(false), after = view(true);
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      renderUpdate(r, sparse, before, after);
      equal(host.querySelector("select"), select, "The select survives the option replacement");
      equal(select.selectedIndex, 1, "The disabled replacement does not take the selection");
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["b"]', "The enabled replacement submits");
    });
  }

  for (const [defaults, fields] of [
    ["omitted", {}],
    ["null", {attributes: [{name: "selected", value: null}]}],
    ["false", {properties: {defaultSelected: false}}],
    ["overridden", {attributes: [{name: "selected", value: ""}], properties: {defaultSelected: false}}],
  ] as const) {
    await test(`an empty managed dropdown with ${defaults} option defaults resets to an empty selection`, async (host, renderer) => {
      const batches: FormObservation[] = [];
      const r = renderer();
      const selectView = {...managedSelect("choice", "", []), attributes: [{name: "name", value: "choice"}]};
      selectView.children = selectView.children.map(option => ({...option, ...fields}));
      r.commit(r.prepare(element("form", [selectView], {
        form: {identity: "form", mode: "intercept", handler: (input: FormObservation) => { batches.push(input); }},
      })));
      const form = host.querySelector("form")!;
      const select = host.querySelector("select")!;
      select.value = "b";
      form.reset();
      equal(batches.length, 0, "The browser finishes its default action before observation");
      await tick();
      equal(select.selectedIndex, -1, "The reset timer clears the automatic selection");
      equal(new FormData(form).has("choice"), false, "The empty selection does not submit");
      equal(batches.length, 1, "The form receives one reset");
      const {observation} = batches[0].controls[0];
      equal(observation.kind, "reset", "The form observes a reset");
      equal(observation.snapshot.selectedValues.length, 0, "The model sees an empty selection");
    });
  }

  if (clickSubmit) await test("trusted clicks validate a required dropdown after reset", async (host, renderer) => {
    const r = renderer();
    const observations: Observation[] = [];
    const choice = {...managedSelect("choice", "", observations), properties: {name: "choice", required: true}};
    r.commit(r.prepare(element("form", [choice,
      element("button", [text("Reset")], {properties: {id: "native-reset", type: "reset"}}),
      element("button", [text("Submit")], {properties: {id: "native-submit"}}),
    ])));
    const select = host.querySelector("select")!, form = select.form!;
    let invalid = 0, submits = 0, trusted = false;
    select.addEventListener("invalid", () => invalid++);
    form.addEventListener("submit", event => { event.preventDefault(); submits++; }, true);
    select.value = "b";
    await clickSubmit("#native-reset");
    await tick();
    equal(select.selectedIndex, -1, "The native reset button restores the empty selection");
    select.value = "b";
    host.querySelector("#native-submit")!.addEventListener("click", event => {
      trusted = event.isTrusted;
      form.reset();
      r.flushPendingResets();
    });
    await clickSubmit("#native-submit");
    assert(trusted, "The browser driver must deliver a trusted click");
    equal(select.selectedIndex, -1, "The click reset clears the dropdown before native validation");
    equal(invalid, 1, "Native validation reports the missing selection once");
    equal(submits, 0, "Native validation prevents submit dispatch");
    equal(observations.map(item => item.kind).join(), "reset,reset", "Each reset is delivered once");
    passed.push("trusted submit click");
  });

  for (const attachedFirst of [false, true]) {
    await test(`early form tracking cleans up when reset throws ${attachedFirst ? "after" : "before"} attachment`, (host) => {
      host.remove();
      const failure = new Error("reset refused");
      const attached = new Map<string, EventListenerOrEventListenerObject | null>();
      let added = 0;
      host.addEventListener = (...args: Parameters<HTMLElement["addEventListener"]>) => {
        if (args[0] !== "reset" || attachedFirst) {
          HTMLElement.prototype.addEventListener.call(host, ...args);
          attached.set(args[0], args[1]);
          added++;
        }
        if (args[0] === "reset") throw failure;
      };
      host.removeEventListener = (...args: Parameters<HTMLElement["removeEventListener"]>) => {
        HTMLElement.prototype.removeEventListener.call(host, ...args);
        if (args[2] === true && attached.get(args[0]) === args[1]) attached.delete(args[0]);
      };
      let caught: unknown;
      try { createEarlyFormTracker(host); } catch (error) { caught = error; }
      equal(caught, failure, "The registration error reaches the caller");
      equal(added, attachedFirst ? 6 : 5, "The host attached the expected listeners");
      equal(attached.size, 0, "All listeners are detached");
    });
  }

  for (const type of ["reset", "submit", "selectionchange"]) {
    await test(`failed ${type} registration releases the attached listener`, (host, renderer) => {
      const r = renderer();
      const form = document.createElement("form");
      if (type === "reset") {
        host.before(form);
        form.append(host);
        host.append(document.createElement("input"));
      } else if (type === "submit") host.append(document.createComment(hydrationMarker("form", ["f"])), form);
      const target: EventTarget = type === "selectionchange" ? document : form;
      const failure = new Error(type);
      const attached = new Set<EventListenerOrEventListenerObject | null>();
      const capture = type !== "selectionchange";
      target.addEventListener = (name, listener, options) => {
        EventTarget.prototype.addEventListener.call(target, name, listener, options);
        if (name === type) {
          equal(!!options, capture, "The listener uses the expected phase");
          attached.add(listener);
          throw failure;
        }
      };
      target.removeEventListener = (name, listener, options) => {
        EventTarget.prototype.removeEventListener.call(target, name, listener, options);
        if (name === type && !!options === capture) attached.delete(listener);
      };
      let caught: unknown;
      try {
        if (type === "selectionchange") {
          r.commit(r.prepare(element("div", [], {control: control("editor", "", () => null, {surface: {kind: "plain"}})})));
        } else {
          const view = type === "reset" ? element("input") : element("form", [], {form: {identity: "f", mode: "native", handler: () => null}});
          r.commitHydration(r.prepareHydration(r.preflightHydration(view), view));
        }
      } catch (error) { caught = error; }
      finally {
        Reflect.deleteProperty(target, "addEventListener");
        Reflect.deleteProperty(target, "removeEventListener");
        form.remove();
      }
      equal(caught, failure, "The error after native attachment reaches the caller");
      equal(attached.size, 0, "Failure removes the listener before disposal");
    });
  }

  for (const attachedFirst of [false, true]) for (const update of [false, true]) {
    await test(`a listener throwing ${attachedFirst ? "after" : "before"} attachment releases all bindings on ${update ? "update" : "mount"}`, (host, renderer) => {
      const r = renderer();
      const tag = `web-events-${Math.random().toString(36).slice(2)}`;
      const failure = new Error("listener refused");
      const attached = new Set<EventListenerOrEventListenerObject | null>();
      customElements.define(tag, class extends HTMLElement {
        addEventListener(...args: Parameters<HTMLElement["addEventListener"]>) {
          if (args[0] !== "second" || attachedFirst) {
            super.addEventListener(...args);
            attached.add(args[1]);
          }
          if (args[0] === "second") throw failure;
        }
        removeEventListener(...args: Parameters<HTMLElement["removeEventListener"]>) {
          super.removeEventListener(...args);
          attached.delete(args[1]);
        }
      });
      const view = (...types: string[]) => element(tag, [], {events: types.map(type => ({type, handler: () => null}))});
      if (update) r.commit(r.prepare(view("old")));
      let caught: unknown;
      try { r.commit(r.prepare(view("first", "second"))); } catch (error) { caught = error; }
      equal(caught, failure, "The second binding failed");
      equal(attached.size, 0, "Failure detaches all listeners");
      r.dispose();
      equal(attached.size, 0, "Disposal leaves no listeners");
    });
  }

  for (const byKey of [false, true]) {
    await test(`a failed ${byKey ? "keyed" : "positional"} patch removes a new button listener`, (host, renderer) => {
      const r = renderer();
      const children = (first: ElementView, last: ElementView) => byKey
        ? keyed([["first", first], ["last", last]]) : element("div", [first, last]);
      r.commit(r.prepare(children(element("p"), element("span"))));
      let button: HTMLButtonElement;
      let clicks = 0, removed = 0;
      const failure = new Error("failed sibling");
      Object.defineProperty(host.querySelector("span")!, "title", {set() {
        button = host.querySelector("button")!;
        const remove = button.removeEventListener.bind(button);
        button.removeEventListener = (...args: Parameters<typeof remove>) => {
          if (args[0] === "click") removed++;
          remove(...args);
        };
        throw failure;
      }});
      const next = children(element("button", [], {events: [{type: "click", handler: () => { clicks++; }}]}),
        element("span", [], {properties: {title: "fail"}}));
      let caught: unknown;
      try { r.commit(r.prepare(next)); } catch (error) { caught = error; }
      equal(caught, failure, "The sibling interrupted the patch");
      equal(removed, 1, "The failed commit detached the listener");
      button!.click();
      r.dispose();
      button!.click();
      equal(clicks, 0, "A retained button cannot dispatch after failure or disposal");
    });
  }

  await test("a failed patch releases reset controls mounted before a sibling fails", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(element("div", [element("p"), element("span")])));
    const form = document.createElement("form");
    const failure = new Error("failed sibling");
    Object.defineProperty(host.querySelector("span")!, "title", {set() {
      form.append(host.querySelector("input")!);
      throw failure;
    }});
    let caught: unknown;
    try { r.commit(r.prepare(element("div", [element("input"), element("span", [], {properties: {title: "title"}})]))); }
    catch (error) { caught = error; }
    equal(caught, failure, "The sibling interrupted the patch");
    r.dispose();
    document.body.append(form);
    try {
      form.reset();
      equal(r.inspectResources().resetForms, 0, "The abandoned control cannot join a form after disposal");
      equal(r.inspectResources().drafts, 0, "The abandoned draft is released");
    } finally { form.remove(); }
  });

  for (const type of ["input", "change"]) {
    await test(`a managed ${type} after reset survives a retained frame`, async (host, renderer) => {
      const r = renderer();
      const observations: Observation[] = [];
      r.commit(r.prepare(element("form", [managedSelect("choice", "", observations)])));
      const select = host.querySelector("select")!;
      equal(select.selectedIndex, -1, "The managed selection starts empty");
      select.form!.reset();
      select.value = "b";
      select.dispatchEvent(new Event(type, {bubbles: true}));
      r.commit(r.prepare({kind: "patch", patch: {kind: "keep"}}));
      equal(select.value, "b", "The edit survives reset finalization");
      await tick();
      equal(observations.length, 1, "The pending reset cannot supersede the edit");
      equal(observations[0].serial, 1n, "Only the edit advances the serial");
      equal(observations[0].snapshot.value, "b", "The observation carries the edit");
      select.form!.reset();
      await tick();
      equal(select.selectedIndex, -1, "A later reset still restores the empty default");
      equal(observations[1].serial, 2n, "The later reset follows the edit");
    });
  }

  await test("Wasm delivers resets to the original handlers before swapping keyed selects", async host => {
    const {startWasmBrowserApplication} = await import("./wasm-application.mjs");
    const orders = {"1": ["a", "b"], "2": ["b", "a"]};
    const frame = (generation: keyof typeof orders) => ({
      revision: generation, outputs: [], view: {
        bindingGeneration: generation, maxRetainedViews: "1025", host: "div", title: "",
        dialogs: [], routeFocus: "", routes: {kind: "any"}, keyboardRules: [], preferenceKeys: [], modalBackground: "", modalBodyClass: "",
        html: element("form", [keyed(orders[generation].map((value, index) => [value,
          element("select", [element("option", [text(value)], {events: []})], {events: [], control: {
            identity: value, binding: String(index), serial: "0", revision: "0", externalRevision: "0",
            snapshot: {kind: "options", value, selectedValues: [value], checked: false, selection: null, composition: "inactive"},
          }}),
        ]))], {events: []}),
      } as unknown as WasmApplicationView,
    });
    const deliveries: string[] = [];
    let present!: (value: ReturnType<typeof frame>) => void;
    const app = await startWasmBrowserApplication({
      createClient({onFrame}) {
        present = onFrame;
        const initial = frame("1");
        return {
          async initialize() { onFrame(initial); return initial; },
          async dispatch(input) {
            const {kind, generation, value} = input as {
              kind: string; generation: keyof typeof orders; value: {binding: string; payload: Observation};
            };
            if (kind === "binding") {
              const handler = orders[generation][Number(value.binding)];
              deliveries.push(`${handler}:${value.payload.kind}:${value.payload.snapshot.value}`);
            }
            return initial;
          },
          async dispose() {},
        };
      },
      close() {},
    }, {host, documentOwner: false});
    try {
      const form = host.querySelector("form")!;
      const first = form.elements[0];
      form.reset();
      present(frame("2"));
      equal(form.elements[1], first, "The keyed controls swapped");
      equal(deliveries.sort().join(), "a:reset:a,b:reset:b", "Each handler receives its own reset");
    } finally { await app.dispose(); }
  });

  for (const sparse of [true, false]) for (const cancelled of [true, false]) {
    const scenario = `${sparse ? "sparse" : "full"} render immediately after a ${cancelled ? "cancelled" : "completed"} reset`;
    for (const value of ["a", "b"]) await test(`${scenario} with select value="${value}"`, async (host, renderer) => {
      const r = renderer();
      const edits: string[] = [];
      const draft = {onEdit: ({value}: {value: string}) => { edits.push(value); }};
      let current = attributeSelect("b", draft);
      r.commit(r.prepare(current));
      const select = host.querySelector("select")!;
      const render = (value: string, expected: string) => {
        const next = attributeSelect(value, draft);
        renderUpdate(r, sparse, current, next);
        current = next;
        equal(select.value, expected, "Live selection after reset");
        equal(r.inspectDrafts().inputs[0].value, expected, "Draft after reset");
      };
      select.value = "a";
      select.dispatchEvent(new Event("change", {bubbles: true}));
      equal(JSON.stringify(edits), '["a"]', "The edit reaches the draft handler");
      equal(r.inspectDrafts().inputs[0].revision, 1n, "The edit advances the revision");
      if (cancelled) select.form!.addEventListener("reset", event => event.preventDefault());
      select.form!.reset();
      equal(select.value, cancelled ? "a" : "b", "Native reset result");
      const checkReset = () => {
        equal(JSON.stringify(edits), cancelled ? '["a"]' : '["a","b"]', "Only a completed reset emits one edit");
        equal(r.inspectDrafts().inputs[0].revision, cancelled ? 1n : 2n, "Each edit advances the revision once");
      };
      render(value, cancelled ? "a" : value);
      checkReset();
      await tick();
      checkReset();
      render("b", cancelled ? "a" : "b");
      render("a", "a");
    });

    await test(`${scenario} of a managed select`, async (host, renderer) => {
      const r = renderer();
      const observations: Observation[] = [];
      const view = (value: string, title: string) => element("form", [
        managedSelect("choice", value, observations),
      ], {properties: {title}});
      const before = view("b", "before");
      const after = view("b", "after");
      r.commit(r.prepare(view("a", "initial")));
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      equal(select.value, "b", "The binding moves away from the initial default");
      if (cancelled) select.form!.addEventListener("reset", event => event.preventDefault());
      select.form!.reset();
      equal(select.value, cancelled ? "b" : "a", "Native reset result");
      renderUpdate(r, sparse, before, after);
      const checkReset = () => {
        equal(select.value, cancelled ? "b" : "a", "The intervening frame preserves the native selection");
        equal(r.inspectDrafts().inputs[0].value, select.value, "The draft matches the live selection");
        equal(observations.length, cancelled ? 0 : 1, "Only a completed reset delivers one observation");
        if (!cancelled) {
          equal(observations[0].kind, "reset", "The observation describes the reset");
          equal(observations[0].serial, 1n, "The reset advances the serial once");
          equal(observations[0].snapshot.value, "a", "The reset reports the initial default");
          equal(JSON.stringify(observations[0].snapshot.selectedValues), '["a"]', "The reset reports the selected option");
        }
      };
      checkReset();
      await tick();
      checkReset();
    });
  }

  await test("an immediate sparse render delivers one form reset with retained selects", async (host, renderer) => {
    const batches: string[][] = [];
    const individual: Observation[] = [];
    const view = (value: string) => element("form", [
      managedSelect("first", value, individual), managedSelect("second", value, individual),
    ], {form: {identity: "choices", mode: "intercept", handler(input: FormObservation) {
        batches.push(input.controls.map(item => item.observation.snapshot.value));
      }}});
    const r = renderer();
    r.commit(r.prepare(view("a")));
    r.commit(r.prepare(view("b")));
    const pending = r.prepare({kind: "patch", patch: {kind: "keep"}});
    host.querySelector("form")!.reset();
    r.commit(pending);
    equal(JSON.stringify(batches), '[["a","a"]]', "The form receives both reset selections together");
    equal(r.inspectDrafts().inputs.map(input => input.value).join(), "a,a", "Retained drafts reflect the reset");
    await tick();
    equal(batches.length, 1, "The timer does not repeat the batch");
    equal(individual.length, 0, "The form handles the reset for both controls");
    const first = host.querySelector("select")!;
    first.form!.reset();
    first.value = "b";
    first.dispatchEvent(new Event("change", {bubbles: true}));
    r.commit(r.prepare({kind: "patch", patch: {kind: "keep"}}));
    equal(JSON.stringify(batches[1]), '["a"]', "Only the untouched sibling joins the reset batch");
    equal(individual[0].serial, 2n, "The edit follows the first reset");
  });

  await test("reset works across a hydration boundary inside a shadow root", host => {
    const root = host.attachShadow({mode: "closed"});
    const form = document.createElement("form");
    const mount = document.createElement("div");
    root.append(form);
    form.append(mount);
    mount.innerHTML = '<select name="choice" value="b"><option value="a"></option><option value="b" selected></option></select>';
    const select = mount.querySelector("select")!;
    const tracker = createEarlyFormTracker(mount);
    const r = createRenderer(mount);
    try {
      const edit = (value: string) => {
        select.value = value;
        select.dispatchEvent(new Event("change", {bubbles: true}));
      };
      edit("a");
      form.reset();
      const view = attributeSelect("b").children[0];
      r.commitHydration(r.prepareHydration(r.preflightHydration(view, {tracker}), view));
      tracker.dispose();
      r.commit(r.prepare(attributeSelect("a").children[0]));
      equal(select.value, "a", "The enclosing form reset cleared the early edit");
      edit("b");
      form.reset();
      r.commit(r.prepare(view));
      equal(select.value, "b", "A completed reset in a shadow root clears the mounted edit");
    } finally { tracker.dispose(); r.dispose(); }
  });

  await test("deferred reset handling preserves edits made after reset", async (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(attributeSelect("b")));
    const select = host.querySelector("select")!;
    select.form!.reset();
    for (const value of ["a", "b"]) {
      select.value = value;
      select.dispatchEvent(new Event("input", {bubbles: true}));
    }
    await tick();
    r.commit(r.prepare(attributeSelect("a")));
    equal(select.value, "b", "The later edit stays dirty");
  });

  for (const sparse of [true, false]) for (const mode of ["initial", "edited", "duplicate"]) {
    await test(`${sparse ? "sparse" : "full"} renders preserve ${mode} attribute-only selection through Wasm activation`, async (host, renderer) => {
      const duplicate = mode === "duplicate";
      const view = (value?: string) => element("form", [element("select", [
        element("option", [], {attributes: [{name: "value", value: "a"}], properties: {selected: true}}),
        element("option", [], {attributes: [{name: "value", value: "b"}]}),
        ...(duplicate ? [element("option", [], {attributes: [{name: "value", value: "b"}]})] : []),
      ], {attributes: [{name: "name", value: "choice"}, {name: "multiple", value: ""},
        ...(value === undefined ? [] : [{name: "value", value}])]})]);
      host.innerHTML = '<form><select name="choice" multiple value="b"><option value="a"></option>' +
        '<option value="b" selected></option>' + (duplicate ? '<option value="b"></option>' : '') + '</select></form>';
      const select = host.querySelector("select")!;
      const [first, second, third] = select.options;
      const check = (stage: string, selected: HTMLOptionElement | null) => {
        equal(host.querySelector("select"), select, `${stage} retains the select`);
        equal(select.selectedOptions.item(0), selected, `${stage} selected option`);
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), JSON.stringify(selected ? [selected.value] : []),
          `${stage} submission`);
      };
      const r = renderer({deferResources: true});
      let current = view("b");
      if (duplicate) select.selectedIndex = 2;
      r.commitHydration(r.prepareHydration(r.preflightHydration(current, {drafts: "adopt"}), current));
      check("Hydration", duplicate ? third : second);
      if (mode === "edited") {
        select.value = "a";
        select.dispatchEvent(new Event("change", {bubbles: true}));
      }
      const chosen = mode === "edited" ? first : duplicate ? third : second;
      r.activateResources(current);
      check("Activation", chosen);
      const render = (value?: string) => {
        const next = view(value);
        renderUpdate(r, sparse, current, next);
        current = next;
      };
      if (mode === "edited") {
        render("a");
        check("Attribute matches edit", first);
        render("b");
        check("Attribute diverges from edit", first);
      }
      for (let i = 0; i < 2; i++) {
        render("b");
        check("Render", chosen);
      }
      if (mode === "edited") {
        select.selectedIndex = -1;
        render("b");
        check("Cleared selection", null);
        select.form!.reset();
        check("Reset", second);
        await tick();
        render("a");
        check("Changed attribute after reset", first);
      } else if (mode === "initial") {
        render("a");
        check("Changed attribute", first);
        render("b");
        check("Restored attribute", second);
        render();
        check("Removed attribute", first);
        render("b");
        check("Added attribute", second);
      }
    });
  }

  await test("a sparse attribute-only select update refreshes the draft before the next edit", (host, renderer) => {
    const edits: string[] = [];
    const draft = {onEdit: ({value}: {value: string}) => { edits.push(value); }};
    const options = ["a", "b"].map(value => element("option", [], {attributes: [{name: "value", value}]}));
    const view = (value: string) => element("select", options, {attributes: [{name: "value", value}], draft});
    const r = renderer();
    const before = view("b");
    r.commit(r.prepare(before));
    const select = host.querySelector("select")!;
    r.commit(r.prepare({kind: "patch", patch: diffWasmView(before, view("a"))}));
    const input = r.inspectDrafts().inputs[0];
    equal(select.value, "a", "The pristine selection follows the attribute");
    equal(input.value, "a", "Draft value follows the attribute");
    equal(JSON.stringify(input.selectedValues), '["a"]', "Draft options follow the attribute");
    equal(edits.length, 0, "Rendering does not emit an edit");
    select.value = "b";
    select.dispatchEvent(new Event("input", {bubbles: true}));
    equal(JSON.stringify(edits), '["b"]', "Returning to the original choice emits an edit");
  });

  for (const focused of [false, true]) for (const properties of [{value: "a"}, {selectedIndex: 0}]) {
    await test(`${focused ? "focused " : ""}select ${Object.keys(properties)[0]} overrides option properties on hydration and updates`, (host, renderer) => {
      const r = renderer();
      const options = ["a", "b"].map(value => element("option", [], {
        attributes: [{name: "value", value}], properties: {selected: true},
      }));
      const view = element("form", [element("select", [element("optgroup", options)], {
        attributes: [{name: "name", value: "choice"}, {name: "multiple", value: ""}], properties,
      })]);
      host.innerHTML = '<form><select name="choice" multiple><optgroup><option value="a" selected></option>' +
        `<option value="b"${"selectedIndex" in properties ? " selected" : ""}></option></optgroup></select></form>`;
      const form = host.querySelector("form")!;
      const select = host.querySelector("select")!;
      if (focused) {
        select.focus();
        equal(document.activeElement, select, "The select has focus before hydration");
        const tracker = createEarlyFormTracker(host);
        try { equal(tracker.snapshot(select).composition, "inactive", "A focused select cannot compose text"); }
        finally { tracker.dispose(); }
      }
      const check = (stage: string) => {
        equal(host.querySelector("select"), select, `${stage} retains the select`);
        equal(JSON.stringify([...select.selectedOptions].map(option => option.value)), '["a"]', `${stage} selection`);
        equal(JSON.stringify(new FormData(form).getAll("choice")), '["a"]', `${stage} submission`);
      };
      r.commitHydration(r.prepareHydration(r.preflightHydration(view), view));
      check("Hydration");
      equal(select.options[0].defaultSelected, "value" in properties, "Only the parent value supplies a reset default");
      equal(select.options[1].defaultSelected, false, "The second option has no default");
      if (focused) {
        equal(document.activeElement, select, "Hydration retains focus");
        equal(r.inspectDrafts().inputs[0].composing, false, "Select focus does not start text composition");
      }
      for (let i = 0; i < 2; i++) {
        r.commit(r.prepare(view));
        check("Render");
      }
      const group = {kind: "element", children: options.map(({properties}) => ({kind: "element", properties, children: []}))};
      for (const fields of [{properties}, {}]) {
        r.commit(r.prepare({kind: "patch", patch: {kind: "element", children: [
          {kind: "element", ...fields, children: [group]},
        ]}}));
        check("Sparse patch");
      }
    });
  }

  for (const sparse of [true, false]) for (const hydrated of [false, true]) {
    await test(`${sparse ? "sparse" : "full"} updates follow ${hydrated ? "hydrated" : "mounted"} managed values when unkeyed options swap`, (host, renderer) => {
      const r = renderer();
      const binding = selectBinding("choice", "a");
      const view = (values: string[]) => element("form", [element("select", values.map(value =>
        element("option", [], {attributes: [{name: "value", value}]})),
        {attributes: [{name: "name", value: "choice"}, {name: "multiple", value: ""}], control: binding})]);
      const before = view(["a", "b"]);
      const after = view(["b", "a"]);
      if (hydrated) {
        host.innerHTML = `<form><!--${hydrationMarker("control", ["choice"])}--><select name="choice" multiple>` +
          '<option value="a" selected></option><option value="b"></option></select></form>';
        r.commitHydration(r.prepareHydration(r.preflightHydration(before, {drafts: "adopt"}), before));
      } else r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      const [first, second] = select.options;
      renderUpdate(r, sparse, before, after);
      equal(select.options[0], first, "First option is retained");
      equal(select.options[1], second, "Second option is retained");
      equal(select.selectedOptions[0], second, "Selection follows the managed value");
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["a"]', "Managed submission after swap");
      select.value = "b";
      select.dispatchEvent(new Event("change", {bubbles: true}));
      renderUpdate(r, sparse, after, before);
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["b"]', "Pending edit survives the reverse swap");
    });
  }

  for (const sparse of [true, false]) {
    const path = sparse ? "sparse" : "full";
    for (const sizeProperty of [false, true]) for (const multipleProperty of [false, true]) {
      await test(`a ${path} switch between size ${sizeProperty ? "property" : "attribute"} and multiple ${multipleProperty ? "property" : "attribute"} retains an empty list`, (host, renderer) => {
        const r = renderer();
        const options = ["a", "b"].map(label => element("option", [text(label)]));
        const view = (multiple: boolean) => {
          const property = multiple ? multipleProperty : sizeProperty;
          const name = multiple ? "multiple" : "size";
          return element("form", [element("select", options, {
            attributes: [{name: "name", value: "choice"}, ...(property ? [] : [{name, value: multiple ? "" : "2"}])],
            properties: property ? {[name]: multiple ? true : 2} : undefined,
          })]);
        };
        let before = view(false);
        r.commit(r.prepare(before));
        const select = host.querySelector("select")!;
        equal(select.selectedIndex, -1, "The list starts unselected");
        for (const multiple of [true, false]) {
          const after = view(multiple);
          renderUpdate(r, sparse, before, after);
          equal(host.querySelector("select"), select, "The list is retained");
          equal(select.multiple, multiple, "Multiple mode follows the view");
          equal(select.size, multiple ? 0 : 2, "Size follows the view");
          equal(JSON.stringify(new FormData(select.form!).getAll("choice")), "[]", "Neither list mode selects an option");
          before = after;
        }
      });
    }

    for (const mode of ["multiple", "size"]) for (const source of ["attribute", "property"]) {
      await test(`a ${path} ${mode} ${source} removal preserves explicit empty selections`, (host, renderer) => {
        const r = renderer();
        const options = ["a", "b"].map(label => element("option", [text(label)]));
        const fields: Pick<ElementView, "attributes" | "properties" | "control">[] = [
          {attributes: [{name: "value", value: "missing"}]},
          {properties: {value: "missing"}},
          {properties: {selectedIndex: -1}},
          {control: selectBinding("choice", "")},
        ];
        const view = (enabled: boolean) => element("form", fields.map(({attributes, properties, control}) =>
          element("select", options, {
            attributes: [{name: "name", value: "choice"}, ...(attributes ?? []),
              ...(enabled && source === "attribute" ? [{name: mode, value: mode === "size" ? "2" : ""}] : [])],
            properties: enabled && source === "property" ? {...properties, [mode]: mode === "size" ? 2 : true} : properties,
            control,
          })));
        const before = view(true), after = view(false);
        r.commit(r.prepare(before));
        const form = host.querySelector("form")!;
        const selects = [...form.querySelectorAll("select")];
        equal(new FormData(form).getAll("choice").length, 0, "All selections start empty");
        renderUpdate(r, sparse, before, after);
        equal(JSON.stringify(new FormData(form).getAll("choice")), "[]", "No dropdown submits an automatic selection");
        for (const select of selects) {
          equal(select.form, form, "The select is retained");
          equal(select.multiple, false, "The select is single");
          equal(select.size, 0, "The select uses its default size");
          equal(select.selectedIndex, -1, "Both enabled options remain unselected");
        }
      });
    }

    await test(`a ${path} size attribute change cannot override a retained select size`, (host, renderer) => {
      const r = renderer();
      const properties = {size: 2};
      const options = ["a", "b"].map(label => element("option", [text(label)]));
      const view = (size?: string) => element("form", [element("select", options, {properties,
        attributes: [{name: "name", value: "choice"}, ...(size ? [{name: "size", value: size}] : [])]})]);
      let before = view("2");
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      equal(select.selectedIndex, -1, "The list starts empty");
      const changes = new MutationObserver(() => {});
      changes.observe(select, {attributeFilter: ["size"]});
      for (const after of [view(), view("1")]) {
        renderUpdate(r, sparse, before, after);
        equal(host.querySelector("select"), select, "The select is retained");
        equal(select.size, 2, "The property keeps the display size");
        equal(select.getAttribute("size"), "2", "The reflected attribute follows the property");
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), "[]", "No option was selected");
        equal(changes.takeRecords().length, 0, "The size never changes transiently");
        before = after;
      }
      changes.disconnect();
      const released = element("form", [element("select", options, {attributes: before.children[0].attributes})]);
      renderUpdate(r, sparse, before, released);
      equal(select.size, 1, "Removing the property exposes the retained size attribute");
    });

    await test(`a ${path} attribute removal keeps both unmanaged options selected`, (host, renderer) => {
      const r = renderer();
      const properties = {multiple: true};
      const options = ["a", "b"].map(label => element("option", [text(label)], {
        attributes: [{name: "selected", value: ""}],
      }));
      const view = (multiple: boolean) => element("form", [element("select", options, {
        attributes: [{name: "name", value: "choice"}, ...(multiple ? [{name: "multiple", value: ""}] : [])],
        properties,
      })]);
      const before = view(true), after = view(false);
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      equal(select.selectedOptions.length, 2, "Both options start selected");
      equal(select.getAttribute("multiple"), "", "The property supplies the reflected boolean attribute");
      renderUpdate(r, sparse, before, after);
      equal(host.querySelector("select"), select, "The select is retained");
      equal(select.getAttribute("multiple"), "", "The reflected attribute remains present");
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["a","b"]', "Both selections survive");
    });

    await test(`a ${path} update cannot temporarily enable a select with multiple set to false`, (host, renderer) => {
      const r = renderer();
      const properties = {multiple: false};
      const attributes = [{name: "multiple", value: "multiple"}];
      const before = element("select", [], {properties});
      const after = element("select", [], {properties, attributes});
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      const changes = new MutationObserver(() => {});
      changes.observe(select, {attributeFilter: ["multiple"]});
      renderUpdate(r, sparse, before, after);
      equal(changes.takeRecords().length, 0, "The conflicting attribute never reaches the DOM");
      changes.disconnect();
      const released = element("select", [], {attributes});
      renderUpdate(r, sparse, after, released);
      equal(select.getAttribute("multiple"), "multiple", "Removing the property exposes the retained attribute");
    });

    await test(`a ${path} option update keeps a pristine managed selection before enabling multiple`, (host, renderer) => {
      const r = renderer(), control = selectBinding("choice", "b");
      const option = (disabled: boolean) => element("option", [text("b")], {properties: {disabled}});
      const view = (options: ElementView[], multiple = false) =>
        element("form", [element("select", options, {properties: {name: "choice", multiple}, control})]);
      const options = [option(true), option(false)];
      const before = view([option(false)]), single = view(options);
      const submitted = () => JSON.stringify(new FormData(host.querySelector("form")!).getAll("choice"));
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      const first = select.options[0];
      renderUpdate(r, sparse, before, single);
      equal(select.options[0], first, "The original option is retained");
      equal(first.disabled, true, "The original option is disabled");
      const choice = submitted();
      equal(choice, '["b"]', "The enabled duplicate submits");
      equal(select.selectedIndex, 1, "The last match is selected");
      renderUpdate(r, sparse, single, view(options, true));
      equal(select.selectedOptions.length, 2, "Both matches are selected in multiple mode");
      equal(submitted(), choice, "Only the enabled match submits");
      r.dispose();
      const fresh = renderer();
      fresh.commit(fresh.prepare(single));
      equal(submitted(), choice, "A fresh single select submits the same choice");
    });

    for (const multiple of [false, true]) {
      await test(`a ${path} blur acknowledgement selects all declared duplicates on a ${multiple ? "multiple" : "single"} select`, (host, renderer) => {
        const r = renderer(), observations: Observation[] = [];
        const options = ["a", "b", "b"].map(value => element("option", [text(value)]));
        const view = (multiple: boolean, control: NonNullable<ElementView["control"]>, children = options) =>
          element("form", [element("select", children, {properties: {name: "choice", multiple}, control})]);
        const before = view(multiple, selectBinding("choice", "a", observations));
        r.commit(r.prepare(before));
        const select = host.querySelector("select")!;
        select.dispatchEvent(new Event("blur"));
        equal(observations[0].snapshot.selectedValues.join(), "a", "Blur observes the initial selection");
        const control = {...selectBinding("choice", "b"), serial: observations[0].serial};
        const after = view(true, control);
        renderUpdate(r, sparse, before, after);
        equal(select.selectedOptions.length, 2, "Both matches are selected");
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["b","b"]', "Both matches submit");
        renderUpdate(r, sparse, after, view(true, control, [...options, element("option", [text("b")])]));
        equal(select.selectedOptions.length, 3, "A pristine selection includes a new match");
      });
    }

    await test(`a ${path} blur acknowledgement in DOM order selects every match on a pristine select`, (host, renderer) => {
      const r = renderer(), observations: Observation[] = [];
      const option = (value: string, disabled = false) => element("option", [text(value)], {properties: {disabled}});
      const binding = selectBinding("choice", "a", observations);
      const before = element("select", [option("b"), option("a")], {properties: {name: "choice", multiple: true},
        control: {...binding, snapshot: {...binding.snapshot, selectedValues: ["a", "b"]}}});
      r.commit(r.prepare(element("form", [before])));
      const select = host.querySelector("select")!, original = select.options[0];
      select.dispatchEvent(new Event("blur"));
      const {serial, snapshot} = observations[0];
      equal(snapshot.selectedValues.join(), "b,a", "Blur reports DOM order");
      const after = {...before, children: [option("b", true), option("a"), option("b")], control: {...binding, serial, snapshot}};
      renderUpdate(r, sparse, element("form", [before]), element("form", [after]));
      assert(select.options[0] === original && original.disabled, "The original match is disabled in place");
      equal(select.selectedOptions.length, 3, "All matching options are selected");
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["a","b"]', "Both enabled matches submit");
    });

    await test(`a ${path} change acknowledgement keeps the first chosen duplicate`, (host, renderer) => {
      const r = renderer(), edits: Observation[] = [];
      const before = element("select", ["a", "b", "b"].map(value => element("option", [text(value)])),
        {control: selectBinding("choice", "a", edits)});
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!, chosen = select.options[1];
      select.selectedIndex = 1;
      select.dispatchEvent(new Event("change", {bubbles: true}));
      equal(edits[0].snapshot.selectedValues.join(), "b", "The edit observes one match");
      renderUpdate(r, sparse, before, {...before, control: {...selectBinding("choice", "b"), serial: edits[0].serial}});
      equal(select.selectedOptions[0], chosen, "The acknowledgement keeps the chosen option");
    });

    for (const observed of [false, true]) {
      await test(`a ${path} option update preserves an ${observed ? "acknowledged" : "unobserved"} duplicate choice`, (host, renderer) => {
        const r = renderer(), edits: Observation[] = [];
        const binding = selectBinding("choice", observed ? "a" : "b", edits);
        const view = (values: string[], control = binding) =>
          element("select", values.map(value => element("option", [text(value)])), {control});
        const before = view(["a", "b", "b"]);
        r.commit(r.prepare(before));
        const select = host.querySelector("select")!;
        const chosen = select.options[1];
        select.selectedIndex = 1;
        if (observed) select.dispatchEvent(new Event("change", {bubbles: true}));
        const control = observed ? {...binding, serial: edits[0].serial, snapshot: edits[0].snapshot} : binding;
        renderUpdate(r, sparse, before, view(["a", "b", "b", "b"], control));
        equal(select.selectedOptions[0], chosen, "The edit keeps the chosen option instead of the last match");
      });
    }

    for (const wasMultiple of [true, false]) for (const edited of [false, true]) {
      await test(`a ${path} update switches ${edited ? "edited" : "pristine"} managed duplicates to ${wasMultiple ? "single" : "multiple"}`, (host, renderer) => {
        const r = renderer(), control = selectBinding("choice", "b");
        const options = [element("option", [text("b")], {properties: {disabled: wasMultiple && !edited}}), element("option", [text("b")])];
        const view = (multiple: boolean) => element("form", [element("select", options, {properties: {name: "choice", multiple}, control})]);
        const before = view(wasMultiple);
        r.commit(r.prepare(before));
        const select = host.querySelector("select")!;
        equal(select.selectedOptions.length, wasMultiple ? 2 : 1, "Initial duplicate selection");
        if (edited) {
          select.selectedIndex = 0;
          select.dispatchEvent(new Event("change", {bubbles: true}));
        }
        renderUpdate(r, sparse, before, view(!wasMultiple));
        equal(select.multiple, !wasMultiple, "The mode changes in place");
        equal(select.selectedIndex, wasMultiple && !edited ? 1 : 0, "The expected duplicate is selected");
        const expected = wasMultiple || edited ? '["b"]' : '["b","b"]';
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), expected, "Duplicate submission");
      });
    }

    await test(`a ${path} update can replace the multiple property with an attribute`, (host, renderer) => {
      const r = renderer();
      const control = selectBinding("choice", "a");
      const options = ["a", "a"].map(label => element("option", [text(label)]));
      const name = {name: "name", value: "choice"};
      const before = element("form", [element("select", options, {attributes: [name], properties: {multiple: true}, control})]);
      const after = element("form", [element("select", options, {attributes: [name, {name: "multiple", value: ""}], control})]);
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      equal(select.selectedOptions.length, 2, "Both duplicates start selected");
      renderUpdate(r, sparse, before, after);
      equal(host.querySelector("select"), select, "The managed select is retained");
      equal(select.multiple, true, "The replacement attribute supplies the mode");
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["a","a"]', "Both duplicates are submitted");
    });
  }

  await test("a retained multiple property preserves duplicate submissions after sparse attribute removal", (host, renderer) => {
    const r = renderer();
    const properties = {multiple: true};
    const control = selectBinding("choice", "a");
    const options = ["a", "a"].map(label => element("option", [text(label)]));
    const view = (multiple: boolean) => element("form", [element("select", options, {
      attributes: [{name: "name", value: "choice"}, ...(multiple ? [{name: "multiple", value: ""}] : [])],
      properties, control,
    })]);
    const before = view(true);
    r.commit(r.prepare(before));
    const select = host.querySelector("select")!;
    equal(select.selectedOptions.length, 2, "Both duplicates start selected");
    r.commit(r.prepare({kind: "patch", patch: diffWasmView(before, view(false))}));
    equal(select.multiple, true, "The retained property keeps multiple selection enabled");
    equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["a","a"]', "Both duplicates are submitted");
  });

  await test("a declarative multiple selection keeps every matching option across renders", (host, renderer) => {
    const r = renderer();
    const observations: Observation[] = [];
    const binding = selectBinding("choice", "a", observations);
    const view = (label: string, control = binding) => element("form", [element("select", [label, "second"].map(value =>
      element("option", [text(value)], {attributes: [{name: "value", value: "a"}]})),
      {attributes: [{name: "name", value: "choice"}, {name: "multiple", value: ""}], control})]);
    const before = view("first");
    r.commit(r.prepare(before));
    const select = host.querySelector("select")!;
    const check = (stage: string) => equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["a","a"]', stage);
    check("Mount");
    r.commit(r.prepare(before));
    check("Full render");
    r.commit(r.prepare({kind: "patch", patch: diffWasmView(before, view("renamed"))}));
    equal(select.options[0].label, "renamed", "The label changes in place");
    check("Sparse label update");
    select.options[0].selected = false;
    select.dispatchEvent(new Event("change", {bubbles: true}));
    const [edit] = observations;
    const acknowledged = {...binding, serial: edit.serial, snapshot: edit.snapshot};
    r.commit(r.prepare(view("edited", acknowledged)));
    equal(select.selectedIndex, 1, "Acknowledging the same value retains only the edited duplicate");
    r.commit(r.prepare(view("replaced", {...acknowledged, externalRevision: 1n})));
    check("Explicit replacement");
  });

  for (const sparse of [true, false]) {
    await test(`a ${sparse ? "sparse" : "full"} reset acknowledgement retains the selected disabled single-select duplicate`, (host, renderer) => {
      const r = renderer();
      const observations: Observation[] = [];
      const binding = selectBinding("choice", "b", observations);
      const view = (control = binding) => element("form", [element("select", [
        element("option", [text("b")], {attributes: [{name: "disabled", value: ""}, {name: "selected", value: ""}]}),
        element("option", [text("b")]),
      ], {properties: {name: "choice"}, control})]);
      const before = view();
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      const form = select.form!;
      equal(select.selectedIndex, 1, "The managed selection starts on the enabled duplicate");
      form.reset();
      equal(select.selectedIndex, 0, "Reset selects the disabled default");
      equal(JSON.stringify(new FormData(form).getAll("choice")), "[]", "The disabled default cannot submit");
      r.flushPendingResets();
      const [reset] = observations;
      equal(reset.kind, "reset", "The control reports the reset");
      const after = view({...binding, serial: reset.serial, snapshot: reset.snapshot});
      renderUpdate(r, sparse, before, after);
      equal(select.selectedIndex, 0, "The acknowledgement retains the selected option");
      equal(JSON.stringify(new FormData(form).getAll("choice")), "[]", "The enabled duplicate stays unselected");
    });

    await test(`a ${sparse ? "sparse" : "full"} acknowledgement keeps the disabled duplicate selected alone`, (host, renderer) => {
      const r = renderer();
      const observations: Observation[] = [];
      const binding = selectBinding("choice", "b", observations);
      const view = (control = binding) => element("form", [element("select", [true, false].map(disabled =>
        element("option", [text("b")], {properties: {disabled}})), {properties: {name: "choice", multiple: true}, control})]);
      const before = view();
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      const [disabled, enabled] = select.options;
      equal(select.selectedOptions.length, 2, "Both duplicates start selected");
      enabled.selected = false;
      select.dispatchEvent(new Event("change", {bubbles: true}));
      const [edit] = observations;
      equal(JSON.stringify(edit.snapshot.selectedValues), '["b"]', "Only the disabled value remains");
      const after = view({...binding, serial: edit.serial, snapshot: edit.snapshot});
      renderUpdate(r, sparse, before, after);
      assert(disabled.selected && !enabled.selected, "The acknowledgement respects the deselection");
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), "[]", "The disabled option cannot submit");
    });

    await test(`${sparse ? "sparse" : "full"} acknowledgement reserves unchanged selected options`, (host, renderer) => {
      const r = renderer();
      const observations: Observation[] = [];
      const binding = selectBinding("choice", "", observations);
      const view = (changed: boolean, control = binding) => element("form", [element("select", [{
        kind: "keyed" as const, identity: "options", children: [
          {key: "first", view: element("option", [], {properties: {value: changed ? "b" : "a", disabled: changed}})},
          {key: "second", view: element("option", [], {properties: {value: "b"}})},
        ],
      }], {attributes: [{name: "name", value: "choice"}, {name: "multiple", value: ""}], control})]);
      const before = view(false);
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      const [first, second] = select.options;
      first.selected = second.selected = true;
      select.dispatchEvent(new Event("change", {bubbles: true}));
      const [edit] = observations;
      equal(JSON.stringify(edit.snapshot.selectedValues), '["a","b"]', "The user selects both options");
      const after = view(true, {...binding, serial: edit.serial, snapshot: edit.snapshot});
      renderUpdate(r, sparse, before, after);
      assert(first.disabled && first.value === "b" && !first.selected, "The changed option loses its selection");
      equal(select.selectedOptions[0], second, "The unchanged option remains selected");
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["b"]', "The enabled option is submitted");
    });
  }

  for (const sparse of [true, false]) for (const scenario of ["reorder", "delay", "remove"]) {
    const remove = scenario === "remove";
    const change = remove ? "removal and keyed reordering" : "keyed reordering";
    const timing = scenario === "delay" ? "after" : "during";
    await test(`${sparse ? "sparse" : "full"} acknowledgement ${timing} ${change} preserves duplicate selections`, (host, renderer) => {
      const r = renderer();
      const observations: Observation[] = [];
      const binding = selectBinding("choice", "", observations);
      const view = (order: string[], control = binding) => element("form", [element("select", [{
        kind: "keyed" as const, identity: "options", children: order.map(key => ({
          key, view: element("option", [text(key)], {attributes: [{name: "value", value: key === "b" ? "b" : "a"}]}),
        })),
      }], {attributes: [{name: "name", value: "choice"}, {name: "multiple", value: ""}], control})]);
      let before = view(["first", "second", "b"]);
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      const [first, second, b] = select.options;
      second.selected = b.selected = true;
      select.dispatchEvent(new Event("change", {bubbles: true}));
      const [edit] = observations;
      equal(edit.serial, 1n, "The change advances the serial");
      equal(JSON.stringify(edit.snapshot.selectedValues), '["a","b"]', "The edit captures one duplicate");
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["a","b"]', "Pending selection");
      const render = (control: typeof binding) => {
        const after = view(remove ? ["second", "first"] : ["b", "first", "second"], control);
        renderUpdate(r, sparse, before, after);
        before = after;
        if (!remove) equal(select.options[0], b, "The selected b moves to the front");
        equal(select.options[1], first, "The first a is retained");
        equal(select.options[remove ? 0 : 2], second, "The second a is retained");
        assert(!first.selected && second.selected, "Only the selected duplicate survives");
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), remove ? '["a"]' : '["b","a"]', "Submission follows the new order");
      };
      if (scenario === "delay") render(binding);
      const acknowledged = {...binding, serial: edit.serial, snapshot: edit.snapshot};
      render(acknowledged);
      render(acknowledged);
    });
  }

  for (const sparse of [true, false]) {
    await test(`${sparse ? "sparse" : "full"} updates retain the selected duplicate option`, (host, renderer) => {
      const r = renderer();
      const binding = selectBinding("choice", "a");
      const option = (label: string) => element("option", [text(label)], {attributes: [{name: "value", value: "a"}]});
      const view = (label: string, properties: ElementView["properties"] = {}, replace = false) => element("form", [element("select", [
        option(label), replace ? element("optgroup", [option("new"), option("extra")]) : option("second"),
      ], {attributes: [{name: "name", value: "choice"}, {name: "multiple", value: ""}], properties, control: binding})]);
      let before = view("first", {selectedIndex: 1});
      r.commit(r.prepare(before));
      const select = host.querySelector("select")!;
      const [first, second] = select.options;
      select.selectedIndex = 1;
      for (const after of [view("renamed"), view("renamed", {selectedIndex: 0}), view("renamed", {selectedIndex: -1}),
        view("renamed", {value: "a"}), view("renamed", {value: "b"}), view("renamed")]) {
        renderUpdate(r, sparse, before, after);
        equal(select.options[0], first, "The first option is retained");
        equal(first.label, "renamed", "The option label changed");
        equal(select.options[1], second, "The second option is retained");
        equal(first.selected, false, "The duplicate stays unselected");
        equal(second.selected, true, "The selected option retains its selection");
        equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["a"]', "Only one duplicate is submitted");
        before = after;
      }
      const replaced = view("renamed", {}, true);
      renderUpdate(r, sparse, before, replaced);
      equal(select.options[0], first, "The first option survives replacement of its sibling");
      equal(first.selected, false, "Replacement leaves the retained duplicate unselected");
      equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["a"]', "One replacement inherits the selection");
    });
  }

  await test("sparse option updates preserve an unchanged managed selection", (host, renderer) => {
    const r = renderer();
    const binding = selectBinding("choice", "a");
    const view = (selected: boolean, control = binding) => element("form", [element("select", [
      element("option", [], {attributes: [{name: "value", value: "a"}]}),
      element("option", [], {attributes: [{name: "value", value: "b"}], properties: {selected}}),
    ], {attributes: [{name: "name", value: "choice"}, {name: "multiple", value: ""}], control})]);
    const before = view(false);
    const after = view(true);
    r.commit(r.prepare(before));
    const select = host.querySelector("select")!;
    r.commit(r.prepare({kind: "patch", patch: diffWasmView(before, after)}));
    equal(host.querySelector("select"), select, "The patch retains the managed select");
    equal(JSON.stringify([...select.selectedOptions].map(option => option.value)), '["a"]', "Managed selection");
    equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["a"]', "Managed submission");
    const changed = view(false, {...binding, snapshot: {...binding.snapshot, value: "b", selectedValues: ["b"]}});
    r.commit(r.prepare({kind: "patch", patch: diffWasmView(after, changed)}));
    equal(JSON.stringify(new FormData(select.form!).getAll("choice")), '["b"]', "A new parent selection takes effect");
  });

  const radio = (value: string, checked: boolean, source?: string, name = "choice") => element("input", [], {
    attributes: [{name: "type", value: "radio"}, {name: "name", value: name}, {name: "value", value},
      ...(source === "attribute" ? [{name: "checked", value: ""}] : [])],
    properties: source === "defaultChecked" ? {defaultChecked: true} : undefined,
    control: {identity: value, serial: 0n, revision: 0n, handler: () => null,
      snapshot: {kind: "checked" as const, value, checked, selectedValues: [], selection: null, capabilities: null, composition: "inactive" as const}},
  });

  for (const sparse of [false, true]) for (const parent of ["form", "div"]) for (const source of ["attribute", "defaultChecked"]) {
    await test(`a ${sparse ? "sparse" : "full"} ${source} update preserves a managed radio peer in a ${parent}`, (host, renderer) => {
      const r = renderer();
      const a = radio("a", true), b = radio("b", false);
      const before = element(parent, [a, b]);
      const after = element(parent, [a, {...radio("b", false, source), control: b.control}]);
      r.commit(r.prepare(before));
      const [first, second] = host.querySelectorAll("input");
      const check = (selected: string) => {
        equal(first.checked, selected === "a", "Live checkedness of a");
        equal(second.checked, selected === "b", "Live checkedness of b");
        equal(r.inspectDrafts().inputs[0].checked, first.checked, "The first draft agrees with the group");
        equal(r.inspectDrafts().inputs[1].checked, second.checked, "The second draft agrees with the group");
        if (parent === "form") equal(JSON.stringify(new FormData(first.form!).getAll("choice")), JSON.stringify([selected]), "The checked radio submits");
        else equal(first.form, null, "The group has no form");
      };
      check("a");
      renderUpdate(r, sparse, before, after);
      equal(second.defaultChecked, true, "The new default is applied");
      check("a");
      const switched = element(parent, [radio("a", false), radio("b", true, source)]);
      renderUpdate(r, sparse, after, switched);
      check("b");
    });
  }

  for (const sparse of [false, true]) {
    for (const source of [undefined, "attribute", "defaultChecked"]) {
      const label = source === "attribute" ? "a checked attribute" : source ?? "no default";
      await test(`a ${sparse ? "sparse" : "full"} radio replacement with ${label} preserves the checked peer on rename`, async (host, renderer) => {
        const r = renderer(), observations: Observation[] = [];
        const a = radio("a", true);
        const view = (name: string, checked: boolean, serial = 0n, externalRevision = 0n) => {
          const b = radio("b", checked, source, name);
          return element("form", [a, {...b, control: {...b.control, serial, externalRevision,
            handler: (input: Observation) => { observations.push(input); }}}]);
        };
        const before = view("other", false), stale = view("other", true);
        r.commit(r.prepare(before));
        const [first, second] = host.querySelectorAll("input");
        assert(first.checked && !second.checked, "Only a starts checked");
        second.click();
        await tick();
        const latest = observations.at(-1)!;
        assert(latest.serial > 0n && latest.snapshot.checked, "The click advances the serial and checks b");
        renderUpdate(r, sparse, before, stale);
        assert(first.checked && second.checked, "The stale binding leaves both groups checked");
        renderUpdate(r, sparse, stale, view("choice", false, latest.serial, 1n));
        equal(host.querySelectorAll("input")[1], second, "The moving radio is retained");
        equal(second.name, "choice", "The radios share a group");
        equal(second.defaultChecked, source !== undefined, "The declared default is preserved");
        assert(first.checked && !second.checked, "Only a stays checked");
        equal(JSON.stringify(r.inspectDrafts().inputs.map(draft => draft.checked)), "[true,false]", "The drafts follow both radios");
        equal(JSON.stringify([...new FormData(first.form!)]), '[["choice","a"]]', "Only a submits");
      });
    }

    await test(`a delayed ${sparse ? "sparse" : "full"} radio acknowledgement cannot undo a second click`, (host, renderer) => {
      const r = renderer();
      const model = new Map<string, Observation>();
      const view = () => element("form", ["a", "b"].map(name => {
        const input = radio(name, name === "a");
        const edit = model.get(name);
        return {...input, control: {...input.control, serial: edit?.serial ?? 0n, snapshot: edit?.snapshot ?? input.control.snapshot,
          handler: (value: Observation) => { model.set(name, value); }}};
      }));
      const before = view();
      r.commit(r.prepare(before));
      const [first, second] = host.querySelectorAll("input");
      second.click();
      const delayed = view();
      const pending = model.get("b")!;
      equal(pending.snapshot.checked, true, "The first click selected b");
      first.click();
      const check = () => {
        assert(first.checked && !second.checked, "The last click selected a");
        equal(JSON.stringify(r.inspectDrafts().inputs.map(draft => draft.checked)), "[true,false]", "The drafts follow the last click");
        equal(JSON.stringify([...new FormData(first.form!)]), '[["choice","a"]]', "Only a submits");
      };
      check();
      renderUpdate(r, sparse, before, delayed);
      check();
      equal(model.get("a")!.snapshot.checked, true, "The model selected a");
      const correction = model.get("b")!;
      assert(correction.serial > pending.serial && correction.kind === "edit" && !correction.snapshot.checked,
        "The model receives a newer edit clearing b");
      const latest = view();
      renderUpdate(r, sparse, delayed, latest);
      check();
    });
  }

  const unmanagedRadio = (value: string, checked = true, name = "choice") =>
    ({...radio(value, checked, checked ? "attribute" : undefined, name), control: undefined});

  for (const field of ["name", "form"]) {
    await test(`a retained radio ${field} property keeps checked groups independent until removal`, (host, renderer) => {
      const r = renderer();
      const edits: boolean[] = [];
      const a = {...unmanagedRadio("a"), draft: {onEdit: (draft: DraftSnapshot) => { edits.push(draft.checked); }}};
      const b = unmanagedRadio("b");
      if (field === "form") b.attributes.push({name: "form", value: "choice"});
      const view = (properties?: ElementView["properties"]) => element("form", [a, {...b, properties}],
        {attributes: [{name: "id", value: "choice"}]});
      const before = view({[field]: "other"});
      r.commit(r.prepare(before));
      const [first, second] = host.querySelectorAll("input");
      r.commit(r.prepare(before));
      assert(first.checked && second.checked, "An identical render preserves both groups");
      assert(r.inspectDrafts().inputs.every(draft => draft.checked), "Both drafts remain checked");
      r.commit(r.prepare(view()));
      assert(!first.checked && !r.inspectDrafts().inputs[0].checked, "Rejoining the group clears its peer and draft");
      first.click();
      equal(edits.join(), "true", "The next click delivers one edit");
    });
  }

  for (const sparse of [false, true]) {
    await test(`a ${sparse ? "sparse" : "full"} radio rename after reset clears the removed default before joining the group`, (host, renderer) => {
      const r = renderer(), a = unmanagedRadio("a"), c = unmanagedRadio("c", false, "other");
      const before = element("form", [a, unmanagedRadio("b", true, "other"), c]);
      const after = element("form", [a, unmanagedRadio("b", false), c]);
      r.commit(r.prepare(before));
      const [first, second, third] = host.querySelectorAll("input");
      const form = first.form!;
      third.click();
      assert(first.checked && !second.checked && third.checked, "Clicking c unchecks b");
      assert(r.inspectDrafts().inputs[1].revision > 0n, "The peer edit advances b's revision");
      form.reset();
      r.flushPendingResets();
      assert(first.checked && second.checked && !third.checked, "Reset restores both groups");
      renderUpdate(r, sparse, before, after);
      equal(host.querySelectorAll("input")[1], second, "The renamed radio is retained");
      equal(second.name, "choice", "The radio joins the first group");
      assert(first.checked && !second.checked, "Only a remains checked");
      equal(JSON.stringify([...new FormData(form)]), '[["choice","a"]]', "Only a submits");
    });

    for (const [form, name, type, targetForm, targetName] of [
      ["f", "other", "radio", "g", "choice"],
      ["g", "choice", "radio", "f", "other"],
      ["f", "other", "checkbox", "f", "choice"],
    ]) {
      await test(`a ${sparse ? "sparse" : "full"} checked radio move to ${type} ${targetForm}/${targetName} preserves both peers`, (host, renderer) => {
        const r = renderer();
        const forms = ["f", "g"].map(id => element("form", [], {properties: {id}}));
        const field = (value: string, form: string, name: string, type = "radio") => element("input", [], {attributes: [
          {name: "type", value: type}, {name: "form", value: form}, {name: "name", value: name},
          {name: "value", value}, {name: "checked", value: ""},
        ]});
        const a = field("a", "f", "choice"), c = field("c", "g", "other");
        const view = (b: ElementView) => element("div", [...forms, a, b, c]);
        const before = view(field("b", form, name));
        const after = view(field("b", targetForm, targetName, type));
        r.commit(r.prepare(before));
        const [first, second, third] = host.querySelectorAll("input");
        assert(first.checked && second.checked && third.checked, "All three groups start checked");
        renderUpdate(r, sparse, before, after);
        equal(second.type, type, "The moving input reaches its final type");
        equal(second.form?.id, targetForm, "The moving input reaches its final form");
        equal(second.name, targetName, "The moving input is renamed");
        assert(first.checked && second.checked && third.checked, "The move keeps both peers and the input checked");
        assert(r.inspectDrafts().inputs.every(draft => draft.checked), "All three drafts stay checked");
        equal(new FormData(first.form!).get("choice"), "a", "The first peer still submits");
        equal(new FormData(third.form!).get("other"), "c", "The other peer still submits");
      });
    }

    for (const change of ["property rename", "attribute rename", "rename removing checked"]) {
      await test(`a ${sparse ? "sparse" : "full"} ${change} clears an edited unmanaged radio before it joins a group`, async (host, renderer) => {
        const r = renderer(), a = unmanagedRadio("a");
        const byAttribute = change === "attribute rename";
        const view = (name: string, properties: ElementView["properties"]) => element("form", [a, element("input", [], {
          attributes: [{name: "type", value: "radio"}, ...(byAttribute ? [{name: "name", value: name}] : [])],
          properties: byAttribute ? properties : {...properties, name},
        })]);
        const before = view("other", {checked: false});
        const after = view("choice", change === "rename removing checked" ? {} : {checked: false});
        r.commit(r.prepare(before));
        const [first, second] = host.querySelectorAll("input");
        assert(first.checked && !second.checked, "Only a starts checked");
        second.click();
        await tick();
        assert(first.checked && second.checked, "Each group has a checked radio");
        equal(r.inspectDrafts().inputs[1].revision, 1n, "The click advances the edited radio draft");
        renderUpdate(r, sparse, before, after);
        equal(second.name, "choice", "The edited radio joins the group");
        assert(first.checked && !second.checked, "Only a stays checked");
        equal(JSON.stringify(r.inspectDrafts().inputs.map(draft => draft.checked)), "[true,false]", "The drafts follow both radios");
        equal(JSON.stringify([...new FormData(first.form!)]), '[["choice","a"]]', "Only a submits");
      });
    }

    for (const source of ["properties", "attributes", "checked property", "mixed", "form", "managed"]) for (const checkbox of [true, false]) {
      const move = checkbox ? "converts a checkbox" : "unchecks a moving radio";
      await test(`a ${sparse ? "sparse" : "full"} ${source} update ${move} without clearing a peer`, (host, renderer) => {
        const r = renderer();
        const a = unmanagedRadio("a");
        const b = (type: string, name: string, checked: boolean): ElementView => {
          if (source === "properties") return element("input", [], {properties: {type, name, checked}});
          const attributes = [{name: "type", value: type}];
          if (source === "mixed") return element("input", [], {attributes, properties: {name, checked}});
          if (source === "form") attributes.push({name: "form", value: name});
          attributes.push({name: "name", value: source === "form" ? "choice" : name});
          if (source === "attributes") {
            if (checked) attributes.push({name: "checked", value: ""});
            return element("input", [], {attributes});
          }
          return element("input", [], {attributes, ...(source === "managed"
            ? {control: radio("b", checked).control} : {properties: {checked}})});
        };
        const view = (input: ElementView) => element("form", [a, input], {properties: {id: "choice"}});
        const before = view(checkbox ? b("checkbox", "choice", true) : b("radio", "other", true));
        const after = view(checkbox ? b("radio", "other", true) : b("radio", "choice", false));
        r.commit(r.prepare(before));
        const [first, second] = host.querySelectorAll("input");
        assert(first.checked && second.checked, "Both inputs start checked");
        renderUpdate(r, sparse, before, after);
        equal(host.querySelectorAll("input")[1], second, "The moving input is retained");
        equal(first.checked, true, "The original radio stays checked");
        equal(second.type, "radio", "The moving input becomes a radio");
        equal(second.form === first.form && second.name === first.name, !checkbox, "The radio reaches its target group");
        equal(second.checked, checkbox, "The destination radio follows the view");
        equal(r.inspectDrafts().inputs[0].checked, first.checked, "The peer draft matches the radio");
        equal(new FormData(first.form!).get("choice"), "a", "The original radio still submits");
        if (source === "attributes" && !checkbox) {
          renderUpdate(r, sparse, after, before);
          assert(first.checked && second.checked, "Restoring checked in the original group checks the pristine radio");
        }
      });
    }

    await test(`a ${sparse ? "sparse" : "full"} radio to checkbox change preserves pristine checkedness`, (host, renderer) => {
      const r = renderer();
      const view = (type: string, name: string, checked: boolean) => element("form", [element("input", [], {
        attributes: [{name: "type", value: type}, {name: "name", value: name}, ...(checked ? [{name: "checked", value: ""}] : [])],
      })]);
      const before = view("radio", "other", true), box = view("checkbox", "choice", true), after = view("checkbox", "choice", false);
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      renderUpdate(r, sparse, before, box);
      assert(input.type === "checkbox" && input.checked, "The retained checkbox starts checked");
      renderUpdate(r, sparse, box, after);
      assert(!input.checked && !r.inspectDrafts().inputs[0].checked, "Removing checked clears the checkbox and draft");
      equal(new FormData(input.form!).has("choice"), false, "The unchecked box does not submit");
      renderUpdate(r, sparse, after, box);
      equal(input.checked, true, "The pristine checkbox still follows the attribute");
    });

    for (const field of ["defaultChecked", "checked"]) {
      await test(`a ${sparse ? "sparse" : "full"} radio joining a group without its ${field} preserves the checked peer`, (host, renderer) => {
        const r = renderer(), a = unmanagedRadio("a"), b = unmanagedRadio("b", false);
        const before = element("form", [a, {...b, properties: {name: "other", [field]: true}}]);
        const after = element("form", [a, {...b, properties: {name: "choice", ...(field === "defaultChecked" ? {defaultChecked: false} : {})}}]);
        r.commit(r.prepare(before));
        const [first, second] = host.querySelectorAll("input");
        assert(first.checked && second.checked, "Both groups start checked");
        renderUpdate(r, sparse, before, after);
        assert(first.checked && !second.checked && second.name === first.name, "Only the original peer stays checked");
        equal(new FormData(first.form!).get("choice"), "a", "The original peer submits");
      });
    }

    await test(`a pristine radio follows checked after a ${sparse ? "sparse" : "full"} name and form change`, (host, renderer) => {
      const r = renderer();
      const view = (moved: boolean, checked: boolean) => element("form", [element("input", [], {attributes: [
        {name: "type", value: "radio"}, {name: "name", value: moved ? "other" : "choice"},
        ...(moved ? [{name: "form", value: "f"}] : []), ...(checked ? [{name: "checked", value: ""}] : []),
      ]})], {attributes: [{name: "id", value: "f"}]});
      let before = view(false, true);
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      for (const checked of [true, false, true]) {
        const after = view(true, checked);
        renderUpdate(r, sparse, before, after);
        equal(input.checked, checked, "The live radio follows the attribute");
        equal(new FormData(input.form!).get("other"), checked ? "on" : null, "Submission follows the attribute");
        before = after;
      }
    });

    await test(`a ${sparse ? "sparse" : "full"} radio move restores the checked attribute in the new group`, (host, renderer) => {
      const r = renderer();
      const a = unmanagedRadio("a");
      const before = element("form", [a, {...unmanagedRadio("b", false), properties: {name: "choice", checked: false, defaultChecked: false}}]);
      const after = element("form", [a, {...unmanagedRadio("b"), properties: {name: "other", checked: true}}]);
      r.commit(r.prepare(before));
      const [first, second] = host.querySelectorAll("input");
      renderUpdate(r, sparse, before, after);
      assert(first.checked && second.checked && second.defaultChecked, "Both groups retain their checked radio");
      const data = new FormData(first.form!);
      equal(data.get("choice"), "a", "The original group submits a");
      equal(data.get("other"), "b", "The destination group submits b");
    });

    await test(`a ${sparse ? "sparse" : "full"} radio update applies checked in the destination group`, (host, renderer) => {
      const r = renderer();
      const a = unmanagedRadio("a");
      const view = (name: string) => element("form", [a, element("input", [], {attributes: [
        {name: "type", value: "radio"}, {name: "checked", value: "checked"}, {name: "name", value: name},
      ]})]);
      const before = element("form", [a, unmanagedRadio("b", false)]), moved = view("other");
      r.commit(r.prepare(before));
      renderUpdate(r, sparse, before, moved);
      const [first, second] = host.querySelectorAll("input");
      assert(first.checked && second.checked, "The old group retains its checked radio");
      equal(second.getAttribute("checked"), "checked", "The declared attribute text is preserved");
      renderUpdate(r, sparse, moved, view("choice"));
      assert(!first.checked && !r.inspectDrafts().inputs[0].checked, "Joining the group refreshes the peer draft");
    });

    await test(`a ${sparse ? "sparse" : "full"} radio defaultChecked removal preserves the checked peer and edits`, (host, renderer) => {
      const r = renderer();
      const edits: string[] = [];
      const draft = (value: string) => ({onEdit: (input: DraftSnapshot) => { if (input.checked) edits.push(value); }});
      const a = {...unmanagedRadio("a"), draft: draft("a")}, b = draft("b");
      const before = element("form", [a, {...unmanagedRadio("b", false), draft: b, properties: {checked: false, defaultChecked: false}}]);
      const after = element("form", [a, {...unmanagedRadio("b"), draft: b, properties: {checked: false}}]);
      r.commit(r.prepare(before));
      const [first, second] = host.querySelectorAll("input");
      renderUpdate(r, sparse, before, after);
      const check = (value: string) => {
        equal(new FormData(first.form!).get("choice"), value, "Only the checked radio submits");
        const drafts = r.inspectDrafts().inputs;
        for (const [i, node] of [first, second].entries()) {
          equal(node.checked, node.value === value, "Live checkedness follows the group");
          equal(drafts[i].checked, node.checked, "The draft follows the radio");
        }
      };
      equal(second.defaultChecked, true, "The attribute supplies the reset default");
      check("a");
      second.click();
      check("b");
      first.click();
      check("a");
      equal(edits.join(), "b,a", "Each click delivers its edit");
    });

    for (const explicit of [false, true]) {
      await test(`a ${sparse ? "sparse" : "full"} radio default respects ${explicit ? "checked: false" : "pristine checkedness"}`, (host, renderer) => {
        const r = renderer();
        const a = unmanagedRadio("a");
        const b = {...unmanagedRadio("b", false), properties: explicit ? {checked: false} : undefined};
        const before = element("form", [a, b]);
        const after = element("form", [a, {...b, properties: {...b.properties, defaultChecked: true}}]);
        r.commit(r.prepare(before));
        const [first, second] = host.querySelectorAll("input");
        renderUpdate(r, sparse, before, after);
        assert(second.defaultChecked && second.checked !== explicit && first.checked === explicit, "Only the intended radio is checked");
        equal(new FormData(first.form!).get("choice"), explicit ? "a" : "b", "The checked peer submits");
      });
    }

    for (const mount of [false, true]) {
      await test(`a ${sparse ? "sparse" : "full"} radio ${mount ? "mount" : "update"} refreshes the unmanaged peer draft`, (host, renderer) => {
        const r = renderer();
        const edits: boolean[] = [];
        const a = {...unmanagedRadio("a"), draft: {onEdit: (draft: DraftSnapshot) => { edits.push(draft.checked); }}};
        const before = element("form", mount ? [a] : [a, radio("b", false)]);
        const after = element("form", [a, radio("b", true)]);
        r.commit(r.prepare(before));
        const first = host.querySelector("input")!;
        renderUpdate(r, sparse, before, after);
        assert(!first.checked && !r.inspectDrafts().inputs[0].checked, "The managed radio clears its peer and draft");
        equal(edits.length, 0, "Rendering does not dispatch an edit");
        first.click();
        equal(edits.join(), "true", "The next click delivers one edit");
        equal(r.inspectDrafts().inputs[1].checked, false, "The managed draft follows the click");
      });
    }

    await test(`a ${sparse ? "sparse" : "full"} render keeps the peer of an explicitly unchecked radio pristine`, (host, renderer) => {
      const r = renderer();
      const a = {...unmanagedRadio("a", false), properties: {checked: false}};
      const before = element("form", [a, unmanagedRadio("b", false)]);
      const after = element("form", [a, unmanagedRadio("b")]);
      r.commit(r.prepare(before));
      const [first, second] = host.querySelectorAll("input");
      renderUpdate(r, sparse, before, after);
      assert(!first.checked && second.checked, "The pristine peer follows its checked attribute");
      equal(new FormData(first.form!).get("choice"), "b", "Only the pristine peer submits");
      renderUpdate(r, sparse, after, before);
      equal(second.checked, false, "Removing the attribute unchecks the pristine peer");
    });
  }

  for (const sparse of [false, true]) for (const source of ["attribute", "defaultChecked"]) {
    await test(`a ${sparse ? "sparse" : "full"} ${source} change respects a retained unchecked radio property`, (host, renderer) => {
      const r = renderer();
      const properties = {checked: false};
      const a = {...unmanagedRadio("a", false), properties};
      const next = source === "attribute" ? {...unmanagedRadio("a"), properties} :
        {...a, properties: {...properties, defaultChecked: true}};
      const before = element("form", [a]), after = element("form", [next]);
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      renderUpdate(r, sparse, before, after);
      equal(host.querySelector("input"), input, "The radio is retained");
      const check = () => {
        const radio = host.querySelector("input")!;
        assert(radio.defaultChecked && !radio.checked, "Only the default is checked");
        equal(new FormData(radio.form!).has("choice"), false, "The unchecked radio does not submit");
      };
      check();
      input.click();
      equal(input.checked, true, "The user can check the retained radio");
      renderUpdate(r, sparse, after, before);
      equal(input.checked, false, "Removing the default reapplies the explicit property");
      r.commit(r.prepare(element("div")));
      r.commit(r.prepare(after));
      check();
    });
  }

  await test("hydration preserves a pristine radio beside a managed checked default", (host, renderer) => {
    const r = renderer();
    const b = radio("b", false, "attribute");
    const view = element("form", [unmanagedRadio("a"), b]);
    host.innerHTML = '<form><input type="radio" name="choice" value="a" checked>' +
      `<!--${hydrationMarker("control", ["b"])}--><input type="radio" name="choice" value="b"></form>`;
    const [first, second] = host.querySelectorAll("input");
    r.commitHydration(r.prepareHydration(r.preflightHydration(view), view));
    assert(first.checked && !second.checked && second.defaultChecked, "Adoption keeps a checked while applying the default of b");
    equal(JSON.stringify(new FormData(first.form!).getAll("choice")), '["a"]', "The pristine radio submits");
    r.commit(r.prepare(element("form", [unmanagedRadio("a", false), b])));
    equal(host.querySelector("input"), first, "The pristine input is retained");
    equal(first.checked, false, "Removing the checked attribute unchecks the pristine radio");
    equal(new FormData(first.form!).has("choice"), false, "Neither radio submits");
  });

  for (const sparse of [false, true]) {
    await test(`a ${sparse ? "sparse" : "full"} render removes both radio name declarations`, (host, renderer) => {
      const r = renderer();
      const a = radio("a", true), b = radio("b", true);
      const before = element("form", [a, {...b, properties: {name: "other"}}]);
      const after = element("form", [a, {...b, attributes: b.attributes.filter(field => field.name !== "name")}]);
      r.commit(r.prepare(before));
      const [first, second] = host.querySelectorAll("input");
      equal(second.name, "other", "The name property overrides the attribute");
      renderUpdate(r, sparse, before, after);
      equal(host.querySelectorAll("input")[1], second, "The second radio is retained");
      equal(second.name, "", "The second radio is unnamed");
      equal(second.getAttribute("name"), null, "The old attribute is absent");
      assert(first.checked && second.checked, "The radios remain independent");
      equal(JSON.stringify([...new FormData(first.form!)]), '[["choice","a"]]', "Only the named radio submits");
    });
  }

  await test("semantic checkboxes, radio peers, options, and permissive numeric text expose their drafts", (host, renderer) => {
    const observed: [string, Observation][] = [];
    const binding = (identity: string, snapshot: unknown) => control(identity, "", value => { observed.push([identity, value]); return null; }, { snapshot });
    const checked = (value: boolean) => ({ kind: "checked", checked: value, selectedValues: [], selection: null, composition: "inactive" });
    const r = renderer();
    r.commit(r.prepare(element("div", [
      element("input", [], { attributes: [{ name: "type", value: "checkbox" }], control: binding("check", checked(false)) }),
      element("input", [], { attributes: [{ name: "type", value: "radio" }, { name: "name", value: "choice" }], control: binding("a", checked(true)) }),
      element("input", [], { attributes: [{ name: "type", value: "radio" }, { name: "name", value: "choice" }], control: binding("b", checked(false)) }),
      element("select", ["a", "b", "c"].map(value => element("option", [text(value)], { attributes: [{ name: "value", value }] })),
        { attributes: [{ name: "multiple", value: "" }], control: binding("options", { kind: "options", selectedValues: ["b", "c"], selection: null, composition: "inactive" }) }),
      element("input", [], { attributes: [{ name: "type", value: "text" }, { name: "inputmode", value: "decimal" }], control: control("number", "1e-", () => null) }),
    ])));
    host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    equal(observed.find(([identity, value]) => identity === "check" && value.kind === "edit")![1].snapshot.checked, true, "Checkbox editing carries checkedness");
    host.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1].click();
    equal(observed.find(([identity, value]) => identity === "b" && value.kind === "edit")![1].snapshot.checked, true, "Selected radio carries checkedness");
    equal(observed.find(([identity, value]) => identity === "a" && value.kind === "change")![1].snapshot.checked, false, "The unchecked radio peer is also reconciled");
    equal(snapshotControl(host.querySelector("select")!).selectedValues.join(","), "b,c", "Multiple selected values are represented explicitly");
    equal(host.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!.value, "1e-", "Textual numeric editing preserves incomplete input");
    let failure: unknown;
    try { r.prepare(element("input", [], { attributes: [{ name: "type", value: "file" }], control: control("files", "", () => null) })); }
    catch (error) { failure = error; }
    equal((failure as {code?: string} | undefined)?.code, "invalid-control", "File controls require a file snapshot");
  });

  await test("semantic submission preserves constraints and snapshots submitter overrides", (host, renderer) => {
    const submissions: FormObservation[] = [];
    const r = renderer();
    r.commit(r.prepare(element("form", [
      element("input", [], { attributes: [{ name: "required", value: "" }], control: control("draft", "", () => null) }),
      element("button", [text("Save")], { attributes: [{ name: "type", value: "submit" }, { name: "name", value: "intent" },
        { name: "value", value: "save" }, { name: "formaction", value: "/save" }, { name: "formmethod", value: "post" },
        { name: "formenctype", value: "text/plain" }, { name: "formtarget", value: "result" }] }),
    ], { attributes: [{ name: "action", value: "/default" }], form: { identity: "form", mode: "intercept", handler(value: FormObservation) { submissions.push(value); return null; } } })));
    const form = host.firstChild as HTMLFormElement;
    const button = form.querySelector("button")!;
    form.requestSubmit(button);
    equal(submissions.length, 0, "Native constraints run before the submit handler");
    form.querySelector("input")!.value = "autofilled";
    form.requestSubmit(button);
    equal(submissions.length, 1, "A valid request reaches the semantic handler once");
    const submission = submissions[0];
    equal(submission.controls[0].observation.snapshot.value, "autofilled", "Submission adopts exposed values even without input events");
    equal(submission.submitter.name, "intent", "Submitter name is retained");
    equal(submission.submitter.value, "save", "Submitter value is retained");
    assert(submission.submitter.action.endsWith("/save"), "Submitter action overrides the form action");
    equal(submission.submitter.method, "post", "Submitter method is retained");
    equal(submission.submitter.enctype, "text/plain", "Submitter encoding is retained");
    equal(submission.submitter.target, "result", "Submitter target is retained");
  });

  for (const cancelled of [false, true]) {
    await test(`hydration adopts composition after a ${cancelled ? "cancelled" : "completed"} early reset`, (host, renderer) => {
      host.innerHTML = "<form><input></form>";
      const input = host.querySelector("input")!;
      const tracker = createEarlyFormTracker(host);
      try {
        input.focus();
        input.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
        if (cancelled) input.form!.addEventListener("reset", event => event.preventDefault(), {once: true});
        input.form!.reset();
        equal(tracker.snapshot(input).composition, cancelled ? "active" : "inactive", "Only a completed reset ends composition");
        const view = element("form", [element("input")]);
        const r = renderer();
        r.commitHydration(r.prepareHydration(r.preflightHydration(view, {tracker}), view));
        equal(r.inspectDrafts().inputs[0].composing, cancelled, "Hydration adopts the post-reset composition");
      } finally { tracker.dispose(); }
    });
  }

  await test("hydration snapshots use early composition tracking without controlled writes", (host) => {
    const input = document.createElement("input");
    host.append(input);
    input.value = "typed before activation";
    input.focus();
    input.setSelectionRange(2, 8, "backward");
    const tracker = createEarlyFormTracker(host);
    try {
      equal(tracker.snapshot(input).composition, "uncertain", "Focused controls without earlier observations remain uncertain");
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      equal(tracker.snapshot(input).composition, "active", "The early tracker captures active composition");
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: false }));
      equal(tracker.snapshot(input).composition, "inactive", "A noncomposing input resolves uncertainty");
      equal(tracker.snapshot(input).selection!.direction, "backward", "Hydration copies selection direction");
      equal(input.value, "typed before activation", "Taking a hydration snapshot never writes to the control");
      const number = document.createElement("input");
      number.type = "number";
      equal(snapshotControl(number).capabilities!.draft, "native", "Numeric snapshots declare their exposed-value limitation");
      equal(snapshotControl(number).selection, null, "Unsupported native selection remains absent");
    } finally { tracker.dispose(); }
  });

  await test("keyed fallback retains focus, selection, node identity, and equal values", (host, renderer) => {
    const r = renderer({ movement: "fallback" });
    const view = (order: string[]) => keyed(order.map((key) => [key, element("input", [], { properties: { value: `${key}🦆text` }, attributes: [{ name: "data-key", value: key }] })]));
    r.commit(r.prepare(view(["a", "b", "c"])));
    const input = host.querySelector<HTMLInputElement>('[data-key="b"]')!;
    input.focus();
    input.setSelectionRange(1, 3, "backward");
    let writes = 0;
    const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    Object.defineProperty(input, "value", { configurable: true, get() { return descriptor!.get!.call(this); }, set(value) { writes++; descriptor!.set!.call(this, value); } });
    r.commit(r.prepare(view(["c", "b", "a"])));
    equal(host.querySelector<HTMLInputElement>('[data-key="b"]')!, input, "Retained keyed node");
    equal(document.activeElement, input, "Focus restored");
    equal(input.selectionStart, 1, "Selection start retained");
    equal(input.selectionEnd, 3, "Selection end retained");
    equal(input.selectionDirection, "backward", "Selection direction retained");
    equal(writes, 0, "Equal live values do not write");
    equal([...host.querySelectorAll("input")].map((node) => node.dataset.key).join(","), "c,b,a", "Keyed order applied");
  });

  await test("custom element movement profiles", (host, renderer) => {
    const tag = `web-movement-${Math.random().toString(36).slice(2)}`;
    let disconnected = 0;
    let moved = 0;
    customElements.define(tag, class extends HTMLElement {
      disconnectedCallback() { disconnected++; }
      connectedMoveCallback() { moved++; }
    });
    const r = renderer({ movement: "fallback" });
    const view = (order: string[]) => keyed(order.map((key) => [key, element(tag, [text(key)])]));
    r.commit(r.prepare(view(["a", "b"])));
    const initial = [...host.querySelectorAll(tag)];
    r.commit(r.prepare(view(["b", "a"])));
    assert(disconnected > 0, "Fallback uses ordinary movement callbacks");
    equal(host.querySelector(tag)!, initial[1], "Fallback retains custom element identity");
    r.dispose();
    if (typeof host.moveBefore === "function") {
      const native = renderer();
      native.commit(native.prepare(view(["a", "b"])));
      disconnected = 0;
      moved = 0;
      native.commit(native.prepare(view(["b", "a"])));
      equal(disconnected, 0, "State-preserving movement avoids disconnect callbacks");
      assert(moved > 0, "State-preserving movement invokes the move callback");
    }
  });

  await test("native movement preserves nested focused input selection", (host, renderer) => {
    const r = renderer();
    const view = (order: string[]) => element("ul", [keyed(order.map(key => [key, element("li", [
      element("label", [text(key)]), element("input", [], { properties: { value: "draft 🦀é" }, attributes: [{ name: "data-key", value: key }] }),
    ])]))]);
    r.commit(r.prepare(view(["a", "b", "c"])));
    const input = host.querySelector<HTMLInputElement>('[data-key="b"]')!;
    input.focus();
    input.setSelectionRange(2, 8, "backward");
    let nativeMoves = 0;
    const list = host.firstChild as MovingElement;
    if (list.moveBefore) {
      const move = list.moveBefore.bind(list);
      list.moveBefore = (...args: [Node, Node | null]) => { nativeMoves++; return move(...args); };
    }
    r.commit(r.prepare(view(["c", "b", "a"])));
    equal(document.activeElement, input, "Nested input keeps focus");
    equal(input.selectionStart, 2, "Native movement preserves selection start");
    equal(input.selectionEnd, 8, "Native movement preserves selection end");
    equal(input.selectionDirection, "backward", "Native movement preserves selection direction");
    if (list.moveBefore) assert(nativeMoves > 0, "The native movement path ran");
  });

  await test("movement eligibility and default custom-element callbacks", (host, renderer) => {
    const tag = `web-default-move-${Math.random().toString(36).slice(2)}`;
    let connected = 0;
    let disconnected = 0;
    customElements.define(tag, class extends HTMLElement {
      connectedCallback() { connected++; }
      disconnectedCallback() { disconnected++; }
    });
    const r = renderer();
    const view = (order: string[]) => keyed(order.map(key => [key, element(tag, [text(key)])]));
    r.commit(r.prepare(view(["a", "b"])));
    connected = 0;
    disconnected = 0;
    r.commit(r.prepare(view(["b", "a"])));
    assert(connected > 0 && disconnected > 0, "Absent move callbacks retain the connection callbacks");
    const detached = document.createElement("div") as MovingElement;
    const node = document.createElement(tag);
    const other = document.createElement("span");
    detached.append(node, other);
    equal(canMoveBefore(host, [node]), false, "Different roots are ineligible");
    equal(canMoveBefore(detached, [detached]), false, "A parent cannot move into itself");
    equal(canMoveBefore(host, [host.firstChild!], other), false, "The insertion reference must belong to the parent");
    if (typeof detached.moveBefore === "function") {
      equal(canMoveBefore(detached, [node]), true, "A shared disconnected root permits movement");
      connected = 0;
      disconnected = 0;
      detached.moveBefore(node, null);
      equal(connected + disconnected, 0, "Disconnected movement does not call connection callbacks");
    }
  });

  await test("unsupported selection APIs are not called", (host, renderer) => {
    const r = renderer({ movement: "fallback" });
    const view = (order: string[]) => keyed(order.map(key => [key, element("input", [], {
      attributes: [{ name: "type", value: "number" }, { name: "data-key", value: key }], properties: { value: "12" },
    })]));
    r.commit(r.prepare(view(["a", "b"])));
    const input = host.querySelector<HTMLInputElement>('[data-key="a"]')!;
    input.focus();
    let selectionCalls = 0;
    input.setSelectionRange = () => { selectionCalls++; throw new Error("unsupported selection"); };
    r.commit(r.prepare(view(["b", "a"])));
    equal(selectionCalls, 0, "Unsupported selection setters are avoided");
    equal(controlCapabilities(input).selection, "none", "Native selection capability is explicit");
    equal(r.inspectDrafts().inputs[0].capabilities.draft, "native", "Sanitized controls declare native draft limitations");
  });

  await test("shadow-root movement restores the focused control rather than its host", host => {
    const shadow = host.attachShadow({ mode: "open" });
    const r = createRenderer(shadow, { movement: "fallback" });
    try {
      const view = (order: string[]) => keyed(order.map(key => [key, element("input", [], { properties: { value: "a🦆b" }, attributes: [{ name: "data-key", value: key }] })]));
      r.commit(r.prepare(view(["a", "b"])));
      const input = shadow.querySelector<HTMLInputElement>('[data-key="a"]')!;
      input.focus();
      input.setSelectionRange(1, 3, "backward");
      r.commit(r.prepare(view(["b", "a"])));
      equal(shadow.activeElement, input, "The focused shadow descendant is restored");
      equal(input.selectionStart, 1, "Shadow selection start survives movement");
      equal(input.selectionEnd, 3, "Shadow selection end survives movement");
      equal(input.selectionDirection, "backward", "Shadow selection direction survives movement");
    } finally { r.dispose(); }
  });

  await test("composition follows the browser's effective input type", (host, renderer) => {
    const r = renderer();
    const types = ["hidden", "date", "month", "week", "time", "datetime-local", "range", "color",
      "checkbox", "radio", "file", "submit", "image", "reset", "button"];
    r.commit(r.prepare(element("div", types.map(type => element("input", [], {properties: {type}})))));
    for (const [index, input] of host.querySelectorAll("input").entries()) {
      const type = types[index];
      equal(input.getAttribute("type"), type, "The declared keyword is retained");
      const native = document.createElement("input");
      native.type = type;
      equal(input.type, native.type, "The browser selects the input mode");
      const fallback = native.type === "text";
      input.dispatchEvent(new CompositionEvent("compositionstart"));
      equal(snapshotControl(input, "active").composition, fallback ? "active" : "inactive", `${type} snapshot composition`);
      equal(r.inspectDrafts().inputs[index].composing, fallback, `${type} draft composition`);
    }
  });

  await test("removing a text type property exposes the hidden input before deferring its value", (host, renderer) => {
    const r = renderer();
    const attributes = [{name: "type", value: "hidden"}, {name: "name", value: "n"}];
    const view = (properties: ElementView["properties"]) => element("form", [element("input", [], {attributes, properties})]);
    const before = view({type: "text", value: "model"}), after = view({value: "next"});
    r.commit(r.prepare(before));
    const input = host.querySelector("input")!;
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    input.value = "編集中";
    equal(r.inspectDrafts().inputs[0].composing, true, "The text input is composing");
    r.commit(r.prepare({kind: "patch", patch: diffWasmView(before, after)}));
    equal(input.type, "hidden", "The retained attribute supplies the type");
    equal(r.inspectDrafts().inputs[0].composing, false, "The hidden input ends composition");
    equal(input.value, "next", "The value applies immediately");
    equal(new FormData(input.form!).get("n"), "next", "The hidden input submits the new value");
  });

  for (const sparse of [false, true]) {
    await test(`a ${sparse ? "sparse" : "full"} non-ASCII input keyword preserves a composing text input`, (host, renderer) => {
      const r = renderer();
      const view = (type: string) => element("input", [], {attributes: [{name: "TYPE", value: type}]});
      const before = view("text"), after = view("chec\u212abox");
      r.commit(r.prepare(before));
      const input = host.querySelector("input")!;
      input.focus();
      input.dispatchEvent(new CompositionEvent("compositionstart"));
      input.value = "編集中";
      input.dispatchEvent(new InputEvent("input", {isComposing: true}));
      const draft = r.inspectDrafts().inputs[0];
      const patch = diffWasmView(before, after);
      if (sparse) equal(patch.kind, "element", "The keyword permits a sparse field update");
      r.commit(r.prepare(sparse ? {kind: "patch", patch} : after));
      equal(host.querySelector("input"), input, "The original text input is retained");
      equal(document.activeElement, input, "Focus stays on the composing input");
      equal(input.type, "text", "The browser treats the keyword as text");
      const current = r.inspectDrafts().inputs[0];
      assert(current.composing && current.id === draft.id && current.revision === draft.revision, "The composing draft survives");
      equal(current.value, "編集中", "The draft retains the pending text");
      equal(input.value, current.value, "The input retains the pending text");
    });
  }

  for (const type of ["", "bogus", "unknown", "wee\u212a"]) {
    await test(`input type "${type}" defaults to text during composition`, (host, renderer) => {
      const r = renderer();
      const view = element("input", [], {properties: {type, value: "model"}});
      r.commit(r.prepare(view));
      const input = host.querySelector("input")!;
      equal(input.type, "text", "The browser falls back to text");
      input.dispatchEvent(new CompositionEvent("compositionstart"));
      input.value = "編集中";
      r.commit(r.prepare(view));
      equal(input.value, "編集中", "The active edit is preserved");
      equal(r.inspectDrafts().inputs[0].composing, true, "Composition remains active");
      input.dispatchEvent(new CompositionEvent("compositionend"));
      r.commit(r.prepare(view));
      equal(input.value, "model", "The declared value applies after composition");
    });
  }

  await test("composition defers fallback order and preserves the active draft", async (host, renderer) => {
    const r = renderer({ movement: "fallback" });
    const view = (order: string[], first = "model") => keyed(order.map((key) => [key, element("input", [], { properties: { value: key === "a" ? first : key }, attributes: [{ name: "data-key", value: key }] })]));
    r.commit(r.prepare(view(["a", "b"])));
    const input = host.querySelector<HTMLInputElement>('[data-key="a"]')!;
    input.focus();
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    input.value = "編集中";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: "編集中" }));
    r.commit(r.prepare(view(["b", "a"])));
    equal(input.value, "編集中", "An unrelated render retains the active composition draft");
    equal([...host.querySelectorAll("input")].map((node) => node.dataset.key).join(","), "a,b", "Fallback order is deferred");
    const draft = r.inspectDrafts();
    equal(draft.orders[0].rendered.join(","), "a,b", "Explicit state describes rendered order");
    equal(draft.orders[0].pending.join(","), "b,a", "Explicit state describes pending order");
    equal(draft.inputs.find((value) => value.composing)!.value, "編集中", "Explicit state contains active draft");
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "編集中" }));
    await tick();
    equal([...host.querySelectorAll("input")].map((node) => node.dataset.key).join(","), "b,a", "Order applies after composition ends");
    equal(input.value, "編集中", "Final draft retained without a declared external replacement");
    equal(r.inspectDrafts().orders.length, 0, "Pending order clears");
  });

  for (const surface of ["plain", "rich", "native"] as const) {
    await test(`${surface} semantic editing defers fallback movement during composition`, async (host, renderer) => {
      const observations = new Map<string, Observation>();
      const r = renderer({movement: "fallback"});
      const view = (keys: string[]) => keyed(keys.map(key => {
        const observed = observations.get(key);
        const snapshot: Snapshot = observed?.snapshot ?? {kind: surface === "rich" ? "markup" : "text",
          value: surface === "rich" ? `<b>${key} editing</b>` : `${key} editing`, checked: false,
          selectedValues: [], files: [], selection: null, composition: "inactive",
          capabilities: {draft: surface === "rich" ? "markup" : "text", selection: surface === "native" ? "utf16" : "none"}};
        return [key, element(surface === "native" ? "input" : "pre", [], {
          attributes: [{name: "data-key", value: key}],
          control: control(key, snapshot.value, value => {observations.set(key, value); return null;}, {
            surface: surface === "rich" ? {kind: "rich", policy: {mode: "trusted"}} : {kind: surface},
            snapshot, serial: observed?.serial ?? 0n,
          }),
        })];
      }));
      r.commit(r.prepare(view(["a", "b"])));
      const editor = host.querySelector<HTMLElement>('[data-key="a"]')!;
      editor.focus();
      editor.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
      r.commit(r.prepare(view(["b", "a"])));
      equal([...host.querySelectorAll("[data-key]")].map(node => node.getAttribute("data-key")).join(","),
        "a,b", "Composing controls retain their native position");
      equal(r.inspectDrafts().orders.length, 1, "The movement is pending");
      editor.dispatchEvent(new CompositionEvent("compositionend", {bubbles: true}));
      await tick();
      equal([...host.querySelectorAll("[data-key]")].map(node => node.getAttribute("data-key")).join(","),
        "b,a", "Completion applies the requested order");
      equal(r.inspectDrafts().orders.length, 0, "Completion clears the pending movement");
      equal(document.activeElement, editor, "Completion retains editor focus");
    });
  }

  for (const cancelled of [false, true]) {
    await test(`compositionend after a ${cancelled ? "cancelled" : "completed"} reset resolves deferred external values`, (host, renderer) => {
      const r = renderer();
      const view = (value: string, revision: number) => element("form", [element("input", [], {
        properties: {value}, draft: {revision, reconciliation: "external"},
      })]);
      r.commit(r.prepare(view("initial", 0)));
      const input = host.querySelector("input")!;
      input.dispatchEvent(new CompositionEvent("compositionstart"));
      r.commit(r.prepare(view("external", 1)));
      equal(r.inspectDrafts().inputs[0].pending?.value, "external", "Composition defers the replacement");
      if (cancelled) input.form!.addEventListener("reset", event => event.preventDefault());
      input.form!.reset();
      equal(input.value, "initial", "The reset value equals the cached draft");
      input.dispatchEvent(new CompositionEvent("compositionend"));
      equal(input.value, cancelled ? "external" : "initial", "Only a completed reset discards the replacement");
      equal(r.inspectDrafts().inputs[0].pending, null, "No replacement remains pending");
    });
  }

  await test("newer edits exclude an older pending external replacement", async (host, renderer) => {
    const r = renderer();
    const view = (value: string, revision: number) => element("input", [], { properties: { value }, draft: { revision, reconciliation: "external" } });
    r.commit(r.prepare(view("initial", 0)));
    const input = host.firstChild as HTMLInputElement;
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    input.value = "draft";
    input.dispatchEvent(new InputEvent("input", { isComposing: true }));
    r.commit(r.prepare(view("external", 1)));
    equal(input.value, "draft", "Pending replacement waits during composition");
    equal(r.inspectDrafts().inputs[0].pending!.value, "external", "Pending replacement is explicit");
    input.value = "newer";
    input.dispatchEvent(new InputEvent("input", { isComposing: true }));
    input.dispatchEvent(new CompositionEvent("compositionend"));
    await tick();
    equal(input.value, "newer", "Older replacement cannot overwrite a newer user edit");
  });

  await test("conditional removal remounts component boundaries", (host, renderer) => {
    const r = renderer();
    const view = (condition: boolean) => ({ kind: "conditional", identity: "visible", condition, whenTrue: { kind: "component", slot: "editor", componentType: "Editor", key: "same", view: element("input") }, whenFalse: { kind: "fragment", children: [] } });
    r.commit(r.prepare(view(true)));
    const first = host.querySelector("input")!;
    r.commit(r.prepare(view(false)));
    equal(host.querySelector("input")!, null, "Conditional removal removes the child");
    r.commit(r.prepare(view(true)));
    assert(host.querySelector("input")! !== first, "Conditional reappearance remounts");
  });

  await test("component identity spans ordinary element and fragment placements", (host, renderer) => {
    const r = renderer();
    const component = (key: string) => ({ kind: "component", slot: "item", componentType: "Item", key, view: element("input", [], { attributes: [{ name: "data-key", value: key }] }) });
    r.commit(r.prepare({ kind: "fragment", children: [component("a"), component("b")] }));
    const first = host.querySelector<HTMLInputElement>('[data-key="a"]')!;
    r.commit(r.prepare({ kind: "fragment", children: [component("b"), component("a")] }));
    equal(host.querySelector<HTMLInputElement>('[data-key="a"]')!, first, "Component reorder retains its DOM instance");
    let error: unknown;
    try { r.prepare(element("section", [element("div", [component("a")]), { kind: "fragment", children: [component("a")] }])); }
    catch (value) { error = value; }
    equal((error as {code?: string} | undefined)?.code, "duplicate-component", "Duplicate slots are rejected across transparent placements");
  });

  await test("form reset updates the explicit editing state", async (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(element("form", [element("input", [], {
      attributes: [{ name: "value", value: "initial" }], properties: { value: "controlled" },
    })])));
    const input = host.querySelector("input")!;
    input.value = "draft";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "historyUndo" }));
    equal(r.inspectDrafts().inputs[0].value, "draft", "Undo input updates editing state");
    host.querySelector("form")!.reset();
    await tick();
    equal(input.value, "initial", "Native form reset remains available");
    equal(r.inspectDrafts().inputs[0].value, "initial", "Reset draft matches the browser value");
  });

  await test("cancelled native reset preserves drafts and composition state", async (host, renderer) => {
    const edits: unknown[] = [];
    const r = renderer({ enqueue: (message: unknown) => edits.push(message) });
    r.commit(r.prepare(element("form", [element("input", [], {
      attributes: [{ name: "value", value: "initial" }], properties: { value: "draft" }, draft: { onEdit: (snapshot: Snapshot) => snapshot.value },
    })], { events: [{ type: "reset", preventDefault: true, handler: () => null }] })));
    const input = host.querySelector("input")!;
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    const before = r.inspectDrafts().inputs[0];
    (host.firstChild as HTMLFormElement).reset();
    await tick();
    equal(input.value, "draft", "Cancelled reset leaves the value alone");
    equal(r.inspectDrafts().inputs[0].revision, before.revision, "Cancelled reset creates no editing revision");
    equal(r.inspectDrafts().inputs[0].composing, true, "Cancelled reset does not end composition");
    equal(edits.length, 0, "Cancelled reset creates no semantic edit");
  });

  await test("semantic drafts deduplicate input and composition while raw bindings keep every event", (host, renderer) => {
    type Message = {kind: "edit"; snapshot: Snapshot} | {kind: "raw"; type: string; value: string};
    const messages: Message[] = [];
    const r = renderer({ enqueue: (message: unknown) => messages.push(message as Message) });
    r.commit(r.prepare(element("input", [], {
      properties: { value: "initial" }, draft: { onEdit: (snapshot: Snapshot) => ({ kind: "edit", snapshot }) },
      events: ["beforeinput", "input", "compositionstart", "compositionupdate", "compositionend", "change"].map(type => ({ type, handler: (snapshot: EventSnapshot) => ({ kind: "raw", type, value: snapshot.value }) })),
    })));
    const input = host.firstChild as HTMLInputElement;
    input.dispatchEvent(new CompositionEvent("compositionstart"));
    input.dispatchEvent(new CompositionEvent("compositionupdate", { data: "編" }));
    input.dispatchEvent(new InputEvent("beforeinput", { inputType: "insertCompositionText", data: "編", isComposing: true }));
    equal(messages.filter(message => message.kind === "edit").length, 0, "Intent events do not emit an applied draft");
    input.value = "編";
    input.dispatchEvent(new InputEvent("input", { inputType: "insertCompositionText", data: "編", isComposing: true }));
    input.dispatchEvent(new CompositionEvent("compositionend", { data: "編" }));
    input.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: "編" }));
    input.dispatchEvent(new Event("change"));
    const edits = messages.filter(message => message.kind === "edit");
    equal(edits.length, 1, "One applied text change emits one semantic edit");
    equal(edits[0].snapshot.value, "編", "Semantic edit contains the resulting draft");
    equal(messages.filter(message => message.kind === "raw").length, 7, "Raw bindings retain every native event");
    equal(r.inspectDrafts().inputs[0].composing, false, "Composition end updates adapter state independently");
    equal(r.inspectDrafts().inputs[0].revision, 1n, "Duplicate notifications do not add revisions");
  });

  await test("native reset copies all controlled drafts before delivering messages", async (host, renderer) => {
    const messages: {id: string; value: string}[] = [];
    const r = renderer({ enqueue(input: unknown) {
      const message = input as typeof messages[number];
      messages.push(message);
      if (message.id === "a") host.querySelector<HTMLInputElement>('[name="b"]')!.value = "changed by the first callback";
    } });
    r.commit(r.prepare(element("form", ["a", "b"].map(id => element("input", [], {
      attributes: [{ name: "name", value: id }, { name: "value", value: `initial:${id}` }],
      properties: { value: `draft:${id}` }, draft: { onEdit: (snapshot: Snapshot) => ({ id, value: snapshot.value }) },
    })))));
    (host.firstChild as HTMLFormElement).reset();
    await tick();
    equal(JSON.stringify(messages), JSON.stringify([{ id: "a", value: "initial:a" }, { id: "b", value: "initial:b" }]), "Each reset outcome is copied before a callback can change another control");
  });

  await test("foreign subtree ownership, mapped callbacks, and disposal", (host, renderer) => {
    const actions: string[] = [];
    const messages: unknown[] = [];
    let emit!: (value: unknown) => boolean;
    const r = renderer({ enqueue: (message: unknown) => messages.push(message), foreignAdapters: {
      widget: {
        mount(node: Element, props: unknown, api: ForeignContext) {
          actions.push(`mount:${props}`);
          api.onCleanup(() => actions.push("release:first"));
          api.onCleanup(() => actions.push("release:second"));
          emit = api.emit;
          node.append(document.createElement("button"));
          return { node };
        },
        update(handle: {node: Element}, props: string) { actions.push(`update:${props}`); handle.node.firstChild!.textContent = props; },
        dispose() { actions.push("dispose"); },
      },
    } });
    const view = (props: string) => ({ kind: "foreign", identity: "widget", adapter: "widget", tag: "section", props });
    r.commit(r.prepare(view("a")));
    const button = host.querySelector("button")!;
    r.commit(r.prepare(view("b")));
    equal(host.querySelector("button")!, button, "Foreign descendants stay with their adapter");
    equal(button.textContent, "b", "Foreign update receives props");
    equal(emit(0), true, "A live foreign callback is accepted");
    equal(messages[0], 0, "Numeric zero is a valid message");
    r.dispose();
    r.dispose();
    equal(actions.join(","), "mount:a,update:b,dispose,release:second,release:first", "Cleanup is idempotent and reverses acquisition order");
    equal(emit(1), false, "Disposed foreign callbacks are excluded");
  });

  await test("foreign callbacks use current handlers while captured senders reject stale generations", (host, renderer) => {
    let context!: ForeignContext;
    let captured!: (value: unknown) => boolean;
    const messages: string[] = [];
    const r = renderer({ foreignAdapters: {
      widget: {
        mount(_node: Element, _props: unknown, api: ForeignContext) { context = api; captured = api.capture(); },
        update() {},
        dispose() {},
      },
    } });
    const view = (version: string) => ({ kind: "foreign" as const, identity: "widget", adapter: "widget", tag: "section",
      props: { version }, handler(value: unknown) { messages.push(`${version}:${String(value)}`); } });
    r.commit(r.prepare(view("first")));
    r.commit(r.prepare(view("second")));
    equal(captured("old"), false, "A sender captured before an update is rejected");
    equal(context.emit("new"), true, "A permanent mount listener uses the current handler");
    equal(messages.join(","), "second:new", "Only the currently displayed handler receives callbacks");
    r.dispose();
    equal(captured("late"), false, "Disposed captured callbacks are rejected");
    equal(context.emit("late"), false, "Disposed permanent callbacks are rejected");
  });

  await test("partial foreign mount failure releases every registered resource", (host, renderer) => {
    const actions: string[] = [];
    const errors: (Error & {code?: string})[] = [];
    const failures: unknown[] = [];
    const owner = { session: "1", generation: "2" };
    const r = renderer({ onError: (error: unknown) => errors.push(error as Error),
      onBoundaryError(error, failedOwner) { failures.push(error); equal(failedOwner, owner, "Failure retains its owner"); }, foreignAdapters: {
      broken: {
        mount(node: Element, props: unknown, api: ForeignContext) {
          api.onCleanup(() => actions.push("first"));
          api.onCleanup(() => { actions.push("second"); throw new Error("cleanup failed"); });
          api.onCleanup(() => actions.push("third"));
          throw new Error("mount failed");
        },
        dispose() { actions.push("unacquired"); },
      },
    } });
    r.commit(r.prepare(element("main", [
      { kind: "foreign", identity: "broken", adapter: "broken", tag: "div", owner },
      element("button", [text("Healthy sibling")], { attributes: [{ name: "id", value: "healthy" }] }),
    ])));
    equal((failures[0] as Error)?.message, "mount failed", "Mount failure is surfaced to its boundary");
    equal(actions.join(","), "third,second,first", "A throwing cleanup does not skip the others");
    assert(errors.length >= 1, "Host receives failures");
    equal(host.textContent, "This component could not continue.Healthy sibling", "Failure fallback stays inside its boundary");
    const sibling = host.querySelector("#healthy");
    r.commit(r.prepare(element("main", [
      element("p", [text("Recovered")]),
      element("button", [text("Healthy sibling")], { attributes: [{ name: "id", value: "healthy" }] }),
    ])));
    equal(host.querySelector("#healthy"), sibling, "Fallback rendering preserves the healthy sibling");
    equal(host.textContent, "RecoveredHealthy sibling", "The renderer accepts recovery updates");
  });

  await test("foreign replacement releases before acquiring the replacement", (host, renderer) => {
    const actions: string[] = [];
    const adapter = (name: string) => ({
      mount() { actions.push(`mount:${name}`); },
      dispose() { actions.push(`dispose:${name}`); },
    });
    const r = renderer({ foreignAdapters: { a: adapter("a"), b: adapter("b") } });
    const view = (name: string) => ({ kind: "foreign", identity: "widget", adapter: name, tag: "div" });
    r.commit(r.prepare(view("a")));
    r.commit(r.prepare(view("b")));
    equal(actions.join(","), "mount:a,dispose:a,mount:b", "Replacement releases before acquisition");
  });

  await test("foreign subtree release clears scheduler resources before reporting cleanup failures", (host, renderer) => {
    const actions: string[] = [];
    const errors: (Error & {code?: string})[] = [];
    const owner = { session: "dom-cleanup", generation: 0n };
    const r = renderer({ foreignAdapters: {
      widget: {
        mount(_node: Element, name: string, api: ForeignContext) { api.onCleanup(() => actions.push(`extra:${name}`)); return name; },
        dispose(name: string) { actions.push(`dispose:${name}`); if (name === "b") throw new Error("release failed"); },
      },
    } });
    const view = (present: boolean) => present ? element("section", ["a", "b"].map(name => ({
      kind: "foreign", owner, identity: name, adapter: "widget", tag: "div", props: name,
    }))) : text("removed");
    const frame = (present: boolean) => ({ state: present, view: view(present), scopes: [{ owner, parent: null }], plans: [], outputs: [] });
    const scheduler = createScheduler<boolean, boolean, ReturnType<typeof view>, ReturnType<Renderer["prepare"]>>({
      state: true, prepare: (_state, input) => frame(input.message!),
      dom: { prepare: next => r.prepare(next), commit: (patch, context) => r.commit(patch, context), dispose: () => r.dispose(), fallback: () => r.dispose() },
      onError: (error: unknown) => errors.push(error as Error),
      onCleanupError(failures: unknown[]) { errors.push(...failures as Error[]); actions.push("reported"); },
    });
    try {
      scheduler.start(frame(true));
      equal(scheduler.inspect().scopes[0].resources, 4, "Foreign resources register with their scope");
      scheduler.enqueue({ target: owner, message: false });
      equal(scheduler.inspect().scopes[0].resources, 0, "Renderer removal removes scheduler resource registrations");
      equal(actions.join(","), "dispose:b,extra:b,dispose:a,extra:a,reported", "Cleanup failures are reported after all subtree resources release");
      equal(errors.length, 1, "A throwing cleanup is reported once");
      equal(scheduler.status, "running", "Cleanup failure alone leaves the root live");
    } finally { scheduler.dispose(); }
  });

  await test("external changes to owned children are rejected during preparation", (host, renderer) => {
    const r = renderer();
    r.commit(r.prepare(element("div", [text("owned")])));
    (host.firstChild as HTMLElement).append(document.createElement("span"));
    let error: unknown;
    try { r.prepare(element("div", [text("changed")])); } catch (value) { error = value; }
    equal((error as {code?: string} | undefined)?.code, "detached-boundary", "Unmanaged owned descendants are diagnosed");
    equal(host.firstChild!.textContent, "owned", "Preparation does not patch after external mutation");
  });

  await test("external foreign boundary removal fails and releases its resources", async (host, renderer) => {
    const errors: (Error & {code?: string})[] = [];
    let released = 0;
    const r = renderer({ onError: (error: unknown) => errors.push(error as Error), foreignAdapters: {
      widget: { mount() { return null; }, dispose() { released++; } },
    } });
    r.commit(r.prepare({ kind: "foreign", identity: "widget", adapter: "widget", tag: "div" }));
    host.firstChild!.remove();
    await tick();
    equal(released, 1, "Removed foreign resource is released");
    equal(errors[0]?.code, "detached-foreign", "External removal is reported");
    r.dispose();
    equal(released, 1, "Cleanup remains idempotent after failure");
  });

  await test("independent root failure leaves other mounts live", () => {
    const left = document.createElement("div");
    const right = document.createElement("div");
    document.body.append(left, right);
    const errors: (Error & {code?: string})[] = [];
    const a = createRenderer(left, { onError: (error: unknown) => errors.push(error as Error) });
    const b = createRenderer(right);
    try {
      a.commit(a.prepare(element("button", [text("fail")], { events: [{ type: "click", handler: () => { throw new Error("bad reducer input"); } }] })));
      b.commit(b.prepare(text("independent")));
      left.querySelector("button")!.click();
      equal(errors.length, 1, "Failed root calls its host");
      b.commit(b.prepare(text("still live")));
      equal(right.textContent, "still live", "Independent root can continue");
    } finally { a.dispose(); b.dispose(); left.remove(); right.remove(); }
  });
  return passed;
}
