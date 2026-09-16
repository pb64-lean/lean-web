import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import * as api from "./browser.mjs";
const { renderCount, wireCount } = api;

test("a downstream module compiles the public HTML API", () => {
  assert.equal(renderCount(0n), "count:zero");
  assert.equal(renderCount(3n), "count:positive");
});

test("a downstream schema preserves exact integers", () => {
  for (const value of [0n, 2n ** 53n + 1n, -(10n ** 100n)]) {
    assert.equal(wireCount(value), String(value));
  }
});

test("an SDK provider links its declared external repository sources", async () => {
  const [provider] = api.__leanWebEffects;
  assert.equal(provider.name, "Web.Policy.Timer.provider");
  assert.ok(provider.entries.includes("timerTask"));
  const operation = api.timerOperation(9n);
  assert.deepEqual((provider.encodeValues as (operation: unknown) => string[])(operation), ["9"]);
  let elapsed = 0;
  let callback!: () => void;
  const handler = provider.create(api, {});
  const handle = handler.run("9", { clock: {
    now: () => elapsed,
    setTimeout(run: () => void, milliseconds: number) { callback = run; assert.equal(milliseconds, 9); return 1; },
    clearTimeout() {},
  } });
  elapsed = 9;
  callback();
  const outcome = await handle.promise;
  assert.deepEqual(outcome, { ok: true, value: "unit" });
  assert.deepEqual(provider.successValues(operation, outcome.value), [0]);
});

test("the public stylesheet API emits CSS and resolves declared assets", async () => {
  assert.equal(await readFile(new URL("./styles.css", import.meta.url), "utf8"),
    '.downstream{display:grid;width:240px;color:rgba(12, 34, 56, 1);background-image:url("styles.assets/asset-0.svg");}\n');
  assert.match(await readFile(new URL("./styles.assets/asset-0.svg", import.meta.url), "utf8"),
    /<path fill="#25816d"/);
});

test("a downstream browser entry bundles the SDK runtime, stylesheet, and assets", async () => {
  const root = new URL("./dist/", import.meta.url);
  const assets = JSON.parse(await readFile(new URL("manifests/assets.json", root), "utf8")) as {entry: string; css: string[]; assets: {path: string; sha256: string}[]};
  const build = JSON.parse(await readFile(new URL("manifests/build.json", root), "utf8"));
  const html = await readFile(new URL("public/index.html", root), "utf8");
  assert.ok(html.includes(assets.entry));
  assert.equal(assets.css.length, 1);
  assert.ok(html.includes(assets.css[0]));
  const css = await readFile(new URL("public/" + assets.css[0], root), "utf8");
  const icon = assets.assets.find(asset => asset.path.endsWith(".svg"));
  assert.ok(icon);
  assert.ok(css.includes(icon.path.split("/").at(-1)!));
  for (const asset of assets.assets) {
    const bytes = await readFile(new URL("public/" + asset.path, root));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), asset.sha256);
  }
  const sources: string[] = [];
  for (const entry of build.sourceMaps) {
    assert.equal(entry.published, false);
    const map = JSON.parse(await readFile(new URL(entry.path, root), "utf8"));
    sources.push(...map.sources);
  }
  assert.ok(sources.includes("web:///runtime/application.mjs"));
  assert.ok(sources.includes("web:///styles.css"));
  assert.ok(sources.every(source => source.startsWith("web:///") || source.startsWith("lean:///")));
});

test("the public Wasm application rules produce a site served by native Lean", async () => {
  const root = new URL("./wasm_dist/", import.meta.url);
  const assets = JSON.parse(await readFile(new URL("manifests/assets.json", root), "utf8")) as {
    entry: string;
    workers: {[name: string]: string};
    assets: {path: string}[];
  };
  const html = await readFile(new URL("public/index.html", root), "utf8");
  assert.ok(html.includes(assets.entry));
  assert.ok(html.includes("Downstream application"));
  assert.deepEqual(Object.keys(assets.workers), ["application"]);
  assert.ok(assets.assets.some(asset => asset.path.endsWith(".wasm")));

  for (const name of [
    "wasm-name-collision",
    "wasm_name_collision",
    "wasm_application_with_a_target_name_longer_than_the_worker_asset_limit",
  ]) {
    const manifest = JSON.parse(await readFile(new URL(`./${name}/manifests/assets.json`, import.meta.url), "utf8")) as {
      workers: {[name: string]: string};
    };
    assert.deepEqual(Object.keys(manifest.workers), ["application"]);
  }

  const preview = spawn(process.env.DOWNSTREAM_WASM_PREVIEW!, [process.env.DOWNSTREAM_WASM_SITE!, "0",
    "--max-response-bytes", "16777216"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "", errors = "";
  preview.stderr.on("data", chunk => { errors += chunk; });
  try {
    const url = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Native preview startup timed out: " + errors)), 15000);
      preview.once("exit", code => {
        clearTimeout(timeout);
        reject(new Error("Native preview exited " + code + ": " + errors));
      });
      preview.stdout.on("data", chunk => {
        output += chunk;
        const line = output.split("\n")[0];
        if (!output.includes("\n")) return;
        clearTimeout(timeout);
        resolve(line);
      });
    });
    const response = await fetch(url + "/");
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Downstream application/);
  } finally {
    if (preview.exitCode === null) {
      const exited = once(preview, "exit");
      preview.kill("SIGTERM");
      await exited;
    }
  }
  assert.equal(errors, "");
});
