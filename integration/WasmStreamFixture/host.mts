import { startDocumentStream } from "../../runtime/document-stream.mjs";
(window as unknown as {streamRestart: () => boolean}).streamRestart = () =>
  startDocumentStream(document) === startDocumentStream(document);
const disposed: string[] = (window as unknown as {streamDisposed: string[]}).streamDisposed = [];
const adopted = new WeakMap<Element, Node>();
const adopt = {
  mount(node: Element) {throw new Error(`Expected server content in ${node.className}`);},
  hydrate(node: Element, props: unknown) {
    if (node.textContent !== `server ${props}` || !node.firstChild) throw new Error("Missing server foreign content");
    adopted.set(node, node.firstChild);
    node.setAttribute("data-adopted", "true");
    return props;
  },
  update(_handle: unknown, _props: unknown, node: Element) {
    if (adopted.get(node) !== node.firstChild) throw new Error("Adopted child identity changed");
  },
  dispose(handle: unknown, node: Element) {adopted.delete(node); disposed.push(`adopt:${handle}`);},
};
const replace = {
  mount(node: Element, props: unknown) {
    if (node.childNodes.length) throw new Error("Explicit replacement did not clear server content");
    node.textContent = `client ${props}`;
    node.setAttribute("data-mounted", "true");
    return props;
  },
  update() {},
  dispose(handle: unknown) {disposed.push(`replace:${handle}`);},
};
export default function createHost() {
  return {renderer: {foreignAdapters: {"fixture.adopt": adopt, "fixture.replace": replace}}};
}
