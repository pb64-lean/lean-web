import type { ControlObservation, EventSnapshot, FormInput, HostView, ImmediateRequest } from "./dom-types.mjs";
import type { ImmediateOperation } from "./immediate.mjs";

export type WasmBindingSender = (input: string) => unknown | PromiseLike<unknown>;

export interface WasmViewOptions {
  onError?(error: unknown): unknown;
}

type WireObject = { [name: string]: unknown };

const immediateFields = new Set([
  "trusted", "cancelable", "bubbles", "altKey", "controlKey", "metaKey", "shiftKey", "button",
  "key", "code", "repeating", "composing", "value", "inputType", "data", "compositionData",
  "selectionStart", "selectionStop", "selectionDirection",
] as const);
type ImmediateField = typeof immediateFields extends Set<infer Field> ? Field : never;
type ImmediateText = readonly ({readonly kind: "literal"; readonly value: string} |
  {readonly kind: "field"; readonly field: ImmediateField})[];
type ImmediateTest = {readonly kind: "equals" | "differs"; readonly field: ImmediateField; readonly value: string} |
  {readonly kind: "present" | "absent"; readonly field: ImmediateField};
type ImmediateTemplate =
  {readonly kind: "focus"; readonly target: "current" | "id"; readonly value: ImmediateText; readonly preventScroll: boolean} |
  {readonly kind: "openWindow" | "writeClipboard"; readonly value: ImmediateText} |
  {readonly kind: "extension"; readonly name: string; readonly value: ImmediateText};
interface ImmediateRule {readonly predicate: readonly ImmediateTest[]; readonly operation: ImmediateTemplate}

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

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new TypeError(`${label} must be boolean`);
  return value;
}

function immediateField(value: unknown, label: string): ImmediateField {
  const field = text(value, label);
  if (!immediateFields.has(field as ImmediateField)) throw new TypeError(`${label} is unknown`);
  return field as ImmediateField;
}

function immediateText(value: unknown, label: string): ImmediateText {
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array`);
  return value.map((input, index) => {
    const part = object(input, `${label} part ${index}`);
    const kind = text(part.kind, `${label} part ${index} kind`);
    if (kind === "literal") return { kind, value: text(part.value, `${label} part ${index} value`) };
    if (kind === "field") return { kind, field: immediateField(part.field, `${label} part ${index} field`) };
    throw new TypeError(`${label} part ${index} has an unknown kind`);
  });
}

function immediateRules(value: unknown, label: string): readonly ImmediateRule[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array`);
  return value.map((input, index) => {
    const source = object(input, `${label} ${index}`);
    if (!Array.isArray(source.predicate)) throw new TypeError(`${label} ${index} predicate must be an array`);
    const predicate: ImmediateTest[] = source.predicate.map((input, testIndex) => {
      const test = object(input, `${label} ${index} predicate ${testIndex}`);
      const kind = text(test.kind, `${label} ${index} predicate ${testIndex} kind`);
      const field = immediateField(test.field, `${label} ${index} predicate ${testIndex} field`);
      if (kind === "equals" || kind === "differs") {
        return { kind, field, value: text(test.value, `${label} ${index} predicate ${testIndex} value`) };
      }
      if (kind === "present" || kind === "absent") return { kind, field };
      throw new TypeError(`${label} ${index} predicate ${testIndex} has an unknown kind`);
    });
    const operationSource = object(source.operation, `${label} ${index} operation`);
    const kind = text(operationSource.kind, `${label} ${index} operation kind`);
    let operation: ImmediateTemplate;
    if (kind === "focus") {
      const target = text(operationSource.target, `${label} ${index} focus target`);
      if (target !== "current" && target !== "id") throw new TypeError(`${label} ${index} focus target is unknown`);
      operation = { kind, target, value: immediateText(operationSource.value, `${label} ${index} focus value`),
        preventScroll: boolean(operationSource.preventScroll, `${label} ${index} focus preventScroll`) };
    } else if (kind === "openWindow" || kind === "writeClipboard") {
      operation = { kind, value: immediateText(operationSource.value, `${label} ${index} operation value`) };
    } else if (kind === "extension") {
      operation = { kind, name: text(operationSource.name, `${label} ${index} extension name`),
        value: immediateText(operationSource.value, `${label} ${index} extension value`) };
    } else throw new TypeError(`${label} ${index} operation kind is unknown`);
    return { predicate, operation };
  });
}

function eventField(snapshot: EventSnapshot, field: ImmediateField): string | undefined {
  switch (field) {
    case "trusted": return String(snapshot.facts.trusted);
    case "cancelable": return String(snapshot.facts.cancelable);
    case "bubbles": return String(snapshot.facts.bubbles);
    case "altKey": return String(snapshot.modifiers.altKey);
    case "controlKey": return String(snapshot.modifiers.controlKey);
    case "metaKey": return String(snapshot.modifiers.metaKey);
    case "shiftKey": return String(snapshot.modifiers.shiftKey);
    case "button": return String(snapshot.button);
    case "key": return snapshot.key;
    case "code": return snapshot.code;
    case "repeating": return String(snapshot.repeating);
    case "composing": return String(snapshot.composing);
    case "value": return snapshot.value;
    case "inputType": return snapshot.inputType;
    case "data": return snapshot.data ?? undefined;
    case "compositionData": return snapshot.data ?? "";
    case "selectionStart": return snapshot.selection === null ? undefined : String(snapshot.selection.start);
    case "selectionStop": return snapshot.selection === null ? undefined : String(snapshot.selection.stop ?? snapshot.selection.start);
    case "selectionDirection": return snapshot.selection?.direction;
  }
}

function matchesImmediate(rule: ImmediateRule, snapshot: EventSnapshot): boolean {
  return rule.predicate.every(test => {
    const actual = eventField(snapshot, test.field);
    switch (test.kind) {
      case "equals": return actual === test.value;
      case "differs": return actual !== test.value;
      case "present": return actual !== undefined;
      case "absent": return actual === undefined;
    }
  });
}

function evaluateImmediateText(value: ImmediateText, snapshot: EventSnapshot): string {
  return value.map(part => part.kind === "literal" ? part.value : eventField(snapshot, part.field) ?? "").join("");
}

function evaluateImmediateOperation(value: ImmediateTemplate, snapshot: EventSnapshot): ImmediateOperation {
  if (value.kind === "focus") return { kind: value.kind, target: value.target,
    value: evaluateImmediateText(value.value, snapshot), preventScroll: value.preventScroll };
  if (value.kind === "extension") return { kind: value.kind, name: value.name,
    value: evaluateImmediateText(value.value, snapshot) };
  return { kind: value.kind, value: evaluateImmediateText(value.value, snapshot) };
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
    if (kind === "foreign") {
      const binding = view.binding;
      if (binding !== null && typeof binding !== "string") throw new TypeError("Foreign binding must be text or null");
      const { binding: _, ...fields } = view;
      return { ...fields, ...(typeof binding === "string" ? { handler(value: unknown) {
        deliver("foreign", binding, value);
        return null;
      } } : {}) } as unknown as HostView;
    }
    if (kind === "raw") return view as unknown as HostView;
    if (kind !== "element") throw new TypeError(`Unknown Wasm view kind ${kind}`);
    const result = { ...view };
    if (!Array.isArray(view.children)) throw new TypeError("Element children must be an array");
    result.children = view.children.map(decode);
    if (!Array.isArray(view.events)) throw new TypeError("Element events must be an array");
    result.events = view.events.map((input, index) => {
      const event = object(input, `Element event ${index}`);
      const binding = text(event.binding, "Event binding");
      const rules = immediateRules(event.immediate, `Element event ${index} immediate rules`);
      const { binding: _, immediate: _immediate, ...settings } = event;
      return { ...settings, handler(snapshot: EventSnapshot) {
        deliver("event", binding, eventPayload(snapshot));
        return null;
      }, ...(rules.length === 0 ? {} : { action(snapshot: EventSnapshot): ImmediateRequest | null {
        const rule = rules.findIndex(candidate => matchesImmediate(candidate, snapshot));
        if (rule < 0) return null;
        return {
          operation: evaluateImmediateOperation(rules[rule].operation, snapshot),
          outcome(result) {
            deliver("immediate", binding, {
              rule: String(rule), event: eventPayload(snapshot), outcome: result.ok
                ? { ok: true, value: result.value }
                : { ok: false, error: result.error.kind, message: result.error.message },
            });
            return null;
          },
        };
      } }) };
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
