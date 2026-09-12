import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";

const searches = [];

const app = mountComponent(document.getElementById("app"), api, 10n, {
  effects: { "Web.Integration.BrowserFixture.provider": { searches } },
  decodeProps: value => typeof value === "bigint" && value >= 0n
    ? { ok: true, value } : { ok: false, error: "limit must be a nonnegative bigint" },
});
globalThis.example = { app, searches };
