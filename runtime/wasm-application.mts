import { createRenderer } from "./dom.mjs";
import { createRouter } from "./router.mjs";
import { decodeWasmView } from "./wasm-view.mjs";

interface ApplicationFrame<View = unknown, Output = unknown> {
  readonly revision: string;
  readonly view: View;
  readonly outputs: readonly Output[];
}

interface ApplicationClientOptions<View, Output> {
  readonly root: ParentNode;
  readonly onFrame: (frame: ApplicationFrame<View, Output>) => void;
  readonly onOutput: (output: Output, frame: ApplicationFrame<View, Output>) => void;
  readonly onError: (error: unknown) => void;
  readonly maxQueuedCommands?: number;
}

interface ApplicationClient<View, Output> {
  initialize(payload: unknown): Promise<ApplicationFrame<View, Output>>;
  dispatch(payload: unknown): Promise<ApplicationFrame<View, Output>>;
  dispose(reason?: unknown): Promise<void>;
}

export interface WasmApplicationBootstrap<View = unknown, Output = unknown> {
  createClient(options: ApplicationClientOptions<View, Output>): ApplicationClient<View, Output>;
  close(): void | Promise<void>;
}

interface DialogDescription {
  readonly key: string;
  readonly selector: string;
  readonly initialFocus: string;
  readonly fallbackFocus: string;
}

interface ApplicationView {
  readonly html: unknown;
  readonly host: string;
  readonly title: string;
  readonly dialogs: readonly DialogDescription[];
  readonly routeFocus: string;
  readonly keyboardRules: readonly KeyboardRule[];
  readonly preferenceKeys: readonly string[];
  readonly modalBackground: string;
  readonly modalBodyClass: string;
}

interface KeyboardRule {
  readonly keys: readonly string[];
  readonly control: boolean | null;
  readonly metaKey: boolean | null;
  readonly alt: boolean | null;
  readonly shift: boolean | null;
  readonly editing: boolean | null;
  readonly composing: boolean | null;
  readonly repeated: boolean | null;
  readonly preventDefault: boolean;
  readonly stopPropagation: boolean;
}

interface ClientCommand {
  readonly kind: string;
  readonly first: string;
  readonly second: string;
}

interface DialogState extends DialogDescription {
  readonly node: HTMLElement;
  readonly returnFocus: HTMLElement | null;
}

export interface WasmBrowserApplicationOptions {
  readonly host?: string;
  readonly window?: Window & Pick<typeof globalThis, "Date" | "URL">;
  readonly maxQueuedCommands?: number;
  readonly onError?: (error: unknown) => void;
}

function applicationView(input: unknown): ApplicationView {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new TypeError("The Wasm application view must be an object");
  const value = input as { [name: string]: unknown };
  const text = (name: string) => {
    const field = value[name];
    if (typeof field !== "string") throw new TypeError(`The Wasm application view field ${name} must be text`);
    return field;
  };
  if (!Array.isArray(value.dialogs) || !Array.isArray(value.keyboardRules) || !Array.isArray(value.preferenceKeys)) {
    throw new TypeError("The Wasm application view arrays are invalid");
  }
  const dialogs = value.dialogs.map((input, index) => {
    if (input === null || typeof input !== "object" || Array.isArray(input)) throw new TypeError(`Dialog ${index} must be an object`);
    const dialog = input as { [name: string]: unknown };
    for (const name of ["key", "selector", "initialFocus", "fallbackFocus"]) {
      if (typeof dialog[name] !== "string") throw new TypeError(`Dialog ${index} field ${name} must be text`);
    }
    return dialog as unknown as DialogDescription;
  });
  const keyboardRules = value.keyboardRules.map((input, index) => {
    if (input === null || typeof input !== "object" || Array.isArray(input)) throw new TypeError(`Keyboard rule ${index} must be an object`);
    const rule = input as { [name: string]: unknown };
    if (!Array.isArray(rule.keys) || rule.keys.length === 0 || !rule.keys.every(key => typeof key === "string")) {
      throw new TypeError(`Keyboard rule ${index} keys must be a nonempty text array`);
    }
    for (const name of ["control", "metaKey", "alt", "shift", "editing", "composing", "repeated"]) {
      if (rule[name] !== null && typeof rule[name] !== "boolean") throw new TypeError(`Keyboard rule ${index} field ${name} must be boolean or null`);
    }
    for (const name of ["preventDefault", "stopPropagation"]) {
      if (typeof rule[name] !== "boolean") throw new TypeError(`Keyboard rule ${index} field ${name} must be boolean`);
    }
    return rule as unknown as KeyboardRule;
  });
  if (!value.preferenceKeys.every(item => typeof item === "string")) throw new TypeError("Preference keys must be text");
  return Object.freeze({
    html: value.html,
    host: text("host"),
    title: text("title"),
    dialogs: Object.freeze(dialogs),
    routeFocus: text("routeFocus"),
    keyboardRules: Object.freeze(keyboardRules),
    preferenceKeys: Object.freeze([...value.preferenceKeys] as string[]),
    modalBackground: text("modalBackground"),
    modalBodyClass: text("modalBodyClass"),
  });
}

function clientCommand(input: unknown): ClientCommand {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw new TypeError("A Wasm client command must be an object");
  const value = input as { [name: string]: unknown };
  if (typeof value.kind !== "string" || typeof value.first !== "string" || typeof value.second !== "string") {
    throw new TypeError("A Wasm client command contains an invalid field");
  }
  return value as unknown as ClientCommand;
}

const focusable = (node: Element): HTMLElement[] => [...node.querySelectorAll<HTMLElement>(
  'button:not(:disabled),a[href],input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[tabindex="0"]',
)].filter(item => !item.closest("[inert]") && item.getClientRects().length > 0);

export async function startWasmBrowserApplication(
  bootstrap: WasmApplicationBootstrap<ApplicationView, ClientCommand>,
  options: WasmBrowserApplicationOptions = {},
) {
  const window = options.window ?? globalThis.window;
  const document = window.document;
  const hostSelector = options.host ?? "#app";
  const host = document.querySelector(hostSelector);
  if (host === null) throw new Error(`The Wasm application host ${hostSelector} is missing`);
  const report = (error: unknown) => {
    try {
      if (options.onError) options.onError(error);
      else console.error(error);
    } catch {}
  };
  const renderer = createRenderer(host, { onError: report });
  const inert = new Map<HTMLElement, boolean>();
  let dialogs: DialogState[] = [];
  let currentView: ApplicationView | undefined;
  let bodyClass = "";
  let originalBodyClass = false;
  let version = 0;
  let disposed = false;
  let router: ReturnType<typeof createRouter<string>> | undefined;
  let stopRouter: (() => void) | undefined;
  let pendingRoute: bigint | undefined;
  const waitingOutputs: ClientCommand[] = [];
  const query = (selector: string) => selector ? document.querySelector<HTMLElement>(selector) : null;
  const afterCommit = (callback: () => void) => {
    const expected = version;
    window.queueMicrotask(() => { if (!disposed && expected === version) callback(); });
  };
  const setInert = (node: HTMLElement, value: boolean) => {
    if (!inert.has(node)) inert.set(node, node.inert);
    node.inert = value;
  };
  const clearInert = () => {
    for (const [node, value] of inert) node.inert = value;
    inert.clear();
  };
  const environment = (path = window.location.pathname + window.location.search) => {
    const now = new window.Date();
    return { path, year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
  };
  let client: ApplicationClient<ApplicationView, ClientCommand>;
  const send = (payload: string) => client.dispatch(JSON.parse(payload));
  const present = (value: ApplicationView) => {
    if (value.host !== hostSelector) throw new Error(`Lean selected host ${value.host}, but the browser entry uses ${hostSelector}`);
    renderer.commit(renderer.prepare(decodeWasmView(value.html, send, { onError: report })));
    version++;
    document.title = value.title;
    if (currentView === undefined) {
      bodyClass = value.modalBodyClass;
      originalBodyClass = bodyClass !== "" && document.body.classList.contains(bodyClass);
    } else if (bodyClass !== value.modalBodyClass || currentView.modalBackground !== value.modalBackground) {
      throw new Error("Wasm application modal settings changed after initialization");
    }
    const keys = value.dialogs.map(dialog => dialog.key);
    if (new Set(keys).size !== keys.length) throw new Error("Dialog keys must be unique");
    let common = 0;
    while (common < dialogs.length && common < keys.length && dialogs[common].key === keys[common]) common++;
    const removed = dialogs.slice(common);
    const active = document.activeElement as HTMLElement | null;
    const next = value.dialogs.map((dialog, index) => {
      const node = query(dialog.selector);
      if (node === null || !host.contains(node)) throw new Error("A declared dialog is missing from its application host");
      return { ...dialog, node, returnFocus: index < common ? dialogs[index].returnFocus : active };
    });
    const added = next.length > common;
    dialogs = next;
    clearInert();
    const top = dialogs.at(-1);
    if (bodyClass) document.body.classList.toggle(bodyClass, top !== undefined);
    if (value.modalBackground && top) {
      for (const node of document.querySelectorAll<HTMLElement>(value.modalBackground)) setInert(node, true);
    }
    for (const dialog of dialogs) setInert(dialog.node, dialog !== top);
    if (added) afterCommit(() => {
      (top!.initialFocus ? top!.node.querySelector<HTMLElement>(top!.initialFocus) : focusable(top!.node)[0])?.focus();
    });
    else if (removed.length > 0) afterCommit(() => {
      const saved = removed[0].returnFocus;
      if (saved?.isConnected && (!top || top.node.contains(saved))) saved.focus();
      else (top ? focusable(top.node)[0] : query(removed[0].fallbackFocus))?.focus();
    });
    currentView = value;
    if (pendingRoute !== undefined) {
      router?.commit(pendingRoute);
      pendingRoute = undefined;
    }
  };
  const execute = (input: ClientCommand) => {
    const command = clientCommand(input);
    switch (command.kind) {
      case "focus": afterCommit(() => query(command.first)?.focus()); break;
      case "navigate": {
        if (router === undefined) waitingOutputs.push(command);
        else {
          const result = router.navigate(command.first);
          if (!result.ok) report(result.error);
        }
        break;
      }
      case "store":
        try { window.localStorage.setItem(command.first, command.second); } catch {}
        break;
      default: throw new Error(`Unknown Wasm client command ${command.kind}`);
    }
  };
  client = bootstrap.createClient({
    root: host,
    maxQueuedCommands: options.maxQueuedCommands,
    onFrame: frame => present(applicationView(frame.view)),
    onOutput: output => execute(output),
    onError: report,
  });
  const keydown = (event: KeyboardEvent) => {
    if (disposed) return;
    const top = dialogs.at(-1);
    if (top && event.key === "Tab" && !event.isComposing) {
      const targets = focusable(top.node);
      const first = targets[0], last = targets.at(-1);
      if (targets.length === 0) event.preventDefault();
      else if (event.shiftKey && (document.activeElement === first || !top.node.contains(document.activeElement))) {
        event.preventDefault(); last!.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !top.node.contains(document.activeElement))) {
        event.preventDefault(); first.focus();
      }
    }
    const keyboard = {
      key: event.key, control: event.ctrlKey, metaKey: event.metaKey, alt: event.altKey,
      shift: event.shiftKey, editing: Boolean((event.target as Element | null)?.closest?.("input,textarea,select,[contenteditable=true]")),
      composing: event.isComposing, repeated: event.repeat,
    };
    const rule = currentView?.keyboardRules.find(candidate => candidate.keys.includes(keyboard.key) &&
      (candidate.control === null || candidate.control === keyboard.control) &&
      (candidate.metaKey === null || candidate.metaKey === keyboard.metaKey) &&
      (candidate.alt === null || candidate.alt === keyboard.alt) &&
      (candidate.shift === null || candidate.shift === keyboard.shift) &&
      (candidate.editing === null || candidate.editing === keyboard.editing) &&
      (candidate.composing === null || candidate.composing === keyboard.composing) &&
      (candidate.repeated === null || candidate.repeated === keyboard.repeated));
    if (rule?.preventDefault) event.preventDefault();
    if (rule?.stopPropagation) event.stopPropagation();
    void client.dispatch({
      kind: "keyboard",
      value: keyboard,
    }).catch(report);
  };
  const releaseBrowser = () => {
    document.removeEventListener("keydown", keydown, true);
    window.removeEventListener("pagehide", pagehide);
    stopRouter?.();
    router?.dispose();
    clearInert();
    if (bodyClass) document.body.classList.toggle(bodyClass, originalBodyClass);
    renderer.dispose();
  };
  const dispose = async (reason?: unknown) => {
    if (disposed) return;
    disposed = true;
    releaseBrowser();
    try { await client.dispose(reason); }
    finally { await bootstrap.close(); }
  };
  const pagehide = (event: PageTransitionEvent) => { if (!event.persisted) void dispose(); };
  try {
    await client.initialize(environment());
    router = createRouter(window, {
      host,
      parse: path => ({ ok: true, value: path }),
      focus: () => query(currentView?.routeFocus ?? ""),
      onError: report,
    });
    let initialRoute = true;
    stopRouter = router.subscribe(location => {
      if (initialRoute) { initialRoute = false; return; }
      pendingRoute = location.sequence;
      void client.dispatch({ kind: "receive", value: environment(location.target) }).catch(report);
    });
    for (const command of waitingOutputs.splice(0)) execute(command);
    for (const key of currentView?.preferenceKeys ?? []) {
      let value: string | null = null;
      try { value = window.localStorage.getItem(key); } catch {}
      await client.dispatch({ kind: "restore", key, value });
    }
    document.addEventListener("keydown", keydown, true);
    window.addEventListener("pagehide", pagehide);
    return Object.freeze({ client, dispose, get view() { return currentView; } });
  } catch (error) {
    await dispose(error);
    throw error;
  }
}
