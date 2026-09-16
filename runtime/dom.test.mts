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

export async function runDomTests() {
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

  for (const hydrated of [false, true]) {
    await test(`${hydrated ? "hydrated" : "mounted"} controls preserve selections awaiting browser events`, (host, renderer) => {
      const observations: Observation[] = [];
      const r = renderer();
      const view = (snapshot?: Snapshot, serial = 0n, externalRevision = 0n) => element("input", [], {
        control: control("draft", "server A", value => observations.push(value), {
          ...(snapshot ? {snapshot} : {}), serial, externalRevision,
        }),
      });
      let observed: Observation;
      if (hydrated) {
        host.innerHTML = '<input value="server A">';
        host.prepend(document.createComment(hydrationMarker("control", ["draft"])));
        const input = host.firstElementChild as HTMLInputElement;
        input.setSelectionRange(0, 0);
        const initial = view();
        const token = r.preflightHydration(initial, {drafts: "adopt"});
        observed = {kind: "hydrateAdopt", serial: 1n, snapshot: token.controls[0].snapshot};
        r.commitHydration(r.prepareHydration(token, initial));
      } else {
        r.commit(r.prepare(view()));
        const input = host.firstElementChild as HTMLInputElement;
        input.setSelectionRange(0, 0);
        input.dispatchEvent(new Event("select"));
        observed = observations.at(-1)!;
      }
      const input = host.firstElementChild as HTMLInputElement;
      input.focus();
      input.setSelectionRange(0, input.value.length);
      const initialSelection = observed.snapshot.selection!;
      r.commit(r.prepare(view({...observed.snapshot, selection: {
        direction: initialSelection.direction, stop: initialSelection.stop, start: initialSelection.start,
      }}, observed.serial)));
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

  await test("semantic form reset delivers one batch after its default action", async (host, renderer) => {
    const deliveries: FormObservation[] = [];
    const individual: Observation[] = [];
    const r = renderer();
    r.commit(r.prepare(element("form", [
      element("input", [], { attributes: [{ name: "value", value: "first default" }], control: control("first", "first draft", value => individual.push(value)) }),
      element("input", [], { attributes: [{ name: "value", value: "second default" }], control: control("second", "second draft", value => individual.push(value)) }),
    ], { form: { identity: "form", mode: "intercept", handler(value: FormObservation) { deliveries.push(value); return null; } } })));
    const form = host.firstChild as HTMLFormElement;
    form.reset();
    equal(deliveries.length, 0, "Reset values are not read during the reset event");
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
    await tick();
    equal(deliveries.length, 1, "Disposal cancels a pending reset observation");
  });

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
