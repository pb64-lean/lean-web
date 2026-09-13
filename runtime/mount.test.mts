import type { ComponentApi, MountOptions, PropsDecoder } from "./mount.mjs";
import type { BrowserApplicationApi } from "./application.mjs";

interface FixtureView { kind: string; value?: string; tag?: string; attributes?: [string, string][]; children?: FixtureView[] }
interface Step { state: unknown; plan: unknown[]; outputs: unknown[] }
type TestMount = (implementation?: ComponentApi, props?: unknown, options?: MountOptions) => ReturnType<typeof mountComponent>;

import { mountComponent, MountError } from "./mount.mjs";
import { startBrowserApplication } from "./application.mjs";
import { VIEW_FORMAT } from "./version.mjs";

const assert: (condition: unknown, message: string) => asserts condition = (condition, message) => { if (!condition) throw new Error(message); };
const equal = (actual: unknown, expected: unknown, message: string) => assert(Object.is(actual, expected), `${message}: ${String(actual)} !== ${String(expected)}`);
const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const decodeProps: PropsDecoder<number> = value => typeof value === "number" && Number.isSafeInteger(value)
  ? { ok: true, value } : { ok: false, error: "Expected an integer" };
const api = (overrides: Partial<BrowserApplicationApi> = {}): ComponentApi => ({
  browserViewFormat: () => BigInt(VIEW_FORMAT),
  appInit: (value: unknown) => value,
  appActivate: () => [],
  appView: (state: unknown) => ({ kind: "text", value: String(state) }),
  appUpdate: (state: number, message: number) => ({ state: state + message, plan: [], outputs: [state + message] }),
  appReceive: (_state: unknown, props: unknown) => ({ state: props, plan: [], outputs: [] }),
  stepState: (step: Step) => step.state,
  stepPlan: (step: Step) => step.plan,
  stepOutputs: (step: Step) => step.outputs,
  htmlKind: (view: FixtureView) => view.kind,
  htmlText: (view: FixtureView) => view.value!,
  planErrors: () => [],
  planDirectives: (value: unknown) => value,
  ...overrides,
} as unknown as ComponentApi);

function applicationApi(overrides: Partial<BrowserApplicationApi> = {}): BrowserApplicationApi {
  const element = (tag: string, attributes: [string, string][], children: FixtureView[] = []): FixtureView => ({ kind: "element", tag, attributes, children });
  return api({
    appInit: () => 0,
    appReceive: state => ({ state, plan: [], outputs: [] }),
    appView: state => element("div", [], [
      element("button", [["id", "application-open"]]),
      ...(state ? [element("section", [["id", "application-dialog"]], [element("button", [["id", "application-close"]])])] : []),
    ]),
    htmlTag: view => (view as FixtureView).tag!, htmlNamespace: () => "html", htmlAttributes: view => (view as FixtureView).attributes!,
    htmlProperties: () => [], htmlEvents: () => [], htmlChildren: view => (view as FixtureView).children!,
    attributeName: value => (value as [string, string])[0], attributeNamespace: () => "", attributeValue: value => (value as [string, string])[1], attributePresent: () => 1,
    application: () => ({}), applicationHost: () => "#application-host",
    applicationEnvironment: () => 0, applicationProps: () => 0, applicationRoute: () => 1,
    applicationRouteFocus: () => "", applicationPreferenceKeys: () => [], applicationHttpProviders: () => [],
    applicationModalBackground: () => "#application-open", applicationModalBodyClass: () => "application-modal",
    applicationPresentation: (_description, state) => state,
    applicationTitle: () => "Application lifecycle fixture", applicationDialogs: state => state ? [{}] : [],
    applicationDialogKey: () => "dialog", applicationDialogSelector: () => "#application-dialog",
    applicationDialogInitialFocus: () => "#application-close", applicationDialogFallbackFocus: () => "#application-open",
    applicationOutput: () => [], applicationKeyboard: key => key,
    applicationOnKeyboard: () => ({}), applicationPreventDefault: () => 0, applicationStopPropagation: () => 0,
    applicationCommands: () => [],
    ...overrides,
  }) as BrowserApplicationApi;
}

export async function runMountTests() {
  const passed: string[] = [];
  async function test(name: string, run: (host: HTMLDivElement, mount: TestMount) => unknown | Promise<unknown>) {
    const host = document.createElement("div");
    document.body.append(host);
    const mounts: ReturnType<typeof mountComponent>[] = [];
    const mount: TestMount = (implementation = api(), props = 0, options = {}) => {
      const value = mountComponent(host, implementation, props, { decodeProps, ...options });
      mounts.push(value);
      return value;
    };
    try { await run(host, mount); passed.push(name); }
    finally { for (const value of mounts) value.dispose(); host.remove(); }
  }

  await test("commit callbacks observe matching DOM before outputs", async (host, mount) => {
    const calls: unknown[][] = [];
    const app = mount(api(), 2, {
      onCommit(state) { calls.push(["commit", state, host.textContent]); },
      onOutput(value) { calls.push(["output", value, host.textContent]); },
    });
    app.send(3);
    await tick();
    equal(JSON.stringify(calls), JSON.stringify([["commit", 2, "2"], ["commit", 5, "5"], ["output", 5, "5"]]),
      "Each committed state reaches host callbacks after DOM commit and before outputs");
    app.dispose();
    app.send(4);
    await tick();
    equal(calls.length, 3, "Disposal prevents further commit callbacks");
  });

  await test("browser application releases modal and navigation state on direct disposal", async host => {
    host.id = "application-host";
    const session = startBrowserApplication(applicationApi());
    try {
      await tick();
      const opener = host.querySelector<HTMLElement>("#application-open")!;
      opener.focus();
      session.app.send(1);
      await tick();
      equal(opener.inert, true, "An open dialog makes its background inert");
      equal(document.activeElement!.id, "application-close", "The declared control receives focus");
      session.app.dispose();
      equal(opener.inert, false, "Direct mount disposal restores background state");
      equal(document.body.classList.contains("application-modal"), false, "Direct disposal clears the modal class");
      const replacement = startBrowserApplication(applicationApi());
      replacement.dispose();
    } finally { session.dispose(); }
  });

  await test("browser application releases modal state when rendering fails", async host => {
    host.id = "application-host";
    const normal = applicationApi();
    const session = startBrowserApplication(applicationApi({
      appView(state) { if (state === 2) throw new Error("fixture rendering failure"); return normal.appView(state); },
    }));
    try {
      await tick();
      const opener = host.querySelector<HTMLElement>("#application-open")!;
      session.app.send(1);
      await tick();
      session.app.send(1);
      await tick();
      equal(session.app.status, "failed", "The rendering failure reaches the mount");
      equal(opener.inert, false, "Failure restores background state");
      equal(document.body.classList.contains("application-modal"), false, "Failure clears modal state");
      assert(host.querySelector("[data-web-error]"), "The failure remains visible after cleanup");
      const replacement = startBrowserApplication(applicationApi());
      replacement.dispose();
    } finally { session.dispose(); }
  });

  await test("browser application does not attach after failed initialization", host => {
    host.id = "application-host";
    let keys = 0;
    const session = startBrowserApplication(applicationApi({
      appView() { throw new Error("fixture initialization failure"); },
      applicationOnKeyboard() { keys++; return {}; },
    }));
    try {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "x", bubbles: true }));
      equal(keys, 0, "Failed initialization installs no keyboard handler");
      equal(session.app.status, "failed", "Initialization failure is observable");
      const replacement = startBrowserApplication(applicationApi());
      replacement.dispose();
    } finally { session.dispose(); }
  });

  await test("incompatible view formats preserve an unowned host", (host, mount) => {
    let initialized = 0;
    host.textContent = "host placeholder";
    let failure: unknown;
    try {
      mount(api({ browserViewFormat: () => BigInt(VIEW_FORMAT + 1), appInit() { initialized++; return 0; } }));
    } catch (error) { failure = error; }
    assert(/view format mismatch/.test((failure as Error | undefined)?.message ?? ""), "Incompatible compiled views are rejected at initialization");
    equal(initialized, 0, "The format check precedes application initialization");
    equal(host.textContent, "host placeholder", "The format check preserves host contents");
    equal(mount(api(), 4).status, "running", "Format rejection leaves the host available for a compatible mount");
    equal(host.textContent, "4", "The compatible application renders normally");
  });

  await test("mount validates props before initialization and keeps a live mount on rejected updates", (host, mount) => {
    let initialized = 0;
    const implementation = api({ appInit: value => { initialized++; return value; } });
    host.textContent = "host placeholder";
    let rejected: unknown;
    try { mount(implementation, "invalid"); } catch (error) { rejected = error; }
    assert(rejected instanceof MountError && rejected.code === "invalid-props", "Invalid mount props return a structured error");
    equal(initialized, 0, "Invalid props cannot initialize application state");
    equal(host.textContent, "host placeholder", "Rejected mount preserves the unowned host");
    const app = mount(implementation, 2);
    equal(initialized, 1, "Validated props initialize once");
    try { app.updateProps("invalid"); } catch (error) { rejected = error; }
    equal((rejected as MountError).code, "invalid-props", "Invalid updates return a structured error");
    equal(app.status, "running", "Declared validation failure leaves the root live");
    equal(host.textContent, "2", "Rejected updates preserve state and DOM");
    app.updateProps(5);
    equal(host.textContent, "5", "Validated props reach the pure props transition");
    let owned: unknown;
    try { mount(implementation, 0); } catch (error) { owned = error; }
    equal((owned as MountError | undefined)?.code, "owned-host", "A second mount cannot take an owned host");
    equal(host.textContent, "5", "Rejected second mount preserves the first");
  });

  await test("initialization failure releases ownership and exposes a stable error ID", (host, mount) => {
    const errors: unknown[] = [];
    const failed = mount(api({ appInit() { throw new Error("<img src=x onerror=alert(1)>"); } }), 0, { onError: error => errors.push(error) });
    equal(failed.status, "failed", "Initialization exceptions fail their root");
    equal(failed.send(1), false, "A failed startup cannot accept messages");
    equal(errors.length, 1, "Initialization failure reaches the host once");
    equal(host.querySelector("img"), null, "Fallback text does not execute markup");
    equal(host.textContent, "The application could not continue. [WEB_APP_FAILURE]", "Fallback omits application exception details");
    equal(host.querySelector<HTMLElement>("[role=alert]")!.dataset.webError, "WEB_APP_FAILURE", "Fallback identifies the failure");
    assert((errors[0] as Error).message.includes("<img"), "Explicit error handler receives the exception");
    const restarted = mount(api(), 7);
    equal(restarted.status, "running", "Fresh explicit initialization can reuse the released host");
    equal(host.textContent, "7", "Fresh state is mounted");
  });

  await test("view and activation preparation failures release startup ownership", (host, mount) => {
    const errors: unknown[] = [];
    for (const implementation of [
      api({ appView() { throw new Error("view failed"); } }),
      api({ appActivate() { throw new Error("activation failed"); } }),
      api({ planErrors: () => ["same"] }),
    ]) {
      const app = mount(implementation, 0, { onError: error => errors.push(error) });
      equal(app.status, "failed", "Startup preparation failure fails the root");
      equal(app.inspect().scopes.length, 0, "Failed startup leaves no live scopes");
    }
    equal(errors.length, 3, "Every startup failure reaches the host once");
    equal(mount(api(), 9).status, "running", "Failed preparation does not retain host ownership");
  });

  await test("root output subscriptions observe committed DOM and queue nested messages", (host, mount) => {
    const delivered: unknown[][] = [];
    const app = mount();
    const stop = app.subscribe(value => {
      delivered.push([value, host.textContent]);
      if (value === 1) app.send(2);
    });
    app.send(1);
    equal(JSON.stringify(delivered), JSON.stringify([[1, "1"], [3, "3"]]), "Outputs follow commit and nested sends retain FIFO order");
    equal(app.state, 3, "Nested output callback messages finish through the scheduler");
    equal(stop(), true, "An output subscription can be removed");
    equal(stop(), false, "Output subscription removal is idempotent");
    app.send(1);
    equal(delivered.length, 2, "Removed output subscribers receive nothing further");
    app.dispose();
    equal(app.send(1), false, "Disposed handles cannot send");
    equal(app.updateProps(8), false, "Disposed handles cannot update props");
  });

  await test("failed output delivery releases subscriptions and host observers", (_host, mount) => {
    const errors: unknown[] = [];
    const NativeObserver = window.MutationObserver;
    let disconnected = 0;
    window.MutationObserver = class extends NativeObserver {
      disconnect() { disconnected++; super.disconnect(); }
    };
    try {
      const app = mount(api(), 0, { onError: error => errors.push(error) });
      const stop = app.subscribe(() => { throw new Error("host output failed"); });
      const stopOther = app.subscribe(() => { throw new Error("inactive subscription was called"); });
      app.send(1);
      equal(app.status, "failed", "Unexpected output delivery failure stops its root");
      equal(errors.length, 1, "Output failure is reported once");
      equal(stop(), false, "Failed roots release the throwing output subscription");
      equal(stopOther(), false, "Failed roots release every remaining output subscription");
      equal(disconnected, 2, "Both the DOM and host-removal observers disconnect");
    } finally { window.MutationObserver = NativeObserver; }
  });

  await test("decoder-internal failure stops only its own root", () => {
    const left = document.createElement("div");
    const right = document.createElement("div");
    document.body.append(left, right);
    const errors: unknown[] = [];
    let failDecode = false;
    const a = mountComponent(left, api(), 1, { decodeProps(value) {
      if (failDecode) throw new Error("decoder crashed");
      return decodeProps(value);
    }, onError: error => errors.push(error) });
    const b = mountComponent(right, api(), 2, { decodeProps });
    try {
      failDecode = true;
      let failure: unknown;
      try { a.updateProps(3); } catch (error) { failure = error; }
      equal((failure as MountError | undefined)?.code, "props-decoder-failed", "Unexpected decoder exceptions remain distinct from validation failures");
      equal(a.status, "failed", "Unexpected decoder failures stop the affected root");
      equal(errors.length, 1, "Decoder failure reaches its host");
      b.send(4);
      equal(right.textContent, "6", "Another root remains live");
    } finally { a.dispose(); b.dispose(); left.remove(); right.remove(); }
  });

  await test("undefined is a valid decoded props value", (host, mount) => {
    let received = false;
    const app = mount(api({ appReceive(_state, props) {
      received = props === undefined;
      return { state: "received", plan: [], outputs: [] };
    } }), 0, { decodeProps: value => ({ ok: true, value }) });
    app.updateProps(undefined);
    equal(received, true, "Props presence is independent of its value");
    equal(host.textContent, "received", "Undefined props use the props transition");
  });

  await test("external host removal invalidates the old handle", async (host, mount) => {
    const errors: unknown[] = [];
    const app = mount(api(), 0, { onError: error => errors.push(error) });
    const replacement = document.createElement("div");
    host.replaceWith(replacement);
    try {
      equal(app.send(1), false, "An externally detached host cannot accept messages");
      await tick();
      equal(app.status, "failed", "External replacement fails the detached root");
      equal((errors[0] as MountError | undefined)?.code, "detached-host", "External replacement has a structured error");
      const fresh = mountComponent(replacement, api(), 3, { decodeProps });
      try {
        equal(replacement.textContent, "3", "Replacement container needs a fresh mount");
        equal(app.updateProps(5), false, "Old handles cannot address the replacement root");
      } finally { fresh.dispose(); }
    } finally { replacement.remove(); }
  });

  return passed;
}
