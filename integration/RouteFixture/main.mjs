import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";
import { createRouter, createNavigationInterpreter } from "../../runtime/router.mjs";
import "./style.css";

const failures = [];
const router = createRouter(window, {
  host: document.getElementById("app"),
  focus: () => document.getElementById("title"),
  parse(target) {
    const status = api.routeStatus(target);
    return status === "invalid" ? { ok: false, error: api.routeTitle(target) }
      : { ok: true, value: status === "missing" ? null : api.parseRoute(target) };
  },
  onError: error => failures.push(String(error)),
});
const interpreter = createNavigationInterpreter(api, router);
const current = router.current();
const initial = api.routeLocationMake(current.sequence, current.target, current.fragment ?? "", current.fragment === null ? 0 : 1);
const app = mountComponent(document.getElementById("app"), api, initial, {
  decodeProps: value => value === initial ? { ok: true, value } : { ok: false, error: "Use typed locations" },
  registry: () => interpreter,
  configurationEqual: (left, right) => api.routeNavigationKind(left) === "changes" && api.routeNavigationKind(right) === "changes",
  onError: error => failures.push(String(error)),
});
globalThis.routeExample = { router, app, failures };
