import { createServer } from "node:http";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const contentTypes = {
  ".html": "text/html; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".avif": "image/avif", ".woff": "font/woff", ".woff2": "font/woff2", ".wasm": "application/wasm",
};

export async function serveStatic(directory, options = {}) {
  const location = directory instanceof URL ? fileURLToPath(directory) : directory;
  const root = await realpath(resolve(location, "public"));
  const routes = JSON.parse(await readFile(resolve(location, "manifests/routes.json"), "utf8"));
  const manifest = JSON.parse(await readFile(resolve(location, "manifests/assets.json"), "utf8"));
  if (!["spa", "static"].includes(routes.mode) || (routes.mode === "spa" ? routes.fallback !== "index.html" : routes.fallback !== null) ||
      !Array.isArray(routes.exclude) || !routes.exclude.every(path => typeof path === "string" && path.startsWith("/")) ||
      !Array.isArray(routes.methods) || routes.methods.some(method => !["GET", "HEAD"].includes(method)) ||
      routes.accepts !== "text/html") throw new Error("Unsupported static route manifest");
  const assets = new Map();
  if (!Array.isArray(manifest.assets)) throw new Error("Unsupported static asset manifest");
  for (const asset of manifest.assets) {
    if (typeof asset.path !== "string" || asset.path.includes("\\") ||
        asset.path.split("/").some(part => !part || part === "." || part === "..") ||
        typeof asset.immutable !== "boolean" || assets.has(asset.path)) {
      throw new Error("Unsupported static asset manifest");
    }
    assets.set(asset.path, asset.immutable);
  }
  const immutable = new Set([...assets].filter(([, value]) => value).map(([path]) => resolve(root, path)));
  const pages = new Map();
  const pageFiles = new Map();
  if (routes.mode === "static") {
    if (!Array.isArray(routes.pages) || !routes.pages.length) throw new Error("Unsupported static page manifest");
    for (const page of routes.pages) {
      let decoded;
      try { decoded = decodeURIComponent(page.path); } catch { throw new Error("Invalid static page path"); }
      const canonical = decoded.split("/").map(segment => encodeURIComponent(segment).replace(/[!'()*]/g,
        character => "%" + character.charCodeAt(0).toString(16).toUpperCase())).join("/");
      if (typeof page.path !== "string" || !page.path.startsWith("/") || !page.path.endsWith("/") ||
          page.path !== canonical || /[?#]/.test(page.path) || /[\\\u0000-\u001f\u007f]/.test(decoded) || /%2f|%5c/i.test(page.path) ||
          decoded.split("/").slice(1, -1).some(part => !part || part === "." || part === "..") ||
          page.file !== decoded.slice(1) + "index.html" || !assets.has(page.file) || pages.has(decoded) ||
          routes.exclude.some(prefix => decoded === prefix.replace(/\/$/, "") || decoded.startsWith(prefix))) throw new Error("Invalid static page mapping");
      pages.set(decoded, page);
      pageFiles.set("/" + page.file, page);
    }
  }
  const inside = path => path.startsWith(root + sep);
  const excluded = path => assets.has(path.slice(1)) ||
    routes.exclude.some(prefix => path === prefix.replace(/\/$/, "") || path.startsWith(prefix));
  const acceptsHtml = request => String(request.headers.accept ?? "").split(",").some(value => {
    const [type, ...parameters] = value.trim().split(";");
    if (type.trim().toLowerCase() !== routes.accepts) return false;
    const quality = parameters.map(parameter => parameter.trim()).find(parameter => /^q=/i.test(parameter));
    return quality === undefined || Number(quality.slice(2)) > 0;
  });
  const find = async pathname => {
    let file = resolve(root, "." + pathname);
    if (file !== root && !inside(file)) return { forbidden: true };
    try {
      if ((await stat(file)).isDirectory()) file = resolve(file, "index.html");
      const cacheImmutable = immutable.has(file);
      file = await realpath(file);
      if (!inside(file)) return { forbidden: true };
      if (!(await stat(file)).isFile()) return null;
      return { file, cacheImmutable };
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
      throw error;
    }
  };
  const server = createServer(async (request, response) => {
    try {
      options.onRequest?.(request.url);
      if (!["GET", "HEAD"].includes(request.method)) {
        response.writeHead(405, { Allow: "GET, HEAD" }).end();
        return;
      }
      let pathname;
      let url;
      try { url = new URL(request.url, "http://localhost"); pathname = decodeURIComponent(url.pathname); }
      catch { response.writeHead(400).end("Invalid path"); return; }
      if (pathname.includes("\0") || pathname.includes("\\")) {
        response.writeHead(400).end("Invalid path");
        return;
      }
      let page;
      if (routes.mode === "static") {
        if (/%2f|%5c/i.test(url.pathname)) { response.writeHead(400).end("Invalid path"); return; }
        page = pages.get(pathname) ?? pages.get(pathname + "/") ?? pageFiles.get(pathname);
        if (page && url.pathname !== page.path) {
          response.writeHead(308, { Location: page.path + url.search, "Cache-Control": "no-cache" }).end();
          return;
        }
      }
      let found = await find(page ? "/" + page.file : pathname);
      if (!found && routes.mode === "spa" && routes.methods.includes(request.method) && !excluded(pathname) && acceptsHtml(request)) {
        found = await find("/" + routes.fallback);
      }
      if (!found || found.forbidden) {
        response.writeHead(found?.forbidden ? 403 : 404).end("Not found");
        return;
      }
      const body = await readFile(found.file);
      response.writeHead(200, {
        "Content-Type": contentTypes[extname(found.file)] ?? "application/octet-stream",
        "Content-Length": body.length,
        "Cache-Control": found.cacheImmutable ? "public, max-age=31536000, immutable" : "no-cache",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": options.csp ?? "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'",
      }).end(request.method === "HEAD" ? undefined : body);
    } catch {
      if (!response.headersSent) response.writeHead(500).end("Unable to serve this request");
      else response.destroy();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, options.hostname ?? "127.0.0.1", resolve);
  });
  return {
    url: `http://${options.hostname ?? "127.0.0.1"}:${server.address().port}`,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [directory, port = "8080", ...extra] = process.argv.slice(2);
  if (!directory || extra.length || !/^\d+$/.test(port) || Number(port) > 65535) {
    throw new Error("Usage: serve.mjs DIST_DIRECTORY [PORT]");
  }
  const server = await serveStatic(directory, { port: Number(port) });
  console.log(server.url);
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void server.close());
}
