import type { ComponentApi, MountOptions, Renderer } from "./mount.mjs";
import type { Owner } from "./effects.mjs";
import type { Directive, PreparedFrame } from "./scheduler.mjs";
import type { HostView, EarlyFormTracker } from "./dom-types.mjs";

export interface HydrationApi extends ComponentApi {
  envelopeDecoded(...args: unknown[]): unknown[];
  decodeEnvelope(...args: unknown[]): unknown;
  envelopeRoot(...args: unknown[]): string;
  envelopeBuild(...args: unknown[]): string;
  envelopeAbi(...args: unknown[]): bigint;
  envelopeProtocol(...args: unknown[]): bigint;
  envelopeSchema(...args: unknown[]): bigint;
  envelopeTemplate(...args: unknown[]): string;
  envelopeView(...args: unknown[]): bigint;
  envelopeInitial(...args: unknown[]): unknown;
  envelopeMode(...args: unknown[]): string;
  envelopeSnapshots(...args: unknown[]): unknown[];
  restoredStates(...args: unknown[]): unknown[];
  appRestore(...args: unknown[]): unknown;
  envelopePaths(...args: unknown[]): unknown[];
}
export interface HydrateOptions extends MountOptions {
  maxBytes?: number;
  build?: string;
  schema?: number;
  template?: string;
  mismatch?: "preserve" | "replace";
  drafts?: "adopt" | "replace";
  tracker?: EarlyFormTracker;
}
type HydrationToken = ReturnType<Renderer["preflightHydration"]>;

import { createBridge } from "./bridge.mjs";
import { mountApplication } from "./mount.mjs";
import { stringFromJs } from "./strings.mjs";
import { ABI_VERSION, VIEW_FORMAT } from "./version.mjs";
import { HydrationError } from "./hydration-dom.mjs";

export const HYDRATION_PROTOCOL = 1;

function decodedEnvelope(host: Element, api: HydrationApi, text: string, options: HydrateOptions) {
  if (!host?.ownerDocument || host.nodeType !== 1 || !host.id) throw new HydrationError("root");
  const tree = host.getRootNode() as Document | ShadowRoot | Element;
  const matches = [...tree.querySelectorAll("[id]")].filter(node => node.id === host.id).length + (tree === host ? 1 : 0);
  if (matches !== 1) throw new HydrationError("duplicate-root-id");
  if (typeof text !== "string" || new TextEncoder().encode(text).length > (options.maxBytes ?? 1048576)) throw new HydrationError("payload-size");
  const decoded = api.envelopeDecoded(api.decodeEnvelope(stringFromJs(text), stringFromJs(host.id)));
  if (decoded.length !== 1) throw new HydrationError("payload");
  const value = decoded[0];
  const identity = { root: api.envelopeRoot(value), build: api.envelopeBuild(value), abi: String(api.envelopeAbi(value)),
    protocol: String(api.envelopeProtocol(value)), schema: String(api.envelopeSchema(value)),
    template: api.envelopeTemplate(value), view: String(api.envelopeView(value)) };
  const expected = { root: host.id, build: options.build, abi: String(ABI_VERSION), protocol: String(HYDRATION_PROTOCOL),
    schema: String(options.schema), template: options.template, view: String(VIEW_FORMAT) };
  for (const [field, expectedValue] of Object.entries(expected)) {
    if (typeof expectedValue !== "string" || !expectedValue || expectedValue === "undefined" || identity[field as keyof typeof identity] !== expectedValue ||
      host.getAttribute(`data-web-${field}`) !== expectedValue) throw new HydrationError(`identity-${field}`);
  }
  return value;
}

function adoptionMessages(token: HydrationToken) {
  const covered = new Set<HydrationToken["controls"][number]>();
  const messages: unknown[] = [];
  const observation = (control: HydrationToken["controls"][number]) => Object.freeze({ serial: control.view.control!.serial + 1n, kind: "hydrateAdopt", snapshot: control.snapshot,
    inputType: "", data: null });
  const sameOwner = (a: Owner | null | undefined, b: Owner | null | undefined) => a === b || (a && b && a.session === b.session && a.generation === b.generation);
  for (const form of token.forms) {
    const controls = token.controls.filter(control => (control.node as HTMLInputElement).form === form.node && sameOwner(control.view.owner, form.view.owner));
    if (!controls.length) continue;
    controls.forEach(control => covered.add(control));
    messages.push(form.view.form!.handler(Object.freeze({ kind: "hydrateAdopt", controls: Object.freeze(controls.map(control =>
      Object.freeze({ identity: control.view.control!.identity, observation: observation(control) }))) })));
  }
  for (const control of token.controls) if (!covered.has(control)) messages.push(control.view.control!.handler(observation(control)));
  return messages.filter(message => message !== null && message !== undefined);
}

export function hydrateComponent(host: Element, api: HydrationApi, text: string, options: HydrateOptions = {}) {
  if (options.mismatch !== undefined && !["preserve", "replace"].includes(options.mismatch)) throw new HydrationError("mismatch-policy");
  if (options.drafts !== undefined && !["adopt", "replace"].includes(options.drafts)) throw new HydrationError("draft-policy");
  const bridge = createBridge(api);
  const envelope = decodedEnvelope(host, api, text, options);
  const startup = Object.freeze({ initial: api.envelopeInitial(envelope) });
  const decoder = options.decodeProps ?? api.decodeProps;
  let first = true;
  let token: HydrationToken | null | undefined;
  const frame = (state: unknown, directives: Directive[], owner: Owner): PreparedFrame<unknown, unknown, HostView> => ({ state, view: bridge.html(api.appView(state), owner),
    scopes: [{ owner, parent: null }], plans: [{ owner, directives }], outputs: [] });
  const plan = (value: unknown, owner: Owner) => bridge.plan(value, owner, options.configurationEqual).directives;
  const application = mountApplication(host, startup, {
    ...options, preserveInitialDomOnFailure: true,
    decodeProps: value => value === startup ? { ok: true, value: (value as typeof startup).initial }
      : typeof decoder === "function" ? decoder(value) : { ok: false, error: "missing-props-decoder" },
  }, {
    taskAdapter: bridge.taskAdapter,
    initialize(initial, owner, renderer) {
      const mode = api.envelopeMode(envelope);
      let state;
      if (mode === "initialize") state = api.appInit(initial);
      else if (mode === "restore") {
        const snapshots = api.envelopeSnapshots(envelope);
        if (snapshots.length !== 1) throw new HydrationError("restoration-payload");
        const restored = api.restoredStates(api.appRestore(initial, snapshots[0]));
        if (restored.length !== 1) throw new HydrationError("restoration");
        state = restored[0];
      } else throw new HydrationError("mode");
      try {
        token = renderer.preflightHydration(bridge.html(api.appView(state), owner), options);
        if (JSON.stringify(api.envelopePaths(envelope)) !== JSON.stringify(token.paths)) throw new HydrationError("paths");
      } catch (error) {
        if (!(error instanceof HydrationError) || options.mismatch !== "replace") throw error;
        first = false;
        token = null;
      }
      const directives: Directive[] = [];
      const outputs: unknown[] = [];
      if (token && options.drafts !== "replace") for (const message of adoptionMessages(token)) {
        const step = api.appUpdate(state, message);
        state = api.stepState(step);
        directives.push(...plan(api.stepPlan(step), owner));
        outputs.push(...api.stepOutputs(step));
      }
      directives.push(...plan(api.appActivate(state), owner));
      return { ...frame(state, directives, owner), externalOutputs: outputs };
    },
    prepare(state, input, owner) {
      const step = Object.hasOwn(input, "props") ? api.appReceive(state, input.props) : api.appUpdate(state, input.message);
      return { ...frame(api.stepState(step), plan(api.stepPlan(step), owner), owner), externalOutputs: api.stepOutputs(step) };
    },
    prepareDom(renderer, view) { return first ? renderer.prepareHydration(token!, view) : renderer.prepare(view); },
    commitDom(renderer, prepared, context, beginCommit) {
      if (first) {
        renderer.commitHydration(prepared as ReturnType<Renderer["prepareHydration"]>, context, beginCommit);
        first = false;
        token = null;
        options.tracker?.dispose();
      } else { beginCommit(); renderer.commit(prepared as ReturnType<Renderer["prepare"]>, context); options.tracker?.dispose(); }
    },
  });
  if (application.status !== "running") { token = null; options.tracker?.dispose(); }
  return application;
}
