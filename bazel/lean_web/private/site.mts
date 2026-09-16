import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { dirname, join, relative, resolve, sep } from "node:path";
import { hydrationSchemas } from "./formats.mjs";

interface Bundle {
  directory: string;
  metadata: string;
}

interface SourceFile {
  from: string;
  path: string;
  logical: string;
  directory?: boolean;
}

interface Configuration {
  profile: string;
  output: string;
  root: string;
  sources: string;
  workers: string;
  workerModule: SourceFile;
  workerBundle: Bundle | null;
  browserBundle: Bundle;
  publishSourceMaps: boolean;
  publicAssets: { from: string; to: string }[];
  template: string;
  hydrationSchemas: unknown;
}

interface BundleOutput {
  entryPoint?: string;
  cssBundle?: string;
  imports?: { kind: string; external?: boolean; path: string }[];
}

interface BundleMetadata {
  outputs: { [path: string]: BundleOutput };
}

interface SourceMap {
  sources: string[];
}

const configuration = JSON.parse(await readFile(process.argv[2], "utf8")) as Configuration;
const profile = JSON.parse(execFileSync(resolve(configuration.profile), [], { encoding: "utf8" })) as { [field: string]: unknown };
const output = resolve(configuration.output);
const root = resolve(configuration.root);
const sources = JSON.parse(await readFile(configuration.sources, "utf8")) as { entry: string; files: SourceFile[] };
const workers = JSON.parse(await readFile(configuration.workers, "utf8")) as { [name: string]: string };
const publicDir = join(output, "public");
const manifestDir = join(output, "manifests");
await mkdir(publicDir, { recursive: true });
await mkdir(manifestDir, { recursive: true });
const inputEntry = resolve(root, sources.entry);
const logicalSources = new Map<string, string>();
const logicalDirectories: [string, string][] = [];
const leanSources = new Map<string, string>();
for (const file of [...sources.files, configuration.workerModule]) {
  const absolute = resolve(root, file.path);
  const existing = logicalSources.get(absolute);
  if (existing && existing !== "web:///" + file.logical) throw new Error("ambiguous site module path");
  logicalSources.set(absolute, "web:///" + file.logical);
  if (file.directory) logicalDirectories.push([absolute, "web:///" + file.logical]);
  if (!file.directory && file.path.endsWith(".map")) {
    const map = JSON.parse(await readFile(file.from, "utf8")) as SourceMap;
    for (const source of map.sources ?? []) {
      if (source.startsWith("lean:///")) leanSources.set(resolve(dirname(absolute), source), source);
    }
  }
}
logicalDirectories.sort(([left], [right]) => right.length - left.length);
const metadata: BundleMetadata = { outputs: {} };
const outputPaths = new Map<string, string>();
const bundleDestinations = new Set<string>();
for (const bundle of [configuration.workerBundle, configuration.browserBundle]) {
  if (!bundle) continue;
  const directory = resolve(bundle.directory);
  const contents = JSON.parse(await readFile(bundle.metadata, "utf8")) as BundleMetadata;
  for (const [path, value] of Object.entries(contents.outputs)) {
    const absolute = resolve(root, path);
    if (!absolute.startsWith(directory + sep)) throw new Error("bundle output is outside its output directory");
    const destination = "assets/" + relative(directory, absolute).split(sep).join("/");
    if (bundleDestinations.has(destination)) throw new Error("conflicting bundle output path");
    bundleDestinations.add(destination);
    outputPaths.set(path, destination);
    metadata.outputs[path] = value;
  }
}
const outputPath = (path: string): string => {
  const destination = outputPaths.get(path);
  if (!destination) throw new Error("bundle refers to an undeclared output: " + path);
  return destination;
};
const maps = Object.entries(metadata.outputs).filter(([path]) => path.endsWith(".map"));
for (const path of Object.keys(metadata.outputs)) {
  const privateMap = path.endsWith(".map") && !configuration.publishSourceMaps;
  const destination = join(privateMap ? join(output, "maps") : publicDir, outputPath(path));
  await mkdir(dirname(destination), { recursive: true });
  const absolute = resolve(root, path);
  if (path.endsWith(".map")) {
    const map = JSON.parse(await readFile(absolute, "utf8")) as SourceMap;
    map.sources = map.sources.map(source => {
      const resolved = resolve(dirname(absolute), source);
      const directory = logicalDirectories.find(([path]) => resolved.startsWith(path + sep));
      const logical = leanSources.get(resolved) ?? logicalSources.get(resolved) ??
        (directory ? directory[1] + "/" + relative(directory[0], resolved).split(sep).join("/") : undefined);
      if (!logical) throw new Error("source map references an undeclared source: " + source);
      return logical;
    });
    await writeFile(destination, JSON.stringify(map) + "\n");
  } else {
    await copyFile(absolute, destination);
  }
}
const outputs = Object.entries(metadata.outputs).filter(([path]) => configuration.publishSourceMaps || !path.endsWith(".map"));
const entries = outputs.filter(([path, value]) => path.endsWith(".mjs") && value.entryPoint && resolve(root, value.entryPoint) === inputEntry);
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
const bootstrapSource = `(() => {
  const source = document.currentScript.src;
  import(new URL(${JSON.stringify("./" + entry.slice("assets/".length))}, source).href).catch(error => {setTimeout(() => {throw error;}, 0);});
})();
`;
const bootstrap = "assets/bootstrap." + createHash("sha256").update(bootstrapSource).digest("hex").slice(0, 16) + ".js";
if (occupied.has(bootstrap)) throw new Error("Conflicting browser bootstrap asset");
occupied.add(bootstrap);
publicPaths.push(bootstrap);
immutable.add(bootstrap);
await writeFile(join(publicDir, bootstrap), bootstrapSource);
const css = entryMetadata.cssBundle ? [outputPath(entryMetadata.cssBundle)] : [];
const lazyChunks = [...new Set(outputs.flatMap(([, value]) => (value.imports ?? [])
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
    immutable: immutable.has(file) });
}
const json = (file: string, value: unknown) => writeFile(join(manifestDir, file), JSON.stringify(value, null, 2) + "\n");
await json("assets.json", { entry, bootstrap, css, lazyChunks, workers, assets });
await json("routes.json", { mode: "spa", fallback: "index.html", exclude: ["/assets/", "/api/"],
  methods: ["GET", "HEAD"], accepts: "text/html" });
await json("build.json", { ...profile, hydrationSchemas: hydrationSchemas(configuration.hydrationSchemas), workers,
  sourceMaps: maps.map(([path]) => ({ path: (configuration.publishSourceMaps ? "public/" : "maps/") + outputPath(path),
    published: Boolean(configuration.publishSourceMaps) })) });
