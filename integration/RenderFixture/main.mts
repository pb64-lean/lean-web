import { createIslands } from "../../runtime/islands.mjs";
import "./style.css";

const errors: string[] = [];
const islands = createIslands(document, { build: "static-fixture", schema: 1, template: "counter-v1",
  effects: { "Web.Integration.RenderFixture.provider": {} }, onError: (error: Error & { code?: string }) => errors.push(error.code ?? error.message) });
const root = document.getElementById("counter")!;
const before = root.querySelector("#increment");
const handle = islands.register(root, { load: () => import("./program.mjs"), strategy: "eager",
  envelope: () => document.querySelector('[data-web-envelope="counter"]')!.textContent });
const fixtureState = { islands, handle, before, errors };
declare global { var staticPage: typeof fixtureState; }
globalThis.staticPage = fixtureState;
addEventListener("pagehide", () => islands.dispose(), { once: true });
