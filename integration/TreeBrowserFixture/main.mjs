import * as api from "./program.mjs";
import { mountTree } from "../../runtime/tree.mjs";
import { stringFromJs } from "../../runtime/strings.mjs";

const searches = [];
const widgets = [];
const outputs = [];
const failures = [];
let rejectOutputs = false;

function mount(rootId) {
  return mountTree(document.getElementById(rootId), api, { rootId, limit: 20 }, {
    decodeProps(value) {
      return value && typeof value.rootId === "string" && /^[a-z]+$/.test(value.rootId) &&
        Number.isSafeInteger(value.limit) && value.limit >= 0 && value.limit <= 1000
        ? { ok: true, value: api.makeProps(value.rootId, BigInt(value.limit)) }
        : { ok: false, error: "invalid root props" };
    },
    decodeOutput(output) {
      const values = api.outputValues(output);
      return !rejectOutputs && values.length === 1 && typeof values[0] === "string"
        ? { ok: true, value: values[0] } : { ok: false, error: "invalid root output" };
    },
    decodeForeignMessage(value, reference) {
      return typeof value === "string" && value.length <= 2000
        ? { ok: true, value: api.widgetMessage(reference, stringFromJs(value)) }
        : { ok: false, error: "invalid widget message" };
    },
    registry: () => ({ run(operation, context) {
      let finish;
      const promise = new Promise(resolve => { finish = value => resolve({ ok: true, value }); });
      const search = { owner: context.owner, key: api.operationKey(operation),
        query: api.operationQuery(operation), cancelled: false, finish };
      searches.push(search);
      return { promise, cancel() { search.cancelled = true; } };
    } }),
    renderer: { foreignAdapters: { widget: {
      mount(node, _props, context) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Widget";
        const click = () => context.emit("clicked");
        button.addEventListener("click", click);
        node.append(button);
        const widget = { id: node.id, owner: context.owner, emit: context.emit, disposed: false, cleanups: 0 };
        widgets.push(widget);
        context.onCleanup(() => { button.removeEventListener("click", click); widget.cleanups++; });
        return widget;
      },
      dispose(widget) { widget.disposed = true; },
    } } },
    onOutput: value => outputs.push({ rootId, value, displayed: document.getElementById(rootId + "-saved").textContent }),
    onError: error => failures.push({ rootId, code: error.code, message: error.message }),
  });
}

const first = mount("first");
const second = mount("second");
globalThis.treeExample = { first, second, searches, widgets, outputs, failures,
  rejectOutputs: () => { rejectOutputs = true; } };
