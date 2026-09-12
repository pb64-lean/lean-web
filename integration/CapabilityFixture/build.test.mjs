import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const checker = fileURLToPath(new URL("../../build/javascript-check.mjs", import.meta.url));
const bundler = join(process.env.RUNFILES_DIR ?? process.env.TEST_SRCDIR, "+node+lean_web_node/bin/esbuild");
function check(source, factory = "createInterpreter", dependencies = {}, target = "browser") {
  const directory = mkdtempSync(join(tmpdir(), "lean-web-effect-source-test-"));
  try {
    const files = { "provider.mjs": source, ...dependencies };
    const declared = [];
    for (const [path, content] of Object.entries(files)) {
      const local = join(directory, path);
      writeFileSync(local, content);
      declared.push({ source: local, path });
    }
    const manifest = join(directory, "manifest.json"), template = join(directory, "template"), output = join(directory, "output");
    writeFileSync(manifest, JSON.stringify({ target, required: [{ source: "provider.mjs", export: factory }], files: declared }));
    writeFileSync(template, "checked Lean emitter source");
    const result = spawnSync(process.execPath, [checker, manifest, bundler, template, output], { encoding: "utf8" });
    return { ...result, emitted: result.status === 0 ? readFileSync(output, "utf8") : undefined };
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

test("effect source checking requires the selected named export and declared transitive inputs", () => {
  const valid = check('import { value } from "./dependency.mjs"; export function createInterpreter() { return value; }',
    "createInterpreter", { "dependency.mjs": "export const value = { run() {} };" });
  assert.equal(valid.status, 0, valid.stderr);
  assert.equal(valid.emitted, "checked Lean emitter source");
  const absent = check("export function different() {};");
  assert.notEqual(absent.status, 0);
  assert.match(absent.stderr, /No matching export/);
  const missing = check('import { value } from "./missing.mjs"; export function createInterpreter() { return value; }');
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /Could not resolve/);
});

test("effect source checking rejects Node imports for browser and worker targets", () => {
  for (const target of ["browser", "worker"]) {
    const result = check('import { readFile } from "node:fs/promises"; export function createInterpreter() { return readFile; }',
      "createInterpreter", {}, target);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /node:fs\/promises/);
  }
});

test("effect source checking rejects unsupported JavaScript targets", () => {
  for (const target of ["server", "shared", "unknown"]) {
    const result = check('export function createInterpreter() { return {}; }', "createInterpreter", {}, target);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /JavaScript target must be browser or worker/);
  }
});
