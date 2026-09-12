import { copyFile, mkdir, mkdtemp, readFile, realpath, readdir, rm, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { builtinModules } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { ABI_VERSION, VIEW_FORMAT, WORD_BITS } from "../runtime/version.mjs";

const safePath = path => typeof path === "string" && !path.includes("\\") && !/[\u0000-\u001f\u007f:]/.test(path) &&
  path.split("/").every(part => part && part !== "." && part !== "..");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const json = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + "\n");
const compare = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const builtins = new Set(builtinModules.flatMap(name => [name, "node:" + name]));

export async function assembleNodeServer(configuration) {
  const output = resolve(configuration.output);
  const work = await mkdtemp(join(tmpdir(), "lean-web-node-server-"));
  try {
    await mkdir(output, { recursive: true });
    if ((await readdir(output)).length) throw new Error("Node server output must be empty");
    const profile = JSON.parse(execFileSync(resolve(configuration.profile), [], { encoding: "utf8" }));
    if (profile.runtimeAbi !== ABI_VERSION || profile.viewFormat !== VIEW_FORMAT || profile.wordBits !== WORD_BITS) {
      throw new Error("Compiler and server runtime profiles disagree");
    }
    const destinations = new Set(), leanSources = new Map();
    for (const file of configuration.files) {
      if (!safePath(file.to) || destinations.has(file.to)) throw new Error("Ambiguous server input path");
      destinations.add(file.to);
      const destination = join(work, file.to);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(file.from, destination);
      if (file.to.endsWith(".map")) {
        const map = JSON.parse(await readFile(destination, "utf8"));
        for (const source of map.sources ?? []) if (source.startsWith("lean:///")) leanSources.set(resolve(dirname(destination), source), source);
      }
    }
    if (!destinations.has(configuration.entry)) throw new Error("Node server entry must be a declared input");
    const bundle = join(work, "bundle");
    execFileSync(resolve(configuration.esbuild), ["main=" + join(work, configuration.entry), "--bundle", "--splitting",
      "--format=esm", "--platform=node", "--target=node22.16", "--out-extension:.js=.mjs", "--chunk-names=chunk.[hash]",
      ...(configuration.sourceMaps ? ["--sourcemap=linked", "--sources-content=false"] : []),
      "--outdir=bundle", "--metafile=" + join(work, "meta.json")], { cwd: work, stdio: ["ignore", "ignore", "pipe"] });
    const metadata = JSON.parse(await readFile(join(work, "meta.json"), "utf8"));
    for (const input of Object.keys(metadata.inputs)) {
      const path = relative(work, resolve(work, input)).split(sep).join("/");
      if (!destinations.has(path)) throw new Error("Node bundle read an undeclared source");
    }
    for (const value of Object.values(metadata.outputs)) {
      for (const imported of value.imports) if (imported.external && !builtins.has(imported.path)) {
        throw new Error("Node server has an undeclared external dependency: " + imported.path);
      }
    }
    const privateDir = join(output, "server"), manifestDir = join(output, "manifests");
    await mkdir(privateDir, { recursive: true }); await mkdir(manifestDir, { recursive: true });
    const privateFiles = [];
    for (const [path] of Object.entries(metadata.outputs).sort(([left], [right]) => compare(left, right))) {
      const absolute = resolve(work, path);
      if (!absolute.startsWith(bundle + sep)) throw new Error("Node bundle escaped its output directory");
      const name = relative(bundle, absolute).split(sep).join("/");
      if (!safePath(name)) throw new Error("Invalid Node bundle output path");
      let bytes = await readFile(absolute);
      if (name.endsWith(".map")) {
        const map = JSON.parse(bytes.toString("utf8"));
        map.sources = map.sources.map(source => {
          const absoluteSource = resolve(dirname(absolute), source);
          if (leanSources.has(absoluteSource)) return leanSources.get(absoluteSource);
          if (!absoluteSource.startsWith(work + sep)) throw new Error("Node source map escaped declared inputs");
          return "web:///" + relative(work, absoluteSource).split(sep).join("/");
        });
        delete map.sourcesContent;
        bytes = Buffer.from(JSON.stringify(map) + "\n");
      }
      await mkdir(dirname(join(privateDir, name)), { recursive: true });
      await writeFile(join(privateDir, name), bytes);
      privateFiles.push({ path: "server/" + name, bytes: bytes.length, sha256: hash(bytes) });
    }
    const dataNames = new Set();
    for (const file of configuration.privateFiles ?? []) {
      if (!safePath(file.to) || dataNames.has(file.to)) throw new Error("Invalid private server file destination");
      dataNames.add(file.to);
      const destination = join(privateDir, "data", file.to);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(file.from, destination);
      const bytes = await readFile(destination);
      privateFiles.push({ path: "server/data/" + file.to, bytes: bytes.length, sha256: hash(bytes) });
    }
    if (configuration.site) {
      const inputSite = await realpath(resolve(configuration.site));
      let site = inputSite;
      if (configuration.declaredSiteTree) {
        site = dirname(dirname(await realpath(join(inputSite, "manifests/assets.json"))));
        for (const name of ["assets.json", "routes.json", "build.json"]) {
          if (await realpath(join(inputSite, "manifests", name)) !== join(site, "manifests", name)) throw new Error("Inconsistent declared site tree");
        }
      }
      const sourceRoot = await realpath(join(site, "public"));
      if (sourceRoot !== join(site, "public")) throw new Error("Invalid public site directory");
      const clientProfile = JSON.parse(await readFile(join(site, "manifests/build.json"), "utf8"));
      for (const key of ["leanRevision", "runtimeAbi", "viewFormat", "wordBits"]) {
        if (clientProfile[key] !== profile[key]) throw new Error("Client and server build profiles disagree: " + key);
      }
      const assets = JSON.parse(await readFile(join(site, "manifests/assets.json"), "utf8"));
      if (!Array.isArray(assets.assets) || assets.assets.length > 10000) throw new Error("Invalid public site assets");
      const names = new Set();
      let total = 0;
      for (const asset of assets.assets) {
        if (!safePath(asset.path) || names.has(asset.path) || ["server", "manifests", "maps", "api"].includes(asset.path.split("/")[0]) ||
            !Number.isSafeInteger(asset.bytes) || asset.bytes < 0 || typeof asset.immutable !== "boolean") throw new Error("Invalid public asset path or metadata");
        names.add(asset.path);
        total += asset.bytes;
        if (total > 67108864) throw new Error("Public assets exceed Node assembly byte limit");
        const source = await realpath(join(inputSite, "public", asset.path));
        const info = await stat(source);
        if (!source.startsWith(sourceRoot + sep) || configuration.declaredSiteTree && source !== join(sourceRoot, asset.path) ||
            !info.isFile() || info.size !== asset.bytes) throw new Error("Invalid public asset file");
        const bytes = await readFile(source);
        if (bytes.length !== asset.bytes || hash(bytes) !== asset.sha256) throw new Error("Public asset hash mismatch");
        const destination = join(output, "public", asset.path);
        await mkdir(dirname(destination), { recursive: true }); await writeFile(destination, bytes);
      }
      await json(join(manifestDir, "assets.json"), assets);
      await copyFile(join(site, "manifests/routes.json"), join(manifestDir, "routes.json"));
      for (const map of clientProfile.sourceMaps ?? []) {
        if (map.published) continue;
        if (!safePath(map.path) || !map.path.startsWith("maps/")) throw new Error("Invalid private client map path");
        const source = await realpath(join(inputSite, map.path));
        const info = await stat(source);
        if (!source.startsWith(join(site, "maps") + sep) || configuration.declaredSiteTree && source !== join(site, map.path) ||
            !info.isFile() || info.size > 16777216) throw new Error("Invalid private client map file");
        const destination = join(output, map.path);
        await mkdir(dirname(destination), { recursive: true }); await copyFile(source, destination);
      }
      await json(join(manifestDir, "client-build.json"), clientProfile);
    }
    if (configuration.assurance.length !== 1) throw new Error("Node server requires one JSON assurance report");
    await copyFile(configuration.assurance[0], join(manifestDir, "assurance.json"));
    await json(join(manifestDir, "build.json"), { ...profile, target: "server", node: "22.16.0", esbuild: "0.24.0",
      entry: "server/main.mjs", client: Boolean(configuration.site), files: privateFiles.sort((left, right) => compare(left.path, right.path)) });
  } finally { await rm(work, { recursive: true, force: true }); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) throw new Error("Usage: server.mjs CONFIGURATION_JSON");
  await assembleNodeServer(JSON.parse(await readFile(resolve(process.argv[2]), "utf8")));
}
