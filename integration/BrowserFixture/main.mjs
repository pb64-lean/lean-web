import * as api from "./program.mjs";
import { mountComponent } from "../../runtime/mount.mjs";

const searches = [];
const registry = operation => {
  if (api.operationName(operation) !== "search") throw new Error("unsupported example operation");
  return { run(operation) {
    const query = api.operationQuery(operation);
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    const search = { query, cancelled: false, finish: value => resolve({ ok: true, value }) };
    searches.push(search);
    const timer = setTimeout(() => search.finish(`Found ${query}`), 100);
    return { promise, cancel() { search.cancelled = true; clearTimeout(timer); } };
  } };
};

const app = mountComponent(document.getElementById("app"), api, 10n, {
  registry,
  decodeProps: value => typeof value === "bigint" && value >= 0n
    ? { ok: true, value } : { ok: false, error: "limit must be a nonnegative bigint" },
});
globalThis.example = { app, searches };
