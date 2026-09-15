import { createFocusTrap, type FocusTrap } from "focus-trap";

export interface DialogDescription {
  readonly key: string;
  readonly selector: string;
  readonly initialFocus: string;
  readonly fallbackFocus: string;
}

interface DialogState extends DialogDescription {
  readonly node: HTMLElement;
  readonly returnFocus: HTMLElement | null;
}

function focused(document: Document): HTMLElement | null {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element as HTMLElement | null;
}

function contains(container: Element, node: Node): boolean {
  for (let current: Node | null = node; current;) {
    if (container.contains(current)) return true;
    const root = current.getRootNode();
    current = "host" in root ? (root as ShadowRoot).host : null;
  }
  return false;
}

export function createDialogManager(host: Element) {
  const document = host.ownerDocument;
  const inert = new Map<HTMLElement, boolean>();
  let stack: DialogState[] = [];
  let trap: FocusTrap | undefined;
  let fallback: HTMLElement | undefined;
  let bodyClass: string | undefined;
  let background: string | undefined;
  let originalBodyClass = false;
  let disposed = false;

  const clearInert = () => {
    for (const [node, value] of inert) node.inert = value;
    inert.clear();
  };
  const makeInert = (element: Element) => {
    if (element.namespaceURI !== "http://www.w3.org/1999/xhtml") return;
    const node = element as HTMLElement;
    if (!inert.has(node)) inert.set(node, node.inert);
    node.inert = true;
  };
  const stop = () => {
    trap?.deactivate({ returnFocus: false });
    trap = undefined;
    if (fallback?.getAttribute("tabindex") === "-1") fallback.removeAttribute("tabindex");
    fallback = undefined;
  };
  return Object.freeze({
    update(descriptions: readonly DialogDescription[], modalBackground: string, modalBodyClass: string) {
      if (disposed) return;
      if (bodyClass !== undefined && (bodyClass !== modalBodyClass || background !== modalBackground)) {
        throw new Error("Application modal settings changed after initialization");
      }
      const keys = new Set<string>();
      const active = focused(document);
      let common = 0;
      const next = descriptions.map((description, index): DialogState => {
        if (keys.has(description.key)) throw new Error("Dialog keys must be unique");
        keys.add(description.key);
        const node = host.querySelector<HTMLElement>(description.selector);
        if (!node || !host.contains(node)) throw new Error("A declared dialog is missing from its application host");
        const previous = stack[index];
        const retained = common === index && previous?.key === description.key && previous.node === node;
        if (retained) common++;
        return { ...description, node, returnFocus: retained ? previous.returnFocus : active };
      });
      const removed = stack.slice(common);
      const top = next.at(-1);
      const changed = top?.key !== stack.at(-1)?.key || top?.node !== stack.at(-1)?.node;
      if (changed) stop();
      clearInert();
      if (bodyClass === undefined) {
        bodyClass = modalBodyClass;
        background = modalBackground;
        originalBodyClass = bodyClass !== "" && document.body.classList.contains(bodyClass);
      }
      stack = next;
      if (bodyClass) document.body.classList.toggle(bodyClass, top !== undefined);
      if (top) {
        for (let node: Element = top.node; node !== host && node.parentElement; node = node.parentElement) {
          for (const sibling of node.parentElement.children) if (sibling !== node) makeInert(sibling);
        }
        if (background) for (const node of document.querySelectorAll(background)) {
          if (!contains(node, top.node)) makeInert(node);
        }
        if (!changed) {
          trap?.updateContainerElements(top.node);
          return;
        }
        if (!top.node.hasAttribute("tabindex")) {
          top.node.setAttribute("tabindex", "-1");
          fallback = top.node;
        }
        const saved = removed[0]?.returnFocus;
        const initial = saved?.isConnected && contains(top.node, saved) ? saved
          : top.initialFocus ? top.node.querySelector<HTMLElement>(top.initialFocus) : null;
        trap = createFocusTrap(top.node, {
          document,
          ...(initial ? { initialFocus: initial } : {}),
          fallbackFocus: top.node,
          escapeDeactivates: false,
          clickOutsideDeactivates: false,
          returnFocusOnDeactivate: false,
          delayInitialFocus: false,
          preventScroll: true,
          tabbableOptions: { getShadowRoot: true },
        });
        trap.activate();
      } else if (removed.length > 0) {
        const saved = removed[0].returnFocus;
        if (saved?.isConnected) saved.focus({ preventScroll: true });
        else if (removed[0].fallbackFocus) {
          host.querySelector<HTMLElement>(removed[0].fallbackFocus)?.focus({ preventScroll: true });
        }
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stop();
      clearInert();
      if (bodyClass) document.body.classList.toggle(bodyClass, originalBodyClass);
      stack = [];
    },
  });
}
