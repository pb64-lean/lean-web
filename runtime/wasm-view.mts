import type { ControlObservation, EventSnapshot, FormInput, HostView, ImmediateRequest } from "./dom-types.mjs";
import type { ImmediateOperation } from "./immediate.mjs";
import {BindingCaptureError, type BindingCapture} from "./binding-captures.mjs";
import { eventReads } from "./event-snapshot.mjs";

export type WasmBindingSender = (input: string) => unknown | PromiseLike<unknown>;

export interface WasmViewOptions {
  onError?(error: unknown): unknown;
  captureSender?(): WasmBindingSender;
  captureBinding?(binding: string, once: boolean): BindingCapture;
  selectImmediate?(binding: string, snapshot: EventSnapshot): unknown;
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
  {readonly kind: "present" | "absent"; readonly field: ImmediateField} |
  {readonly kind: "matching" | "notMatching"; readonly field: ImmediateField; readonly pattern: TextPattern} |
  {readonly kind: "any"; readonly tests: readonly ImmediateTest[]} |
  {readonly kind: "not"; readonly test: ImmediateTest};
type TextPattern = {readonly kind: "literal"; readonly value: string} | {readonly kind: "any"} |
  {readonly kind: "range"; readonly first: number; readonly last: number} |
  {readonly kind: "sequence" | "choice"; readonly patterns: readonly TextPattern[]} |
  {readonly kind: "star"; readonly pattern: TextPattern};
type ImmediateTemplate =
  {readonly kind: "focus"; readonly target: "current" | "id"; readonly value: ImmediateText; readonly preventScroll: boolean} |
  {readonly kind: "openWindow" | "writeClipboard"; readonly value: ImmediateText} |
  {readonly kind: "extension"; readonly name: string; readonly value: ImmediateText} |
  {readonly kind: "preventDefault"} |
  {readonly kind: "stopPropagation"; readonly immediate: boolean} |
  {readonly kind: "setTransferData"; readonly target: "drag" | "clipboard"; readonly format: ImmediateText; readonly value: ImmediateText} |
  {readonly kind: "clearTransferData"; readonly target: "drag" | "clipboard"; readonly format: ImmediateText | null} |
  {readonly kind: "setDropEffect"; readonly value: DataTransfer["dropEffect"]} |
  {readonly kind: "setDragEffect"; readonly value: DataTransfer["effectAllowed"]} |
  {readonly kind: "pointerCapture"; readonly capture: boolean} |
  {readonly kind: "sequence"; readonly operations: readonly ImmediateTemplate[]};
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

function textPattern(input: unknown, depth = 0): TextPattern {
  if (depth > 64) throw new TypeError("Immediate pattern nesting limit exceeded");
  const value = object(input, "Immediate pattern");
  const kind = text(value.kind, "Immediate pattern kind");
  if (kind === "literal") return { kind, value: text(value.value, "Immediate literal") };
  if (kind === "any") return { kind };
  if (kind === "range") {
    const codepoint = (input: unknown): number => {
      const result = Number(text(input, "Pattern code point"));
      if (!Number.isInteger(result) || result < 0 || result > 0x10ffff || (result >= 0xd800 && result <= 0xdfff)) throw new TypeError("Invalid pattern code point");
      return result;
    };
    return { kind, first: codepoint(value.first), last: codepoint(value.last) };
  }
  if (kind === "sequence" || kind === "choice") {
    if (!Array.isArray(value.patterns)) throw new TypeError("Pattern children must be an array");
    return { kind, patterns: value.patterns.map(pattern => textPattern(pattern, depth + 1)) };
  }
  if (kind === "star") return { kind, pattern: textPattern(value.pattern, depth + 1) };
  throw new TypeError("Unknown immediate pattern");
}

function immediateTest(input: unknown, depth = 0): ImmediateTest {
  if (depth > 64) throw new TypeError("Immediate predicate nesting limit exceeded");
  const test = object(input, "Immediate predicate");
  const kind = text(test.kind, "Immediate predicate kind");
  if (kind === "not") return { kind, test: immediateTest(test.test, depth + 1) };
  if (kind === "any") {
    if (!Array.isArray(test.tests)) throw new TypeError("Immediate predicate children must be an array");
    return { kind, tests: test.tests.map(test => immediateTest(test, depth + 1)) };
  }
  const field = immediateField(test.field, "Immediate predicate field");
  if (kind === "equals" || kind === "differs") return { kind, field, value: text(test.value, "Immediate predicate value") };
  if (kind === "present" || kind === "absent") return { kind, field };
  if (kind === "matching" || kind === "notMatching") return { kind, field, pattern: textPattern(test.pattern) };
  throw new TypeError("Unknown immediate predicate");
}

function immediateOperation(input: unknown, depth = 0): ImmediateTemplate {
  if (depth > 64) throw new TypeError("Immediate operation nesting limit exceeded");
  const value = object(input, "Immediate operation");
  const kind = text(value.kind, "Immediate operation kind");
  if (kind === "focus") {
    const target = text(value.target, "Immediate focus target");
    if (target !== "current" && target !== "id") throw new TypeError("Unknown immediate focus target");
    return { kind, target, value: immediateText(value.value, "Immediate focus value"), preventScroll: boolean(value.preventScroll, "Immediate focus preventScroll") };
  }
  if (kind === "openWindow" || kind === "writeClipboard") return { kind, value: immediateText(value.value, "Immediate value") };
  if (kind === "extension") return { kind, name: text(value.name, "Immediate extension name"), value: immediateText(value.value, "Immediate extension value") };
  if (kind === "preventDefault") return { kind };
  if (kind === "stopPropagation") return { kind, immediate: boolean(value.immediate, "Immediate propagation mode") };
  if (kind === "pointerCapture") return { kind, capture: boolean(value.capture, "Immediate pointer capture") };
  if (kind === "setTransferData" || kind === "clearTransferData") {
    const target = text(value.target, "Immediate transfer target");
    if (target !== "drag" && target !== "clipboard") throw new TypeError("Unknown immediate transfer target");
    if (kind === "setTransferData") return { kind, target, format: immediateText(value.format, "Immediate transfer format"), value: immediateText(value.value, "Immediate transfer value") };
    return { kind, target, format: value.format === null ? null : immediateText(value.format, "Immediate transfer format") };
  }
  if (kind === "setDropEffect") {
    const effect = text(value.value, "Immediate drop effect");
    if (!["none", "copy", "link", "move"].includes(effect)) throw new TypeError("Unknown immediate drop effect");
    return { kind, value: effect as DataTransfer["dropEffect"] };
  }
  if (kind === "setDragEffect") {
    const effect = text(value.value, "Immediate drag effect");
    if (!["none", "copy", "copyLink", "copyMove", "link", "linkMove", "move", "all", "uninitialized"].includes(effect)) throw new TypeError("Unknown immediate drag effect");
    return { kind, value: effect as DataTransfer["effectAllowed"] };
  }
  if (kind === "sequence") {
    if (!Array.isArray(value.operations)) throw new TypeError("Immediate sequence must be an array");
    return { kind, operations: value.operations.map(operation => immediateOperation(operation, depth + 1)) };
  }
  throw new TypeError("Unknown immediate operation");
}

function immediateRules(value: unknown, label: string): readonly ImmediateRule[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError(`${label} must be an array`);
  return value.map(input => {
    const source = object(input, label);
    if (!Array.isArray(source.predicate)) throw new TypeError(`${label} predicate must be an array`);
    return { predicate: source.predicate.map(test => immediateTest(test)), operation: immediateOperation(source.operation) };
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

function matchesPattern(pattern: TextPattern, value: string): boolean {
  const input = Array.from(value);
  const ends = (pattern: TextPattern, start: number): number[] => {
    switch (pattern.kind) {
      case "literal": {
        const chars = Array.from(pattern.value);
        return start + chars.length <= input.length && chars.every((char, index) => char === input[start + index]) ? [start + chars.length] : [];
      }
      case "any": return start < input.length ? [start + 1] : [];
      case "range": {
        const char = input[start]?.codePointAt(0);
        return char !== undefined && pattern.first <= char && char <= pattern.last ? [start + 1] : [];
      }
      case "sequence": return pattern.patterns.reduce((positions, pattern) => [...new Set(positions.flatMap(position => ends(pattern, position)))], [start]);
      case "choice": return [...new Set(pattern.patterns.flatMap(pattern => ends(pattern, start)))];
      case "star": {
        const visited = new Set([start]);
        let frontier = [start];
        while (frontier.length > 0) {
          const next: number[] = [];
          for (const position of frontier) for (const end of ends(pattern.pattern, position)) {
            if (end > position && !visited.has(end)) { visited.add(end); next.push(end); }
          }
          frontier = next;
        }
        return [...visited];
      }
    }
  };
  return ends(pattern, 0).includes(input.length);
}

function matchesImmediateTest(test: ImmediateTest, snapshot: EventSnapshot): boolean {
  if (test.kind === "not") return !matchesImmediateTest(test.test, snapshot);
  if (test.kind === "any") return test.tests.some(test => matchesImmediateTest(test, snapshot));
  const actual = eventField(snapshot, test.field);
  switch (test.kind) {
    case "equals": return actual === test.value;
    case "differs": return actual !== test.value;
    case "present": return actual !== undefined;
    case "absent": return actual === undefined;
    case "matching": return actual !== undefined && matchesPattern(test.pattern, actual);
    case "notMatching": return actual !== undefined && !matchesPattern(test.pattern, actual);
  }
}

function matchesImmediate(rule: ImmediateRule, snapshot: EventSnapshot): boolean {
  return rule.predicate.every(test => matchesImmediateTest(test, snapshot));
}

function evaluateImmediateText(value: ImmediateText, snapshot: EventSnapshot): string {
  return value.map(part => part.kind === "literal" ? part.value : eventField(snapshot, part.field) ?? "").join("");
}

function evaluateImmediateOperation(value: ImmediateTemplate, snapshot: EventSnapshot): ImmediateOperation {
  if (value.kind === "sequence") return { kind: value.kind, operations: value.operations.map(value => evaluateImmediateOperation(value, snapshot)) };
  if (value.kind === "setTransferData") return { kind: value.kind, target: value.target, format: evaluateImmediateText(value.format, snapshot), value: evaluateImmediateText(value.value, snapshot) };
  if (value.kind === "clearTransferData") return { kind: value.kind, target: value.target, format: value.format === null ? null : evaluateImmediateText(value.format, snapshot) };
  if (value.kind === "preventDefault" || value.kind === "stopPropagation" || value.kind === "pointerCapture" || value.kind === "setDropEffect" || value.kind === "setDragEffect") return value;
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
  return { ...snapshot };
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

function decodeOwner(input: unknown): import("./effects.mjs").Owner {
  const owner = object(input, "View owner");
  const session = text(owner.session, "Owner session");
  const generation = text(owner.generation, "Owner generation");
  natural(session, "Owner session");
  natural(generation, "Owner generation");
  if (!Array.isArray(owner.path)) throw new TypeError("Owner path must be an array");
  const path = owner.path.map(input => {
    const key = object(input, "Owner child key");
    return Object.freeze({ slot: text(key.slot, "Owner slot"),
      componentType: text(key.componentType, "Owner component type"), key: text(key.key, "Owner key") });
  });
  return Object.freeze({ session, generation, path: Object.freeze(path) });
}

export function createWasmViewDecoder(send: WasmBindingSender, options: WasmViewOptions = {}): (source: unknown) => HostView {
  type Owner = import("./effects.mjs").Owner;
  const nodes = new WeakMap<object, Map<Owner | undefined, HostView>>();
  const owners = new WeakMap<object, Owner>();
  if (typeof send !== "function") throw new TypeError("Wasm view input sender must be callable");
  const report = (error: unknown) => {
    try {
      if (options.onError) options.onError(error);
      else console.error(error);
    } catch {}
  };
  const deliver = (kind: string, binding: string, payload: unknown, sender = send) => {
    try { Promise.resolve(sender(bindingInput(kind, binding, payload))).catch(report); }
    catch (error) { report(error); }
  };
  const decode = (input: unknown, inherited?: import("./effects.mjs").Owner): HostView => {
    const fields = object(input, "Wasm view");
    let owner = inherited;
    if (fields.owner !== undefined) {
      const source = object(fields.owner, "View owner");
      owner = owners.get(source);
      if (owner === undefined) { owner = decodeOwner(source); owners.set(source, owner); }
    }
    const cached = nodes.get(fields)?.get(owner);
    if (cached !== undefined) return cached;
    const decoded = decodeNode(fields, owner);
    let contexts = nodes.get(fields);
    if (contexts === undefined) { contexts = new Map(); nodes.set(fields, contexts); }
    contexts.set(owner, decoded);
    return decoded;
  };
  const decodeNode = (fields: WireObject, owner?: Owner): HostView => {
    const view: WireObject = { ...fields, ...(owner === undefined ? {} : { owner }) };
    const decodeChild = (input: unknown) => decode(input, owner);
    const kind = text(view.kind, "Wasm view kind");
    if (kind === "text") return view as unknown as HostView;
    if (kind === "fragment") {
      if (!Array.isArray(view.children)) throw new TypeError("Fragment children must be an array");
      return { ...view, children: view.children.map(decodeChild) } as unknown as HostView;
    }
    if (kind === "conditional") {
      return { ...view, whenTrue: decodeChild(view.whenTrue), whenFalse: decodeChild(view.whenFalse) } as HostView;
    }
    if (kind === "keyed") {
      if (!Array.isArray(view.children)) throw new TypeError("Keyed children must be an array");
      return { ...view, children: view.children.map((child, index) => {
        const entry = object(child, `Keyed child ${index}`);
        return { key: text(entry.key, "Keyed child key"), view: decodeChild(entry.view) };
      }) } as unknown as HostView;
    }
    if (kind === "component" || kind === "located") return { ...view, view: decodeChild(view.view) } as HostView;
    if (kind === "foreign") {
      const binding = view.binding;
      if (binding !== null && typeof binding !== "string") throw new TypeError("Foreign binding must be text or null");
      const { binding: _, ...fields } = view;
      if (typeof binding !== "string") return fields as unknown as HostView;
      const handler = Object.assign((value: unknown) => {
        deliver("foreign", binding, value);
        return null;
      }, {capture() {
        const retained = options.captureBinding?.(binding, false);
        const captured = options.captureSender?.() ?? send;
        const emit = (value: unknown) => {
          if (retained) void retained.send({kind: "foreign", binding, payload: value}).catch(report);
          else deliver("foreign", binding, value, captured);
          return null;
        };
        return Object.assign(emit, {release: () => retained?.release()});
      }});
      return {...fields, handler} as unknown as HostView;
    }
    if (kind === "raw") return view as unknown as HostView;
    if (kind !== "element") throw new TypeError(`Unknown Wasm view kind ${kind}`);
    const result = { ...view };
    if (!Array.isArray(view.children)) throw new TypeError("Element children must be an array");
    result.children = view.children.map(decodeChild);
    if (!Array.isArray(view.events)) throw new TypeError("Element events must be an array");
    result.events = view.events.map((input, index) => {
      const event = object(input, `Element event ${index}`);
      const binding = text(event.binding, "Event binding");
      const rules = immediateRules(event.immediate, `Element event ${index} immediate rules`);
      const callback = event.immediateCallback === undefined ? false : boolean(event.immediateCallback, "Immediate callback marker");
      if (callback && rules.length !== 0) throw new TypeError("An event cannot combine immediate callbacks and declarative rules");
      if (callback && !options.selectImmediate) throw new Error("Immediate Lean callbacks require main-thread Wasm execution; worker applications must use declarative immediate rules");
      const { binding: _, immediate: _immediate, immediateCallback: _callback, ...settings } = event;
      return { ...settings, ...(event.reads === undefined ? {} : {reads: eventReads(event.reads)}),
        owner, handler(snapshot: EventSnapshot) {
        deliver("event", binding, eventPayload(snapshot));
        return null;
      }, ...(!callback && rules.length === 0 ? {} : { action(snapshot: EventSnapshot): ImmediateRequest | null {
        const captured = options.captureSender?.() ?? send;
        const rule = callback ? -1 : rules.findIndex(candidate => matchesImmediate(candidate, snapshot));
        if (!callback && rule < 0) return null;
        const selected = callback ? options.selectImmediate!(binding, snapshot) : evaluateImmediateOperation(rules[rule].operation, snapshot);
        if (selected === null) return null;
        const operation = object(selected, "Immediate callback operation");
        text(operation.kind, "Immediate callback operation kind");
        let retained: BindingCapture | undefined;
        try {retained = options.captureBinding?.(binding, true);}
        catch (error) {
          if (!(error instanceof BindingCaptureError)) throw error;
          report(error);
          return null;
        }
        return {
          release: () => retained?.release(),
          operation: operation as unknown as ImmediateOperation,
          outcome(result) {
            const payload = {
              ...(callback ? {} : {rule: String(rule)}), event: eventPayload(snapshot), outcome: result.ok
                ? { ok: true, value: result.value }
                : { ok: false, error: result.error.kind, message: result.error.message },
            };
            const kind = callback ? "immediateCallback" : "immediate";
            if (retained) return retained.send({kind, binding, payload}).catch(report);
            deliver(kind, binding, payload, captured);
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
  return source => decode(typeof source === "string" ? JSON.parse(source) : source);
}

export function decodeWasmView(source: unknown, send: WasmBindingSender, options: WasmViewOptions = {}): HostView {
  return createWasmViewDecoder(send, options)(source);
}
