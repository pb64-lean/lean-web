import * as api from "./program.mjs";
import { createIslands } from "../../runtime/islands.mjs";
import "./style.css";

const errors: string[] = [];
let token: string | null = null;
const effects = { "Web.Remote.provider": { baseURL: location.origin + "/", allowedOrigins: [location.origin], credentials: "omit",
  allowedHeaders: ["authorization"], authentication: () => token ? [["Authorization", "Bearer " + token]] : [] } };
const islands = createIslands(document, { build: "full-stack-fixture", schema: 1, template: "counter-v1",
  effects, onError: (error: { code?: string; message: string }) => errors.push(error.code ?? error.message) });
const host = document.getElementById("counter")!;
const initialInput = host.querySelector("#draft");
const handle = islands.register(host, { strategy: "manual", load: () => Promise.resolve(api),
  envelope: () => document.querySelector('[data-web-envelope="counter"]')!.textContent! });
const fixture = { api, errors, handle, initialInput, setToken(value: string) { token = value; }, activate: () => handle.activate() };
declare global {
  var fullStack: typeof fixture;
}
globalThis.fullStack = fixture;

document.body.dataset.ready = "true";
addEventListener("pagehide", () => islands.dispose(), { once: true });
