import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { dirname, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { ABI_VERSION, VIEW_FORMAT, WORD_BITS } from "../runtime/version.mjs";
import { hydrationSchemas } from "./formats.mjs";

const configuration = JSON.parse(await readFile(process.argv[2], "utf8"));
const output = resolve(configuration.output);
const work = await mkdtemp(join(tmpdir(), "lean-web-site-"));
try {
  if (configuration.publishSourceMaps && !configuration.sourceMaps) {
    throw new Error("Publishing source maps requires source map generation");
  }
  const profile = JSON.parse(execFileSync(resolve(configuration.profile), [], { encoding: "utf8" }));
  if (profile.runtimeAbi !== ABI_VERSION || profile.viewFormat !== VIEW_FORMAT || profile.wordBits !== WORD_BITS) {
    throw new Error("Compiler and browser runtime profiles disagree");
  }
  const destinations = new Set();
  const leanSources = new Map();
  for (const file of configuration.files) {
    const destination = resolve(work, file.to);
    if (!destination.startsWith(work + sep) || destinations.has(destination)) throw new Error("ambiguous site module path");
    destinations.add(destination);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(file.from, destination);
    if (file.to.endsWith(".map")) {
      const map = JSON.parse(await readFile(destination, "utf8"));
      for (const source of map.sources ?? []) {
        if (source.startsWith("lean:///")) leanSources.set(resolve(dirname(destination), source), source);
      }
    }
  }
  const publicDir = join(output, "public");
  const manifestDir = join(output, "manifests");
  await mkdir(publicDir, { recursive: true });
  await mkdir(manifestDir, { recursive: true });
  const inputEntry = resolve(work, configuration.entry);
  const bundleDir = join(work, "bundle");
  const outputPath = path => {
    const absolute = resolve(work, path);
    if (!absolute.startsWith(bundleDir + sep)) throw new Error("bundle output is outside its output directory");
    return relative(bundleDir, absolute).split(sep).join("/");
  };
  const workers = Object.create(null);
  let workerMetadata = { outputs: {} };
  const workerEntries = configuration.workers ?? [];
  if (workerEntries.length) {
    const names = new Set();
    const entries = workerEntries.map(worker => {
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(worker.name) || names.has(worker.name)) throw new Error("Invalid worker asset name");
      names.add(worker.name);
      const entry = resolve(work, worker.entry);
      if (!destinations.has(entry)) throw new Error("Worker entry is not a declared input");
      return `${worker.name}=${entry}`;
    });
    execFileSync(resolve(configuration.esbuild), [...entries, "--bundle", "--minify", "--splitting",
      ...(configuration.sourceMaps ? [configuration.publishSourceMaps ? "--sourcemap=linked" : "--sourcemap=external"] : []),
      "--format=esm", "--platform=browser", "--target=es2022", "--entry-names=worker.[name].[hash]",
      "--chunk-names=worker-chunk.[hash]", "--out-extension:.js=.mjs", "--outdir=bundle/assets",
      "--metafile=" + join(work, "worker-meta.json")], { stdio: ["ignore", "ignore", "pipe"], cwd: work });
    workerMetadata = JSON.parse(await readFile(join(work, "worker-meta.json"), "utf8"));
    for (const worker of workerEntries) {
      const matches = Object.entries(workerMetadata.outputs).filter(([path, value]) =>
        path.endsWith(".mjs") && value.entryPoint && resolve(work, value.entryPoint) === resolve(work, worker.entry));
      if (matches.length !== 1) throw new Error("Worker entry output is ambiguous");
      workers[worker.name] = "/" + outputPath(matches[0][0]);
    }
  }
  const workerModule = join(work, "worker-urls.mjs");
  await writeFile(workerModule, "export const workers=Object.freeze(Object.fromEntries(" + JSON.stringify(Object.entries(workers)) + "));\n");
  execFileSync(resolve(configuration.esbuild), [inputEntry, "--bundle", "--minify", "--splitting",
    ...(configuration.sourceMaps ? [configuration.publishSourceMaps ? "--sourcemap=linked" : "--sourcemap=external"] : []),
    "--format=esm", "--platform=browser", "--target=es2022", "--entry-names=app.[hash]",
    "--chunk-names=chunk.[hash]", "--asset-names=asset.[hash]",
    "--alias:lean-web:workers=" + workerModule,
    ...["svg", "png", "jpg", "jpeg", "gif", "webp", "avif", "woff", "woff2", "ttf", "otf"].map(extension => `--loader:.${extension}=file`),
    "--out-extension:.js=.mjs", "--outdir=bundle/assets", "--metafile=" + join(work, "meta.json")],
  { stdio: ["ignore", "ignore", "pipe"], cwd: work });
  const metadata = JSON.parse(await readFile(join(work, "meta.json"), "utf8"));
  metadata.outputs = { ...workerMetadata.outputs, ...metadata.outputs };
  const maps = Object.entries(metadata.outputs).filter(([path]) => path.endsWith(".map"));
  for (const [path] of maps) {
    const absolute = resolve(work, path);
    const map = JSON.parse(await readFile(absolute, "utf8"));
    map.sources = map.sources.map(source => {
      const resolved = resolve(dirname(absolute), source);
      if (leanSources.has(resolved)) return leanSources.get(resolved);
      if (!resolved.startsWith(work + sep)) throw new Error("source map references an undeclared source");
      return "web:///" + relative(work, resolved).split(sep).join("/");
    });
    await writeFile(absolute, JSON.stringify(map) + "\n");
  }
  for (const path of Object.keys(metadata.outputs)) {
    const privateMap = path.endsWith(".map") && !configuration.publishSourceMaps;
    const destination = join(privateMap ? join(output, "maps") : publicDir, outputPath(path));
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(resolve(work, path), destination);
  }
  const outputs = Object.entries(metadata.outputs).filter(([path]) => configuration.publishSourceMaps || !path.endsWith(".map"));
  const entries = outputs.filter(([path, value]) => path.endsWith(".mjs") && value.entryPoint && resolve(work, value.entryPoint) === inputEntry);
  if (entries.length !== 1) throw new Error("static SPA requires one browser entry");
  const [entryPath, entryMetadata] = entries[0];
  const publicPaths = outputs.map(([path]) => outputPath(path));
  const immutable = new Set(publicPaths);
  const occupied = new Set(["index.html", ...publicPaths]);
  for (const asset of configuration.publicAssets) {
    if (typeof asset.to !== "string" || asset.to.startsWith("/") || asset.to.includes("\\") ||
        asset.to.split("/").some(part => !part || part === "." || part === "..") || occupied.has(asset.to)) {
      throw new Error("Invalid or conflicting public asset destination");
    }
    occupied.add(asset.to);
    publicPaths.push(asset.to);
    const destination = join(publicDir, asset.to);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(asset.from, destination);
  }
  const entry = outputPath(entryPath);
  const css = entryMetadata.cssBundle ? [outputPath(entryMetadata.cssBundle)] : [];
  const lazyChunks = [...new Set(outputs.flatMap(([, value]) => value.imports
    .filter(imported => imported.kind === "dynamic-import" && !imported.external)
    .map(imported => outputPath(imported.path))))].sort();
  let template = await readFile(configuration.template, "utf8");
  if (template.split("@@ENTRY@@").length !== 2) throw new Error("SPA template requires exactly one @@ENTRY@@ placeholder");
  const styles = css.map(path => `<link rel="stylesheet" href="/${path}">`).join("\n");
  if (template.includes("@@STYLES@@")) {
    if (template.split("@@STYLES@@").length !== 2) throw new Error("SPA template permits one @@STYLES@@ placeholder");
    template = template.replace("@@STYLES@@", styles);
  } else if (css.length) {
    if (!/<\/head\s*>/i.test(template)) throw new Error("SPA styles require a head element or @@STYLES@@ placeholder");
    template = template.replace(/<\/head\s*>/i, styles + "\n</head>");
  }
  await writeFile(join(publicDir, "index.html"), template.replace("@@ENTRY@@", "/" + entry));
  const assets = [];
  for (const file of ["index.html", ...publicPaths].sort()) {
    const bytes = await readFile(join(publicDir, file));
    assets.push({ path: file, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length,
      gzipBytes: gzipSync(bytes).length, immutable: immutable.has(file) });
  }
  const json = (file, value) => writeFile(join(manifestDir, file), JSON.stringify(value, null, 2) + "\n");
  await json("assets.json", { entry, css, lazyChunks, workers, assets });
  await json("routes.json", { mode: "spa", fallback: "index.html", exclude: ["/assets/", "/api/"],
    methods: ["GET", "HEAD"], accepts: "text/html" });
  await json("build.json", { ...profile, hydrationSchemas: hydrationSchemas(configuration.hydrationSchemas), workers, esbuild: "0.24.0",
    sourceMaps: maps.map(([path]) => ({ path: (configuration.publishSourceMaps ? "public/" : "maps/") + outputPath(path),
      published: Boolean(configuration.publishSourceMaps) })) });
  if (configuration.assurance.length !== 1) throw new Error("site requires one JSON assurance report");
  await copyFile(configuration.assurance[0], join(manifestDir, "assurance.json"));
} finally {
  await rm(work, { recursive: true, force: true });
}
