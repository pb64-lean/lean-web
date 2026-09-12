import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";
const errors = [];
const app = mountComponent(document.getElementById("app"), api, null, {
  decodeProps: value => value === null ? { ok: true, value: 0 } : { ok: false },
  onError: error => errors.push(error.message),
});
globalThis.systemInputExample = { app, errors };
