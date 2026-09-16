import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { ABI_VERSION, VIEW_FORMAT, WORD_BITS } from "../../../runtime/version.mjs";
import { hydrationSchemas, type HydrationSchema } from "./formats.mjs";

export interface RenderPageConfiguration {
  route: string;
  input: string;
  renderer: string;
  output: string;
}

export interface PageInput {
  route: string;
  result: string;
}

export interface BuildPagesConfiguration {
  pages: PageInput[];
  output: string;
  profile: string;
  clientRoutes?: string[];
  clientSite?: string;
  publicAssets?: { from: string; to: string }[];
}

export interface StaticAsset {
  path: string;
  sha256: string;
  bytes: number;
  immutable: boolean;
}

export interface AssetManifest {
  entry: string | null;
  bootstrap?: string | null;
  css: string[];
  lazyChunks: string[];
  workers?: { [name: string]: string };
  assets: StaticAsset[];
}

interface SourceMap {
  path: string;
  published: boolean;
}

interface CompilerProfile {
  leanRevision: string;
  [name: string]: unknown;
}

export interface BuildManifest extends CompilerProfile {
  runtimeAbi: number;
  viewFormat: number;
  wordBits: number;
  hydrationSchemas: HydrationSchema[];
  sourceMaps?: SourceMap[];
}

export interface RenderedPage {
  format: 1;
  route: string;
  title: string;
  language: string;
  body: string;
  client: boolean;
  hydrationSchemas: HydrationSchema[];
}

export interface RenderedPageOutput {
  rendered: RenderedPage;
  inputSha256: string;
  inputBytes: number;
}

interface PageGenerationInput {
  route: string;
  inputSha256: string;
  inputBytes: number;
  client: boolean;
  hydrationSchemas: HydrationSchema[];
}

export interface InputManifest {
  format: 1;
  pages: PageGenerationInput[];
}

const environment = Object.freeze({ LANG: "C.UTF-8", LC_ALL: "C.UTF-8", TZ: "UTC", SOURCE_DATE_EPOCH: "0" });
const reserved = new Set(["api", "assets", "manifests", "maps", "server"]);
const hash = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const escape = (text: string): string => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const encode = (text: string): string => encodeURIComponent(text).replace(/[!'()*]/g, character => "%" + character.charCodeAt(0).toString(16).toUpperCase());

export function canonicalPageRoute(raw: unknown): Readonly<{ route: string; file: string }> {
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

function relativeFile(value: unknown): string {
  if (typeof value !== "string" || value.startsWith("/") || value.includes("\\") || /[\u0000-\u001f\u007f]/.test(value) ||
      value.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Invalid static output path");
  return value;
}

async function readWithin(directory: string, file: string): Promise<Buffer> {
  const root = resolve(directory);
  const path = resolve(root, relativeFile(file));
  if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) throw new Error("Static asset is outside its declared directory");
  return readFile(path);
}

export async function renderPage(configuration: RenderPageConfiguration): Promise<void> {
  const { route } = canonicalPageRoute(configuration.route);
  const input = resolve(configuration.input);
  if ((await stat(input)).size > 1048576) throw new Error("Static page input exceeds byte limit: " + route);
  const bytes = await readFile(input);
  if (bytes.length > 1048576) throw new Error("Static page input exceeds byte limit: " + route);
  try { JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)); }
  catch { throw new Error("Static page input must be UTF-8 JSON: " + route); }
  let rendered: { [field in keyof RenderedPage]?: unknown } | null;
  try { rendered = JSON.parse(execFileSync(resolve(configuration.renderer), [input, route], { encoding: "utf8", env: environment, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16777216 })); }
  catch (error) {
    const failure = error as Error & { stderr?: string | Buffer };
    throw new Error("Native page renderer failed for " + route + ": " + String(failure.stderr ?? failure.message).slice(-2000));
  }
  if (!rendered || rendered.format !== 1 || rendered.route !== route ||
    Object.keys(rendered).some(key => !["format", "route", "title", "language", "body", "client", "hydrationSchemas"].includes(key)) ||
    typeof rendered.title !== "string" || typeof rendered.language !== "string" || !/^[A-Za-z][A-Za-z0-9-]{0,62}$/.test(rendered.language) ||
    typeof rendered.body !== "string" || typeof rendered.client !== "boolean") throw new Error("Invalid native page result for " + route);
  const schemas = hydrationSchemas(rendered.hydrationSchemas);
  rendered.hydrationSchemas = schemas;
  if (schemas.length && !rendered.client) throw new Error("Hydration schemas require a client page");
  await mkdir(dirname(resolve(configuration.output)), { recursive: true });
  await writeFile(configuration.output, JSON.stringify({ rendered, inputSha256: hash(bytes), inputBytes: bytes.length }) + "\n");
}

export async function buildPages(configuration: BuildPagesConfiguration): Promise<void> {
  if (!Array.isArray(configuration.pages) || configuration.pages.length < 1 || configuration.pages.length > 10000) throw new Error("Static generation requires a finite nonempty page list");
  const output = resolve(configuration.output);
  await mkdir(output, { recursive: true });
  if ((await readdir(output)).length) throw new Error("Static page output directory must be empty");
  const profile = JSON.parse(execFileSync(resolve(configuration.profile), [], { encoding: "utf8", env: environment, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 65536 })) as CompilerProfile;
  const pages = configuration.pages.map(page => ({ ...canonicalPageRoute(page.route), result: resolve(page.result) })).sort((a, b) => a.route < b.route ? -1 : a.route > b.route ? 1 : 0);
  const declared = new Set(pages.map(page => page.route));
  if (declared.size !== pages.length) throw new Error("Static page routes overlap after canonicalization");
  const clients = new Set((configuration.clientRoutes ?? []).map(route => canonicalPageRoute(route).route));
  if ([...clients].some(route => !declared.has(route)) || (clients.size && !configuration.clientSite)) throw new Error("Client routes require declared pages and a client site");
  const publicDir = join(output, "public");
  const manifestDir = join(output, "manifests");
  await mkdir(publicDir, { recursive: true });
  await mkdir(manifestDir, { recursive: true });
  const occupied = new Set<string>();
  const assets: StaticAsset[] = [];
  const writePublic = async (file: string, bytes: Uint8Array, immutable: boolean): Promise<void> => {
    relativeFile(file);
    if ([...occupied].some(path => path === file || path.startsWith(file + "/") || file.startsWith(path + "/"))) throw new Error("Conflicting static output path: " + file);
    occupied.add(file);
    await mkdir(dirname(join(publicDir, file)), { recursive: true });
    await writeFile(join(publicDir, file), bytes);
    assets.push({ path: file, sha256: hash(bytes), bytes: bytes.length, immutable });
  };
  let entry: string | null = null;
  let bootstrap: string | null = null;
  let css: string[] = [];
  let lazyChunks: string[] = [];
  let workers: { [name: string]: string } = {};
  let sourceMaps: SourceMap[] = [];
  let clientSchemas: HydrationSchema[] = [];
  if (configuration.clientSite) {
    const site = resolve(configuration.clientSite);
    const manifest = JSON.parse(await readFile(join(site, "manifests/assets.json"), "utf8")) as AssetManifest;
    const build = JSON.parse(await readFile(join(site, "manifests/build.json"), "utf8")) as BuildManifest;
    if (build.leanRevision !== profile.leanRevision || build.runtimeAbi !== ABI_VERSION || build.viewFormat !== VIEW_FORMAT || build.wordBits !== WORD_BITS) throw new Error("Client and page rendering profiles disagree");
    clientSchemas = hydrationSchemas(build.hydrationSchemas);
    if (!Array.isArray(manifest.assets) || !Array.isArray(manifest.css) || !Array.isArray(manifest.lazyChunks) || typeof manifest.entry !== "string") throw new Error("Invalid client asset manifest");
    entry = relativeFile(manifest.entry);
    if (manifest.bootstrap !== undefined && manifest.bootstrap !== null) bootstrap = relativeFile(manifest.bootstrap);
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
    if (![entry, ...(bootstrap ? [bootstrap] : []), ...css, ...lazyChunks, ...Object.values(workers).map(path => path.slice(1))].every(file => occupied.has(file))) throw new Error("Client entry references an undeclared asset");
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
  const inputs: PageGenerationInput[] = [];
  const selectedSchemas = new Map<string, HydrationSchema>();
  for (const page of pages) {
    const { rendered, inputSha256, inputBytes } = JSON.parse(await readFile(page.result, "utf8")) as RenderedPageOutput;
    const browser = clients.has(page.route);
    if (rendered.route !== page.route || rendered.client !== browser) throw new Error("Invalid native page result for " + page.route);
    const schemas = rendered.hydrationSchemas;
    for (const schema of schemas) {
      const key = JSON.stringify(schema);
      if (!clientSchemas.some(value => JSON.stringify(value) === key)) throw new Error("Page hydration schema is unavailable in the client build");
      selectedSchemas.set(key, schema);
    }
    const styles = browser ? css.map(file => `<link rel="stylesheet" href="/${escape(file)}">`).join("") : "";
    const script = browser ? `<script type="module" src="/${escape(entry!)}"></script>` : "";
    const html = `<!doctype html>\n<html lang="${escape(rendered.language)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(rendered.title)}</title>${styles}${script}</head><body>${rendered.body}</body></html>\n`;
    const encoded = Buffer.from(html, "utf8");
    if (encoded.length > 8388608) throw new Error("Rendered page exceeds byte limit: " + page.route);
    await writePublic(page.file, encoded, false);
    inputs.push({ route: page.route, inputSha256, inputBytes, client: browser, hydrationSchemas: schemas });
  }
  assets.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const json = (file: string, value: unknown): Promise<void> => writeFile(join(manifestDir, file), JSON.stringify(value, null, 2) + "\n");
  await json("assets.json", { entry, bootstrap, css, lazyChunks, workers, assets });
  await json("routes.json", { mode: "static", pages: pages.map(({ route, file }) => ({ path: route, file })),
    fallback: null, exclude: ["/assets/", "/api/"], methods: ["GET", "HEAD"], accepts: "text/html" });
  await json("build.json", { ...profile, mode: "static", sourceMaps, workers,
    hydrationSchemas: hydrationSchemas([...selectedSchemas.values()]) });
  await json("inputs.json", { format: 1, pages: inputs });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === "render" && args.length === 4) {
    const [renderer, input, route, output] = args;
    await renderPage({ renderer, input, route, output });
  } else if (mode === "assemble" && args.length === 1) {
    await buildPages(JSON.parse(await readFile(args[0], "utf8")) as BuildPagesConfiguration);
  } else throw new Error("Usage: pages.mjs render RENDERER INPUT ROUTE OUTPUT | assemble CONFIGURATION.json");
}
