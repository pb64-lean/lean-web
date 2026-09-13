import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { assembleNativeServer, inspectElf } from "./native-server.mjs";
import type { CompilerProfile, LicenseMetadata, NativeBuild, RuntimeManifest } from "./native-server.mjs";

const profileTool = resolve(process.env.PROFILE!);
const profile = JSON.parse(execFileSync(profileTool, [], { encoding: "utf8" })) as CompilerProfile;
const binary = join(resolve(process.env.DEPLOYMENT!), "server/main");
const toolingBinary = resolve(process.env.TOOLING_BINARY!);
const runtimeManifest = resolve(process.env.RUNTIME_MANIFEST!);
const runtime = JSON.parse(await readFile(runtimeManifest, "utf8")) as RuntimeManifest;
const runtimeDirectory = dirname(runtimeManifest);
const runtimeFiles = runtime.files.map(entry => ({ from: join(runtimeDirectory, entry.file), to: entry.file }));
const noticeFiles = runtime.notices.map(file => ({ from: join(runtimeDirectory, file), to: file }));
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function contents(directory: string, path = ""): Promise<[string, number, string][]> {
  const output: [string, number, string][] = [];
  for (const entry of (await readdir(directory, { withFileTypes: true })).sort((left, right) => left.name < right.name ? -1 : 1)) {
    const name = path + entry.name, file = join(directory, entry.name);
    if (entry.isDirectory()) output.push(...await contents(file, name + "/"));
    else {
      assert.equal(entry.isSymbolicLink(), false);
      output.push([name, (await stat(file)).mode & 0o777, sha256(await readFile(file))]);
    }
  }
  return output;
}

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-native-assembly-"));
  const site = join(directory, "site");
  await mkdir(join(site, "manifests"), { recursive: true });
  await mkdir(join(site, "public/assets"), { recursive: true });
  await mkdir(join(site, "maps/assets"), { recursive: true });
  const html = Buffer.from("<!doctype html><title>Public only</title>");
  const client = Buffer.from('console.log("public client");\n');
  const files: [string, Buffer, boolean][] = [["index.html", html, false], ["assets/app.ABC.mjs", client, true]];
  for (const [path, body] of files) await writeFile(join(site, "public", path), body);
  await writeFile(join(site, "public/unlisted-private.txt"), "must not be copied");
  await writeFile(join(site, "maps/assets/app.ABC.mjs.map"), '{"version":3,"sources":["lean:///Fixture/Client.lean"],"mappings":""}');
  await writeFile(join(site, "manifests/assets.json"), JSON.stringify({ entry: "assets/app.ABC.mjs", css: [], lazyChunks: [], workers: {},
    assets: files.map(([path, body, immutable]) => ({ path, bytes: body.length, sha256: sha256(body), immutable })) }));
  await writeFile(join(site, "manifests/routes.json"), JSON.stringify({ mode: "spa", fallback: "index.html", exclude: ["/assets/", "/api/"], methods: ["GET", "HEAD"], accepts: "text/html" }));
  await writeFile(join(site, "manifests/build.json"), JSON.stringify({ ...profile, sourceMaps: [{ path: "maps/assets/app.ABC.mjs.map", published: false }] }));
  return { directory, site, config: { executable: binary, runtimeManifest, runtimeFiles, noticeFiles, profile: profileTool, site },
    close: () => rm(directory, { recursive: true, force: true }) };
}

test("native assembly is reproducible and includes only declared public files and the selected ELF runtime", { timeout: 30000 }, async () => {
  const source = await fixture();
  try {
    const first = join(source.directory, "first assembly"), second = join(source.directory, "second assembly");
    await assembleNativeServer({ ...source.config, output: first });
    await assembleNativeServer({ ...source.config, output: second, runtimeFiles: [...runtimeFiles].reverse() });
    assert.deepEqual(await contents(first), await contents(second));
    const manifest = JSON.parse(await readFile(join(first, "manifests/build.json"), "utf8")) as NativeBuild;
    assert.equal(manifest.target, "native");
    assert.equal(manifest.platform, "linux-x86_64");
    assert.equal(manifest.leanRevision, profile.leanRevision);
    assert.equal(manifest.runtimeAbi, profile.runtimeAbi);
    assert.equal(manifest.entry, "run");
    assert.ok(!manifest.files.some(file => file.path.startsWith("runtime/liblean")));
    for (const file of manifest.files) {
      const bytes = await readFile(join(first, file.path));
      assert.equal(file.bytes, bytes.length);
      assert.equal(file.sha256, sha256(bytes));
    }
    const runtimeDir = join(first, "runtime");
    const list = execFileSync(join(first, manifest.loader), ["--inhibit-cache", "--library-path", runtimeDir, "--list", join(first, "server/main")], { encoding: "utf8", env: { PATH: "", LC_ALL: "C" } });
    for (const line of list.trim().split("\n")) {
      if (line.trim().startsWith("linux-vdso.so.")) continue;
      const matched = line.match(/=>\s+(.+?)\s+\(0x[0-9a-f]+\)$/i);
      const path = matched?.[1] ?? line.trim().replace(/\s+\(0x[0-9a-f]+\)$/i, "");
      assert.ok(path.startsWith(runtimeDir + sep), line);
    }
    assert.deepEqual((await contents(join(first, "public"))).map(([path]) => path), ["assets/app.ABC.mjs", "index.html"]);
    for (const path of ["maps", "public/unlisted-private.txt", "server/config.json", "bin/lean", "manifests/assurance.json"]) await assert.rejects(access(join(first, path)));
    assert.deepEqual(JSON.parse(await readFile(join(first, "manifests/client-build.json"), "utf8")).sourceMaps, []);
    const licenses = JSON.parse(await readFile(join(first, "manifests/licenses.json"), "utf8")) as { [name: string]: LicenseMetadata };
    assert.deepEqual(Object.keys(licenses).sort(), ["gcc", "glibc", "gmp", "lean", "libuv"]);
    for (const metadata of Object.values(licenses)) for (const notice of metadata.notices) {
      const bytes = await readFile(join(first, notice.path));
      assert.equal(notice.bytes, bytes.length);
      assert.equal(notice.sha256, sha256(bytes));
    }
    await assert.rejects(assembleNativeServer({ ...source.config, output: first }), /empty/);
  } finally { await source.close(); }
});

test("native assembly supports applications that use Lean tooling", { timeout: 30000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-native-tooling-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, "application");
  await assembleNativeServer({ executable: toolingBinary, runtimeManifest, runtimeFiles, noticeFiles,
    profile: profileTool, output });
  execFileSync(join(output, "run"), [], { env: { PATH: "", LC_ALL: "C" } });
});

test("native assembly rejects unsupported ELF and undeclared or changed inputs", { timeout: 30000 }, async () => {
  const bytes = await readFile(binary);
  for (const input of [Buffer.alloc(10), Buffer.alloc(64), bytes.subarray(0, 65)]) assert.throws(() => inspectElf(input), /ELF/);
  const architecture = Buffer.from(bytes); architecture.writeUInt16LE(183, 18);
  assert.throws(() => inspectElf(architecture), /x86_64/);
  const source = await fixture();
  try {
    const interpreter = inspectElf(bytes).interpreter;
    const missing = join(source.directory, "missing.json");
    await writeFile(missing, JSON.stringify({ ...runtime, files: runtime.files.filter(entry => entry.path !== interpreter) }));
    await assert.rejects(assembleNativeServer({ ...source.config, runtimeManifest: missing, output: join(source.directory, "missing") }), /interpreter.*declared/);
    await assert.rejects(assembleNativeServer({ ...source.config, runtimeFiles: [], output: join(source.directory, "undeclared") }), /declared runtime/);
    const publicFile = join(source.site, "public/index.html");
    await writeFile(publicFile, "modified public input");
    await assert.rejects(assembleNativeServer({ ...source.config, output: join(source.directory, "changed") }), /hash mismatch/);
    await rm(publicFile);
    const privateFile = join(source.directory, "private.txt");
    await writeFile(privateFile, "private");
    await symlink(privateFile, publicFile);
    await assert.rejects(assembleNativeServer({ ...source.config, output: join(source.directory, "escape") }), /public file path/);
  } finally { await source.close(); }
});
