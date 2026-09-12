import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { request } from "node:http";
import { chmod, cp, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const binary = fileURLToPath(new URL("site_server", import.meta.url));
const outputs = {
  spa: new URL("client", import.meta.url),
  static: new URL("../RenderFixture/static", import.meta.url),
  interactive: new URL("../RenderFixture/interactive", import.meta.url),
};

async function writable(directory) {
  await chmod(directory, (await stat(directory)).mode | 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await writable(path);
    else await chmod(path, (await stat(path)).mode | 0o600);
  }
}

async function copy(kind) {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-native-site-"));
  const artifact = join(directory, "site");
  await cp(outputs[kind], artifact, { recursive: true, dereference: true });
  await writable(artifact);
  return { directory, artifact, close: () => rm(directory, { recursive: true, force: true }) };
}

async function start(artifact, limits = []) {
  const child = spawn(binary, [artifact, ...limits.map(String)], { stdio: ["pipe", "pipe", "pipe"] });
  let errors = "";
  child.stderr.on("data", chunk => errors += chunk);
  const reader = createInterface({ input: child.stdout });
  let resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  reader.once("line", line => /^\d+$/.test(line) ? resolveReady(Number(line)) : rejectReady(new Error(line)));
  child.once("error", rejectReady);
  const exit = new Promise(resolve => child.once("exit", (code, signal) => {
    rejectReady(new Error(errors || `Native site exited ${code ?? signal}`));
    resolve({ code, signal });
  }));
  let closing;
  const close = () => closing ??= (async () => {
    if (child.exitCode === null && child.signalCode === null) child.stdin.end("\n");
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    try { return await exit; } finally { clearTimeout(timer); reader.close(); }
  })();
  const timer = setTimeout(() => rejectReady(new Error("Native site startup timeout")), 5000);
  try { return { port: await ready, close }; }
  catch (error) { await close(); throw error; }
  finally { clearTimeout(timer); }
}

function wire(server, path, { method = "GET", accept = "text/html" } = {}) {
  return new Promise((resolve, reject) => {
    const message = request({ host: "127.0.0.1", port: server.port, path, method, headers: { Accept: accept } }, response => {
      const bytes = [];
      response.on("data", chunk => bytes.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(bytes) }));
      response.on("error", reject);
    });
    message.setTimeout(5000, () => message.destroy(new Error("Native site request timeout")));
    message.on("error", reject);
    message.end();
  });
}

test("native static-site manifests: declared assets, SPA negotiation, HEAD and private paths", { timeout: 30000 }, async () => {
  const fixture = await copy("spa");
  let server;
  try {
    await writeFile(join(fixture.artifact, "public/unlisted.txt"), "must stay private");
    const assets = JSON.parse(await readFile(join(fixture.artifact, "manifests/assets.json"), "utf8"));
    assets.workers = { compute: "/" + assets.entry };
    await writeFile(join(fixture.artifact, "manifests/assets.json"), JSON.stringify(assets));
    server = await start(fixture.artifact);
    const entry = await wire(server, "/" + assets.entry);
    assert.equal(entry.status, 200);
    assert.equal(entry.headers["content-type"], "text/javascript; charset=utf-8");
    assert.equal(entry.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.equal(entry.headers["x-content-type-options"], "nosniff");
    assert.equal(entry.body.length, assets.assets.find(asset => asset.path === assets.entry).bytes);
    const html = await readFile(join(fixture.artifact, "public/index.html"));
    for (const path of ["/", "/index.html", "/deep/route?x=1"]) {
      const response = await wire(server, path);
      assert.equal(response.status, 200);
      assert.equal(response.headers["cache-control"], "no-cache");
      assert.deepEqual(response.body, html);
    }
    const head = await wire(server, "/deep/route", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.equal(Number(head.headers["content-length"]), html.length);
    assert.equal((await wire(server, "/", { accept: "application/json" })).status, 200);
    for (const accept of ["application/json", "*/*", "text/html;q=0", "text/html;q=0.000", "text/html;q=no"]) {
      assert.equal((await wire(server, "/deep/route", { accept })).status, 404, accept);
    }
    assert.equal((await wire(server, "/deep/route", { accept: "application/json, TEXT/HTML; q=0.5" })).status, 200);
    for (const path of ["/api", "/api/missing", "/assets/missing.mjs", "/manifests/assets.json", "/maps/private.mjs.map", "/server/main.mjs"]) {
      assert.equal((await wire(server, path)).status, 404, path);
    }
    assert.equal((await wire(server, "/unlisted.txt", { accept: "text/plain" })).status, 404);
    for (const path of ["/x%2Fy", "/x%5Cy", "/bad%00", "/bad%FF", "/bad%zz"]) {
      assert.equal((await wire(server, path)).status, 400, path);
    }
    const method = await wire(server, "/", { method: "POST" });
    assert.equal(method.status, 405);
    assert.equal(method.headers.allow, "GET, HEAD");
  } finally { if (server) assert.equal((await server.close()).code, 0); await fixture.close(); }
});

for (const kind of ["static", "interactive"]) {
  test(`native ${kind} page manifests: canonical redirects, Unicode and cache metadata`, { timeout: 30000 }, async () => {
    const fixture = await copy(kind);
    let server;
    try {
      const assetPath = join(fixture.artifact, "manifests/assets.json");
      const assets = JSON.parse(await readFile(assetPath, "utf8"));
      await mkdir(join(fixture.artifact, "public/assets"), { recursive: true });
      const stable = await readFile(join(fixture.artifact, "public/favicon.svg"));
      await writeFile(join(fixture.artifact, "public/assets/stable.svg"), stable);
      assets.assets.push({ ...assets.assets.find(asset => asset.path === "favicon.svg"), path: "assets/stable.svg" });
      await writeFile(assetPath, JSON.stringify(assets));
      server = await start(fixture.artifact);
      assert.equal((await wire(server, "/guide/")).status, 200);
      for (const path of ["/guide", "/guide/index.html", "/%67uide/", "/else/../guide/"]) {
        const response = await wire(server, path + "?x=a%20b&x=c");
        assert.equal(response.status, 308, path);
        assert.equal(response.headers.location, "/guide/?x=a%20b&x=c");
        assert.equal(response.headers["cache-control"], "no-cache");
      }
      for (const path of ["/missing", "/api/nope", "/assets/missing.mjs", "/manifests/routes.json", "/maps/private.map"]) {
        assert.equal((await wire(server, path)).status, 404, path);
      }
      for (const path of ["/favicon.svg", "/assets/stable.svg"]) {
        const response = await wire(server, path);
        assert.equal(response.headers["cache-control"], "no-cache");
        assert.equal(response.headers["content-type"], "image/svg+xml");
        assert.deepEqual(response.body, stable);
      }
      if (kind === "interactive") {
        assert.equal((await wire(server, "/caf%C3%A9/")).status, 200);
        assert.equal((await wire(server, "/caf%c3%a9")).headers.location, "/caf%C3%A9/");
        const entry = await wire(server, "/" + assets.entry);
        assert.equal(entry.headers["cache-control"], "public, max-age=31536000, immutable");
      } else assert.equal(assets.entry, null);
    } finally { if (server) assert.equal((await server.close()).code, 0); await fixture.close(); }
  });
}

test("native manifest loader rejects invalid mappings, duplicate JSON, escapes and configured limits", { timeout: 30000 }, async () => {
  const cases = [
    ["unknown field", async ({ artifact }) => edit(artifact, "assets", value => { value.extra = true; })],
    ["duplicate field", async ({ artifact }) => {
      const path = join(artifact, "manifests/assets.json");
      await writeFile(path, (await readFile(path, "utf8")).replace('"assets":', '"css":[],"assets":'));
    }],
    ["invalid UTF8", async ({ artifact }) => writeFile(join(artifact, "manifests/assets.json"), Buffer.from([0xff]))],
    ["duplicate asset", async ({ artifact }) => edit(artifact, "assets", value => value.assets.push(value.assets[0]))],
    ["asset path", async ({ artifact }) => edit(artifact, "assets", value => { value.assets[0].path = "../secret"; })],
    ["private asset", async ({ artifact }) => edit(artifact, "assets", value => { value.assets[0].path = "manifests/build.json"; })],
    ["file byte count", async ({ artifact }) => edit(artifact, "assets", value => { value.assets[0].bytes++; })],
    ["asset reference", async ({ artifact }) => edit(artifact, "assets", value => { value.entry = "assets/missing.mjs"; })],
    ["worker reference", async ({ artifact }) => edit(artifact, "assets", value => { value.workers = { compute: "/assets/missing.mjs" }; })],
    ["worker name", async ({ artifact }) => edit(artifact, "assets", value => { value.workers = { "../compute": "/assets/app.mjs" }; })],
    ["worker object", async ({ artifact }) => edit(artifact, "assets", value => { value.workers = null; })],
    ["noncanonical page", async ({ artifact }) => edit(artifact, "routes", value => { value.pages[1].path = "/%67uide/"; })],
    ["page mapping", async ({ artifact }) => edit(artifact, "routes", value => { value.pages[1].file = "index.html"; })],
    ["fallback", async ({ artifact }) => edit(artifact, "routes", value => { value.fallback = "index.html"; })],
    ["asset directory", async ({ artifact }) => { await rm(join(artifact, "public/favicon.svg")); await mkdir(join(artifact, "public/favicon.svg")); }],
    ["asset symlink", async ({ artifact, directory }) => {
      await writeFile(join(directory, "secret"), "secret");
      await rm(join(artifact, "public/favicon.svg"));
      await symlink(join(directory, "secret"), join(artifact, "public/favicon.svg"));
    }],
    ["public directory symlink", async ({ artifact }) => {
      await rm(join(artifact, "public"), { recursive: true });
      await symlink(join(artifact, "manifests"), join(artifact, "public"));
    }],
    ["manifest symlink", async ({ artifact, directory }) => {
      const path = join(artifact, "manifests/assets.json");
      await writeFile(join(directory, "assets.json"), await readFile(path));
      await rm(path); await symlink(join(directory, "assets.json"), path);
    }],
    ["asset limit", async () => {}, [1, 67108864, 1048576, 8388608]],
    ["total limit", async () => {}, [4096, 1, 1048576, 8388608]],
    ["manifest limit", async () => {}, [4096, 67108864, 1, 8388608]],
    ["response limit", async () => {}, [4096, 67108864, 1048576, 1]],
  ];
  for (const [label, mutate, limits] of cases) {
    const fixture = await copy("static");
    try {
      await mutate(fixture);
      await assert.rejects(start(fixture.artifact, limits), /WEB_SITE_|WEB_PUBLIC_/, label);
    } finally { await fixture.close(); }
  }
});

async function edit(artifact, manifest, mutate) {
  const path = join(artifact, `manifests/${manifest}.json`);
  const value = JSON.parse(await readFile(path, "utf8"));
  mutate(value);
  await writeFile(path, JSON.stringify(value));
}
