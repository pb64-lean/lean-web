import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";
import { createInspector, mountInspector } from "../../runtime/inspector.mjs";
import "./style.css";

const inspector = createInspector({
  capacity: 20,
  projectInput: message => api.messageName(message),
  projectState: state => ({ count: api.appCount(state) }),
  projectView: (_view, event) => ({ counter: api.appCount(event.state), heading: api.label() }),
});
const app = mountComponent(document.getElementById("app"), api, 0, {
  decodeProps: value => value === 0 ? { ok: true, value: 0 } : { ok: false, error: "Expected unit props" },
  trace: inspector.trace, onError: error => inspector.error(error),
  registry: () => ({ run() {
    let finish;
    const promise = new Promise(resolve => { finish = resolve; });
    const timer = setTimeout(() => finish({ ok: true, value: 1n }), 300);
    return { promise, cancel() { clearTimeout(timer); } };
  } }),
});
inspector.connect(app);
const panel = mountInspector(document.getElementById("inspector"), inspector);
window.addEventListener("lean-web:reload", () => { app.dispose(); panel.dispose(); inspector.dispose(); });
globalThis.developmentFixture = { app, inspector, panel, session: crypto.randomUUID() };
