import type { BridgeApi } from "./bridge.mjs";
import type { Owner } from "./effects.mjs";
import type { RendererOptions, HostView } from "./dom-types.mjs";
import type { ImmediateRegistry } from "./immediate.mjs";
import type { Callable, PreparedFrame, SchedulerContext, SchedulerInput, SchedulerOptions, TaskAdapter } from "./scheduler.mjs";

export type PropsDecoder<Props = unknown> = (value: unknown) => { ok: true; value: Props } | { ok: false; error?: unknown };
export interface ComponentApi extends BridgeApi {
  decodeProps?: PropsDecoder;
  appInit(...args: unknown[]): unknown;
  appActivate(...args: unknown[]): unknown;
  appView(...args: unknown[]): unknown;
  appReceive(...args: unknown[]): unknown;
  appUpdate(...args: unknown[]): unknown;
  stepState(...args: unknown[]): unknown;
  stepPlan(...args: unknown[]): unknown;
  stepOutputs(...args: unknown[]): unknown[];
}
export type Renderer = ReturnType<typeof createRenderer>;
export type RenderInput = Parameters<Renderer["prepare"]>[0];
export type PreparedRender = ReturnType<Renderer["prepare"]> | ReturnType<Renderer["prepareHydration"]>;
export interface MountOptions<Props = unknown, State = unknown, View = RenderInput>
    extends Omit<SchedulerOptions<State, unknown, View, PreparedRender>, "state" | "prepare" | "dom" | "taskAdapter"> {
  decodeProps?: PropsDecoder<Props>;
  configurationEqual?: Callable<[unknown, unknown], boolean>;
  renderer?: RendererOptions;
  immediateRegistry?: ImmediateRegistry;
  preserveInitialDomOnFailure?: boolean;
  onDispose?(): unknown;
}
export interface Application<Props = unknown, State = unknown, View = RenderInput> {
  decodeProps?: PropsDecoder<Props>;
  taskAdapter?: TaskAdapter;
  initialize(props: Props, owner: Owner, renderer: Renderer): PreparedFrame<State, unknown, View>;
  prepare(state: State, input: SchedulerInput, owner: Owner): PreparedFrame<State, unknown, View>;
  prepareDom?(renderer: Renderer, view: View, previous: View | undefined, context: SchedulerContext<State>): PreparedRender;
  commitDom?(renderer: Renderer, patch: PreparedRender, context: SchedulerContext<State>, beginCommit: () => void): unknown;
}

import { createBridge } from "./bridge.mjs";
import { createRenderer } from "./dom.mjs";
import { createScheduler } from "./scheduler.mjs";
import { createEffectRegistry } from "./capability.mjs";

let session = 0n;

export class MountError extends Error {
  declare code: string;
  constructor(code: string, message: string, cause?: unknown) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "MountError";
    this.code = code;
  }
}

export function mountComponent(host: Element, api: ComponentApi, props: unknown, options: MountOptions = {}) {
  const bridge = createBridge(api);
  const frame = (state: unknown, plan: unknown, owner: Owner): PreparedFrame<unknown, unknown, HostView> => ({
    state, view: bridge.html(api.appView(state), owner),
    scopes: [{ owner, parent: null }],
    plans: [bridge.plan(plan, owner, options.configurationEqual)], outputs: [],
  });
  return mountApplication(host, props, options, {
    decodeProps: api.decodeProps,
    taskAdapter: bridge.taskAdapter,
    initialize(decodedProps, owner) {
      const initial = api.appInit(decodedProps);
      return frame(initial, api.appActivate(initial), owner);
    },
    prepare(state, input, owner) {
      const step = Object.hasOwn(input, "props") ? api.appReceive(state, input.props) : api.appUpdate(state, input.message);
      const prepared = frame(api.stepState(step), api.stepPlan(step), owner);
      prepared.externalOutputs = api.stepOutputs(step);
      return prepared;
    },
  });
}

export function mountApplication<Props = unknown, State = unknown, View extends RenderInput = RenderInput>(host: Element, props: unknown, options: MountOptions<Props, State, View> = {}, application: Application<Props, State, View>) {
  if (application.taskAdapter?.effectApi) {
    const registry = createEffectRegistry(application.taskAdapter.effectApi, options);
    options = { ...options, registry };
    application = { ...application, taskAdapter: { ...application.taskAdapter, effectApi: undefined } };
  }
  const decoder = options.decodeProps ?? application.decodeProps;
  if (typeof decoder !== "function") throw new MountError("missing-props-decoder", "Mounting requires an explicit props decoder");
  const decode = (value: unknown): Props => {
    let result;
    try { result = decoder(value); }
    catch (cause) { throw new MountError("props-decoder-failed", "The props decoder failed", cause); }
    if (!result || !Object.hasOwn(result, "ok") || typeof result.ok !== "boolean" || (result.ok && !Object.hasOwn(result, "value"))) {
      throw new MountError("props-decoder-failed", "The props decoder must return an explicit success or failure");
    }
    if (!result.ok) throw new MountError("invalid-props", "The supplied props are invalid", result.error);
    return result.value;
  };
  const owner = Object.freeze({ session: session++, generation: 0n });
  const outputListeners = new Set<(output: unknown) => unknown>();
  if (options.onOutput !== undefined) {
    if (typeof options.onOutput !== "function") throw new MountError("invalid-output-listener", "An output listener must be callable");
    outputListeners.add(options.onOutput);
  }
  let scheduler: ReturnType<typeof createScheduler<State, unknown, View, PreparedRender>>;
  let observer: MutationObserver | undefined;
  let attached = !!host?.isConnected;
  let commitStarted = false;
  const hostLive = () => !attached || host.isConnected;
  const report = (error: unknown) => {
    try {
      if (options.onError) options.onError(error);
      else console.error("WEB_APP_FAILURE");
    } catch { console.error("WEB_ERROR_HANDLER_FAILURE"); }
  };
  const renderer = createRenderer(host, {
    ...options.renderer,
    immediateRegistry: options.immediateRegistry ?? options.renderer?.immediateRegistry,
    isHostLive: hostLive,
    enqueue: (message, target = owner) => scheduler.enqueue({ target, message }),
    dispatch: (...args) => scheduler.dispatch(...args),
    onError: error => options.onCleanupError ? options.onCleanupError([error]) : report(error),
  });
  let hostDisposed = false;
  const disposeHost = () => {
    if (hostDisposed) return;
    hostDisposed = true;
    observer?.disconnect();
    outputListeners.clear();
    try { renderer.dispose(); }
    finally { options.onDispose?.(); }
  };
  const fallback = (error: unknown) => {
    disposeHost();
    if (options.preserveInitialDomOnFailure && !commitStarted) return;
    const message = host.ownerDocument.createElement("pre");
    message.setAttribute("role", "alert");
    message.setAttribute("data-web-error", "WEB_APP_FAILURE");
    message.textContent = "The application could not continue. [WEB_APP_FAILURE]";
    host.replaceChildren(message);
  };
  let initialProps;
  try { initialProps = decode(props); }
  catch (error) {
    renderer.dispose();
    if ((error as { code?: string }).code !== "invalid-props") { fallback(error); report(error); }
    throw error;
  }
  try {
    scheduler = createScheduler({
      ...options,
      state: undefined,
      taskAdapter: application.taskAdapter,
      onError: report,
      onCleanupError: errors => {
        if (options.onCleanupError) options.onCleanupError(errors);
        else report(errors);
      },
      onOutput(output) {
        for (const listener of [...outputListeners]) if (outputListeners.has(listener)) listener(output);
      },
      prepare: (state, input) => application.prepare(state, input, owner),
      dom: {
        prepare: (view, previous, context) => application.prepareDom
          ? application.prepareDom(renderer, view, previous, context) : renderer.prepare(view),
        commit: (patch, context) => {
          const beginCommit = () => { commitStarted = true; };
          if (application.commitDom) return application.commitDom(renderer, patch, context, beginCommit);
          beginCommit();
          return renderer.commit(patch as ReturnType<Renderer["prepare"]>, context);
        },
        dispose: disposeHost,
        fallback,
      },
    });
  } catch (cause) {
    const error = new MountError("invalid-options", "The mount options are invalid", cause);
    renderer.dispose();
    throw error;
  }
  const ensureAttached = () => {
    if (scheduler.status !== "running") return false;
    if (host.isConnected) attached = true;
    if (!hostLive()) {
      scheduler.context.fail(new MountError("detached-host", "The mounted host was removed outside its application"));
      return false;
    }
    return true;
  };
  const Observer = host.ownerDocument.defaultView?.MutationObserver;
  if (Observer && host.ownerDocument.documentElement) {
    observer = new Observer(ensureAttached);
    observer.observe(host.ownerDocument.documentElement, { childList: true, subtree: true });
  }
  try {
    scheduler.start(application.initialize(initialProps, owner, renderer));
  } catch (error) { scheduler.context.fail(error); }
  return Object.freeze({
    updateProps(value: unknown) {
      if (!ensureAttached()) return false;
      let decoded;
      try { decoded = decode(value); }
      catch (error) {
        if ((error as { code?: string }).code !== "invalid-props") scheduler.context.fail(error);
        throw error;
      }
      return scheduler.enqueue({ target: owner, props: decoded });
    },
    send: (message: unknown) => ensureAttached() && scheduler.enqueue({ target: owner, message }),
    subscribe(listener: (output: unknown) => unknown) {
      if (typeof listener !== "function") throw new MountError("invalid-output-listener", "An output listener must be callable");
      if (!ensureAttached()) return () => false;
      outputListeners.add(listener);
      return () => outputListeners.delete(listener);
    },
    dispose: () => scheduler.dispose(),
    get state() { return scheduler.state; },
    get status() { return scheduler.status; },
    inspect: () => scheduler.inspect(),
    renderer,
  });
}
