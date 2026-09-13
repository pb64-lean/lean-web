import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";

const outputs: unknown[] = [];
const app = mountComponent(document.getElementById("app")!, api, 3n, {
  decodeProps: (value: unknown) => typeof value === "bigint" && value >= 0n
    ? { ok: true, value } : { ok: false, error: "limit must be nonnegative" },
  onOutput: (value: unknown) => outputs.push(value),
});
const fixtureState = { app, outputs };
declare global { var fixture: typeof fixtureState; }
globalThis.fixture = fixtureState;
