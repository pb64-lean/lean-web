import { createIslands } from "../../runtime/islands.mjs";
import "./style.css";

const errors = [];
const islands = createIslands(document, { build: "static-fixture", schema: 1, template: "counter-v1",
  registry: () => ({ run: () => ({ promise: Promise.resolve({ ok: true, value: 0 }) }) }), onError: error => errors.push(error.code ?? error.message) });
const root = document.getElementById("counter");
const before = root.querySelector("#increment");
const handle = islands.register(root, { load: () => import("./program.mjs"), strategy: "eager",
  envelope: () => document.querySelector('[data-web-envelope="counter"]').textContent });
globalThis.staticPage = { islands, handle, before, errors };
addEventListener("pagehide", () => islands.dispose(), { once: true });
