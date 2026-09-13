import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";
const errors: string[] = [];
const app = mountComponent(document.getElementById("app")!, api, null, {
  decodeProps: (value: unknown) => value === null ? { ok: true, value: 0 } : { ok: false },
  onError: (error: Error) => errors.push(error.message),
});
const fixtureState = { app, errors };
declare global { var systemInputExample: typeof fixtureState; }
globalThis.systemInputExample = fixtureState;
