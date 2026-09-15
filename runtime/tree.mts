import type { BridgeApi } from "./bridge.mjs";
import type { MountOptions, PropsDecoder } from "./mount.mjs";
import type { Owner, Outcome } from "./effects.mjs";
import type { ForeignAdapters, ForeignContext, HostView } from "./dom-types.mjs";
import type { PreparedFrame, SchedulerInput } from "./scheduler.mjs";

type BoundaryDecoder = (value: unknown, ...context: unknown[]) => Outcome;
export interface TreeApi extends BridgeApi {
  decodeProps?: PropsDecoder;
  decodeOutput?: BoundaryDecoder;
  decodeForeignMessage?: BoundaryDecoder;
  ownerSession(...args: unknown[]): Owner["session"];
  ownerGeneration(...args: unknown[]): Owner["generation"];
  treePreparedErrors(...args: unknown[]): string[];
  treePreparedValues(...args: unknown[]): unknown[];
  ownershipScopes(...args: unknown[]): unknown[];
  preparedOwners(...args: unknown[]): unknown;
  scopeOwner(...args: unknown[]): unknown;
  preparedTree(...args: unknown[]): unknown;
  treeNodeOwner(...args: unknown[]): unknown;
  treeNodeChildren(...args: unknown[]): unknown[];
  ownerPath(...args: unknown[]): unknown[];
  childSlot(...args: unknown[]): string;
  childType(...args: unknown[]): string;
  childKey(...args: unknown[]): string;
  preparedOutputs(...args: unknown[]): unknown[];
  treeEmissionMessages(...args: unknown[]): unknown[];
  treeMessageOwner(...args: unknown[]): unknown;
  treeEmissionExternals(...args: unknown[]): unknown[];
  treeNodeView(...args: unknown[]): unknown;
  scopeParent(...args: unknown[]): unknown[];
  preparedPlans(...args: unknown[]): unknown[];
  treePlanValue(...args: unknown[]): unknown;
  treePlanOwner(...args: unknown[]): unknown;
  appTreeMount(...args: unknown[]): unknown;
  appTreeProps(...args: unknown[]): unknown;
  appTreeInput(...args: unknown[]): unknown;
  treeMessageInput(...args: unknown[]): unknown;
}
export interface TreeOptions extends MountOptions {
  decodeOutput?: BoundaryDecoder;
  decodeForeignMessage?: BoundaryDecoder;
}

import { createBridge } from "./bridge.mjs";
import { MountError, mountApplication } from "./mount.mjs";

const foreignMessage = Symbol("foreign message");
const ownerKey = (owner: Owner) => `${owner.session}/${owner.generation}`;

function checked(decoder: BoundaryDecoder | undefined, value: unknown, code: string, ...context: unknown[]): unknown {
  if (typeof decoder !== "function") throw new MountError(`missing-${code}-decoder`, `An explicit ${code} decoder is required`);
  const result = decoder(value, ...context);
  if (!result || typeof result.ok !== "boolean" || !result.ok || !Object.hasOwn(result, "value")) {
    throw new MountError(`invalid-${code}`, `The ${code} value is invalid`, (result as { error?: unknown } | null)?.error);
  }
  return result.value;
}

function foreignAdapters(adapters: ForeignAdapters = {}): ForeignAdapters {
  const entries = adapters instanceof Map ? adapters.entries() : Object.entries(adapters);
  return new Map<string, import("./dom-types.mjs").ForeignAdapter>([...entries].map(([name, adapter]) => {
    if (!adapter || typeof adapter.mount !== "function" || typeof adapter.dispose !== "function") return [name, adapter] as const;
    const contexts = new WeakMap<ForeignContext, ForeignContext>();
    const wrap = (context: ForeignContext): ForeignContext => {
      if (!contexts.has(context)) contexts.set(context, Object.freeze({ ...context,
        emit: (value: unknown) => context.isLive() && context.emit({ [foreignMessage]: true, value }),
        capture() {
          const emit = context.capture();
          return (value: unknown) => context.isLive() && emit({ [foreignMessage]: true, value });
        },
      }));
      return contexts.get(context)!;
    };
    return [name, { ...adapter,
      mount: (node, props, context) => adapter.mount(node, props, wrap(context)),
      update: adapter.update ? (handle, props, node, context) => adapter.update!(handle, props, node, wrap(context)) : undefined,
      dispose: (handle, node) => adapter.dispose(handle, node),
    }] as const;
  }));
}

export function mountTree(host: Element, api: TreeApi, props: unknown, options: TreeOptions = {}) {
  const bridge = createBridge(api);
  const owner = (reference: unknown): Owner => Object.freeze({ session: api.ownerSession(reference), generation: api.ownerGeneration(reference),
    path: Object.freeze(api.ownerPath(reference).map(key => Object.freeze({
      slot: api.childSlot(key), componentType: api.childType(key), key: api.childKey(key) }))) });
  const childIdentity = (parent: Owner, slot: string, type: string, key: string) => JSON.stringify([ownerKey(parent), slot, type, key]);
  const unwrap = (result: unknown) => {
    const errors = api.treePreparedErrors(result);
    if (errors.length) throw new MountError("tree-preparation", errors[0]);
    const values = api.treePreparedValues(result);
    if (values.length !== 1) throw new MountError("tree-preparation", "Tree preparation returned no state");
    return values[0];
  };
  const referenceFor = (state: unknown, target: Owner) => {
    for (const scope of api.ownershipScopes(api.preparedOwners(state))) {
      const reference = api.scopeOwner(scope);
      if (ownerKey(owner(reference)) === ownerKey(target)) return reference;
    }
    throw new MountError("inactive-owner", "The message owner is no longer active");
  };
  const frame = (state: unknown): PreparedFrame<unknown, unknown, HostView> => {
    const owners = api.preparedOwners(state);
    const tree = api.preparedTree(state);
    const root = owner(api.treeNodeOwner(tree));
    const children = new Map<string, Owner>();
    const pending = [tree];
    while (pending.length) {
      const parent = pending.pop();
      const parentOwner = owner(api.treeNodeOwner(parent));
      for (const child of api.treeNodeChildren(parent)) {
        const reference = api.treeNodeOwner(child);
        const identity = api.ownerPath(reference).at(-1);
        if (!identity) throw new MountError("tree-identity", "A child must have a component path");
        children.set(childIdentity(parentOwner, api.childSlot(identity), api.childType(identity), api.childKey(identity)), owner(reference));
        pending.push(child);
      }
    }
    const routed = createBridge(api, {
      componentOwner: (view, parent) => children.get(childIdentity(parent!,
        api.htmlSlot(view), api.htmlComponentType(view), api.htmlComponentKey(view))),
    });
    const outputs: SchedulerInput[] = [];
    const externalOutputs: unknown[] = [];
    for (const emission of api.preparedOutputs(state)) {
      for (const message of api.treeEmissionMessages(emission)) {
        outputs.push({ target: owner(api.treeMessageOwner(message)), message });
      }
      for (const output of api.treeEmissionExternals(emission)) {
        externalOutputs.push(checked(options.decodeOutput ?? api.decodeOutput, output, "output"));
      }
    }
    return { state, view: routed.html(api.treeNodeView(tree), root),
      scopes: api.ownershipScopes(owners).reverse().map(scope => {
        const parent = api.scopeParent(owners, scope);
        return { owner: owner(api.scopeOwner(scope)), parent: parent.length ? owner(parent[0]) : null };
      }),
      plans: api.preparedPlans(state).map(plan => bridge.plan(api.treePlanValue(plan),
        owner(api.treePlanOwner(plan)), options.configurationEqual)),
      outputs, externalOutputs,
    };
  };
  return mountApplication(host, props, { ...options,
    renderer: { ...options.renderer, foreignAdapters: foreignAdapters(options.renderer?.foreignAdapters) },
  }, {
    decodeProps: api.decodeProps,
    taskAdapter: bridge.taskAdapter,
    initialize(decodedProps, root) {
      const state = unwrap(api.appTreeMount(root.session, decodedProps));
      if (ownerKey(owner(api.treeNodeOwner(api.preparedTree(state)))) !== ownerKey(root)) {
        throw new MountError("tree-session", "Tree initialization must retain its assigned root owner");
      }
      return frame(state);
    },
    prepare(state, input) {
      if (Object.hasOwn(input, "props")) return frame(unwrap(api.appTreeProps(state, input.props)));
      let message = input.message;
      const foreign = message as { [foreignMessage]?: boolean; value?: unknown } | null;
      if (foreign?.[foreignMessage]) {
        message = checked(options.decodeForeignMessage ?? api.decodeForeignMessage, foreign.value,
          "foreign-message", referenceFor(state, input.target!));
      }
      if (ownerKey(owner(api.treeMessageOwner(message))) !== ownerKey(input.target!)) {
        throw new MountError("message-owner", "The message and delivery owners disagree");
      }
      return frame(unwrap(api.appTreeInput(state, api.treeMessageInput(message))));
    },
  });
}
