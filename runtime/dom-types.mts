import type { Owner, Outcome } from "./effects.mjs";
import type { ImmediateError, ImmediateOperation, ImmediateRegistry } from "./immediate.mjs";
import type { RawHtmlOptions, RawSource } from "./raw-html.mjs";
import type { SchedulerContext } from "./scheduler.mjs";

export type ViewPath = readonly (string | number)[];
export interface ViewSource { file?: string; module?: string; name?: string; line?: number; column?: number }
export type Scalar = string | number | bigint | boolean;
export type Composition = "inactive" | "active" | "uncertain";
export interface SelectionSnapshot { start: number; stop: number | null; direction: "forward" | "backward" | "none" }
export interface ControlCapabilities { selection: "utf16" | "none"; draft: "text" | "options" | "checked" | "files" | "native" | "none" }
export interface ControlSnapshot {
  kind: "text" | "checked" | "options";
  value: string;
  checked: boolean;
  selectedValues: readonly string[];
  selection: SelectionSnapshot | null;
  composition: Composition;
  capabilities: ControlCapabilities | null;
}
export interface EventSnapshot {
  facts: { trusted: boolean; cancelable: boolean; bubbles: boolean };
  modifiers: { altKey: boolean; controlKey: boolean; metaKey: boolean; shiftKey: boolean };
  type: string;
  value: string;
  checked: boolean;
  selected: boolean;
  inputType: string;
  data: string | null;
  composing: boolean;
  isComposing: boolean;
  selection: SelectionSnapshot | null;
  key: string;
  code: string;
  repeating: boolean;
  repeat: boolean;
  button: number;
  clipboardText: string | null;
  timestamp: number;
}
export interface ControlObservation {
  serial: bigint;
  kind: string;
  snapshot: ControlSnapshot;
  inputType: string;
  data: string | null;
}
export interface FormInput {
  kind: string;
  controls: readonly { identity: string; observation: ControlObservation }[];
  submitter?: { identity: string; name: string; value: string; action: string; method: string; enctype: string; target: string; noValidate: boolean } | null;
}
export interface EventPolicy {
  capture?: boolean;
  passive?: boolean;
  preventDefault?: boolean;
  propagation?: "normal" | "stop" | "stopImmediate";
}
export interface ImmediateRequest {
  operation: ImmediateOperation;
  outcome(result: Outcome<string, ImmediateError>): unknown;
}
export interface EventBinding<Snapshot = EventSnapshot> extends EventPolicy {
  type: string;
  owner?: Owner;
  handler(snapshot: Snapshot): unknown;
  policy?: EventPolicy | ((snapshot: Snapshot, state: unknown) => EventPolicy);
  action?(snapshot: Snapshot): ImmediateRequest | null | undefined;
  immediate?(snapshot: Snapshot, state: unknown): unknown;
  outcome?(result: Outcome): unknown;
}
export interface DraftSnapshot {
  id: number;
  path: ViewPath;
  composing: boolean;
  revision: bigint;
  value: string;
  checked: boolean;
  selectedValues: readonly string[];
  selection: SelectionSnapshot | null;
  capabilities: ControlCapabilities;
  pending: { value: Scalar; revision: bigint; editRevision: bigint } | null;
}
export interface DraftBinding {
  revision?: number | bigint;
  reconciliation?: "user" | "external";
  composition?: "replace" | "defer";
  onEdit?(snapshot: DraftSnapshot): unknown;
}
export interface ControlBinding {
  identity: string;
  snapshot: ControlSnapshot;
  serial: bigint;
  revision: bigint;
  externalRevision?: bigint;
  composition?: "replace" | "defer";
  reconciliation?: "user" | "external";
  handler(observation: ControlObservation): unknown;
}
export interface FormBinding { identity: string; mode: "native" | "intercept"; handler(input: FormInput): unknown }
export interface Attribute { name: string; value: string | null; namespace?: string | null }
export interface Template { identity: string; parent?: { tag: string; namespace: string } | null }
export interface BaseView { source?: ViewSource | null; template?: Template }
export interface ElementFields extends BaseView {
  tag: string;
  namespace?: string;
  owner?: Owner;
  attributes?: readonly Attribute[];
  properties?: { readonly [name: string]: Scalar };
}
export interface ElementView extends ElementFields {
  kind: "element";
  events?: readonly EventBinding[];
  children?: readonly HostView[];
  draft?: DraftBinding;
  control?: ControlBinding;
  form?: FormBinding;
}
export type HostView =
  | (BaseView & { kind: "text"; value: string })
  | ElementView
  | (BaseView & { kind: "fragment"; children?: readonly HostView[] })
  | (BaseView & { kind: "conditional"; identity: string; condition: boolean; whenTrue: HostView; whenFalse: HostView })
  | (BaseView & { kind: "keyed"; identity: string; children: readonly { key: string; view: HostView }[] })
  | (BaseView & { kind: "component"; slot: string; componentType: string; key: string; view: HostView })
  | (ElementFields & { kind: "foreign"; identity: string; adapter: string; props?: unknown; handler?(value: unknown): unknown })
  | (ElementFields & { kind: "raw"; identity: string; raw: RawSource; server?: "reject" | "placeholder" })
  | (BaseView & { kind: "located"; view: HostView });
export interface ForeignContext {
  owner: Owner | null | undefined;
  onCleanup(cleanup: () => unknown): () => unknown;
  emit(message: unknown): boolean;
  capture(): (message: unknown) => boolean;
  isLive(): boolean;
}
export interface ForeignAdapter<Handle = unknown, Props = unknown> {
  mount(node: Element, props: Props, context: ForeignContext): Handle;
  hydrate?(node: Element, props: Props, context: ForeignContext): Handle;
  update?(handle: Handle, props: Props, node: Element, context: ForeignContext): unknown;
  dispose(handle: Handle, node: Element): unknown;
}
export type ForeignAdapters = Map<string, ForeignAdapter> | { [name: string]: ForeignAdapter };
export interface DraftsSnapshot {
  inputs: readonly DraftSnapshot[];
  orders: readonly { identity: string; path: ViewPath; rendered: readonly string[]; pending: readonly string[] }[];
}
export interface RendererOptions {
  foreignAdapters?: ForeignAdapters;
  context?: SchedulerContext | null;
  onError?(error: unknown): unknown;
  onDraftChange?(snapshot: DraftsSnapshot): unknown;
  isHostLive?(): boolean;
  state?(): unknown;
  enqueue?(message: unknown, owner: Owner | undefined): unknown;
  dispatch?: SchedulerContext["dispatch"];
  immediateRegistry?: ImmediateRegistry;
  movement?: "fallback" | "preserve";
  composition?: "replace" | "defer";
  errorText?: string;
  rawHtml?: RawHtmlOptions;
}
export interface EarlyFormTracker { snapshot(node: Element): ControlSnapshot; dispose(): void }
export interface HydrationOptions { tracker?: EarlyFormTracker; drafts?: "replace" | "preserve" | "adopt" }
