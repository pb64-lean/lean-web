import { inputKind } from "./control-state.mjs";
import type { ControlBinding, FormBinding, HostView } from "./dom-types.mjs";

export type WasmDomPatch =
  | { readonly kind: "keep" }
  | { readonly kind: "replace"; readonly view: HostView }
  | { readonly kind: "text"; readonly value: string }
  | { readonly kind: "fragment"; readonly children: readonly WasmDomPatch[] }
  | { readonly kind: "element"; readonly children: readonly WasmDomPatch[];
      readonly attributes?: unknown; readonly properties?: unknown; readonly events?: unknown }
  | { readonly kind: "component" | "conditional" | "located"; readonly patch: WasmDomPatch }
  | { readonly kind: "keyed"; readonly children: readonly { readonly key: string; readonly patch: WasmDomPatch }[] }
  | { readonly kind: "control"; readonly binding: ControlBinding; readonly patch: WasmDomPatch }
  | { readonly kind: "form"; readonly binding: FormBinding; readonly patch: WasmDomPatch };

const keep = Object.freeze({ kind: "keep" } as const);

export function diffWasmView(before: HostView | undefined, after: HostView): WasmDomPatch {
  if (before === after) return keep;
  const replace = (): WasmDomPatch => ({ kind: "replace", view: after });
  if (before === undefined || before.kind !== after.kind || before.owner !== after.owner || before.source !== after.source) return replace();
  if (before.kind === "text" && after.kind === "text") {
    return before.value === after.value ? keep : { kind: "text", value: after.value };
  }
  if (before.kind === "fragment" && after.kind === "fragment") {
    return { kind: "fragment", children: (after.children ?? []).map((child, index) => diffWasmView(before.children?.[index], child)) };
  }
  if (before.kind === "located" && after.kind === "located") {
    return {kind: "located", patch: diffWasmView(before.view, after.view)};
  }
  if (before.kind === "component" && after.kind === "component") {
    if (before.slot !== after.slot || before.componentType !== after.componentType || before.key !== after.key) return replace();
    return { kind: "component", patch: diffWasmView(before.view, after.view) };
  }
  if (before.kind === "conditional" && after.kind === "conditional") {
    if (before.identity !== after.identity || before.condition !== after.condition) return replace();
    return { kind: "conditional", patch: diffWasmView(
      before.condition ? before.whenTrue : before.whenFalse,
      after.condition ? after.whenTrue : after.whenFalse) };
  }
  if (before.kind === "keyed" && after.kind === "keyed") {
    if (before.identity !== after.identity) return replace();
    const old = new Map(before.children.map(child => [child.key, child.view]));
    return { kind: "keyed", children: after.children.map(child => ({ key: child.key, patch: diffWasmView(old.get(child.key), child.view) })) };
  }
  if (before.kind === "element" && after.kind === "element") {
    if (before.tag !== after.tag || before.namespace !== after.namespace || before.draft !== after.draft ||
        before.control?.identity !== after.control?.identity || before.control?.surface?.kind !== after.control?.surface?.kind ||
        before.form?.identity !== after.form?.identity || inputKind(before) !== inputKind(after)) return replace();
    let patch: WasmDomPatch = {
      kind: "element",
      children: (after.children ?? []).map((child, index) => diffWasmView(before.children?.[index], child)),
      ...(before.attributes === after.attributes ? {} : { attributes: after.attributes ?? [] }),
      ...(before.properties === after.properties ? {} : { properties: after.properties ?? {} }),
      ...(before.events === after.events ? {} : { events: after.events ?? [] }),
    };
    if (before.control !== after.control && after.control !== undefined) patch = { kind: "control", binding: after.control, patch };
    if (before.form !== after.form && after.form !== undefined) patch = { kind: "form", binding: after.form, patch };
    return patch;
  }
  return replace();
}
