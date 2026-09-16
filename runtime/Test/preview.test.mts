import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { serveStatic } from "./preview.mjs";

const content = "<!doctype html><title>Preview lifecycle</title>";

async function site(html = content) {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-preview-"));
  await mkdir(join(directory, "public"));
  await mkdir(join(directory, "manifests"));
  await writeFile(join(directory, "public/index.html"), html);
  await writeFile(join(directory, "manifests/assets.json"), JSON.stringify({
    entry: null, css: [], lazyChunks: [], workers: {},
    assets: [{path: "index.html", sha256: createHash("sha256").update(html).digest("hex"),
      bytes: Buffer.byteLength(html), immutable: false}],
  }));
  await writeFile(join(directory, "manifests/routes.json"), JSON.stringify({
    mode: "spa", fallback: "index.html", exclude: [], methods: ["GET", "HEAD"], accepts: "text/html",
  }));
  return directory;
}

test("native preview stays available until shutdown across repeated concurrent starts", {timeout: 60000}, async t => {
  const directory = await site();
  t.after(() => rm(directory, {recursive: true, force: true}));
  for (let batch = 0; batch < 25; batch++) {
    await Promise.all(Array.from({length: 8}, async () => {
      const server = await serveStatic(directory);
      try {
        await delay(50);
        const response = await fetch(server.url + "/", {headers: {connection: "close"}});
        assert.equal(response.status, 200);
        assert.equal(await response.text(), content);
      } finally {
        assert.equal((await server.close()).code, 0);
      }
    }));
  }
});

test("native preview handles interrupt and reports unexpected process termination", {timeout: 10000}, async t => {
  const directory = await site();
  t.after(() => rm(directory, {recursive: true, force: true}));
  for (const signal of ["SIGINT", "SIGKILL"] as const) {
    const server = await serveStatic(directory);
    process.kill(server.pid, signal);
    const result = await server.exited;
    if (signal === "SIGINT") assert.equal(result.code, 0);
    else assert.equal(result.signal, signal);
    await assert.rejects(server.close(), /Native preview exited (0|SIGKILL)/);
  }
});


test("native test preview serves large bundles and preserves explicit response limits", {timeout: 10000}, async t => {
  const html = content + " ".repeat(9 * 1024 * 1024);
  const directory = await site(html);
  t.after(() => rm(directory, {recursive: true, force: true}));
  const server = await serveStatic(directory);
  try {
    const response = await fetch(server.url + "/", {headers: {connection: "close"}});
    assert.equal(response.status, 200);
    assert.equal(await response.text(), html);
  } finally { await server.close(); }
  await assert.rejects(serveStatic(directory, {args: ["--max-response-bytes", "8388608"]}),
    /WEB_SITE_ASSET_LIMIT/);
});
