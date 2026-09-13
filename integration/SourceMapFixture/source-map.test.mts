import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { SourceMap, type SourceMapping, type SourceMapPayload } from "node:module";
import test from "node:test";
import { panicDefault, selectValue } from "./program.mjs";
import { setDiagnosticSink, LeanRuntimeError, type Diagnostic } from "../../runtime/errors.mjs";

interface Assets { entry: string; assets: {path: string}[]; }

const source = await readFile(new URL("./program.mjs", import.meta.url), "utf8");
const payload = JSON.parse(await readFile(new URL("./program.mjs.map", import.meta.url), "utf8")) as SourceMapPayload;
const map = new SourceMap(payload);

test("source maps remain private unless publication is selected", async () => {
  const root = new URL("./private_maps/", import.meta.url);
  const assets = JSON.parse(await readFile(new URL("manifests/assets.json", root), "utf8")) as Assets;
  const build = JSON.parse(await readFile(new URL("manifests/build.json", root), "utf8"));
  assert.ok(build.sourceMaps.length > 0);
  for (const entry of build.sourceMaps) {
    assert.equal(entry.published, false);
    assert.ok(entry.path.startsWith("maps/"));
    assert.equal(JSON.parse(await readFile(new URL(entry.path, root), "utf8")).version, 3);
  }
  assert.ok(assets.assets.every(asset => !asset.path.endsWith(".map")));
  assert.ok((await readdir(new URL("public/assets/", root))).every(path => !path.endsWith(".map")));
  assert.ok(!(await readFile(new URL("public/" + assets.entry, root), "utf8")).includes("sourceMappingURL"));
});

test("bundling composes Lean mappings into the minified artifact", async () => {
  const assets = JSON.parse(await readFile(new URL("./dist/manifests/assets.json", import.meta.url), "utf8")) as Assets;
  const bundled = JSON.parse(await readFile(new URL("./dist/public/" + assets.entry + ".map", import.meta.url), "utf8")) as SourceMapPayload;
  const text = await readFile(new URL("./dist/public/" + assets.entry, import.meta.url), "utf8");
  const composed = new SourceMap(bundled);
  assert.ok(bundled.sources.every(source => source.startsWith("lean:///") || source.startsWith("web:///")));
  const mapped = [];
  for (let column = 0; column < text.split("\n")[0].length; column++) {
    const entry = composed.findEntry(0, column);
    if ("originalSource" in entry && entry.originalSource === "lean:///SourceMapFixture/Program.lean" && entry.originalLine === 2) mapped.push(entry);
  }
  assert.ok(mapped.length > 0);
  assert.ok(assets.assets.some(asset => asset.path === assets.entry + ".map"));
});

test("generated lines map to Lean declarations through the Node source-map reader", () => {
  assert.equal(payload.version, 3);
  assert.equal(payload.file, "program.mjs");
  assert.ok(source.endsWith("//# sourceMappingURL=program.mjs.map\n"));
  const found: SourceMapping[] = [];
  for (let line = 0; line < source.split("\n").length; line++) {
    const position = map.findEntry(line, 0);
    if ("name" in position && position.name === "Web.Integration.SourceMapFixture.selectValue") found.push(position as SourceMapping);
  }
  assert.ok(found.length > 0, JSON.stringify(payload));
  assert.ok(found.every(position => position.originalSource === "lean:///SourceMapFixture/Program.lean"));
  assert.ok(found.every(position => position.originalLine === 2 && position.originalColumn === 0));
  assert.ok(payload.sourcesContent.every(value => value === null));
});

test("runtime failures include the Lean declaration span", () => {
  assert.equal(selectValue(0), 0n);
  assert.equal(selectValue({ tag: 1, fields: [42n] }), 42n);
  assert.throws(() => selectValue({}), error => {
    assert.ok(error instanceof LeanRuntimeError);
    assert.ok(error.source);
    assert.equal(error.source.name, "Web.Integration.SourceMapFixture.selectValue");
    assert.equal(error.source.module, "SourceMapFixture.Program");
    assert.equal(error.source.line, 3);
    assert.equal(error.source.columnEncoding, "unicode-scalar");
    return true;
  });
});

test("mapped panic diagnostics preserve Lean default behavior", () => {
  const messages: Diagnostic[] = [];
  const restore = setDiagnosticSink(value => messages.push(value));
  try {
    assert.equal(panicDefault(0), 7n);
    assert.equal(panicDefault(1), 0n);
    assert.equal(messages.length, 1);
    assert.ok(messages[0].message.includes("mapped panic"));
    assert.ok(messages[0].source);
  } finally { restore(); }
});
