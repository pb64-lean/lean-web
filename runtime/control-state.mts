import {editable, editableMode, editableValue, restoreDomSelection} from "./editable.mjs";
import type { ControlSnapshot } from "./dom-types.mjs";
import type { ViewData } from "./dom-internal.mjs";

export const htmlNamespace = "http://www.w3.org/1999/xhtml";
export const emptySelectionAttribute = "data-web-empty-selection";

export function selectedValues(node: HTMLSelectElement): string[] {
  return [...node.selectedOptions].filter(option => !option.hasAttribute(emptySelectionAttribute)).map(option => option.value);
}

export function controlAttribute(view: ViewData, name: string) {
  return view.attributes.find(attribute => attribute.namespace === null && attribute.name === name);
}

export function viewText(view: ViewData): string {
  if (view.kind === "text") return view.value;
  if (view.view) return viewText(view.view);
  return (view.children ?? []).map(viewText).join("");
}

export interface ControlDefaults {
  value?: string;
  checked?: boolean;
  selected?: readonly string[];
  editable?: ControlSnapshot;
}

export function initialControlDefaults(view: ViewData): ControlDefaults {
  if (view.namespace !== htmlNamespace) return {};
  const snapshot = view.control?.snapshot;
  return {
    ...(editable(view.control) ? {editable: snapshot} : {}),
    value: snapshot?.kind === "text" ? snapshot.value
      : Object.hasOwn(view.properties, "value") ? String(view.properties.value) : undefined,
    checked: snapshot?.kind === "checked" ? snapshot.checked
      : typeof view.properties.checked === "boolean" ? view.properties.checked : undefined,
    selected: snapshot?.kind === "options" ? [...snapshot.selectedValues]
      : view.tag === "select" && Object.hasOwn(view.properties, "value") ? [String(view.properties.value)] : undefined,
  };
}

function textChildren(view: ViewData, value: string): readonly ViewData[] {
  return [{ kind: "text", value, path: [...view.path, "0"], source: view.source } as unknown as ViewData];
}

export function controlChildren(view: ViewData, defaults: ControlDefaults): readonly ViewData[] {
  if (editable(view.control)) return [];
  if (view.namespace !== htmlNamespace || view.tag !== "textarea") return view.children;
  if (Object.hasOwn(view.properties, "defaultValue")) return textChildren(view, String(view.properties.defaultValue));
  return view.children.length > 0 || defaults.value === undefined ? view.children : textChildren(view, defaults.value);
}

export function selectValues(node: HTMLSelectElement, values: readonly string[]): void {
  if (!node.multiple) {
    let selected = -1;
    for (let index = 0; index < node.options.length; index++) {
      if (!node.options[index].hasAttribute(emptySelectionAttribute) && values.includes(node.options[index].value)) selected = index;
    }
    if (node.selectedIndex !== selected) node.selectedIndex = selected;
  } else {
    for (const option of node.options) {
      const selected = values.includes(option.value);
      if (option.selected !== selected) option.selected = selected;
    }
  }
}

export function restoreControl(node: Element, snapshot: ControlSnapshot): void {
  if (snapshot.kind === "files") return;
  if (editableMode(node)) {
    if (snapshot.kind === "text" && editableValue(node) !== snapshot.value) node.textContent = snapshot.value;
    restoreDomSelection(node, snapshot.domSelection);
    return;
  }
  if (node.localName === "select") selectValues(node as HTMLSelectElement, snapshot.selectedValues);
  else if (snapshot.kind === "checked") {
    const input = node as HTMLInputElement;
    if (input.checked !== snapshot.checked) input.checked = snapshot.checked;
  }
  else {
    const input = node as HTMLInputElement;
    if (input.value !== snapshot.value) input.value = snapshot.value;
    if (snapshot.selection && snapshot.capabilities?.selection === "utf16" &&
        (input.selectionStart !== snapshot.selection.start || input.selectionEnd !== snapshot.selection.stop ||
         input.selectionDirection !== snapshot.selection.direction)) {
      input.setSelectionRange(snapshot.selection.start, snapshot.selection.stop, snapshot.selection.direction);
    }
  }
}

export function serverControlFields(view: ViewData, selected?: readonly string[]) {
  const attributes = new Map(view.attributes.filter(attribute => attribute.value !== null).map(attribute =>
    [JSON.stringify([attribute.namespace, attribute.name]), attribute]));
  const set = (name: string, value: string | boolean) => {
    const key = JSON.stringify([null, name]);
    if (value === false) attributes.delete(key);
    else attributes.set(key, { namespace: null, name, value: value === true ? "" : value });
  };
  const reflected: { [key: string]: string } = {
    disabled: "disabled", readOnly: "readonly", tabIndex: "tabindex", className: "class", htmlFor: "for",
    id: "id", title: "title", name: "name", type: "type", placeholder: "placeholder", href: "href", src: "src",
    action: "action", method: "method", target: "target", rel: "rel", role: "role",
  };
  let children = view.children;
  let childSelection = selected;
  const valueProperty = (value: string) => {
    if (view.tag === "textarea") children = textChildren(view, value);
    else if (view.tag === "select") childSelection = [value];
    else set("value", value);
  };
  for (const [name, value] of Object.entries(view.properties).sort(([left], [right]) =>
    Number(right.startsWith("default")) - Number(left.startsWith("default")))) {
    if (reflected[name]) set(reflected[name], typeof value === "boolean" ? value : String(value));
    else if (name === "defaultValue") valueProperty(String(value));
    else if (name === "defaultChecked") set("checked", Boolean(value));
    else if (name === "defaultSelected") set("selected", Boolean(value));
    else if (!view.control) {
      if (name === "value") valueProperty(String(value));
      else if (name === "checked" || name === "selected") set(name, Boolean(value));
    }
  }
  const snapshot = view.control?.snapshot;
  if (snapshot?.kind === "text" && !editable(view.control)) valueProperty(snapshot.value);
  else if (snapshot?.kind === "checked") set("checked", snapshot.checked);
  else if (snapshot?.kind === "options") childSelection = snapshot.selectedValues;
  if (view.tag === "option" && view.namespace === htmlNamespace && selected !== undefined) {
    const value = attributes.get(JSON.stringify([null, "value"]))?.value
      ?? view.children.map(viewText).join("").replace(/[\t\n\f\r ]+/g, " ").replace(/^ | $/g, "");
    set("selected", selected.includes(value));
  }
  const selectedOption = (child: ViewData): boolean => {
    if (child.kind === "element" && child.namespace === htmlNamespace && child.tag === "option") {
      return serverControlFields(child, childSelection).attributes.has(JSON.stringify([null, "selected"]));
    }
    if (child.view) return selectedOption(child.view);
    return (child.children ?? []).some(selectedOption);
  };
  const emptySelection = view.namespace === htmlNamespace && view.tag === "select" &&
    childSelection !== undefined && !attributes.has(JSON.stringify([null, "multiple"])) && !children.some(selectedOption);
  return { attributes, children, childSelection, emptySelection };
}
