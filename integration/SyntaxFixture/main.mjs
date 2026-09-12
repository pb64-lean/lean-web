import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";

const outputs = [];
const app = mountComponent(document.getElementById("app"), api, 3n, {
  decodeProps: value => typeof value === "bigint" && value >= 0n
    ? { ok: true, value } : { ok: false, error: "limit must be nonnegative" },
  onOutput: value => outputs.push(value),
});
globalThis.fixture = { app, outputs };
