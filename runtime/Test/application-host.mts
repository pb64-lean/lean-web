import { startWasmBrowserApplication, type WasmApplicationBootstrap, type WasmApplicationView, type WasmClientCommand } from "../wasm-application.mjs";
import { createDialogManager } from "../dialogs.mjs";

type Options = Parameters<WasmApplicationBootstrap<WasmApplicationView, WasmClientCommand>["createClient"]>[0];
type Frame = Parameters<Options["onFrame"]>[0];

const element = (tag: string, value: string, attributes: {name: string; value: string}[] = []) => ({
  kind: "element", tag, namespace: "http://www.w3.org/1999/xhtml", attributes,
  properties: {}, events: [], children: [{ kind: "text", value }],
});

export async function navigationTest() {
  const host = document.createElement("div");
  host.id = "app";
  document.body.append(host);
  const pending: {payload: {kind: string; value: {path: string}}; resolve: (frame: Frame) => void}[] = [];
  let callbacks: Options;
  let revision = 0;
  const frame = (title: string): Frame => ({
    revision: String(++revision), outputs: [], view: {
      html: { kind: "fragment", children: [
        element("h1", title, [{ name: "id", value: "heading" }, { name: "tabindex", value: "-1" }]),
        ...["a", "b"].map(name => element("a", name, [
          { name: "id", value: "route-" + name }, { name: "href", value: "/" + name },
          { name: "data-web-route", value: "" },
        ])),
      ] },
      bindingGeneration: String(revision), maxRetainedViews: "1025", host: "#app", title,
      dialogs: [], routeFocus: "#heading", routes: { kind: "any" }, keyboardRules: [],
      preferenceKeys: [], modalBackground: "", modalBodyClass: "",
    } as unknown as WasmApplicationView,
  });
  const focus: {title: string; path: string}[] = [];
  const onFocus = (event: FocusEvent) => {
    if ((event.target as HTMLElement).id === "heading") {
      focus.push({ title: document.title, path: window.location.pathname });
    }
  };
  document.addEventListener("focusin", onFocus);
  const app = await startWasmBrowserApplication({
    createClient(options) {
      callbacks = options;
      return {
        async initialize() { const value = frame("Initial"); options.onFrame(value); return value; },
        dispatch(payload) {
          if ((payload as {kind: string}).kind === "activate") {
            const value = frame("Active");
            options.onFrame(value);
            return Promise.resolve(value);
          }
          return new Promise(resolve => pending.push({ payload: payload as typeof pending[number]["payload"], resolve }));
        },
        async dispose() {},
      };
    },
    async close() {},
  });
  try {
    document.querySelector<HTMLAnchorElement>("#route-a")!.click();
    document.querySelector<HTMLAnchorElement>("#route-b")!.click();
    callbacks!.onFrame(frame("Unrelated completion"));
    const unrelated = focus.slice();
    const a = frame("Page A");
    callbacks!.onFrame(a);
    pending[0].resolve(a);
    await Promise.resolve();
    const first = focus.slice();
    const b = frame("Page B");
    callbacks!.onFrame(b);
    pending[1].resolve(b);
    await Promise.resolve();
    return { paths: pending.map(item => item.payload.value.path), unrelated, first, final: focus };
  } finally {
    await app.dispose();
    document.removeEventListener("focusin", onFocus);
    host.remove();
  }
}

let modal: ReturnType<typeof createDialogManager> | undefined;
let modalHost: HTMLElement | undefined;

export function dialogTest(kind: "editable" | "native" | "empty" | "shadow" | "shadowPlaintext") {
  disposeDialogs();
  const host = document.createElement("div");
  host.innerHTML = `<button id="opener">Open</button><section id="dialog" role="dialog" aria-label="Editor"></section>`;
  const dialog = host.querySelector<HTMLElement>("#dialog")!;
  if (kind === "editable") dialog.innerHTML = '<div id="editor" contenteditable="">Edit</div>';
  if (kind === "native") dialog.innerHTML = `
    <button class="hidden">Hidden</button>
    <button tabindex="-1">Excluded</button>
    <fieldset disabled><input id="disabled"></fieldset>
    <details><summary id="summary">Details</summary><input id="closed"></details>
    <input id="radio-a" type="radio" name="group"><input id="radio-b" type="radio" name="group" checked>
    <button id="positive-later" tabindex="2">Two</button><button id="positive-first" tabindex="1">One</button>
    <button id="last">Last</button>`;
  if (kind === "shadow" || kind === "shadowPlaintext") {
    const shadow = document.createElement("div");
    shadow.id = "shadow";
    shadow.attachShadow({ mode: "open" }).innerHTML = `<div id="shadow-editor" contenteditable="${kind === 'shadowPlaintext' ? 'plaintext-only' : 'true'}">Shadow editor</div>`;
    dialog.append(shadow);
  }
  document.body.append(host);
  host.querySelector<HTMLButtonElement>("#opener")!.focus();
  modalHost = host;
  modal = createDialogManager(host);
  modal.update([{ key: "editor", selector: "#dialog", initialFocus: "", fallbackFocus: "" }], "", "modal-open");
}

export function nestedDialog() {
  const node = document.createElement("section");
  node.id = "nested";
  node.innerHTML = '<input id="nested-input">';
  modalHost!.querySelector("#dialog")!.append(node);
  modal!.update([
    { key: "editor", selector: "#dialog", initialFocus: "", fallbackFocus: "" },
    { key: "nested", selector: "#nested", initialFocus: "", fallbackFocus: "" },
  ], "", "modal-open");
}

export function closeNested() {
  modalHost!.querySelector("#nested")!.remove();
  modal!.update([{ key: "editor", selector: "#dialog", initialFocus: "", fallbackFocus: "" }], "", "modal-open");
}

export function closeDialogs() { modal!.update([], "", "modal-open"); }

export function disposeDialogs() {
  modal?.dispose();
  modalHost?.remove();
  modal = undefined;
  modalHost = undefined;
}
