import type { Owner, Outcome } from "./effects.mjs";
import type { ImmediateError, ImmediateOperation, ImmediateRegistry } from "./immediate.mjs";
import type { RawHtmlOptions, RawSource } from "./raw-html.mjs";
import type { SchedulerContext } from "./scheduler.mjs";
import type { BrowserEventSnapshot, EventFileHandle, EventRead, FileSnapshot } from "./event-snapshot.mjs";

export type ViewPath = readonly (string | number)[];
export interface ViewSource { file?: string; module?: string; name?: string; line?: number; column?: number }
export type Scalar = string | number | bigint | boolean;
export type Composition = "inactive" | "active" | "uncertain";
export interface SelectionSnapshot { start: number; stop: number | null; direction: "forward" | "backward" | "none" }
export interface ControlCapabilities { selection: "utf16" | "none"; draft: "text" | "markup" | "options" | "checked" | "files" | "native" | "none" }
export interface DomPoint { path: readonly number[]; offset: number }
export interface DomSelection { anchor: DomPoint; focus: DomPoint }
export type ControlSurface = {kind: "native"} | {kind: "plain"} |
  {kind: "rich"; policy: {mode: "trusted"} | {mode: "sanitize"; sanitizer: string}};
export interface ControlSnapshot {
  kind: "text" | "markup" | "checked" | "options" | "files";
  files?: readonly FileSnapshot[];
  value: string;
  checked: boolean;
  selectedValues: readonly string[];
  selection: SelectionSnapshot | null;
  composition: Composition;
  capabilities: ControlCapabilities | null;
  domSelection?: DomSelection | null;
}
export interface EventSnapshot extends BrowserEventSnapshot {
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
  controls: readonly { identity: string; observation: ControlObservation; owner?: string }[];
  submitter?: { identity: string; name: string; value: string; action: string; method: string; enctype: string; target: string; noValidate: boolean } | null;
}
export interface EventPolicy {
  capture?: boolean;
  passive?: boolean;
  preventDefault?: boolean;
  propagation?: "normal" | "stop" | "stopImmediate";
}
export interface ImmediateRequest {
  release?(): void;
  operation: ImmediateOperation;
  outcome(result: Outcome<string, ImmediateError>): unknown;
}
export interface EventBinding<Snapshot = EventSnapshot> extends EventPolicy {
  type: string;
  reads?: readonly EventRead[];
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
  surface?: ControlSurface;
  identity: string;
  snapshot: ControlSnapshot;
  serial: bigint;
  revision: bigint;
  externalRevision?: bigint;
  composition?: "replace" | "defer";
  reconciliation?: "user" | "external";
  handler(observation: ControlObservation): unknown;
}
export interface FormBinding { identity: string; mode: "native" | "intercept"; descendants?: boolean; handler(input: FormInput): unknown }
export interface Attribute { name: string; value: string | null; namespace?: string | null }
export interface Template { identity: string; parent?: { tag: string; namespace: string } | null }
export interface BaseView { source?: ViewSource | null; template?: Template; owner?: Owner }
export interface ElementFields extends BaseView {
  tag: string;
  namespace?: string;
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
export interface ForeignHandler {
  (value: unknown): unknown;
  capture?(): ((value: unknown) => unknown) & {release?(): void};
}

export type HostView =
  | (BaseView & { kind: "text"; value: string })
  | (BaseView & { kind: "located"; view: HostView })
  | ElementView
  | (BaseView & { kind: "fragment"; children?: readonly HostView[] })
  | (BaseView & { kind: "conditional"; identity: string; condition: boolean; whenTrue: HostView; whenFalse: HostView })
  | (BaseView & { kind: "keyed"; identity: string; children: readonly { key: string; view: HostView }[] })
  | (BaseView & { kind: "component"; slot: string; componentType: string; key: string; view: HostView })
  | (ElementFields & { kind: "foreign"; identity: string; adapter: string; foreignHydration?: "adopt" | "replace"; props?: unknown; handler?: ForeignHandler })
  | (ElementFields & { kind: "raw"; identity: string; raw: RawSource; server?: "reject" | "placeholder" | "render" })
  | (BaseView & { kind: "located"; view: HostView });
export interface ForeignContext {
  owner: Owner | null | undefined;
  onCleanup(cleanup: () => unknown): () => unknown;
  emit(message: unknown): boolean;
  capture(): ((message: unknown) => boolean) & {release?(): void};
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
  deferResources?: boolean;
  resolveResourceUrl?(value: string): string | undefined;
  retainFile?(file: File, owner?: Owner): EventFileHandle;
  foreignAdapters?: ForeignAdapters;
  context?: SchedulerContext | null;
  onError?(error: unknown): unknown;
  onBoundaryError?(error: unknown, owner: Owner | undefined): unknown;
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
export interface EarlyFormTracker { snapshot(node: Element): ControlSnapshot; touched?(node: Element): boolean; dispose(): void }
export interface HydrationOptions { tracker?: EarlyFormTracker; drafts?: "replace" | "preserve" | "adopt"; deferResources?: boolean }
