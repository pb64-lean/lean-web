import * as api from "./program.mjs";
import type { Search } from "./provider.mjs";
import { mountComponent } from "../../runtime/mount.mjs";

const searches: Search[] = [];

const app = mountComponent(document.getElementById("app")!, api, 10n, {
  effects: { "Web.Integration.BrowserFixture.provider": { searches } },
  decodeProps: (value: unknown) => typeof value === "bigint" && value >= 0n
    ? { ok: true, value } : { ok: false, error: "limit must be a nonnegative bigint" },
});
declare global {
  var example: { app: typeof app; searches: Search[] };
}

globalThis.example = { app, searches };
