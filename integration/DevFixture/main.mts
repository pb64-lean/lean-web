import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";
import { createInspector, mountInspector } from "../../runtime/inspector.mjs";
import "./style.css";

const inspector = createInspector({
  capacity: 20,
  projectInput: (message: unknown) => api.messageName(message),
  projectState: (state: unknown) => ({ count: api.appCount(state) }),
  projectView: (_view, event) => ({ counter: api.appCount(event.kind === "render" ? event.state : undefined), heading: api.label() }),
});
const app = mountComponent(document.getElementById("app")!, api, 0, {
  decodeProps: (value: unknown) => value === 0 ? { ok: true, value: 0 } : { ok: false, error: "Expected unit props" },
  trace: inspector.trace, onError: (error: unknown) => inspector.error(error),
  effects: { "Web.Integration.DevFixture.provider": { delayMs: 300 } },
});
inspector.connect(app);
const panel = mountInspector(document.getElementById("inspector")!, inspector);
declare global {
  var developmentFixture: { app: typeof app; inspector: typeof inspector; panel: typeof panel };
}

globalThis.developmentFixture = { app, inspector, panel };
