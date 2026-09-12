import assert from "node:assert/strict";
import test from "node:test";
import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { request } from "node:http";
import { loadServerSite } from "../server-site.mjs";
import { createNodeServer } from "../server.mjs";

const sources = {
  spa: new URL("../../integration/FullStackFixture/client", import.meta.url),
  static: new URL("../../integration/RenderFixture/static", import.meta.url),
  interactive: new URL("../../integration/RenderFixture/interactive", import.meta.url),
};
async function writable(directory) {
  await chmod(directory, (await stat(directory)).mode | 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await writable(path); else await chmod(path, (await stat(path)).mode | 0o600);
  }
}
async function copy(kind) {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-node-site-"));
  const artifact = join(directory, "site");
  await cp(sources[kind], artifact, { recursive: true, dereference: true });
  await writable(artifact);
  return { directory, artifact, close: () => rm(directory, { recursive: true, force: true }) };
}
async function edit(artifact, manifest, mutate) {
  const path = join(artifact, "manifests", manifest + ".json");
  const value = JSON.parse(await readFile(path, "utf8"));
  mutate(value); await writeFile(path, JSON.stringify(value));
}
function wire(server, path, method = "GET", accept = "text/html") {
  return new Promise((resolve, reject) => {
    const message = request({ host: "127.0.0.1", port: server.address.port, path, method, headers: { Accept: accept }, agent: false }, response => {
      const chunks = [];
      response.on("data", chunk => chunks.push(chunk)); response.on("error", reject);
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    });
    message.setTimeout(5000, () => message.destroy(new Error("Site wire timeout")));
    message.on("error", reject); message.end();
  });
}

export function serverSiteCases(api) {
  for (const kind of ["spa", "static", "interactive"]) test(`Node loads real ${kind} manifests and serves declared public files`, { timeout: 15000 }, async () => {
    const fixture = await copy(kind);
    let server;
    try {
      await writeFile(join(fixture.artifact, "public/private-note.txt"), "must remain private");
      const manifest = JSON.parse(await readFile(join(fixture.artifact, "manifests/assets.json"), "utf8"));
      if (manifest.entry) await edit(fixture.artifact, "assets", value => { value.workers = { worker: "/" + value.entry }; });
      const site = await loadServerSite(api, fixture.artifact);
      assert.equal(site.entry, manifest.entry);
      assert.deepEqual(site.css, manifest.css);
      assert.equal(site.workers.worker, manifest.entry ? "/" + manifest.entry : undefined);
      server = await createNodeServer(api, (_scope, _authority, request) => site.respond(request) ?? api.serverResponseMake(404n, [], [], new Uint8Array()), {
        security: { origin: "http://127.0.0.1", requireCookieOrigin: true },
      });
      const root = await wire(server, "/", "GET", "application/json");
      assert.equal(root.status, 200);
      assert.deepEqual(root.body, await readFile(join(fixture.artifact, "public/index.html")));
      assert.equal(root.headers["cache-control"], "no-cache");
      const head = await wire(server, "/", "HEAD");
      assert.equal(head.status, 200); assert.equal(head.body.length, 0);
      assert.equal(Number(head.headers["content-length"]), root.body.length);
      for (const path of ["/api", "/api/nope", "/assets/missing.mjs", "/manifests/assets.json", "/maps/private.map", "/server/main.mjs"]) {
        assert.equal((await wire(server, path)).status, 404, path);
      }
      assert.equal((await wire(server, "/private-note.txt", "GET", "text/plain")).status, 404);
      assert.equal((await wire(server, "/", "POST")).status, 405);
      assert.equal((await wire(server, "/bad%5Cpath")).status, 400);
      if (manifest.entry) {
        const entry = await wire(server, "/" + manifest.entry);
        assert.equal(entry.headers["cache-control"], "public, max-age=31536000, immutable");
        assert.equal(entry.headers["content-type"], "text/javascript; charset=utf-8");
        assert.equal(entry.body.length, manifest.assets.find(asset => asset.path === manifest.entry).bytes);
      }
      if (kind === "spa") {
        assert.equal((await wire(server, "/deep/path")).status, 200);
        for (const accept of ["application/json", "*/*", "text/html;q=0", "text/html;q=0.000", "text/html;q=bad"]) {
          assert.equal((await wire(server, "/deep/path", "GET", accept)).status, 404, accept);
        }
        assert.equal((await wire(server, "/deep/path", "GET", "application/json, text/html;q=0.25")).status, 200);
      } else {
        assert.equal((await wire(server, "/guide/")).status, 200);
        for (const path of ["/guide", "/guide/index.html", "/%67uide/", "/old/../guide/"]) {
          const redirect = await wire(server, path + "?x=a%20b");
          assert.equal(redirect.status, 308, path);
          assert.equal(redirect.headers.location, "/guide/?x=a%20b");
        }
        assert.equal((await wire(server, "/deep/path")).status, 404);
        assert.equal((await wire(server, "/favicon.svg")).headers["cache-control"], "no-cache");
        if (kind === "interactive") assert.equal((await wire(server, "/caf%c3%a9")).headers.location, "/caf%C3%A9/");
      }
    } finally { await server?.close(); await fixture.close(); }
  });

  test("Node site loader rejects malformed manifests, private escapes, file types and resource limits", { timeout: 15000 }, async () => {
    const cases = [
      ["unknown", source => edit(source.artifact, "assets", value => { value.extra = true; })],
      ["duplicate JSON", async source => {
        const path = join(source.artifact, "manifests/assets.json");
        await writeFile(path, (await readFile(path, "utf8")).replace('"assets":', '"css":[],"assets":'));
      }],
      ["invalid UTF8", source => writeFile(join(source.artifact, "manifests/assets.json"), Buffer.from([0xff]))],
      ["duplicate asset", source => edit(source.artifact, "assets", value => { value.assets.push(value.assets[0]); })],
      ["asset escape", source => edit(source.artifact, "assets", value => { value.assets[0].path = "../private"; })],
      ["private path", source => edit(source.artifact, "assets", value => { value.assets[0].path = "server/main.mjs"; })],
      ["file size", source => edit(source.artifact, "assets", value => { value.assets[0].bytes++; })],
      ["worker reference", source => edit(source.artifact, "assets", value => { value.workers = { worker: "/assets/absent.mjs" }; })],
      ["noncanonical page", source => edit(source.artifact, "routes", value => { value.pages[1].path = "/%67uide/"; })],
      ["page file", source => edit(source.artifact, "routes", value => { value.pages[1].file = "index.html"; })],
      ["directory", async source => { await rm(join(source.artifact, "public/favicon.svg")); await mkdir(join(source.artifact, "public/favicon.svg")); }],
      ["symlink", async source => {
        await writeFile(join(source.directory, "secret"), "secret"); await rm(join(source.artifact, "public/favicon.svg"));
        await symlink(join(source.directory, "secret"), join(source.artifact, "public/favicon.svg"));
      }],
      ["manifest symlink", async source => {
        const path = join(source.artifact, "manifests/assets.json");
        await writeFile(join(source.directory, "manifest.json"), await readFile(path));
        await rm(path); await symlink(join(source.directory, "manifest.json"), path);
      }],
      ["asset limit", async () => {}, { maxAssets: 1 }],
      ["manifest limit", async () => {}, { manifestBytes: 1 }],
      ["total limit", async () => {}, { totalBytes: 1 }],
      ["response limit", async () => {}, { limits: { responseBytes: 1 } }],
    ];
    for (const [label, mutate, options] of cases) {
      const source = await copy("static");
      try { await mutate(source); await assert.rejects(loadServerSite(api, source.artifact, options), /WEB_SERVER_SITE_/, label); }
      finally { await source.close(); }
    }
  });
}
