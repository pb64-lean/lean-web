import { stringFromJs } from "./strings.mjs";
import { LeanRuntimeError } from "./errors.mjs";
import { VIEW_FORMAT } from "./version.mjs";

const bit = value => value ? 1 : 0;

function integer(value) {
  if (!Number.isSafeInteger(value)) throw new RangeError("expected a safely representable browser integer");
  return BigInt(value);
}

function browserInteger(value) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || BigInt(number) !== value) {
    throw new RangeError("Lean integer is outside the browser property range");
  }
  return number;
}

export function createBridge(api, routing = {}) {
  if (typeof api?.browserViewFormat !== "function") {
    throw new LeanRuntimeError("initialization", "Compiled browser module has no view format version");
  }
  const format = api.browserViewFormat();
  if (format !== BigInt(VIEW_FORMAT)) {
    throw new LeanRuntimeError("initialization", `Browser view format mismatch: expected ${VIEW_FORMAT}, received ${String(format)}`);
  }
  function eventInput(snapshot) {
    const facts = snapshot.facts ?? snapshot;
    const modifiers = snapshot.modifiers ?? snapshot;
    let input = api.eventInputEmpty();
    input = api.eventInputFacts(input, bit(facts.trusted ?? facts.isTrusted), bit(facts.cancelable), bit(facts.bubbles));
    input = api.eventInputModifiers(input, bit(modifiers.altKey), bit(modifiers.controlKey ?? modifiers.ctrlKey), bit(modifiers.metaKey), bit(modifiers.shiftKey));
    input = api.eventInputButton(input, integer(snapshot.button ?? 0));
    input = api.eventInputKeyboard(input, stringFromJs(snapshot.key ?? ""), stringFromJs(snapshot.code ?? ""),
      bit(snapshot.repeating ?? snapshot.repeat), bit(snapshot.composing ?? snapshot.isComposing));
    input = api.eventInputValue(input, stringFromJs(snapshot.value ?? ""));
    input = api.eventInputText(input, stringFromJs(snapshot.inputType ?? ""), stringFromJs(snapshot.data ?? ""),
      bit(snapshot.data !== null && snapshot.data !== undefined), bit(snapshot.composing ?? snapshot.isComposing));
    const selection = snapshot.selection;
    input = api.eventInputSelection(input, integer(selection?.start ?? 0), integer(selection?.stop ?? 0),
      selection?.direction ?? "none", bit(selection !== null && selection !== undefined));
    return api.eventInputComposition(input, stringFromJs(snapshot.data ?? ""), stringFromJs(snapshot.value ?? ""));
  }

  function attributes(view) {
    return api.htmlAttributes(view).map(attribute => ({
      name: api.attributeName(attribute),
      namespace: api.attributeNamespace(attribute) || undefined,
      value: api.attributePresent(attribute) ? api.attributeValue(attribute) : null,
    }));
  }

  function properties(view) {
    const result = Object.create(null);
    for (const property of api.htmlProperties(view)) {
      const kind = api.propertyKind(property);
      result[api.propertyName(property)] = kind === "string" ? api.propertyText(property)
        : kind === "boolean" ? Boolean(api.propertyBoolean(property))
          : browserInteger(api.propertyInteger(property));
    }
    return result;
  }

  function html(view, target) {
    const kind = api.htmlKind(view);
    const children = () => api.htmlChildren(view).map(child => html(child, target));
    switch (kind) {
      case "text": return { kind, value: api.htmlText(view) };
      case "fragment": return { kind, children: children() };
      case "element": return {
        kind, owner: target, tag: api.htmlTag(view), namespace: api.htmlNamespace(view),
        attributes: attributes(view), properties: properties(view), children: children(),
        events: api.htmlEvents(view).map(binding => ({
          type: api.eventName(binding), capture: api.eventPhase(binding) === "capture",
          passive: Boolean(api.eventPassive(binding)), preventDefault: Boolean(api.eventPreventDefault(binding)),
          propagation: api.eventPropagation(binding), owner: target,
          handler(snapshot) {
            const messages = api.eventMessages(binding, eventInput(snapshot));
            return messages.length ? messages[0] : null;
          },
        })),
      };
      case "conditional": {
        const condition = Boolean(api.htmlCondition(view));
        const child = children()[0];
        const empty = { kind: "fragment", children: [] };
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
        tag: api.htmlTag(view), namespace: api.htmlNamespace(view), attributes: attributes(view), properties: properties(view) };
      case "located": {
        const source = api.htmlSource(view)[0];
        return { kind, source: { file: api.sourceFile(source), line: browserInteger(api.sourceLine(source)),
          column: browserInteger(api.sourceColumn(source)) }, view: children()[0] };
      }
      default: throw new TypeError(`unsupported HTML kind ${kind}`);
    }
  }

  const taskAdapter = {
    inspect(task) {
      const kind = api.taskKind(task);
      if (kind === "pure") return { kind, value: api.taskValues(task)[0] };
      if (kind !== "request") throw new TypeError(`unsupported task kind ${kind}`);
      const request = api.taskRequests(task)[0];
      return { kind, operation: api.requestOperation(request), resume: outcome =>
        outcome.ok ? api.requestSuccess(request, outcome.value) : api.requestError(request, outcome.error) };
    },
  };

  function plan(value, owner, configurationEqual) {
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

  return Object.freeze({ html, eventInput, plan, taskAdapter });
}
