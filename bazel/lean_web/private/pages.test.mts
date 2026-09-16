import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { chmod, cp, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { buildPages, canonicalPageRoute, renderPage } from "./pages.mjs";
import type { AssetManifest, BuildManifest, BuildPagesConfiguration, InputManifest, PageInput, RenderedPageOutput } from "./pages.mjs";
import { hydrationSchemas } from "./formats.mjs";

function environment(name: string): string {
  const value = process.env[name];
  assert.ok(value, `Missing test environment: ${name}`);
  return value;
}

const inputs = new Map(environment("INPUTS").split(" ").map(path => [basename(path), resolve(path)]));
const file = (name: string): string => {
  const path = inputs.get(name);
  assert.ok(path, `Missing test input: ${name}`);
  return path;
};
const clientSite = resolve(environment("CLIENT_SITE"));
const renderer = resolve(environment("RENDERER"));
const base = {
  profile: resolve(environment("PROFILE")),
  publicAssets: [{ from: file("icon.svg"), to: "favicon.svg" }],
};

async function renderFixture(directory: string, name: string, route: string): Promise<PageInput> {
  const output = join(directory, name + ".rendered.json");
  await renderPage({ input: file(name), route, renderer, output });
  return { result: output, route };
}

async function staticInputs(directory: string): Promise<PageInput[]> {
  return Promise.all([renderFixture(directory, "home.json", "/"), renderFixture(directory, "guide.json", "/guide/")]);
}

async function writable(directory: string): Promise<void> {
  await chmod(directory, (await stat(directory)).mode | 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) await writable(join(directory, entry.name));
  }
}

async function copyArtifact(source: string): Promise<{ directory: string; close: () => Promise<void> }> {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-pages-client-"));
  await cp(source, directory, { recursive: true, dereference: true });
  await writable(directory);
  return { directory, close: () => rm(directory, { recursive: true, force: true }) };
}

async function contents(directory: string, prefix = ""): Promise<[string, string][]> {
  const values: [string, string][] = [];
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

test("declared pages and client assets produce identical bytes in repeated fresh outputs", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-static-repeat-"));
  try {
    const pages = await staticInputs(directory);
    const cafe = await renderFixture(directory, "cafe.json", "/caf%C3%A9/");
    for (const interactive of [false, true]) {
      const specification = interactive ? { ...base, pages: [...pages, cafe],
        clientSite, clientRoutes: ["/caf%C3%A9/"] } : { ...base, pages };
      const first = join(directory, interactive ? "first-client" : "first-static");
      const second = join(directory, interactive ? "second-client" : "second-static");
      await buildPages({ ...specification, output: first });
      await buildPages({ ...specification, pages: [...specification.pages].reverse(), output: second });
      assert.deepEqual(await contents(first), await contents(second));
      const paths = (await contents(join(first, "public"))).map(([name]) => name);
      assert.ok(paths.includes("index.html") && paths.includes("guide/index.html"));
      assert.ok(paths.every(path => !path.startsWith("manifests/") && !path.startsWith("maps/")));
      assert.equal(paths.some(path => path.endsWith(".mjs")), interactive);
      const manifest = JSON.parse(await readFile(join(first, "manifests/assets.json"), "utf8")) as AssetManifest;
      const build = JSON.parse(await readFile(join(first, "manifests/build.json"), "utf8")) as BuildManifest;
      assert.deepEqual(build.hydrationSchemas, interactive ? hydrationSchemas([
        { build: "static-fixture", template: "counter-v1", schema: 1 },
      ]) : []);
      assert.equal(manifest.assets.find(asset => asset.path === "favicon.svg")?.immutable, false);
      if (interactive) {
        assert.ok(manifest.lazyChunks.length > 0);
        assert.equal(typeof manifest.bootstrap, "string");
        const bootstrap = await readFile(join(first, "public", manifest.bootstrap!), "utf8");
        assert.ok(bootstrap.includes("import(new URL(") && bootstrap.includes(manifest.entry!.slice("assets/".length)));
        assert.equal(manifest.assets.find(asset => asset.path === manifest.bootstrap)?.immutable, true);
        assert.ok(manifest.assets.filter(asset => asset.path.endsWith(".mjs")).every(asset => asset.immutable));
        assert.ok((await contents(first)).some(([path]) => path.startsWith("maps/")));
      }
      await assert.rejects(buildPages({ ...specification, output: first }), /must be empty/);
    }
    let index = 0;
    const fail = (configuration: Partial<BuildPagesConfiguration>, expected: RegExp): Promise<void> =>
      assert.rejects(buildPages({ ...base, pages, ...configuration, output: join(directory, "error-" + index++) }), expected);
    const duplicate = join(directory, "duplicate.rendered.json");
    await renderPage({ input: file("guide.json"), route: "/%67uide", renderer, output: duplicate });
    await fail({ pages: [...pages, { result: duplicate, route: "/%67uide" }] }, /overlap/);
    await fail({ pages: [{ ...pages[0], route: "/renamed/" }] }, /Invalid native page result/);
    await fail({ clientRoutes: ["/"] }, /client site/);
    await fail({ clientSite, clientRoutes: ["/missing/"] }, /declared pages/);
    await fail({ clientSite, clientRoutes: ["/"] }, /Invalid native page result/);
    await fail({ pages: [] }, /finite nonempty/);
    await fail({ publicAssets: [{ from: file("icon.svg"), to: "guide" }] }, /Conflicting/);
    await fail({ publicAssets: [{ from: file("icon.svg"), to: "../outside" }] }, /Invalid static output/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("individual renders have stable content and assemble without their source input", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-page-render-"));
  try {
    const input = join(directory, "input.json");
    const bytes = await readFile(file("guide.json"));
    await writeFile(input, bytes);
    const first = join(directory, "first.json");
    const second = join(directory, "second.json");
    await renderPage({ input, route: "/%67uide", renderer, output: first });
    await renderPage({ input, route: "/guide/", renderer, output: second });
    assert.equal(await readFile(first, "utf8"), await readFile(second, "utf8"));
    const value = JSON.parse(await readFile(first, "utf8")) as RenderedPageOutput;
    assert.deepEqual(Object.keys(value).sort(), ["inputBytes", "inputSha256", "rendered"]);
    assert.equal(value.inputBytes, bytes.length);
    assert.equal(value.inputSha256, createHash("sha256").update(bytes).digest("hex"));
    assert.equal(value.rendered.route, "/guide/");
    assert.equal(value.rendered.client, false);
    assert.deepEqual(value.rendered.hydrationSchemas, []);
    await rm(input);
    const output = join(directory, "site");
    await buildPages({ ...base, pages: [{ result: first, route: "/%67uide" }], output });
    const html = await readFile(join(output, "public/guide/index.html"), "utf8");
    assert.ok(html.includes(value.rendered.body));
    const inputs = JSON.parse(await readFile(join(output, "manifests/inputs.json"), "utf8")) as InputManifest;
    assert.equal(inputs.pages[0].inputSha256, value.inputSha256);
    assert.equal(inputs.pages[0].inputBytes, value.inputBytes);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("individual renders reject invalid input before producing an intermediate", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-page-input-"));
  try {
    const input = join(directory, "invalid.json");
    const output = join(directory, "page.json");
    for (const [bytes, expected] of [
      ['{"schema":"wrong"}', /Native page renderer failed for \/:.*render-input-schema/s],
      [Buffer.from([0xc0, 0xaf]), /UTF-8 JSON/],
      ["{", /UTF-8 JSON/],
      [Buffer.alloc(1048577, 0x20), /input exceeds byte limit/],
    ] as const) {
      await writeFile(input, bytes);
      await assert.rejects(renderPage({ input, route: "/", renderer, output }), expected);
      await assert.rejects(stat(output), { code: "ENOENT" });
    }
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("page assembly rejects hydration formats absent from its selected client", async () => {
  const client = await copyArtifact(clientSite);
  const directory = await mkdtemp(join(tmpdir(), "lean-web-schema-check-"));
  try {
    const page = await renderFixture(directory, "cafe.json", "/caf%C3%A9/");
    const path = join(client.directory, "manifests/build.json");
    const build = JSON.parse(await readFile(path, "utf8")) as BuildManifest;
    await chmod(path, 0o600);
    for (const [index, schemas] of [[], [{ build: "static-fixture", template: "counter-v1", schema: 2 }]].entries()) {
      await writeFile(path, JSON.stringify({ ...build, hydrationSchemas: schemas }));
      await assert.rejects(buildPages({ ...base, output: join(directory, String(index)),
        pages: [page],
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

test("static pages retain bounded worker names and reject undeclared or nonlocal chunks", async () => {
  const client = await copyArtifact(clientSite);
  const directory = await mkdtemp(join(tmpdir(), "lean-web-static-workers-"));
  const manifestPath = join(client.directory, "manifests/assets.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as AssetManifest;
  await chmod(manifestPath, 0o600);
  const asset = manifest.assets.find(asset => asset.path.endsWith(".mjs") && asset.immutable);
  assert.ok(asset);
  const workers = Object.fromEntries(["compute", "__proto__", "constructor"].map(name => [name, "/" + asset.path]));
  try {
    const pages = await staticInputs(directory);
    await writeFile(manifestPath, JSON.stringify({ ...manifest, workers }));
    const output = join(directory, "valid");
    await buildPages({ ...base, pages, clientSite: client.directory, output });
    for (const name of ["assets.json", "build.json"]) {
      const value = JSON.parse(await readFile(join(output, "manifests", name), "utf8")) as { workers: { [name: string]: string } };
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
    ] as const) {
      await writeFile(manifestPath, JSON.stringify({ ...manifest, workers: invalid }));
      await assert.rejects(buildPages({ ...base, pages, clientSite: client.directory,
        output: join(directory, "invalid-" + index++) }), message);
    }
  } finally { await client.close(); await rm(directory, { recursive: true, force: true }); }
});
