import { readFile } from "node:fs/promises";
import * as api from "./program.mjs";
import { createNodeServer, ServerFailure } from "../../runtime/server.mjs";
import { createServerEndpointHandler } from "../../runtime/server-task.mjs";
import { loadServerSite } from "../../runtime/server-site.mjs";

const [client, privateFile] = process.argv.slice(2);
if (!client || !privateFile) throw new Error("Expected client artifact and private token file");
const secret = (await readFile(privateFile, "utf8")).trim();
const limits = { requestBytes: 4096, responseBytes: 2097152, timeoutMs: 10000 };
const site = await loadServerSite(api, process.env.LEAN_WEB_SERVER_ARTIFACT ?? client, { limits });
if (!site.entry) throw new Error("The full-stack fixture requires a browser entry");
const counts = { opened: 0, closed: 0, writes: 0, waiting: 0 };
const saved = new Map();
const storage = {
  save(subject, idempotencyKey, value) {
    const key = subject + ":" + idempotencyKey;
    let finish;
    const promise = new Promise(resolve => { finish = resolve; });
    if (value === 777n) counts.waiting++;
    else if (saved.has(key)) {
      const before = saved.get(key);
      finish(before.input === value ? { ok: true, value: before.output } : { ok: false, error: "idempotency-conflict" });
    } else {
      const output = value + 1n;
      saved.set(key, { input: value, output });
      counts.writes++;
      finish({ ok: true, value: output });
    }
    return { promise, cancel: () => finish({ ok: false, error: "cancelled" }) };
  },
};
const endpoint = createServerEndpointHandler(api, api.saveEndpoint(), api.saveTask, {
  effects: { "Web.Integration.NodeFixture.provider": { storage } },
  effectEntries: ["saveTask"],
});
const header = (request, name) => {
  const names = api.serverRequestHeaderNames(request), values = api.serverRequestHeaderValues(request);
  return values[names.findIndex(value => value.toLowerCase() === name)];
};
const json = value => api.serverResponseMake(200n, ["content-type"], ["application/json"], new TextEncoder().encode(JSON.stringify(value)));
const server = await createNodeServer(api, async (scope, authority, request) => {
  const target = api.serverRequestTarget(request);
  if (target === api.serverEndpointPath(api.saveEndpoint())) return endpoint(scope, authority, request);
  if (target === "/__fixture/metrics") return json(counts);
  const asset = site.assetResponse(request);
  if (asset) return asset;
  const response = api.renderPage(request, site.entry, site.css);
  const errors = api.serverResponseErrors(response);
  if (errors.length) throw new ServerFailure(errors[0]);
  return api.serverResponseValue(response)[0];
}, {
  limits, security: { origin: "http://127.0.0.1", requireCookieOrigin: true },
  authenticate: (_scope, request) => header(request, "authorization") === "Bearer " + secret
    ? api.serverHeaderAuthority("fixture-user", ["increment"]) : api.serverAnonymous(),
  onScope(scope) { counts.opened++; scope.acquire(() => { counts.closed++; }); },
});
process.stdout.write(JSON.stringify({ port: server.address.port }) + "\n");
await new Promise(resolve => {
  process.stdin.once("data", resolve);
  process.stdin.once("end", resolve);
  process.once("SIGINT", resolve);
  process.once("SIGTERM", resolve);
});
await server.close();
process.stdout.write(JSON.stringify(counts) + "\n");
