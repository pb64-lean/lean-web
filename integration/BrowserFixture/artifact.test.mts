import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { ABI_VERSION, VIEW_FORMAT, WORD_BITS } from "../../runtime/version.mjs";

interface AssetManifest {
  entry: string;
  css: string[];
  lazyChunks: string[];
  assets: { path: string; sha256: string; bytes: number; immutable: boolean }[];
}

test("static output describes its compiler profile and generated assets", async () => {
  const directory = new URL("./dist/", import.meta.url);
  const manifest = JSON.parse(await readFile(new URL("manifests/assets.json", directory), "utf8")) as AssetManifest;
  const build = JSON.parse(await readFile(new URL("manifests/build.json", directory), "utf8"));
  const profileTool = fileURLToPath(new URL("../../lean/Web/Compiler/Tool/profile", import.meta.url));
  const compilerProfile = JSON.parse(execFileSync(profileTool, [], { encoding: "utf8" }));
  assert.deepEqual(await readdir(new URL("public/", directory)), ["assets", "index.html"]);
  assert.deepEqual(build, { ...compilerProfile, hydrationSchemas: [], sourceMaps: [], workers: {} });
  assert.equal(build.target, "browser");
  assert.match(build.leanRevision, /^[a-f0-9]{40}$/);
  assert.match(build.leanVersion, /^4\./);
  assert.deepEqual([build.runtimeAbi, build.viewFormat, build.wordBits], [ABI_VERSION, VIEW_FORMAT, WORD_BITS]);
  assert.equal(manifest.css.length, 1);
  assert.equal(manifest.lazyChunks.length, 1);
  assert.match(manifest.entry, /^assets\/app\.[A-Z0-9]+\.mjs$/);
  assert.equal(manifest.assets.find(asset => asset.path === "assets/favicon.svg")?.immutable, false);
  assert.equal(manifest.assets.find(asset => asset.path === manifest.entry)?.immutable, true);
  for (const asset of manifest.assets) {
    const bytes = await readFile(new URL("public/" + asset.path, directory));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), asset.sha256, asset.path);
    assert.equal(bytes.length, asset.bytes, asset.path);
  }
});
