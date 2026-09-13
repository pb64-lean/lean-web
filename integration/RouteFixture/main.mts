import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";
import { createRouter } from "../../runtime/router.mjs";
import "./style.css";

const failures: string[] = [];
const router = createRouter(window, {
  host: document.getElementById("app")!,
  focus: () => document.getElementById("title")!,
  parse(target: string) {
    const status = api.routeStatus(target);
    return status === "invalid" ? { ok: false, error: api.routeTitle(target) }
      : { ok: true, value: status === "missing" ? null : api.parseRoute(target) };
  },
  onError: (error: unknown) => failures.push(String(error)),
});
const current = router.current();
const initial = api.routeLocationMake(current.sequence, current.target, current.fragment ?? "", current.fragment === null ? 0 : 1);
const app = mountComponent(document.getElementById("app")!, api, initial, {
  decodeProps: (value: unknown) => value === initial ? { ok: true, value } : { ok: false, error: "Use typed locations" },
  effects: { "Web.Route.navigationProvider": { router } },
  configurationEqual: (left: unknown, right: unknown) => api.routeNavigationKind(left) === "changes" && api.routeNavigationKind(right) === "changes",
  onError: (error: unknown) => failures.push(String(error)),
});
const fixtureState = { router, app, failures };
declare global { var routeExample: typeof fixtureState; }
globalThis.routeExample = fixtureState;
