import { createBridge } from "./bridge.mjs";
import { MountError, mountApplication } from "./mount.mjs";

const foreignMessage = Symbol("foreign message");
const ownerKey = owner => `${owner.session}/${owner.generation}`;

function checked(decoder, value, code, ...context) {
  if (typeof decoder !== "function") throw new MountError(`missing-${code}-decoder`, `An explicit ${code} decoder is required`);
  const result = decoder(value, ...context);
  if (!result || typeof result.ok !== "boolean" || !result.ok || !Object.hasOwn(result, "value")) {
    throw new MountError(`invalid-${code}`, `The ${code} value is invalid`, result?.error);
  }
  return result.value;
}

function foreignAdapters(adapters = {}) {
  const entries = adapters instanceof Map ? adapters.entries() : Object.entries(adapters);
  return new Map([...entries].map(([name, adapter]) => {
    if (!adapter || typeof adapter.mount !== "function" || typeof adapter.dispose !== "function") return [name, adapter];
    const contexts = new WeakMap();
    const wrap = context => {
      if (!contexts.has(context)) contexts.set(context, Object.freeze({ ...context,
        emit: value => context.isLive() && context.emit({ [foreignMessage]: true, value }),
      }));
      return contexts.get(context);
    };
    return [name, { ...adapter,
      mount: (node, props, context) => adapter.mount(node, props, wrap(context)),
      update: adapter.update ? (handle, props, node, context) => adapter.update(handle, props, node, wrap(context)) : undefined,
      dispose: (handle, node) => adapter.dispose(handle, node),
    }];
  }));
}

export function mountTree(host, api, props, options = {}) {
  const bridge = createBridge(api);
  const owner = reference => Object.freeze({ session: api.ownerSession(reference), generation: api.ownerGeneration(reference) });
  const childIdentity = (parent, slot, type, key) => JSON.stringify([ownerKey(parent), slot, type, key]);
  const unwrap = result => {
    const errors = api.treePreparedErrors(result);
    if (errors.length) throw new MountError("tree-preparation", errors[0]);
    const values = api.treePreparedValues(result);
    if (values.length !== 1) throw new MountError("tree-preparation", "Tree preparation returned no state");
    return values[0];
  };
  const referenceFor = (state, target) => {
    for (const scope of api.ownershipScopes(api.preparedOwners(state))) {
      const reference = api.scopeOwner(scope);
      if (ownerKey(owner(reference)) === ownerKey(target)) return reference;
    }
    throw new MountError("inactive-owner", "The message owner is no longer active");
  };
  const frame = state => {
    const owners = api.preparedOwners(state);
    const tree = api.preparedTree(state);
    const root = owner(api.treeNodeOwner(tree));
    const children = new Map();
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
      componentOwner: (view, parent) => children.get(childIdentity(parent,
        api.htmlSlot(view), api.htmlComponentType(view), api.htmlComponentKey(view))),
    });
    const outputs = [];
    const externalOutputs = [];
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
      if (message?.[foreignMessage]) {
        message = checked(options.decodeForeignMessage ?? api.decodeForeignMessage, message.value,
          "foreign-message", referenceFor(state, input.target));
      }
      if (ownerKey(owner(api.treeMessageOwner(message))) !== ownerKey(input.target)) {
        throw new MountError("message-owner", "The message and delivery owners disagree");
      }
      return frame(unwrap(api.appTreeInput(state, api.treeMessageInput(message))));
    },
  });
}
