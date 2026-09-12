import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { chmod, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { buildPages, canonicalPageRoute } from "../../build/pages.mjs";
import { serveStatic } from "../../build/serve.mjs";
import * as api from "./program.mjs";
import { copyArtifact } from "./test-utils.mjs";
import { hydrationSchemas } from "../../build/formats.mjs";

const file = name => fileURLToPath(new URL(name, import.meta.url));
const native = file("native");
const base = {
  renderer: native,
  profile: file("../../lean/Web/Compiler/Tool/profile"),
  pages: [{ input: file("home.json"), route: "/" }, { input: file("guide.json"), route: "/guide/" }],
  publicAssets: [{ from: file("icon.svg"), to: "favicon.svg" }],
  assurance: [file("static/manifests/assurance.json")],
};

async function contents(directory, prefix = "") {
  const values = [];
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) values.push(...await contents(join(directory, entry.name), name + "/"));
    else values.push([name, (await readFile(join(directory, entry.name))).toString("base64")]);
  }
  return values;
}

test("static paths use strict percent/UTF-8 and deterministic local canonicalization", () => {
  for (const [input, expected] of [["/", "/"], ["/guide", "/guide/"], ["/%67uide/", "/guide/"],
    ["/old/../guide", "/guide/"], ["/old/%2E%2E/guide", "/guide/"], ["/old\\..\\guide", "/guide/"],
    ["/café", "/caf%C3%A9/"], ["/caf%c3%a9/", "/caf%C3%A9/"], ["/hello%20world/", "/hello%20world/"]]) {
    assert.equal(canonicalPageRoute(input).route, expected);
  }
  for (const input of ["https://other.test/", "//other.test/", "/\\other.test/", "/guide?x=1", "/guide#x", "/%", "/%C0%AF/",
    "/a%2Fb", "/a%5Cb", "/%00", "/api/x", "/%61ssets/x", "/manifests/", "/maps/x", "/server/x", "/a//b", "/a b"]) {
    assert.throws(() => canonicalPageRoute(input), Error, input);
  }
});

test("native and JavaScript rendering agree on validated declared inputs", async () => {
  for (const [input, route] of [["home.json", "/"], ["guide.json", "/guide/"], ["cafe.json", "/caf%C3%A9/"]]) {
    const text = await readFile(file(input), "utf8");
    const output = execFileSync(native, [file(input), route], { encoding: "utf8" });
    assert.deepEqual(api.renderResults(text, route), [output]);
    const value = JSON.parse(output);
    assert.equal(value.route, route);
    if (input === "home.json") assert.ok(value.body.includes("Public &lt;&amp;&gt; content 🦊"));
    if (input === "cafe.json") {
      assert.ok(value.body.includes('id="activations"><!--web:text-->0</output>'));
      assert.ok(value.body.includes('data-web-envelope="counter"'));
    } else assert.ok(!value.body.includes("<script"));
    assert.equal(api.renderResults(text.replace('"version":"1"', '"version":"2"'), route)[0], "error");
    assert.equal(api.renderResults(text.replace('"title":', '"unexpected":1,"title":'), route)[0], "error");
    assert.equal(api.renderResults(text.replace('"title":', '"title":"duplicate","title":'), route)[0], "error");
  }
});

test("declared pages and client assets produce identical bytes in repeated fresh outputs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-static-repeat-"));
  try {
    for (const interactive of [false, true]) {
      const specification = interactive ? { ...base, pages: [...base.pages, { input: file("cafe.json"), route: "/caf%C3%A9/" }],
        clientSite: file("client"), clientRoutes: ["/caf%C3%A9/"] } : base;
      const first = join(directory, interactive ? "first-client" : "first-static");
      const second = join(directory, interactive ? "second-client" : "second-static");
      await buildPages({ ...specification, output: first });
      await buildPages({ ...specification, pages: [...specification.pages].reverse(), output: second });
      assert.deepEqual(await contents(first), await contents(second));
      const paths = (await contents(join(first, "public"))).map(([name]) => name);
      assert.ok(paths.includes("index.html") && paths.includes("guide/index.html"));
      assert.ok(paths.every(path => !path.startsWith("manifests/") && !path.startsWith("maps/")));
      assert.equal(paths.some(path => path.endsWith(".mjs")), interactive);
      const manifest = JSON.parse(await readFile(join(first, "manifests/assets.json"), "utf8"));
      const build = JSON.parse(await readFile(join(first, "manifests/build.json"), "utf8"));
      assert.deepEqual(build.hydrationSchemas, interactive ? hydrationSchemas([
        { build: "static-fixture", template: "counter-v1", schema: 1 },
      ]) : []);
      assert.equal(manifest.assets.find(asset => asset.path === "favicon.svg").immutable, false);
      if (interactive) {
        assert.ok(manifest.lazyChunks.length > 0);
        assert.ok(manifest.assets.filter(asset => asset.path.endsWith(".mjs")).every(asset => asset.immutable));
        assert.ok((await contents(first)).some(([path]) => path.startsWith("maps/")));
      }
      await assert.rejects(buildPages({ ...specification, output: first }), /must be empty/);
    }
    let index = 0;
    const fail = (configuration, expected) => assert.rejects(buildPages({ ...base, ...configuration, output: join(directory, "error-" + index++) }), expected);
    await fail({ pages: [...base.pages, { input: file("cafe.json"), route: "/%67uide" }] }, /overlap/);
    await fail({ clientRoutes: ["/"] }, /client site/);
    await fail({ pages: [] }, /finite nonempty/);
    await fail({ publicAssets: [{ from: file("icon.svg"), to: "guide" }] }, /Conflicting/);
    await fail({ publicAssets: [{ from: file("icon.svg"), to: "../outside" }] }, /Invalid static output/);
    const input = join(directory, "invalid.json");
    await writeFile(input, '{"schema":"wrong"}');
    await fail({ pages: [{ input, route: "/" }] }, /Native page renderer failed for \/:.*render-input-schema/s);
    await writeFile(input, Buffer.from([0xc0, 0xaf]));
    await fail({ pages: [{ input, route: "/" }] }, /UTF-8 JSON/);
    const escaped = join(directory, "escaped-fragment");
    await buildPages({ ...base, pages: [{ input: file("home.json"), route: "/a%23b/" }], output: escaped });
    const preview = await serveStatic(escaped);
    try {
      const response = await fetch(preview.url + "/a%23b/");
      assert.equal(response.status, 200);
      assert.ok((await response.text()).includes("Static home"));
    } finally { await preview.close(); }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("page assembly rejects hydration formats absent from its selected client", async () => {
  const client = await copyArtifact(file("client"));
  const directory = await mkdtemp(join(tmpdir(), "lean-web-schema-check-"));
  try {
    const path = join(client.directory, "manifests/build.json");
    const build = JSON.parse(await readFile(path, "utf8"));
    await chmod(path, 0o600);
    for (const [index, schemas] of [[], [{ build: "static-fixture", template: "counter-v1", schema: 2 }]].entries()) {
      await writeFile(path, JSON.stringify({ ...build, hydrationSchemas: schemas }));
      await assert.rejects(buildPages({ ...base, output: join(directory, String(index)),
        pages: [{ input: file("cafe.json"), route: "/caf%C3%A9/" }],
        clientSite: client.directory, clientRoutes: ["/caf%C3%A9/"] }), /hydration schema is unavailable/);
    }
    for (const invalid of [null, {}, [{ build: "x", template: "v1", schema: 0 }],
      [{ build: "x", template: "v1", schema: 1, viewFormat: 0 }],
      [{ build: "x", template: "v1", schema: 1 }, { build: "x", template: "v1", schema: 1 }]]) {
      assert.throws(() => hydrationSchemas(invalid), /hydration schema/);
    }
  } finally {
    await client.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("static serving redirects canonical pages and never falls back for missing paths", async () => {
  const artifact = await copyArtifact(file("interactive"));
  const server = await serveStatic(artifact.directory);
  try {
    for (const [path, location] of [["/guide", "/guide/"], ["/%67uide?x=1", "/guide/?x=1"], ["/guide/index.html", "/guide/"], ["/caf%c3%a9", "/caf%C3%A9/"]]) {
      const response = await fetch(server.url + path, { redirect: "manual" });
      assert.equal(response.status, 308);
      assert.equal(response.headers.get("location"), location);
    }
    for (const path of ["/api/missing", "/assets/missing.mjs", "/missing", "/manifests/build.json", "/maps/missing.map"]) {
      assert.equal((await fetch(server.url + path, { headers: { accept: "text/html" } })).status, 404, path);
    }
    assert.equal((await fetch(server.url + "/guide%2F")).status, 400);
    const head = await fetch(server.url + "/guide/", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
    assert.equal((await fetch(server.url + "/guide/", { method: "POST" })).status, 405);
    assert.equal((await fetch(server.url + "/favicon.svg")).headers.get("cache-control"), "no-cache");
  } finally { await server.close(); await artifact.close(); }
});


test("static pages retain bounded worker names and reject undeclared or nonlocal chunks", async () => {
  const client = await copyArtifact(file("client"));
  const directory = await mkdtemp(join(tmpdir(), "lean-web-static-workers-"));
  const manifestPath = join(client.directory, "manifests/assets.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  await chmod(manifestPath, 0o600);
  const asset = manifest.assets.find(asset => asset.path.endsWith(".mjs") && asset.immutable);
  assert.ok(asset);
  const workers = Object.fromEntries(["compute", "__proto__", "constructor"].map(name => [name, "/" + asset.path]));
  try {
    await writeFile(manifestPath, JSON.stringify({ ...manifest, workers }));
    const output = join(directory, "valid");
    await buildPages({ ...base, clientSite: client.directory, output });
    for (const name of ["assets.json", "build.json"]) {
      const value = JSON.parse(await readFile(join(output, "manifests", name), "utf8"));
      assert.deepEqual(value.workers, workers);
      assert.ok(Object.hasOwn(value.workers, "__proto__"));
    }
    let index = 0;
    for (const [invalid, message] of [
      [[], /Invalid client worker manifest/],
      [null, /Invalid client worker manifest/],
      [{ "bad name": "/" + asset.path }, /Invalid client worker asset/],
      [{ compute: "https://other.test/worker.mjs" }, /Invalid client worker asset/],
      [{ compute: "/assets/missing.mjs" }, /undeclared asset/],
      [{ compute: "/assets/../private.mjs" }, /Invalid static output/],
      [{ compute: "/" + asset.path + "?query" }, /Invalid client worker asset/],
      [{ compute: 1 }, /Invalid client worker asset/],
    ]) {
      await writeFile(manifestPath, JSON.stringify({ ...manifest, workers: invalid }));
      await assert.rejects(buildPages({ ...base, clientSite: client.directory,
        output: join(directory, "invalid-" + index++) }), message);
    }
  } finally { await client.close(); await rm(directory, { recursive: true, force: true }); }
});
