import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { assembleNodeServer } from "./server.mjs";

const profileTool = fileURLToPath(new URL("../lean/Web/Compiler/Tool/profile", import.meta.url));
const profile = JSON.parse(execFileSync(profileTool, [], { encoding: "utf8" }));
let esbuild;
const runfiles = process.env.RUNFILES_DIR ?? process.env.TEST_SRCDIR;
for (const entry of await readdir(runfiles)) {
  const candidate = join(runfiles, entry, "bin/esbuild");
  try { await access(candidate); esbuild = candidate; break; } catch {}
}
assert.ok(esbuild, "the pinned esbuild runfile is present");
assert.equal(execFileSync(esbuild, ["--version"], { encoding: "utf8" }).trim(), "0.24.0");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

async function contents(directory, path = "") {
  const output = [];
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((left, right) => left.name < right.name ? -1 : 1)) {
    const name = path + entry.name;
    if (entry.isDirectory()) output.push(...await contents(join(directory, entry.name), name + "/"));
    else output.push([name, (await readFile(join(directory, entry.name))).toString("base64")]);
  }
  return output;
}

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-node-assembly-"));
  const entry = join(directory, "entry.mjs"), helper = join(directory, "helper.mjs"), privateFile = join(directory, "config.json");
  await writeFile(entry, `import { readFile } from "node:fs/promises";
import { join } from "node:path";
const helper = await import("./helper.mjs");
console.log(helper.message + ":" + await readFile(join(process.env.LEAN_WEB_SERVER_ARTIFACT, "server/data/config.json"), "utf8"));
`);
  await writeFile(helper, 'export const message = "private Node entry";\n');
  await writeFile(privateFile, '{"privateFixtureValue":17}');
  const assurance = join(directory, "assurance.json");
  await writeFile(assurance, '{"fixture":true}');
  const site = join(directory, "site");
  await mkdir(join(site, "manifests"), { recursive: true });
  await mkdir(join(site, "public/assets"), { recursive: true });
  await mkdir(join(site, "maps/assets"), { recursive: true });
  const html = Buffer.from("<!doctype html><title>Public only</title>");
  const client = Buffer.from('console.log("public client");\n');
  const files = [["index.html", html, false], ["assets/app.ABC.mjs", client, true]];
  for (const [path, body] of files) await writeFile(join(site, "public", path), body);
  await writeFile(join(site, "public/unlisted-private.txt"), "must not be copied");
  await writeFile(join(site, "maps/assets/app.ABC.mjs.map"), '{"version":3,"sources":["lean:///Fixture/Client.lean"],"mappings":""}');
  await writeFile(join(site, "manifests/assets.json"), JSON.stringify({ entry: "assets/app.ABC.mjs", css: [], lazyChunks: [], workers: {},
    assets: files.map(([path, body, immutable]) => ({ path, bytes: body.length, sha256: sha256(body), gzipBytes: 0, immutable })) }));
  await writeFile(join(site, "manifests/routes.json"), JSON.stringify({ mode: "spa", fallback: "index.html", exclude: ["/assets/", "/api/"], methods: ["GET", "HEAD"], accepts: "text/html" }));
  await writeFile(join(site, "manifests/build.json"), JSON.stringify({ ...profile, sourceMaps: [{ path: "maps/assets/app.ABC.mjs.map", published: false }] }));
  return { directory, entry, site, config: {
    entry: "fixture/entry.mjs", files: [{ from: entry, to: "fixture/entry.mjs" }, { from: helper, to: "fixture/helper.mjs" }],
    privateFiles: [{ from: privateFile, to: "config.json" }], site, sourceMaps: true,
    esbuild: resolve(esbuild), profile: profileTool, assurance: [assurance],
  }, close: () => rm(directory, { recursive: true, force: true }) };
}

test("private Node assembly is reproducible, runnable and keeps client assets separate", async () => {
  const source = await fixture();
  try {
    const first = join(source.directory, "first"), second = join(source.directory, "second");
    await assembleNodeServer({ ...source.config, output: first });
    await assembleNodeServer({ ...source.config, output: second, files: [...source.config.files].reverse() });
    assert.deepEqual(await contents(first), await contents(second));
    const staged = join(source.directory, "staged");
    for (const [path] of await contents(source.site)) {
      const directory = path.split("/").slice(0, -1).join("/");
      await mkdir(join(staged, directory), { recursive: true });
      await symlink(join(source.site, path), join(staged, path));
    }
    await assert.rejects(assembleNodeServer({ ...source.config, site: staged, output: join(source.directory, "untrusted") }), /Invalid public asset file/);
    const stagedOutput = join(source.directory, "staged-output");
    await assembleNodeServer({ ...source.config, site: staged, declaredSiteTree: true, output: stagedOutput });
    assert.deepEqual(await contents(first), await contents(stagedOutput));
    const printed = execFileSync(process.execPath, ["--enable-source-maps", join(first, "server/main.mjs")], {
      encoding: "utf8", env: { ...process.env, LEAN_WEB_SERVER_ARTIFACT: first },
    });
    assert.equal(printed.trim(), 'private Node entry:{"privateFixtureValue":17}');
    const manifest = JSON.parse(await readFile(join(first, "manifests/build.json"), "utf8"));
    assert.equal(manifest.target, "server");
    assert.equal(manifest.node, "22.16.0");
    assert.equal(manifest.leanRevision, profile.leanRevision);
    assert.equal(manifest.runtimeAbi, profile.runtimeAbi);
    assert.equal(manifest.entry, "server/main.mjs");
    for (const file of manifest.files) {
      const bytes = await readFile(join(first, file.path));
      assert.equal(file.sha256, sha256(bytes));
      assert.equal(file.bytes, bytes.length);
      if (file.path.endsWith(".map")) {
        const map = JSON.parse(bytes.toString("utf8"));
        assert.equal(map.sourcesContent, undefined);
        assert.ok(map.sources.every(path => path.startsWith("web:///") || path.startsWith("lean:///")));
        assert.ok(!bytes.includes(Buffer.from(source.directory)));
      }
    }
    const publicFiles = await contents(join(first, "public"));
    assert.deepEqual(publicFiles.map(([path]) => path), ["assets/app.ABC.mjs", "index.html"]);
    for (const [, value] of publicFiles) assert.ok(!Buffer.from(value, "base64").toString("utf8").includes("private"));
    await access(join(first, "maps/assets/app.ABC.mjs.map"));
    await access(join(first, "manifests/client-build.json"));
    await assert.rejects(assembleNodeServer({ ...source.config, output: first }), /empty/);
  } finally { await source.close(); }
});

test("Node assembly rejects ambiguous sources, private escapes, client mismatch and changed assets", async () => {
  const mutations = [
    ["duplicate source", source => { source.config.files.push(source.config.files[0]); }, /Ambiguous/],
    ["source escape", source => { source.config.files[0].to = "../entry.mjs"; }, /Ambiguous/],
    ["private escape", source => { source.config.privateFiles[0].to = "../config.json"; }, /private/],
    ["client mismatch", async source => {
      const path = join(source.site, "manifests/build.json");
      const data = JSON.parse(await readFile(path, "utf8")); data.runtimeAbi++;
      await writeFile(path, JSON.stringify(data));
    }, /profiles disagree/],
    ["public hash", async source => {
      const path = join(source.site, "public/index.html");
      await writeFile(path, (await readFile(path, "utf8")).replace("Public", "Mutate"));
    }, /hash mismatch/],
    ["undeclared absolute import", async source => {
      const extra = join(source.directory, "undeclared.mjs");
      await writeFile(extra, 'export const value = "undeclared";');
      await writeFile(source.entry, 'import { value } from ' + JSON.stringify(extra) + '; console.log(value);');
    }, /undeclared source/],
  ];
  for (const [label, mutate, error] of mutations) {
    const source = await fixture();
    try {
      await mutate(source);
      await assert.rejects(assembleNodeServer({ ...source.config, output: join(source.directory, "output") }), error, label);
    } finally { await source.close(); }
  }
});
