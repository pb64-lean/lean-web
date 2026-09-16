import type { EffectApi } from "./capability.mjs";
import { eventReads } from "./event-snapshot.mjs";
import type { Owner, Outcome } from "./effects.mjs";
import type { ControlSurface, Attribute, Composition, ControlCapabilities, ControlObservation, ControlSnapshot, ElementView, EventSnapshot, FormInput, HostView, Scalar, SelectionSnapshot } from "./dom-types.mjs";
import type { ImmediateOperation } from "./immediate.mjs";
import type { RawSource } from "./raw-html.mjs";
import type { Callable, Directive, TaskAdapter } from "./scheduler.mjs";

export interface BridgeApi extends EffectApi {
  browserViewFormat(...args: unknown[]): bigint;
  eventInputEmpty(...args: unknown[]): unknown;
  eventInputDecode(...args: unknown[]): unknown;
  eventInputError(...args: unknown[]): string[];
  eventInputResult(...args: unknown[]): unknown;
  eventInputFacts(...args: unknown[]): unknown;
  eventInputModifiers(...args: unknown[]): unknown;
  eventInputButton(...args: unknown[]): unknown;
  eventInputKeyboard(...args: unknown[]): unknown;
  eventInputValue(...args: unknown[]): unknown;
  eventInputText(...args: unknown[]): unknown;
  eventInputSelection(...args: unknown[]): unknown;
  eventInputComposition(...args: unknown[]): unknown;
  htmlAttributes(...args: unknown[]): unknown[];
  attributeName(...args: unknown[]): string;
  attributeNamespace(...args: unknown[]): string;
  attributePresent(...args: unknown[]): unknown;
  attributeValue(...args: unknown[]): string;
  htmlProperties(...args: unknown[]): unknown[];
  propertyKind(...args: unknown[]): string;
  propertyName(...args: unknown[]): string;
  propertyText(...args: unknown[]): string;
  propertyBoolean(...args: unknown[]): unknown;
  propertyInteger(...args: unknown[]): bigint;
  formsSnapshotDecode(value: unknown): unknown;
  formsSnapshotError(value: unknown): string[];
  formsSnapshotResult(value: unknown): unknown[];
  formsSnapshotValue(value: unknown): unknown;
  formsObservation(...args: unknown[]): unknown;
  formsControlObservation(...args: unknown[]): unknown;
  formsFormInput(...args: unknown[]): unknown;
  formsSubmitter(...args: unknown[]): unknown;
  editingSnapshot(...args: unknown[]): unknown;
  htmlKind(...args: unknown[]): string;
  htmlChildren(...args: unknown[]): unknown[];
  htmlText(...args: unknown[]): string;
  htmlTag(...args: unknown[]): string;
  htmlNamespace(...args: unknown[]): string;
  htmlEvents(...args: unknown[]): unknown[];
  eventName(...args: unknown[]): string;
  eventReadsValue?(...args: unknown[]): unknown;
  eventPhase(...args: unknown[]): string;
  eventPassive(...args: unknown[]): unknown;
  eventPreventDefault(...args: unknown[]): unknown;
  eventPropagation(...args: unknown[]): "normal" | "stop" | "stopImmediate";
  eventMessages(...args: unknown[]): unknown[];
  eventImmediate(...args: unknown[]): unknown[];
  immediateOperationValue(...args: unknown[]): unknown;
  immediateSuccess(...args: unknown[]): unknown[];
  immediateFailure(...args: unknown[]): unknown[];
  htmlCondition(...args: unknown[]): unknown;
  htmlIdentity(...args: unknown[]): string;
  htmlKeys(...args: unknown[]): string[];
  htmlSlot(...args: unknown[]): string;
  htmlComponentType(...args: unknown[]): string;
  htmlComponentKey(...args: unknown[]): string;
  htmlAdapter(...args: unknown[]): string;
  htmlForeignHydration?(...args: unknown[]): "adopt" | "replace";
  foreignProps(...args: unknown[]): unknown;
  foreignHasHandler(...args: unknown[]): unknown;
  foreignResult(...args: unknown[]): unknown;
  foreignResultError(...args: unknown[]): string[];
  foreignResultMessages(...args: unknown[]): unknown[];
  valueKind(...args: unknown[]): string;
  valueText(...args: unknown[]): string;
  valueBoolean(...args: unknown[]): unknown;
  valueItems(...args: unknown[]): unknown[];
  valueKeys(...args: unknown[]): string[];
  valueNull(...args: unknown[]): unknown;
  valueBool(...args: unknown[]): unknown;
  valueNumber(...args: unknown[]): unknown;
  valueString(...args: unknown[]): unknown;
  valueArray(...args: unknown[]): unknown;
  valueObject(...args: unknown[]): unknown;
  rawServerMode(...args: unknown[]): "reject" | "placeholder";
  rawSourceKind(...args: unknown[]): RawSource["mode"];
  rawText(...args: unknown[]): string;
  rawSanitizer(...args: unknown[]): string;
  controlState(...args: unknown[]): unknown;
  editingSerial(...args: unknown[]): bigint;
  editingRevision(...args: unknown[]): bigint;
  editingExternalRevision(...args: unknown[]): bigint;
  controlCompositionPolicy(...args: unknown[]): "replace" | "defer";
  controlSurface(...args: unknown[]): unknown;
  controlReconciliation(...args: unknown[]): "user" | "external";
  controlMessages(...args: unknown[]): unknown[];
  formDescendants(...args: unknown[]): unknown;
  formMode(...args: unknown[]): "native" | "intercept";
  formMessages(...args: unknown[]): unknown[];
  htmlSource(...args: unknown[]): unknown[];
  sourceFile(...args: unknown[]): string;
  sourceLine(...args: unknown[]): bigint;
  sourceColumn(...args: unknown[]): bigint;
  taskKind(...args: unknown[]): string;
  taskValues(...args: unknown[]): unknown[];
  taskRequests(...args: unknown[]): unknown[];
  requestOperation(...args: unknown[]): unknown;
  requestSuccess(...args: unknown[]): unknown;
  requestError(...args: unknown[]): unknown;
  planErrors(...args: unknown[]): string[];
  planDirectives(...args: unknown[]): unknown[];
  directiveKind(...args: unknown[]): Directive["kind"];
  directiveKey(...args: unknown[]): string;
  directiveStarts(...args: unknown[]): unknown[];
  startCancelled(...args: unknown[]): unknown[];
  startTask(...args: unknown[]): unknown;
  directiveSubscriptions(...args: unknown[]): unknown[];
  subscriptionOperation(...args: unknown[]): unknown;
  subscriptionSuccess(...args: unknown[]): unknown;
  subscriptionError(...args: unknown[]): unknown;
}
export interface BridgeRouting { componentOwner?(view: unknown, parent: Owner | undefined): Owner | undefined }
export type BrowserEventInput = Partial<Omit<EventSnapshot, "facts" | "modifiers">> & {
  facts?: { trusted?: boolean; isTrusted?: boolean; cancelable?: boolean; bubbles?: boolean };
  modifiers?: { altKey?: boolean; controlKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean };
  trusted?: boolean; isTrusted?: boolean; cancelable?: boolean; bubbles?: boolean;
  altKey?: boolean; controlKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean;
};

import { stringFromJs } from "./strings.mjs";
import { LeanRuntimeError } from "./errors.mjs";
import { VIEW_FORMAT } from "./version.mjs";

const bit = (value: unknown) => value ? 1 : 0;

function integer(value: number) {
  if (!Number.isSafeInteger(value)) throw new RangeError("expected a safely representable browser integer");
  return BigInt(value);
}

function browserInteger(value: bigint) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || BigInt(number) !== value) {
    throw new RangeError("Lean integer is outside the browser property range");
  }
  return number;
}

export function createBridge(api: BridgeApi, routing: BridgeRouting = {}) {
  if (typeof api?.browserViewFormat !== "function") {
    throw new LeanRuntimeError("initialization", "Compiled browser module has no view format version");
  }
  const format = api.browserViewFormat();
  if (format !== BigInt(VIEW_FORMAT)) {
    throw new LeanRuntimeError("initialization", `Browser view format mismatch: expected ${VIEW_FORMAT}, received ${String(format)}`);
  }
  function eventInput(snapshot: BrowserEventInput) {
    const result = api.eventInputDecode(toValue(snapshot));
    const errors = api.eventInputError(result);
    if (errors.length) throw new TypeError(`Invalid browser event: ${errors[0]}`);
    return api.eventInputResult(result);
  }

  function attributes(view: unknown): Attribute[] {
    return api.htmlAttributes(view).map(attribute => ({
      name: api.attributeName(attribute),
      namespace: api.attributeNamespace(attribute) || undefined,
      value: api.attributePresent(attribute) ? api.attributeValue(attribute) : null,
    }));
  }

  function toValue(value: unknown, depth = 0): unknown {
    if (depth > 64) throw new TypeError("A browser value exceeds its nesting limit");
    if (value === null) return api.valueNull();
    if (typeof value === "boolean") return api.valueBool(bit(value));
    if (typeof value === "string") return api.valueString(stringFromJs(value));
    if (typeof value === "number" && Number.isFinite(value)) return api.valueNumber(String(value));
    if (Array.isArray(value)) return api.valueArray(value.map(item => toValue(item, depth + 1)));
    if (typeof value === "object" && value !== null &&
        (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
      const entries = Object.entries(value);
      return api.valueObject(entries.map(([key]) => stringFromJs(key)), entries.map(([, item]) => toValue(item, depth + 1)));
    }
    throw new TypeError("A browser value must contain JSON values");
  }

  function fromValue(value: unknown, depth = 0): unknown {
    if (depth > 64) throw new TypeError("A browser value exceeds its nesting limit");
    switch (api.valueKind(value)) {
      case "null": return null;
      case "boolean": return Boolean(api.valueBoolean(value));
      case "string": return api.valueText(value);
      case "number": {
        const number = Number(api.valueText(value));
        if (!Number.isFinite(number)) throw new TypeError("A browser number must be finite");
        return number;
      }
      case "array": return api.valueItems(value).map(item => fromValue(item, depth + 1));
      case "object": {
        const keys = api.valueKeys(value);
        return Object.fromEntries(api.valueItems(value).map((item, index) => [keys[index], fromValue(item, depth + 1)]));
      }
      default: throw new TypeError("Unknown browser value kind");
    }
  }

  function properties(view: unknown): { [name: string]: Scalar } {
    const result: { [name: string]: Scalar } = Object.create(null);
    for (const property of api.htmlProperties(view)) {
      const kind = api.propertyKind(property);
      result[api.propertyName(property)] = kind === "string" ? api.propertyText(property)
        : kind === "boolean" ? Boolean(api.propertyBoolean(property))
          : browserInteger(api.propertyInteger(property));
    }
    return result;
  }

  function formsSnapshot(snapshot: ControlSnapshot) {
    const result = api.formsSnapshotDecode(toValue(snapshot));
    const error = api.formsSnapshotError(result)[0];
    if (error !== undefined) throw new TypeError(error);
    return api.formsSnapshotResult(result)[0];
  }

  function formsObservation(value: ControlObservation) {
    return api.formsObservation(typeof value.serial === "bigint" ? value.serial : integer(value.serial), value.kind, formsSnapshot(value.snapshot),
      stringFromJs(value.inputType ?? ""), stringFromJs(value.data ?? ""), bit(value.data !== null && value.data !== undefined));
  }

  function formInput(value: FormInput) {
    const controls = value.controls.map(control => api.formsControlObservation(control.identity, formsObservation(control.observation), control.owner === undefined ? [] : [control.owner]));
    const submitter = value.submitter;
    return api.formsFormInput(value.kind, controls, submitter ? [api.formsSubmitter(submitter.identity,
      stringFromJs(submitter.name), stringFromJs(submitter.value), stringFromJs(submitter.action), submitter.method,
      submitter.enctype, stringFromJs(submitter.target), bit(submitter.noValidate))] : []);
  }

  function editingSnapshot(state: unknown): ControlSnapshot {
    return fromValue(api.formsSnapshotValue(api.editingSnapshot(state))) as ControlSnapshot;
  }

  function html(view: unknown, target?: Owner): HostView {
    const kind = api.htmlKind(view);
    const children = (): HostView[] => api.htmlChildren(view).map(child => html(child, target));
    switch (kind) {
      case "text": return { kind, value: api.htmlText(view) };
      case "fragment": return { kind, children: children() };
      case "element": return {
        kind, owner: target, tag: api.htmlTag(view), namespace: api.htmlNamespace(view),
        attributes: attributes(view), properties: properties(view), children: children(),
        events: api.htmlEvents(view).map(binding => ({
          type: api.eventName(binding), capture: api.eventPhase(binding) === "capture",
          reads: eventReads(api.eventReadsValue ? fromValue(api.eventReadsValue(binding)) : []),
          passive: Boolean(api.eventPassive(binding)), preventDefault: Boolean(api.eventPreventDefault(binding)),
          propagation: api.eventPropagation(binding), owner: target,
          handler(snapshot) {
            const messages = api.eventMessages(binding, eventInput(snapshot));
            return messages.length ? messages[0] : null;
          },
          action(snapshot) {
            const request = api.eventImmediate(binding, eventInput(snapshot))[0];
            if (request === undefined) return null;
            return {
              operation: fromValue(api.immediateOperationValue(request)) as ImmediateOperation,
              outcome(result) {
                const messages = result.ok ? api.immediateSuccess(request, stringFromJs(result.value))
                  : api.immediateFailure(request, result.error.kind, stringFromJs(result.error.message));
                return messages[0] ?? null;
              },
            };
          },
        })),
      };
      case "conditional": {
        const condition = Boolean(api.htmlCondition(view));
        const child = children()[0];
        const empty: HostView = { kind: "fragment", children: [] };
        return { kind, identity: api.htmlIdentity(view), condition,
          whenTrue: condition ? child : empty, whenFalse: condition ? empty : child };
      }
      case "keyed": {
        const keys = api.htmlKeys(view);
        return { kind, identity: api.htmlIdentity(view), children: children().map((view, index) => ({ key: keys[index], view })) };
      }
      case "component": {
        const childOwner = routing.componentOwner?.(view, target) ?? target;
        return { kind, slot: api.htmlSlot(view), componentType: api.htmlComponentType(view),
          key: api.htmlComponentKey(view), view: html(api.htmlChildren(view)[0], childOwner) };
      }
      case "foreign": return { kind, owner: target, identity: api.htmlIdentity(view), adapter: api.htmlAdapter(view),
        tag: api.htmlTag(view), namespace: api.htmlNamespace(view), attributes: attributes(view), properties: properties(view),
        props: fromValue(api.foreignProps(view)), foreignHydration: api.htmlForeignHydration?.(view) ?? "adopt",
        ...(api.foreignHasHandler(view) ? { handler(value: unknown) {
          const result = api.foreignResult(view, toValue(value));
          const errors = api.foreignResultError(result);
          if (errors.length) throw new TypeError(`Foreign adapter ${api.htmlAdapter(view)} returned an invalid value: ${errors[0]}`);
          return api.foreignResultMessages(result)[0] ?? null;
        } } : {}) };
      case "raw": return { kind, owner: target, identity: api.htmlIdentity(view), tag: api.htmlTag(view),
        namespace: api.htmlNamespace(view), attributes: attributes(view), server: api.rawServerMode(view),
        raw: { mode: api.rawSourceKind(view), value: api.rawText(view), sanitizer: api.rawSanitizer(view) } };
      case "control": {
        const child = children()[0] as ElementView;
        const state = api.controlState(view);
        return { ...child, control: { identity: api.htmlIdentity(view), surface: fromValue(api.controlSurface(view)) as ControlSurface, snapshot: editingSnapshot(state),
          serial: api.editingSerial(state), revision: api.editingRevision(state),
          externalRevision: api.editingExternalRevision(state),
          composition: api.controlCompositionPolicy(view), reconciliation: api.controlReconciliation(view),
          handler(observation) { return api.controlMessages(view, formsObservation(observation))[0] ?? null; } } };
      }
      case "form": return { ...(children()[0] as ElementView), form: { identity: api.htmlIdentity(view), mode: api.formMode(view), descendants: Boolean(api.formDescendants(view)),
        handler(input) { return api.formMessages(view, formInput(input))[0] ?? null; } } };
      case "located": {
        const source = api.htmlSource(view)[0];
        return { kind, source: { file: api.sourceFile(source), line: browserInteger(api.sourceLine(source)),
          column: browserInteger(api.sourceColumn(source)) }, view: children()[0] };
      }
      default: throw new TypeError(`unsupported HTML kind ${kind}`);
    }
  }

  const taskAdapter = {
    effectApi: api,
    inspect(task: unknown) {
      const kind = api.taskKind(task);
      if (kind === "pure") return { kind, value: api.taskValues(task)[0] };
      if (kind !== "request") throw new TypeError(`unsupported task kind ${kind}`);
      const request = api.taskRequests(task)[0];
      return { kind, operation: api.requestOperation(request), resume: (input: unknown) => { const outcome = input as Outcome; return outcome.ok ? api.requestSuccess(request, outcome.value) : api.requestError(request, outcome.error); } };
    },
  } satisfies TaskAdapter;

  function plan(value: unknown, owner: Owner, configurationEqual?: Callable<[unknown, unknown], boolean>): { owner: Owner; directives: Directive[] } {
    const errors = api.planErrors(value);
    if (errors.length) throw new Error(`duplicate operation ${errors[0]}`);
    return { owner, directives: api.planDirectives(value).map(directive => {
      const kind = api.directiveKind(directive);
      const key = api.directiveKey(directive);
      if (kind === "start") {
        const start = api.directiveStarts(directive)[0];
        const cancelled = api.startCancelled(start);
        return { kind, key, task: api.startTask(start), ...(cancelled.length ? { cancelled: cancelled[0] } : {}) };
      }
      if (kind === "subscribe") {
        const subscription = api.directiveSubscriptions(directive)[0];
        return { kind, key, operation: api.subscriptionOperation(subscription), equals: configurationEqual,
          success: value => api.subscriptionSuccess(subscription, value),
          error: error => api.subscriptionError(subscription, error) };
      }
      return { kind, key };
    }) };
  }

  return Object.freeze({ html, eventInput, formsObservation, formInput, editingSnapshot, plan, taskAdapter });
}
