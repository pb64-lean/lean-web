import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { ABI_VERSION, VIEW_FORMAT, WORD_BITS } from "../runtime/version.mjs";
import { hydrationSchemas } from "./formats.mjs";

const environment = Object.freeze({ LANG: "C.UTF-8", LC_ALL: "C.UTF-8", TZ: "UTC", SOURCE_DATE_EPOCH: "0" });
const reserved = new Set(["api", "assets", "manifests", "maps", "server"]);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const escape = text => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const encode = text => encodeURIComponent(text).replace(/[!'()*]/g, character => "%" + character.charCodeAt(0).toString(16).toUpperCase());

export function canonicalPageRoute(raw) {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.length > 8192 || /[?#\u0000-\u0020\u007f]/.test(raw)) throw new Error("Invalid static page route");
  const source = raw.replaceAll("\\", "/");
  if (source.startsWith("//")) throw new Error("Static page routes must use the local origin");
  const url = new URL(source, "https://static.invalid");
  if (url.origin !== "https://static.invalid") throw new Error("Static page routes must use the local origin");
  const segments = url.pathname.split("/").slice(1);
  if (segments.at(-1) === "") segments.pop();
  const decoded = segments.map(segment => {
    let value;
    try { value = decodeURIComponent(segment); } catch { throw new Error("Static page route has invalid percent encoding or UTF-8"); }
    if (!value || value === "." || value === ".." || /[\u0000-\u001f\u007f\\/:*?"<>|]/.test(value)) throw new Error("Static page route has an unsupported path segment");
    return value;
  });
  if (reserved.has(decoded[0])) throw new Error("Static page route uses a reserved directory");
  return Object.freeze({ route: decoded.length ? "/" + decoded.map(encode).join("/") + "/" : "/",
    file: [...decoded, "index.html"].join("/") });
}

function relativeFile(value) {
  if (typeof value !== "string" || value.startsWith("/") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value) ||
      value.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Invalid static output path");
  return value;
}

async function readWithin(directory, file) {
  const root = resolve(directory);
  const path = resolve(root, relativeFile(file));
  if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) throw new Error("Static asset is outside its declared directory");
  return readFile(path);
}

export async function buildPages(configuration) {
  if (!Array.isArray(configuration.pages) || configuration.pages.length < 1 || configuration.pages.length > 10000) throw new Error("Static generation requires a finite nonempty page list");
  const output = resolve(configuration.output);
  await mkdir(output, { recursive: true });
  if ((await readdir(output)).length) throw new Error("Static page output directory must be empty");
  const renderer = resolve(configuration.renderer);
  const profile = JSON.parse(execFileSync(resolve(configuration.profile), [], { encoding: "utf8", env: environment, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 65536 }));
  if (profile.runtimeAbi !== ABI_VERSION || profile.viewFormat !== VIEW_FORMAT || profile.wordBits !== WORD_BITS) throw new Error("Compiler and page rendering profiles disagree");
  const pages = configuration.pages.map(page => ({ ...canonicalPageRoute(page.route), input: resolve(page.input) })).sort((a, b) => a.route < b.route ? -1 : a.route > b.route ? 1 : 0);
  const declared = new Set(pages.map(page => page.route));
  if (declared.size !== pages.length) throw new Error("Static page routes overlap after canonicalization");
  const clients = new Set((configuration.clientRoutes ?? []).map(route => canonicalPageRoute(route).route));
  if ([...clients].some(route => !declared.has(route)) || (clients.size && !configuration.clientSite)) throw new Error("Client routes require declared pages and a client site");
  const publicDir = join(output, "public");
  const manifestDir = join(output, "manifests");
  await mkdir(publicDir, { recursive: true });
  await mkdir(manifestDir, { recursive: true });
  const occupied = new Set();
  const assets = [];
  const writePublic = async (file, bytes, immutable) => {
    relativeFile(file);
    if ([...occupied].some(path => path === file || path.startsWith(file + "/") || file.startsWith(path + "/"))) throw new Error("Conflicting static output path: " + file);
    occupied.add(file);
    await mkdir(dirname(join(publicDir, file)), { recursive: true });
    await writeFile(join(publicDir, file), bytes);
    assets.push({ path: file, sha256: hash(bytes), bytes: bytes.length, gzipBytes: gzipSync(bytes).length, immutable });
  };
  let entry = null;
  let css = [];
  let lazyChunks = [];
  let workers = {};
  let sourceMaps = [];
  let clientSchemas = [];
  if (configuration.clientSite) {
    const site = resolve(configuration.clientSite);
    const manifest = JSON.parse(await readFile(join(site, "manifests/assets.json"), "utf8"));
    const build = JSON.parse(await readFile(join(site, "manifests/build.json"), "utf8"));
    if (build.leanRevision !== profile.leanRevision || build.runtimeAbi !== ABI_VERSION || build.viewFormat !== VIEW_FORMAT || build.wordBits !== WORD_BITS) throw new Error("Client and page rendering profiles disagree");
    clientSchemas = hydrationSchemas(build.hydrationSchemas);
    if (!Array.isArray(manifest.assets) || !Array.isArray(manifest.css) || !Array.isArray(manifest.lazyChunks) || typeof manifest.entry !== "string") throw new Error("Invalid client asset manifest");
    entry = relativeFile(manifest.entry);
    css = manifest.css.map(relativeFile);
    lazyChunks = manifest.lazyChunks.map(relativeFile);
    if (manifest.workers !== undefined) {
      if (!manifest.workers || Array.isArray(manifest.workers) || typeof manifest.workers !== "object" ||
          Object.keys(manifest.workers).length > 256) throw new Error("Invalid client worker manifest");
      workers = Object.fromEntries(Object.entries(manifest.workers).map(([name, path]) => {
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(name) || typeof path !== "string" || !path.startsWith("/assets/") ||
            path.includes("?") || path.includes("#")) throw new Error("Invalid client worker asset");
        return [name, "/" + relativeFile(path.slice(1))];
      }));
    }
    for (const asset of [...manifest.assets].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)) {
      if (asset.path === "index.html") continue;
      if (typeof asset.immutable !== "boolean") throw new Error("Invalid client asset cache policy");
      const bytes = await readWithin(join(site, "public"), asset.path);
      if (hash(bytes) !== asset.sha256 || bytes.length !== asset.bytes) throw new Error("Client asset content differs from its manifest");
      await writePublic(asset.path, bytes, asset.immutable);
    }
    if (![entry, ...css, ...lazyChunks, ...Object.values(workers).map(path => path.slice(1))].every(file => occupied.has(file))) throw new Error("Client entry references an undeclared asset");
    sourceMaps = build.sourceMaps ?? [];
    if (!Array.isArray(sourceMaps)) throw new Error("Invalid client source map manifest");
    for (const map of sourceMaps) {
      relativeFile(map.path);
      if (typeof map.published !== "boolean" || !(map.published ? map.path.startsWith("public/") && occupied.has(map.path.slice(7)) : map.path.startsWith("maps/"))) throw new Error("Invalid client source map path");
      if (!map.published) {
        const bytes = await readWithin(site, map.path);
        await mkdir(dirname(join(output, map.path)), { recursive: true });
        await writeFile(join(output, map.path), bytes);
      }
    }
  }
  for (const asset of [...(configuration.publicAssets ?? [])].sort((a, b) => a.to < b.to ? -1 : a.to > b.to ? 1 : 0)) {
    const destination = relativeFile(asset.to);
    if (["api", "manifests", "maps", "server"].includes(destination.split("/")[0])) throw new Error("Public asset uses a reserved directory");
    await writePublic(destination, await readFile(asset.from), false);
  }
  const inputs = [];
  const selectedSchemas = new Map();
  for (const page of pages) {
    if ((await stat(page.input)).size > 1048576) throw new Error("Static page input exceeds byte limit: " + page.route);
    const bytes = await readFile(page.input);
    if (bytes.length > 1048576) throw new Error("Static page input exceeds byte limit: " + page.route);
    try { JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
    catch { throw new Error("Static page input must be UTF-8 JSON: " + page.route); }
    let rendered;
    try { rendered = JSON.parse(execFileSync(renderer, [page.input, page.route], { encoding: "utf8", env: environment, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16777216 })); }
    catch (error) { throw new Error("Native page renderer failed for " + page.route + ": " + String(error.stderr ?? error.message).slice(-2000)); }
    if (!rendered || rendered.format !== 1 || rendered.route !== page.route ||
      Object.keys(rendered).some(key => !["format", "route", "title", "language", "body", "client", "hydrationSchemas"].includes(key)) ||
      typeof rendered.title !== "string" || typeof rendered.language !== "string" || !/^[A-Za-z][A-Za-z0-9-]{0,62}$/.test(rendered.language) ||
      typeof rendered.body !== "string" || rendered.client !== clients.has(page.route)) throw new Error("Invalid native page result for " + page.route);
    const browser = clients.has(page.route);
    const schemas = hydrationSchemas(rendered.hydrationSchemas);
    if (schemas.length && !browser) throw new Error("Hydration schemas require a client page");
    for (const schema of schemas) {
      const key = JSON.stringify(schema);
      if (!clientSchemas.some(value => JSON.stringify(value) === key)) throw new Error("Page hydration schema is unavailable in the client build");
      selectedSchemas.set(key, schema);
    }
    const styles = browser ? css.map(file => `<link rel="stylesheet" href="/${escape(file)}">`).join("") : "";
    const script = browser ? `<script type="module" src="/${escape(entry)}"></script>` : "";
    const html = `<!doctype html>\n<html lang="${escape(rendered.language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(rendered.title)}</title>${styles}${script}</head><body>${rendered.body}</body></html>\n`;
    const encoded = Buffer.from(html, "utf8");
    if (encoded.length > 8388608) throw new Error("Rendered page exceeds byte limit: " + page.route);
    await writePublic(page.file, encoded, false);
    inputs.push({ route: page.route, inputSha256: hash(bytes), inputBytes: bytes.length, client: browser, hydrationSchemas: schemas });
  }
  assets.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const json = (file, value) => writeFile(join(manifestDir, file), JSON.stringify(value, null, 2) + "\n");
  await json("assets.json", { entry, css, lazyChunks, workers, assets });
  await json("routes.json", { mode: "static", pages: pages.map(({ route, file }) => ({ path: route, file })),
    fallback: null, exclude: ["/assets/", "/api/"], methods: ["GET", "HEAD"], accepts: "text/html" });
  await json("build.json", { ...profile, mode: "static", sourceMaps, workers,
    hydrationSchemas: hydrationSchemas([...selectedSchemas.values()]) });
  await json("inputs.json", { format: 1, pages: inputs });
  if (!Array.isArray(configuration.assurance) || configuration.assurance.length !== 1) throw new Error("Static pages require one JSON assurance report");
  await copyFile(configuration.assurance[0], join(manifestDir, "assurance.json"));
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 3) throw new Error("Usage: pages.mjs CONFIGURATION.json");
  await buildPages(JSON.parse(await readFile(process.argv[2], "utf8")));
}
