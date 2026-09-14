import type { ControlObservation, EventSnapshot, FormInput, HostView } from "./dom-types.mjs";

export type WasmBindingSender = (input: string) => unknown | PromiseLike<unknown>;

export interface WasmViewOptions {
  onError?(error: unknown): unknown;
}

type WireObject = { [name: string]: unknown };

function selectionPayload(value: { start: number; stop: number | null; direction: string } | null): WireObject | null {
  return value === null ? null : {
    start: String(value.start),
    stop: String(value.stop ?? value.start),
    direction: value.direction,
  };
}

function object(value: unknown, label: string): WireObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${label} must be an object`);
  return value as WireObject;
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string") throw new TypeError(`${label} must be text`);
  return value;
}

function natural(value: unknown, label: string): bigint {
  const source = text(value, label);
  if (!/^(0|[1-9][0-9]*)$/.test(source)) throw new TypeError(`${label} must be a natural decimal string`);
  return BigInt(source);
}

function eventPayload(snapshot: EventSnapshot): WireObject {
  return {
    facts: snapshot.facts,
    modifiers: snapshot.modifiers,
    button: String(snapshot.button),
    key: snapshot.key,
    code: snapshot.code,
    repeating: snapshot.repeating,
    composing: snapshot.composing,
    value: snapshot.value,
    inputType: snapshot.inputType,
    data: snapshot.data,
    compositionData: snapshot.data ?? "",
    selection: selectionPayload(snapshot.selection),
  };
}

function controlPayload(input: ControlObservation): WireObject {
  return {
    ...input,
    serial: String(input.serial),
    snapshot: {
      ...input.snapshot,
      selection: selectionPayload(input.snapshot.selection),
    },
  };
}

function formPayload(input: FormInput): WireObject {
  return {
    ...input,
    controls: input.controls.map(control => ({
      ...control,
      observation: controlPayload(control.observation),
    })),
    submitter: input.submitter ?? null,
  };
}

function bindingInput(kind: string, binding: string, payload: unknown): string {
  return JSON.stringify({ kind, binding, payload });
}

export function decodeWasmView(source: string | unknown, send: WasmBindingSender, options: WasmViewOptions = {}): HostView {
  if (typeof send !== "function") throw new TypeError("Wasm view input sender must be callable");
  const report = (error: unknown) => {
    try {
      if (options.onError) options.onError(error);
      else console.error(error);
    } catch {}
  };
  const deliver = (kind: string, binding: string, payload: unknown) => {
    try { Promise.resolve(send(bindingInput(kind, binding, payload))).catch(report); }
    catch (error) { report(error); }
  };
  const decode = (input: unknown): HostView => {
    const view = object(input, "Wasm view");
    const kind = text(view.kind, "Wasm view kind");
    if (kind === "text") return view as unknown as HostView;
    if (kind === "fragment") {
      if (!Array.isArray(view.children)) throw new TypeError("Fragment children must be an array");
      return { ...view, children: view.children.map(decode) } as unknown as HostView;
    }
    if (kind === "conditional") {
      return { ...view, whenTrue: decode(view.whenTrue), whenFalse: decode(view.whenFalse) } as HostView;
    }
    if (kind === "keyed") {
      if (!Array.isArray(view.children)) throw new TypeError("Keyed children must be an array");
      return { ...view, children: view.children.map((child, index) => {
        const entry = object(child, `Keyed child ${index}`);
        return { key: text(entry.key, "Keyed child key"), view: decode(entry.view) };
      }) } as unknown as HostView;
    }
    if (kind === "component" || kind === "located") return { ...view, view: decode(view.view) } as HostView;
    if (kind === "foreign" || kind === "raw") return view as unknown as HostView;
    if (kind !== "element") throw new TypeError(`Unknown Wasm view kind ${kind}`);
    const result = { ...view };
    if (!Array.isArray(view.children)) throw new TypeError("Element children must be an array");
    result.children = view.children.map(decode);
    if (!Array.isArray(view.events)) throw new TypeError("Element events must be an array");
    result.events = view.events.map((input, index) => {
      const event = object(input, `Element event ${index}`);
      const binding = text(event.binding, "Event binding");
      const { binding: _, ...settings } = event;
      return { ...settings, handler(snapshot: EventSnapshot) {
        deliver("event", binding, eventPayload(snapshot));
        return null;
      } };
    });
    if (view.control !== undefined) {
      const control = object(view.control, "Control binding");
      const binding = text(control.binding, "Control binding address");
      const { binding: _, serial, revision, externalRevision, ...settings } = control;
      result.control = {
        ...settings,
        serial: natural(serial, "Control serial"),
        revision: natural(revision, "Control revision"),
        externalRevision: natural(externalRevision, "Control external revision"),
        handler(input: ControlObservation) {
          deliver("control", binding, controlPayload(input));
          return null;
        },
      };
    }
    if (view.form !== undefined) {
      const form = object(view.form, "Form binding");
      const binding = text(form.binding, "Form binding address");
      const { binding: _, ...settings } = form;
      result.form = { ...settings, handler(input: FormInput) {
        deliver("form", binding, formPayload(input));
        return null;
      } };
    }
    return result as unknown as HostView;
  };
  return decode(typeof source === "string" ? JSON.parse(source) : source);
}
