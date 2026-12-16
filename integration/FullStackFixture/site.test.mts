import assert from "node:assert/strict";
import test from "node:test";
import { request, type IncomingHttpHeaders, type OutgoingHttpHeaders } from "node:http";
import { chmod, cp, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serveStatic } from "../../runtime/Test/preview.mjs";

interface Artifact {
  directory: string;
  artifact: string;
  close: () => Promise<void>;
}
interface SiteManifest {
  entry: string | null;
  workers: unknown;
  css: string[];
  extra?: boolean;
  assets: { path: string; bytes: number; [name: string]: unknown }[];
  pages: { path: string; file: string }[];
  fallback: string | null;
}
type Server = Awaited<ReturnType<typeof serveStatic>>;

const outputs = {
  spa: new URL("client", import.meta.url),
  static: new URL("../RenderFixture/static", import.meta.url),
  interactive: new URL("../RenderFixture/interactive", import.meta.url),
};

async function writable(directory: string): Promise<void> {
  await chmod(directory, (await stat(directory)).mode | 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await writable(path);
    else await chmod(path, (await stat(path)).mode | 0o600);
  }
}

async function copy(kind: keyof typeof outputs): Promise<Artifact> {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-native-site-"));
  const artifact = join(directory, "site");
  await cp(outputs[kind], artifact, { recursive: true, dereference: true });
  await writable(artifact);
  return { directory, artifact, close: () => rm(directory, { recursive: true, force: true }) };
}

function wire(server: Server, path: string, {
  method = "GET", accept = "text/html", headers,
}: { method?: string; accept?: string; headers?: OutgoingHttpHeaders } = {}): Promise<{
  status: number | undefined; headers: IncomingHttpHeaders; body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const message = request({ host: "127.0.0.1", port: server.port, path, method, headers: { Accept: accept, ...headers } }, response => {
      const bytes: Buffer[] = [];
      response.on("data", chunk => bytes.push(chunk));
      response.on("end", () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(bytes) }));
      response.on("error", reject);
    });
    message.setTimeout(5000, () => message.destroy(new Error("Native site request timeout")));
    message.on("error", reject);
    message.end();
  });
}

test("native preview exits cleanly on SIGTERM and releases its listener", { timeout: 10000 }, async () => {
  const server = await serveStatic(outputs.static);
  try {
    assert.equal((await wire(server, "/")).status, 200);
    assert.deepEqual(await server.close(), { code: 0, signal: null, stderr: "" });
    assert.deepEqual(await server.close(), { code: 0, signal: null, stderr: "" });
    await assert.rejects(wire(server, "/"));
  } finally { await server.close(); }
});

test("native preview rejects invalid command-line options", { timeout: 10000 }, async () => {
  for (const args of [
    ["--unknown"],
    ["--host"],
    ["--host", "not-an-ip"],
    ["--max-assets", "-1"],
    ["--max-assets", "not-a-number"],
    ["--max-total-bytes"],
  ]) {
    await assert.rejects(serveStatic(outputs.static, { args }),
      /WEB_PREVIEW_|[Uu]sage|[Ii]nvalid|[Ee]xpected|[Uu]nknown/, args.join(" "));
  }
});

test("native static-site manifests: declared assets, SPA negotiation, HEAD and private paths", { timeout: 30000 }, async () => {
  const fixture = await copy("spa");
  let server: Server | undefined;
  try {
    await writeFile(join(fixture.artifact, "public/unlisted.txt"), "must stay private");
    const assets = JSON.parse(await readFile(join(fixture.artifact, "manifests/assets.json"), "utf8")) as SiteManifest;
    assets.workers = { compute: "/" + assets.entry };
    await writeFile(join(fixture.artifact, "manifests/assets.json"), JSON.stringify(assets));
    server = await serveStatic(fixture.artifact);
    const entry = await wire(server, "/" + assets.entry);
    assert.equal(entry.status, 200);
    assert.equal(entry.headers["content-type"], "text/javascript; charset=utf-8");
    assert.equal(entry.headers["cache-control"], "public, max-age=31536000, immutable");
    assert.equal(entry.headers["x-content-type-options"], "nosniff");
    assert.equal(entry.body.length, assets.assets.find(asset => asset.path === assets.entry)!.bytes);
    const failed = await wire(server, "/" + assets.entry, { headers: { "if-match": '"stale"' } });
    assert.equal(failed.status, 412);
    assert.equal(failed.headers["cache-control"], "no-store");
    const stylesheet = await wire(server, "/" + assets.css[0]);
    assert.equal(stylesheet.status, 200);
    assert.equal(stylesheet.headers["content-type"], "text/css; charset=utf-8");
    assert.equal(stylesheet.headers["cache-control"], "public, max-age=31536000, immutable");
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

for (const kind of ["static", "interactive"] as const) {
  test(`native ${kind} page manifests: canonical redirects, Unicode and cache metadata`, { timeout: 30000 }, async () => {
    const fixture = await copy(kind);
    let server: Server | undefined;
    try {
      const assetPath = join(fixture.artifact, "manifests/assets.json");
      const assets = JSON.parse(await readFile(assetPath, "utf8")) as SiteManifest;
      await mkdir(join(fixture.artifact, "public/assets"), { recursive: true });
      const stable = await readFile(join(fixture.artifact, "public/favicon.svg"));
      await writeFile(join(fixture.artifact, "public/assets/stable.svg"), stable);
      assets.assets.push({ ...assets.assets.find(asset => asset.path === "favicon.svg")!, path: "assets/stable.svg" });
      await writeFile(assetPath, JSON.stringify(assets));
      server = await serveStatic(fixture.artifact);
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
  const cases: [string, (fixture: Artifact) => Promise<unknown>, string[]?][] = [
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
    ["asset limit", async () => {}, ["--max-assets", "1"]],
    ["total limit", async () => {}, ["--max-total-bytes", "1"]],
    ["manifest limit", async () => {}, ["--max-manifest-bytes", "1"]],
    ["response limit", async () => {}, ["--max-response-bytes", "1"]],
  ];
  for (const [label, mutate, args = []] of cases) {
    const fixture = await copy("static");
    try {
      await mutate(fixture);
      await assert.rejects(serveStatic(fixture.artifact, { args }), /WEB_SITE_|WEB_PUBLIC_/, label);
    } finally { await fixture.close(); }
  }
});

async function edit(artifact: string, manifest: string, mutate: (value: SiteManifest) => unknown): Promise<void> {
  const path = join(artifact, `manifests/${manifest}.json`);
  const value = JSON.parse(await readFile(path, "utf8")) as SiteManifest;
  mutate(value);
  await writeFile(path, JSON.stringify(value));
}
