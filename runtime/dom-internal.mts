import type { ControlDefaults } from "./control-state.mjs";
import type { ControlBinding, ControlSnapshot, DraftBinding, EventBinding, EventPolicy, FormBinding, ForeignHandler, ForeignAdapter, ForeignContext, Scalar, SelectionSnapshot, Template, ViewPath, ViewSource } from "./dom-types.mjs";
import type { Owner } from "./effects.mjs";
import type { rawSource } from "./raw-html.mjs";

// The renderer selects these variant fields with its kind checks before accessing them.
export interface ViewData {
  kind: string;
  source: ViewSource | null;
  path: ViewPath;
  value: string;
  identity: string;
  tag: string;
  namespace: string;
  attributes: readonly { name: string; value: string; namespace: string | null }[];
  properties: { readonly [name: string]: Scalar };
  owner?: Owner;
  events: readonly (EventBinding & { policy: NonNullable<EventBinding["policy"]> })[];
  draft: DraftBinding | null;
  control: ControlBinding | null;
  form: FormBinding | null;
  children: readonly ViewData[];
  condition: boolean;
  view: ViewData;
  whenTrue: unknown;
  whenFalse: unknown;
  key: string;
  slot: string;
  componentType: string;
  adapter: string;
  implementation: ForeignAdapter;
  foreignHydration?: "adopt" | "replace";
  props: unknown;
  handler?: ForeignHandler;
  raw: ReturnType<typeof rawSource>;
  server: "reject" | "placeholder" | "render";
  template?: Template;
}
export type RenderNode = Element & Pick<HTMLInputElement,
  "value" | "checked" | "type" | "files" | "name" | "form" | "selectionStart" | "selectionEnd" | "selectionDirection" |
  "setSelectionRange" | "focus" | "blur" | "formAction" | "formMethod" | "formEnctype" | "formTarget" | "formNoValidate">
  & Pick<HTMLSelectElement, "options" | "selectedOptions" | "selectedIndex">
  & Pick<HTMLFormElement, "action" | "method" | "enctype" | "target" | "noValidate">
  & { selected: boolean; data: string };
export type ParentNode = (Element | DocumentFragment) & { moveBefore(node: Node, child: Node | null): void };
export type BrowserEvent = Event & Partial<Pick<InputEvent, "inputType" | "data" | "isComposing"> &
  Pick<KeyboardEvent, "altKey" | "ctrlKey" | "metaKey" | "shiftKey" | "key" | "code" | "repeat"> &
  Pick<MouseEvent, "button"> & Pick<ClipboardEvent, "clipboardData">> & { submitter?: RenderNode | null };
export interface Draft {
  id: number;
  entry: Entry;
  dirty: boolean;
  composing: boolean;
  revision: bigint;
  value: string;
  checked: boolean;
  selectedValues: string[];
  selection: SelectionSnapshot | null;
  pending: { value: Scalar; revision: bigint; editRevision: bigint } | null;
  externalRevision: bigint;
}
export interface ResetGroup {
  form: HTMLFormElement;
  entries: Set<Entry>;
  timers: Set<ReturnType<typeof setTimeout>>;
  listener: (event: BrowserEvent) => void;
}
export interface Entry {
  kind: string;
  view: ViewData;
  disposed: boolean;
  defaults: { [name: string]: unknown };
  cleanups: (() => unknown)[];
  node: RenderNode;
  start: Comment;
  end: Comment;
  children: Entry[];
  child: Entry;
  key: string;
  entry: Entry;
  listeners?: { binding: EventBinding & { policy: NonNullable<EventBinding["policy"]> }; callback: (event: BrowserEvent) => void }[];
  draft?: Draft;
  draftListeners?: [string, (event: BrowserEvent) => void][];
  draftRouting?: boolean;
  refreshDraft?: () => boolean;
  resetGroup?: ResetGroup | null;
  controlSerial?: bigint;
  observedControl?: {serial: bigint; snapshot: ControlSnapshot};
  controlMounted?: boolean;
  pendingOrder?: string[] | null;
  rawPending?: boolean;
  rawAdoptionPending?: boolean;
  rawMounted?: boolean;
  rawText?: string;
  hydrationPending?: "mount" | "hydrate" | null;
  handle?: unknown;
  api: ForeignContext;
  foreignView?: ViewData;
  foreignVersion?: number;
  foreignCaptures?: Set<() => unknown>;
  foreignFailed?: boolean;
  parent?: Node;
  emptyBefore?: Node | null;
  hydrationSnapshot?: ControlSnapshot;
  adoptedSelection?: boolean;
  controlDefaults?: ControlDefaults;
  resetEmptySelection?: boolean;
}
export interface SparsePatch {
  kind: string;
  view: ViewData;
  children: readonly SparsePatch[];
  child: SparsePatch;
  fields: { [name: string]: unknown };
  key: string;
  patch: SparsePatch;
}
export interface PatchInput {
  kind: string;
  view: unknown;
  value: string;
  patch: PatchInput;
  binding: ControlBinding | FormBinding;
  children: PatchInput[];
  key: string;
  attributes?: unknown;
  properties?: unknown;
  events?: unknown;
}
export type InternalBinding<Snapshot> = Omit<EventBinding<Snapshot>, "type" | "policy"> & { policy: EventPolicy | ((snapshot: Snapshot, state: unknown) => EventPolicy) };
