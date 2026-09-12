import { createServer } from "node:http";
import { mkdir, open, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createStaticHandler } from "../../build/static-handler.mjs";

const requestLimit = 65536;
const workspaceLimit = 4194304;
const privatePath = path => ["/api", "/manifests", "/maps", "/server"].some(prefix => path === prefix || path.startsWith(prefix + "/"));
const inside = (root, path) => path === root || path.startsWith(root + sep);

async function replaceFile(path, contents) {
  const temporary = path + "." + randomUUID() + ".tmp";
  let handle;
  let replaced = false;
  try {
    handle = await open(temporary, "wx", 0o600);
    await handle.writeFile(contents, "utf8");
    await handle.sync();
    await handle.close();
    handle = null;
    await rename(temporary, path);
    replaced = true;
  } finally {
    await handle?.close();
    if (!replaced) await rm(temporary, { force: true });
  }
}

function readBody(request) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const timer = setTimeout(() => fail(408, "Request body timed out"), 10000);
    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(Object.assign(new Error(message), { status }));
      request.resume();
    };
    request.on("data", chunk => {
      if (settled) return;
      size += chunk.length;
      if (size > requestLimit) return fail(413, "Request body exceeds 64 KiB");
      chunks.push(chunk);
    });
    request.once("error", () => fail(400, "Unable to read request body"));
    request.once("aborted", () => fail(400, "Request was interrupted"));
    request.once("end", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { resolveBody(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size))); }
      catch { reject(Object.assign(new Error("Request body must be UTF-8"), { status: 400 })); }
    });
  });
}

function json(response, status, body, head = false, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  }).end(head ? undefined : body);
}

function sameOrigin(request) {
  const host = request.headers.host;
  if (typeof host !== "string" || /[\s,@/\\?#]/.test(host)) return false;
  let expected;
  try {
    const url = new URL("http://" + host);
    if (url.host !== host.toLowerCase()) return false;
    expected = url.origin;
  } catch { return false; }
  return request.headers.origin === undefined
    ? request.headers["sec-fetch-site"] !== "cross-site"
    : request.headers.origin === expected;
}

async function siteLocation(directory) {
  const requested = resolve(directory);
  const manifestPath = await realpath(join(requested, "manifests", "assets.json"));
  const location = dirname(dirname(manifestPath));
  if (manifestPath !== join(location, "manifests", "assets.json") ||
      await realpath(join(requested, "manifests", "routes.json")) !== join(location, "manifests", "routes.json")) {
    throw new Error("Static site manifests must come from the same artifact");
  }
  if (location !== await realpath(requested)) {
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    if (!Array.isArray(manifest.assets)) throw new Error("Invalid static asset manifest");
    for (const asset of manifest.assets) {
      if (typeof asset.path !== "string" || asset.path.includes("\\") ||
          asset.path.split("/").some(part => !part || part === "." || part === "..") ||
          await realpath(join(requested, "public", asset.path)) !== join(location, "public", asset.path)) {
        throw new Error("Static site files must come from the same artifact");
      }
    }
  }
  return location;
}

export async function startWorkspaceServer({ api, siteDirectory, dataFile, hostname = "127.0.0.1", port = 8081 }) {
  if (!api || ["initialWorkspace", "validateWorkspace", "applyRequest"].some(name => typeof api[name] !== "function")) {
    throw new Error("Workspace server requires its compiled Lean API");
  }
  if (!siteDirectory || !dataFile) throw new Error("Workspace server requires siteDirectory and dataFile");
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid server port");
  const location = await siteLocation(siteDirectory);
  const staticHandler = await createStaticHandler(location);
  const publicDirectory = await realpath(resolve(location, "public"));
  const requestedPublicDirectory = await realpath(resolve(siteDirectory, "public"));
  const publicPath = path => inside(publicDirectory, path) || inside(requestedPublicDirectory, path);
  const requestedFile = resolve(dataFile);
  if (publicPath(requestedFile)) throw new Error("Workspace data must be outside the public directory");
  await mkdir(dirname(requestedFile), { recursive: true });
  const parent = await realpath(dirname(requestedFile));
  const path = join(parent, basename(requestedFile));
  if (publicPath(path)) throw new Error("Workspace data must be outside the public directory");
  const validate = value => {
    if (typeof value !== "string" || Buffer.byteLength(value) > workspaceLimit) throw new Error("Workspace data exceeds its size limit");
    const error = api.validateWorkspace(value);
    if (typeof error !== "string" || error !== "") throw new Error("Invalid workspace data: " + error);
    return value;
  };
  let current;
  try {
    const information = await stat(path);
    if (!information.isFile() || information.size > workspaceLimit) throw new Error("Invalid workspace data file");
    if (publicPath(await realpath(path))) throw new Error("Workspace data must be outside the public directory");
    current = validate(new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path)));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    current = validate(api.initialWorkspace());
    await replaceFile(path, current);
  }
  let pending = Promise.resolve();
  let closing = false;
  const transaction = command => {
    const next = pending.then(async () => {
      const result = JSON.parse(api.applyRequest(current, command));
      if (!result || typeof result.ok !== "boolean" || typeof result.error !== "string" || typeof result.value !== "string") {
        throw new Error("Invalid compiled workspace response");
      }
      if (!result.ok) return { status: result.error.startsWith("conflict:") ? 409 : 422, body: JSON.stringify({ error: result.error }) };
      const updated = validate(result.value);
      await replaceFile(path, updated);
      current = updated;
      return { status: 200, body: current };
    });
    pending = next.then(() => undefined, () => undefined);
    return next;
  };
  const server = createServer({ requestTimeout: 10000, headersTimeout: 10000 }, async (request, response) => {
    try {
      if (closing) return json(response, 503, JSON.stringify({ error: "Server is stopping" }));
      let pathname;
      try {
        if (!request.url.startsWith("/") || request.url.startsWith("//")) throw new Error();
        pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
        if (/[\\\u0000-\u001f\u007f]/.test(pathname)) throw new Error();
      } catch { return json(response, 400, JSON.stringify({ error: "Invalid request path" })); }
      if (pathname !== "/api/workspace") {
        if (privatePath(pathname)) return json(response, 404, JSON.stringify({ error: "Not found" }));
        return await staticHandler(request, response);
      }
      if (request.method === "GET" || request.method === "HEAD") {
        await pending;
        return json(response, 200, current, request.method === "HEAD");
      }
      if (request.method !== "POST") {
        return json(response, 405, JSON.stringify({ error: "Method not allowed" }), false, { Allow: "GET, HEAD, POST" });
      }
      if (!sameOrigin(request)) return json(response, 403, JSON.stringify({ error: "A same-origin request is required" }));
      if (!/^application\/json(?:\s*;\s*charset=utf-8)?\s*$/i.test(request.headers["content-type"] ?? "")) {
        return json(response, 415, JSON.stringify({ error: "Content-Type must be application/json" }));
      }
      const length = request.headers["content-length"];
      if (length !== undefined && (!/^\d+$/.test(length) || Number(length) > requestLimit)) {
        return json(response, 413, JSON.stringify({ error: "Request body exceeds 64 KiB" }), false, { Connection: "close" });
      }
      const body = await readBody(request);
      const result = await transaction(body);
      json(response, result.status, result.body);
    } catch (error) {
      if (response.headersSent) response.destroy();
      else json(response, error.status ?? 500, JSON.stringify({ error: error.status ? error.message : "Unable to save the workspace" }),
        false, error.status === 413 || error.status === 408 ? { Connection: "close" } : {});
    }
  });
  server.maxHeadersCount = 64;
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(port, hostname, () => {
      server.removeListener("error", reject);
      resolveListen();
    });
  });
  const address = server.address();
  let stopped;
  return {
    address,
    url: "http://" + (hostname.includes(":") ? "[" + hostname + "]" : hostname) + ":" + address.port,
    close() {
      if (stopped) return stopped;
      closing = true;
      stopped = new Promise((resolveClose, reject) => {
        server.close(error => error ? reject(error) : resolveClose());
        server.closeIdleConnections();
      }).then(() => pending);
      return stopped;
    },
  };
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => null) === await realpath(fileURLToPath(import.meta.url))) {
  const options = { hostname: "127.0.0.1", port: 8081,
    dataFile: join(homedir(), ".local", "share", "lean-web", "workspace.json"),
    siteDirectory: process.env.LEAN_WEB_SERVER_ARTIFACT };
  const names = { "--host": "hostname", "--port": "port", "--data": "dataFile", "--site": "siteDirectory" };
  const args = process.argv.slice(2);
  for (let index = 0; index < args.length; index += 2) {
    if (!names[args[index]] || !args[index + 1]) throw new Error("Usage: server.mjs --site DIST [--host ADDRESS] [--port PORT] [--data FILE]");
    options[names[args[index]]] = args[index] === "--port" && /^\d+$/.test(args[index + 1]) ? Number(args[index + 1]) : args[index + 1];
  }
  const api = await import("./server_program.mjs");
  const server = await startWorkspaceServer({ api, ...options });
  process.stdout.write(JSON.stringify({ url: server.url, dataFile: options.dataFile }) + "\n");
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => { void server.close().catch(error => {
    process.stderr.write(error.message + "\n");
    process.exitCode = 1;
  }); });
}
