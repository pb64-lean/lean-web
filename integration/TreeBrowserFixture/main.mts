import type { Owner } from "../../runtime/effects.mjs";
import type { ForeignContext } from "../../runtime/dom-types.mjs";
import type { Search } from "./provider.mjs";

interface Widget { id: string; owner: Owner; emit(value: unknown): boolean; disposed: boolean; cleanups: number; }

import * as api from "./program.mjs";
import { mountTree } from "../../runtime/tree.mjs";
import { stringFromJs } from "../../runtime/strings.mjs";

const searches: Search[] = [];
const widgets: Widget[] = [];
const outputs: {rootId: string; value: unknown; displayed: string | null}[] = [];
const failures: {rootId: string; code?: string; message: string}[] = [];
let rejectOutputs = false;

function mount(rootId: string) {
  return mountTree(document.getElementById(rootId)!, api, { rootId, limit: 20 }, {
    decodeProps(input: unknown) {
      const value = input as { rootId?: unknown; limit?: unknown } | null;
      return value && typeof value.rootId === "string" && /^[a-z]+$/.test(value.rootId) &&
        Number.isSafeInteger(value.limit) && (value.limit as number) >= 0 && (value.limit as number) <= 1000
        ? { ok: true, value: api.makeProps(value.rootId, BigInt(value.limit as number)) }
        : { ok: false, error: "invalid root props" };
    },
    decodeOutput(output: unknown) {
      const values = api.outputValues(output);
      return !rejectOutputs && values.length === 1 && typeof values[0] === "string"
        ? { ok: true, value: values[0] } : { ok: false, error: "invalid root output" };
    },
    decodeForeignMessage(value: unknown, reference: unknown) {
      return typeof value === "string" && value.length <= 2000
        ? { ok: true, value: api.widgetMessage(reference, stringFromJs(value)) }
        : { ok: false, error: "invalid widget message" };
    },
    effects: { "Web.Integration.TreeBrowserFixture.provider": { searches } },
    renderer: { foreignAdapters: { widget: {
      mount(node: Element, _props: unknown, context: ForeignContext) {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = "Widget";
        const click = () => context.emit("clicked");
        button.addEventListener("click", click);
        node.append(button);
        const widget = { id: node.id, owner: context.owner!, emit: context.emit, disposed: false, cleanups: 0 };
        widgets.push(widget);
        context.onCleanup(() => { button.removeEventListener("click", click); widget.cleanups++; });
        return widget;
      },
      dispose(widget: Widget) { widget.disposed = true; },
    } } },
    onOutput: (value: unknown) => outputs.push({ rootId, value, displayed: document.getElementById(rootId + "-saved")!.textContent }),
    onError: (error: unknown) => { const failure = error as Error & {code?: string}; return failures.push({ rootId, code: failure.code, message: failure.message }); },
  });
}

const first = mount("first");
const second = mount("second");
const fixtureState = { first, second, searches, widgets, outputs, failures,
  rejectOutputs: () => { rejectOutputs = true; } };
declare global { var treeExample: typeof fixtureState; }
globalThis.treeExample = fixtureState;
