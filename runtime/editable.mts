import type {ControlBinding, DomPoint, DomSelection} from "./dom-types.mjs";

export function editable(binding: ControlBinding | null | undefined): boolean {
  return binding?.surface !== undefined && binding.surface.kind !== "native";
}

export function editableMode(node: Element): "plain" | "rich" | undefined {
  const value = node.getAttribute("contenteditable")?.toLowerCase();
  return value === "plaintext-only" ? "plain" : value === "true" || value === "" ? "rich" : undefined;
}

export function editableValue(node: Element): string {
  return editableMode(node) === "plain" ? (node as HTMLElement).innerText : node.innerHTML;
}

export function domSelection(node: Element): DomSelection | null {
  const selection = node.ownerDocument.getSelection();
  if (!selection) return null;
  let anchor = selection.anchorNode, focus = selection.focusNode;
  let anchorOffset = selection.anchorOffset, focusOffset = selection.focusOffset;
  if (!anchor || !focus || !node.contains(anchor) || !node.contains(focus)) {
    const roots: ShadowRoot[] = [];
    let root = node.getRootNode();
    while (root.nodeType === 11 && "host" in root) {
      roots.push(root as ShadowRoot);
      root = (root as ShadowRoot).host.getRootNode();
    }
    const ranges = selection.getComposedRanges?.({shadowRoots: roots});
    if (ranges?.length !== 1) return null;
    const range = ranges[0];
    if (!node.contains(range.startContainer) || !node.contains(range.endContainer)) return null;
    const backward = selection.direction === "backward";
    anchor = backward ? range.endContainer : range.startContainer;
    anchorOffset = backward ? range.endOffset : range.startOffset;
    focus = backward ? range.startContainer : range.endContainer;
    focusOffset = backward ? range.startOffset : range.endOffset;
  }
  const point = (target: Node, offset: number): DomPoint => {
    const path: number[] = [];
    while (target !== node) {
      const parent = target.parentNode!;
      path.unshift([...parent.childNodes].indexOf(target as ChildNode));
      target = parent;
    }
    return Object.freeze({path: Object.freeze(path), offset});
  };
  return Object.freeze({anchor: point(anchor, anchorOffset), focus: point(focus, focusOffset)});
}

export function copyDomSelection(value: DomSelection | null | undefined): DomSelection | null {
  if (!value) return null;
  const point = (value: DomPoint) => Object.freeze({path: Object.freeze([...value.path]), offset: value.offset});
  return Object.freeze({anchor: point(value.anchor), focus: point(value.focus)});
}

export function validDomSelection(value: unknown): value is DomSelection | null | undefined {
  if (value == null) return true;
  const selection = value as DomSelection;
  const point = (value: DomPoint) => value && Array.isArray(value.path) && value.path.length <= 256 &&
    value.path.every(index => Number.isSafeInteger(index) && index >= 0) &&
    Number.isSafeInteger(value.offset) && value.offset >= 0;
  return !!point(selection.anchor) && !!point(selection.focus);
}

export function restoreDomSelection(node: Element, value: DomSelection | null | undefined): void {
  if (!value || !validDomSelection(value) || JSON.stringify(domSelection(node)) === JSON.stringify(value)) return;
  const point = (point: DomPoint): [Node, number] | undefined => {
    let target: Node = node;
    for (const index of point.path) {
      const child = target.childNodes[index];
      if (!child) return;
      target = child;
    }
    const length = target.nodeType === 3 ? target.textContent!.length : target.childNodes.length;
    return [target, Math.min(point.offset, length)];
  };
  const anchor = point(value.anchor), focus = point(value.focus);
  if (anchor && focus) node.ownerDocument.getSelection()?.setBaseAndExtent(...anchor, ...focus);
}
