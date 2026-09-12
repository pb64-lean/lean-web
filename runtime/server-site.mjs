import { open, realpath, stat } from "node:fs/promises";
import { resolve, join, sep, extname } from "node:path";

const fail = label => { throw new Error("WEB_SERVER_SITE_" + label); };
const positive = (value, label) => Number.isSafeInteger(value) && value > 0 ? value : fail(label);
const inside = (root, path) => path.startsWith(root + sep);
const safePart = part => part && part !== "." && part !== ".." && !/[\\\u0000-\u001f\u007f]/.test(part);
const privateRoots = new Set(["api", "manifests", "maps", "server"]);
const safeFile = path => typeof path === "string" && path.split("/").every(safePart) && !privateRoots.has(path.split("/")[0]);
const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, char => "%" + char.charCodeAt(0).toString(16).toUpperCase());
const fileRoute = path => "/" + path.split("/").map(encode).join("/");
const object = (value, names) => {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(name => !names.includes(name))) fail("FIELDS");
  return value;
};
const strings = value => Array.isArray(value) && value.every(item => typeof item === "string") ? value : fail("STRINGS");
const contentTypes = { ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".map": "application/json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
  ".woff": "font/woff", ".woff2": "font/woff2", ".wasm": "application/wasm" };

async function readBounded(path, limit) {
  const handle = await open(path, "r");
  try {
    const chunks = [];
    let size = 0;
    while (size <= limit) {
      const buffer = Buffer.alloc(Math.min(8192, limit + 1 - size));
      const { bytesRead } = await handle.read(buffer);
      if (!bytesRead) return new Uint8Array(Buffer.concat(chunks, size));
      size += bytesRead;
      chunks.push(buffer.subarray(0, bytesRead));
    }
    fail("BYTE_LIMIT");
  } finally { await handle.close(); }
}

export async function loadServerSite(api, directory, options = {}) {
  if (api?.serverBridgeFormat?.() !== 1n || typeof api.serverManifestJson !== "function") fail("BRIDGE_VERSION");
  const limits = { requestBytes: 1048576, responseBytes: 8388608, targetBytes: 8192,
    targetSegments: 128, queryPairs: 100, headers: 64, headerBytes: 32768, timeoutMs: 30000, ...options.limits };
  const compiledLimits = api.serverLimitsMake(...["requestBytes", "responseBytes", "targetBytes", "targetSegments", "queryPairs", "headers", "headerBytes", "timeoutMs"]
    .map(name => BigInt(positive(limits[name], "LIMITS"))));
  if (!api.serverLimitsValid(compiledLimits)) fail("LIMITS");
  const maxAssets = positive(options.maxAssets ?? 4096, "ASSET_LIMIT");
  const totalBytes = positive(options.totalBytes ?? 67108864, "TOTAL_LIMIT");
  const manifestBytes = positive(options.manifestBytes ?? 1048576, "MANIFEST_LIMIT");
  const root = await realpath(resolve(directory));
  const publicRoot = await realpath(join(root, "public"));
  if (publicRoot !== join(root, "public") || !(await stat(publicRoot)).isDirectory()) fail("PUBLIC_PATH");
  const readJson = async name => {
    const path = await realpath(join(root, "manifests", name));
    if (!inside(root, path) || !(await stat(path)).isFile()) fail("MANIFEST_PATH");
    const decoded = api.serverManifestJson(await readBounded(path, manifestBytes), BigInt(manifestBytes), BigInt(maxAssets));
    if (!Array.isArray(decoded) || decoded.length !== 1 || typeof decoded[0] !== "string") fail("MANIFEST_JSON");
    return JSON.parse(decoded[0]);
  };
  const parseTarget = path => {
    const result = api.serverRequestValidate(compiledLimits, "GET", path, [], [], new Uint8Array());
    const values = api.serverRequestValue(result);
    if (values.length !== 1 || api.serverRequestErrors(result).length) fail("TARGET");
    return values[0];
  };
  const canonical = path => api.serverRequestTarget(parseTarget(path));
  const makeResponse = (status, headers, body = new Uint8Array()) => {
    const result = api.serverResponseValidate(compiledLimits, api.serverResponseMake(BigInt(status), headers.map(pair => pair[0]), headers.map(pair => pair[1]), body));
    const values = api.serverResponseValue(result);
    if (values.length !== 1 || api.serverResponseErrors(result).length) fail("RESPONSE");
    return values[0];
  };
  const manifest = object(await readJson("assets.json"), ["entry", "css", "lazyChunks", "workers", "assets"]);
  if (manifest.entry !== null && typeof manifest.entry !== "string") fail("ENTRY");
  const css = strings(manifest.css), lazyChunks = strings(manifest.lazyChunks);
  const workers = manifest.workers === undefined ? {} : object(manifest.workers, Object.keys(manifest.workers ?? {}));
  for (const [name, path] of Object.entries(workers)) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name) || typeof path !== "string" || !path.startsWith("/") || !path.endsWith(".mjs")) fail("WORKER");
  }
  if (!Array.isArray(manifest.assets) || !manifest.assets.length || manifest.assets.length > maxAssets) fail("ASSET_LIMIT");
  const assets = new Map(), routes = new Map();
  let total = 0;
  for (const item of manifest.assets) {
    const asset = object(item, ["path", "sha256", "bytes", "gzipBytes", "immutable"]);
    if (!safeFile(asset.path) || assets.has(asset.path) || typeof asset.immutable !== "boolean" ||
        typeof asset.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(asset.sha256) ||
        !Number.isSafeInteger(asset.bytes) || asset.bytes < 0 || !Number.isSafeInteger(asset.gzipBytes) || asset.gzipBytes < 0) fail("ASSET");
    total += asset.bytes;
    if (asset.bytes > limits.responseBytes || total > totalBytes) fail("ASSET_LIMIT");
    const route = fileRoute(asset.path);
    if (canonical(route) !== route) fail("ASSET_ROUTE");
    assets.set(asset.path, { ...asset, route });
  }
  for (const path of [...(manifest.entry === null ? [] : [manifest.entry]), ...css, ...lazyChunks]) if (!assets.has(path)) fail("ASSET_REFERENCE");
  if (css.some(path => !path.endsWith(".css")) || [...lazyChunks, ...(manifest.entry === null ? [] : [manifest.entry])]
    .some(path => !path.endsWith(".mjs") && !path.endsWith(".js"))) fail("ASSET_TYPE");
  for (const path of Object.values(workers)) if (![...assets.values()].some(asset => asset.route === path)) fail("WORKER_REFERENCE");
  const routeManifest = object(await readJson("routes.json"), ["mode", "pages", "fallback", "exclude", "methods", "accepts"]);
  const methods = strings(routeManifest.methods), exclusions = strings(routeManifest.exclude);
  if (!["spa", "static"].includes(routeManifest.mode) || routeManifest.accepts !== "text/html" || !methods.length ||
      methods.some(method => method !== "GET" && method !== "HEAD")) fail("ROUTES");
  for (const path of exclusions) if (path === "/" || !path.endsWith("/") || path.includes("?") || canonical(path) !== path ||
    !decodeURIComponent(path).split("/").slice(1, -1).every(safePart)) fail("EXCLUDE");
  const excluded = path => ["/api/", "/assets/", "/manifests/", "/maps/", "/server/", ...exclusions]
    .some(value => path === value.slice(0, -1) || path.startsWith(value));
  const pages = new Map();
  if (routeManifest.mode === "static") {
    if (routeManifest.fallback !== null || !Array.isArray(routeManifest.pages) || !routeManifest.pages.length || routeManifest.pages.length > maxAssets) fail("PAGES");
    for (const value of routeManifest.pages) {
      const page = object(value, ["path", "file"]);
      if (typeof page.path !== "string" || !page.path.endsWith("/") || page.path.includes("?") || canonical(page.path) !== page.path ||
          !safeFile(page.file) || !assets.has(page.file) || decodeURIComponent(page.path).slice(1) + "index.html" !== page.file ||
          page.path !== "/" && !decodeURIComponent(page.path).split("/").slice(1, -1).every(safePart) ||
          excluded(page.path) || pages.has(page.path)) fail("PAGE_PATH");
      pages.set(page.path, page);
    }
  } else if (routeManifest.fallback !== "index.html" || !assets.has("index.html") || Object.hasOwn(routeManifest, "pages")) fail("FALLBACK");
  let remaining = totalBytes;
  for (const asset of assets.values()) {
    const path = await realpath(join(publicRoot, asset.path));
    const info = await stat(path);
    if (!inside(publicRoot, path) || !info.isFile() || info.size !== asset.bytes) fail("ASSET_FILE");
    const body = await readBounded(path, Math.min(remaining, limits.responseBytes));
    if (body.byteLength !== asset.bytes) fail("ASSET_SIZE");
    remaining -= body.byteLength;
    routes.set(asset.route, makeResponse(200, [["content-type", contentTypes[extname(asset.path)] ?? "application/octet-stream"],
      ["cache-control", asset.immutable ? "public, max-age=31536000, immutable" : "no-cache"]], body));
  }
  const pathOf = request => api.serverRequestTarget(request).split("?")[0];
  const eligible = request => ["GET", "HEAD"].includes(api.serverRequestMethod(request));
  const assetResponse = request => eligible(request) ? routes.get(pathOf(request)) ?? null : null;
  return Object.freeze({
    entry: manifest.entry, css: Object.freeze([...css]), lazyChunks: Object.freeze([...lazyChunks]), workers: Object.freeze({ ...workers }),
    assetResponse,
    respond(request) {
      if (!eligible(request)) return makeResponse(405, [["allow", "GET, HEAD"], ["cache-control", "no-cache"]]);
      const path = pathOf(request);
      if (/[\\\u0000-\u001f\u007f]/.test(decodeURIComponent(path))) return makeResponse(400, [["cache-control", "no-cache"]]);
      const page = pages.get(path) ?? pages.get(path + "/") ?? [...pages.values()].find(page => fileRoute(page.file) === path);
      if (page) {
        const raw = api.serverRequestRawTarget(request) || api.serverRequestTarget(request);
        const queryAt = raw.indexOf("?");
        const rawPath = queryAt === -1 ? raw : raw.slice(0, queryAt);
        if (rawPath !== page.path) return makeResponse(308, [["location", page.path + (queryAt === -1 ? "" : raw.slice(queryAt))], ["cache-control", "no-cache"]]);
        return routes.get(fileRoute(page.file));
      }
      const direct = assetResponse(request);
      if (direct) return direct;
      if (routeManifest.mode === "spa") {
        const index = routes.get(path + (path.endsWith("/") ? "" : "/") + "index.html");
        if (index) return index;
        const names = api.serverRequestHeaderNames(request), values = api.serverRequestHeaderValues(request);
        const accepts = names.some((name, index) => name.toLowerCase() === "accept" && values[index].split(",").some(choice => {
          const [type, ...parameters] = choice.toLowerCase().split(";").map(part => part.trim());
          return type === "text/html" && parameters.every(parameter => !parameter.startsWith("q=") ||
            /^(?:1(?:\.0{0,3})?|0\.[0-9]{1,3})$/.test(parameter.slice(2)) && Number(parameter.slice(2)) > 0);
        }));
        if (methods.includes(api.serverRequestMethod(request)) && !excluded(path) && accepts) return routes.get("/index.html");
      }
      return null;
    },
  });
}
