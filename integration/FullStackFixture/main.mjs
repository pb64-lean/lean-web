import * as api from "./program.mjs";
import { createIslands } from "../../runtime/islands.mjs";
import { createHttpInterpreter } from "../../runtime/http.mjs";
import "./style.css";

const errors = [];
let token = null;
const interpreter = createHttpInterpreter(api, { baseURL: location.origin + "/", allowedOrigins: [location.origin], credentials: "omit",
  allowedHeaders: ["authorization"], authentication: () => token ? [["Authorization", "Bearer " + token]] : [] });
const islands = createIslands(document, { build: "full-stack-fixture", schema: 1, template: "counter-v1",
  registry: () => interpreter, onError: error => errors.push(error.code ?? error.message) });
const host = document.getElementById("counter");
const initialInput = host.querySelector("#draft");
const handle = islands.register(host, { strategy: "manual", load: () => Promise.resolve(api),
  envelope: () => document.querySelector('[data-web-envelope="counter"]').textContent });
globalThis.fullStack = { api, errors, handle, initialInput, setToken(value) { token = value; }, activate: () => handle.activate() };
document.body.dataset.ready = "true";
addEventListener("pagehide", () => islands.dispose(), { once: true });
