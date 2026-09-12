import { spawn } from "node:child_process";
import { watch } from "node:fs";
import { chmod, cp, mkdtemp, readFile, readdir, realpath, rm, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { dirname, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { serveStatic } from "./serve.mjs";

const prefix = "/__lean_web_dev/";
const logLimit = 65536;
const clientFile = new URL("./dev-client.mjs", import.meta.url);
const styleFile = new URL("./dev.css", import.meta.url);

async function writableDirectories(directory) {
  await chmod(directory, (await stat(directory)).mode | 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) await writableDirectories(join(directory, entry.name));
  }
}

export function buildDiagnostics(output) {
  const clean = output.replace(/\x1b\[[0-9;]*m/g, "");
  const values = [];
  for (const line of clean.split("\n")) {
    const match = /^(.+\.lean):(\d+):(\d+):\s*(?:error|warning)(?:\([^)]*\))?:\s*(.*)/.exec(line);
    if (!match) continue;
    const path = match[1].replace(/^.*\.(?:lib|bin)\//, "").replace(/^lean\//, "");
    values.push({ source: "lean:///" + path, line: Number(match[2]), column: Number(match[3]), message: match[4].slice(0, 2000) });
  }
  return values.length ? values.slice(-25) : [{ source: null, message: clean.trim().slice(-4000) || "Build failed" }];
}

export function spawnManaged(command, options = {}) {
  if (!Array.isArray(command) || !command.length || command.some(value => typeof value !== "string")) throw new TypeError("A command argument array is required");
  const child = spawn(command[0], command.slice(1), { cwd: options.cwd, env: options.env ?? process.env,
    stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
  let output = "";
  let stdout = "";
  let stopping;
  const receive = (chunk, isStdout) => {
    const text = String(chunk);
    output = (output + text).slice(-logLimit);
    if (isStdout) stdout = (stdout + text).slice(-logLimit);
    try { options.onOutput?.(text); } catch {}
  };
  child.stdout.on("data", chunk => receive(chunk, true));
  child.stderr.on("data", chunk => receive(chunk, false));
  const started = new Promise((resolve, reject) => { child.once("spawn", resolve); child.once("error", reject); });
  void started.catch(() => {});
  const closed = new Promise(resolve => {
    child.once("error", error => { output = (output + error.message).slice(-logLimit); });
    child.once("close", (code, signal) => resolve({ code, signal, output, stdout }));
  });
  const signal = name => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try { process.kill(process.platform === "win32" ? child.pid : -child.pid, name); }
    catch (error) { if (error.code !== "ESRCH") throw error; }
  };
  return { child, started, closed,
    stop() {
      if (stopping) return stopping;
      stopping = (async () => {
        if (!child.pid) return closed;
        signal("SIGTERM");
        const timer = setTimeout(() => signal("SIGKILL"), options.stopTimeoutMs ?? 1500);
        try { return await closed; } finally { clearTimeout(timer); }
      })();
      return stopping;
    },
  };
}

export async function createDevelopmentServer(configuration) {
  const workspace = await realpath(configuration.workspace ?? process.env.BUILD_WORKSPACE_DIRECTORY ?? process.cwd());
  const target = configuration.target;
  if (typeof target !== "string" || !/^(?:@{1,2}[^\s/]+)?\/\/[^\s]*:[^\s]+$/.test(target)) throw new TypeError("A concrete Bazel site target is required");
  if (!Array.isArray(configuration.watch) || !configuration.watch.length) throw new TypeError("Explicit source watch paths are required");
  const bazel = configuration.bazel ?? "bazel";
  const startup = configuration.startupArguments ?? [];
  const port = configuration.port ?? 0;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new RangeError("Invalid development port");
  const directory = await mkdtemp(join(tmpdir(), "lean-web-dev-"));
  const subscribers = new Set();
  const listeners = new Set();
  const watchers = [];
  const sites = new Set();
  let state = { status: "building", attempt: 0, revision: 0, diagnostics: [] };
  let active;
  let activeBuild;
  let application;
  let building = false;
  let dirty = false;
  let closed = false;
  let buildTimer;
  let closing;
  let idle = [];
  const publish = changes => {
    state = Object.freeze({ ...state, ...changes });
    const event = "data: " + JSON.stringify(state) + "\n\n";
    for (const response of subscribers) if (!response.write(event)) response.destroy();
    for (const listener of [...listeners]) { try { listener(state); } catch {} }
  };
  const command = async arguments_ => {
    if (closed) throw new Error("Development server stopped");
    const process = spawnManaged([bazel, ...startup, ...arguments_], { cwd: workspace });
    activeBuild = process;
    try { await process.started; return await process.closed; }
    finally { if (activeBuild === process) activeBuild = undefined; }
  };
  const stopApplication = async () => {
    const previous = application;
    application = undefined;
    await previous?.stop();
  };
  const startApplication = async artifact => {
    const specification = configuration.application;
    if (!specification) return;
    let arguments_ = specification.command;
    if (specification.target) {
      const launcher = join(artifact, "application.sh");
      const result = await command(["run", specification.target, "--script_path=" + launcher, "--", ...(specification.arguments ?? [])]);
      if (result.code !== 0) throw new Error(result.output);
      arguments_ = ["/usr/bin/env", "bash", launcher];
    }
    await stopApplication();
    let ready;
    const readiness = new Promise(resolve => { ready = resolve; });
    let output = "";
    const pattern = specification.readyPattern ? new RegExp(specification.readyPattern) : null;
    const process = spawnManaged(arguments_, { cwd: workspace, stopTimeoutMs: specification.stopTimeoutMs,
      env: { ...globalThis.process.env, ...specification.environment, LEAN_WEB_DEV_ARTIFACT: artifact },
      onOutput(text) { output = (output + text).slice(-logLimit); if (pattern?.test(output)) ready(); },
    });
    application = process;
    try {
      await process.started;
      if (pattern) {
        let timer;
        try {
          await Promise.race([readiness, process.closed.then(result => { throw new Error(result.output || "Application server exited before readiness"); }),
            new Promise((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Application server readiness timed out")), specification.readyTimeoutMs ?? 5000); })]);
        } finally { clearTimeout(timer); }
      }
      void process.closed.then(result => {
        if (!closed && application === process) publish({ status: "error", diagnostics: buildDiagnostics(result.output || "Application server exited") });
      });
    } catch (error) { await stopApplication(); throw error; }
  };
  const retire = async site => {
    site.retired = true;
    if (site.requests === 0 && sites.delete(site)) { await site.server.close(); await rm(site.directory, { recursive: true, force: true }); }
  };
  const runBuilds = async () => {
    if (building || closed) return;
    building = true;
    try {
      while (dirty && !closed) {
        dirty = false;
        publish({ status: "building", attempt: state.attempt + 1, diagnostics: [] });
        let pending;
        let snapshot;
        try {
          const targets = [target, ...(configuration.application?.target ? [configuration.application.target] : [])];
          const result = await command(["build", "--lockfile_mode=error", "--color=no", "--curses=no", ...targets]);
          if (result.code !== 0) throw new Error(result.output);
          const outputs = await command(["cquery", target, "--output=files", "--color=no", "--curses=no"]);
          if (outputs.code !== 0) throw new Error(outputs.output);
          const paths = outputs.stdout.trim().split("\n").filter(Boolean);
          if (paths.length !== 1) throw new Error("Development site target must produce one directory");
          const artifact = resolve(workspace, paths[0]);
          if (!(await stat(artifact)).isDirectory()) throw new Error("Development site target must produce a static site directory");
          snapshot = join(directory, "build-" + state.attempt);
          await cp(artifact, snapshot, { recursive: true, dereference: true });
          await writableDirectories(snapshot);
          const metadata = JSON.parse(await readFile(join(snapshot, "manifests/build.json"), "utf8"));
          if (!Array.isArray(metadata.sourceMaps ?? []) || (metadata.sourceMaps ?? []).some(map =>
            typeof map.path !== "string" || typeof map.published !== "boolean" || map.path.includes("\\") ||
            map.path.split("/").some(part => !part || part === "." || part === "..") ||
            (!map.published && !map.path.startsWith("maps/")))) throw new Error("Invalid development source map manifest");
          const maps = new Map((metadata.sourceMaps ?? []).filter(map => !map.published).map(map => [map.path.replace(/^maps\//, "/"), map.path]));
          const server = await serveStatic(snapshot);
          pending = { directory: snapshot, server, maps, requests: 0, retired: false, revision: state.revision + 1 };
          sites.add(pending);
          await startApplication(snapshot);
          if (closed) { await retire(pending); break; }
          const previous = active;
          active = pending;
          pending = undefined;
          publish({ status: "ready", revision: active.revision, diagnostics: [] });
          if (previous) await retire(previous);
        } catch (error) {
          if (pending) await retire(pending);
          else if (snapshot && active?.directory !== snapshot) await rm(snapshot, { recursive: true, force: true });
          if (!closed) publish({ status: "error", diagnostics: buildDiagnostics(String(error?.message ?? error)) });
        }
      }
    } finally {
      building = false;
      const waiting = idle; idle = [];
      for (const resolve of waiting) resolve(state);
    }
  };
  const queueBuild = () => {
    if (closed) return;
    dirty = true;
    clearTimeout(buildTimer);
    buildTimer = setTimeout(() => void runBuilds(), configuration.debounceMs ?? 50);
  };
  const server = createServer(async (request, response) => {
    let site;
    try {
      const path = new URL(request.url, "http://localhost").pathname;
      if (!["GET", "HEAD"].includes(request.method)) { response.writeHead(405).end(); return; }
      if (path === prefix + "events") {
        if (request.method !== "GET" || subscribers.size >= 128) { response.writeHead(503).end(); return; }
        response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
        subscribers.add(response);
        response.write("data: " + JSON.stringify(state) + "\n\n");
        response.once("close", () => subscribers.delete(response));
        return;
      }
      if (path === prefix + "state") { response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(state)); return; }
      if (path === prefix + "client.mjs" || path === prefix + "style.css") {
        response.writeHead(200, { "Content-Type": path.endsWith(".mjs") ? "text/javascript" : "text/css", "Cache-Control": "no-store" }).end(await readFile(path.endsWith(".mjs") ? clientFile : styleFile));
        return;
      }
      site = active;
      const injection = `<script type="module" src="${prefix}client.mjs?revision=${site?.revision ?? 0}"></script>`;
      if (!site) { response.writeHead(503, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(`<!doctype html><html><head>${injection}</head><body><p>Waiting for a successful build.</p></body></html>`); return; }
      site.requests++;
      if (path.startsWith(prefix + "maps/")) {
        const map = site.maps.get("/" + path.slice((prefix + "maps/").length));
        if (!map) { response.writeHead(404).end(); return; }
        response.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(await readFile(join(site.directory, map)));
        return;
      }
      const upstream = await fetch(site.server.url + request.url, { method: request.method, headers: { Accept: request.headers.accept ?? "*/*" } });
      const headers = Object.fromEntries(upstream.headers);
      delete headers["content-length"];
      headers["cache-control"] = "no-store";
      if (site.maps.has(path + ".map")) headers.sourcemap = prefix + "maps" + path + ".map";
      if ((headers["content-type"] ?? "").startsWith("text/html") && request.method === "GET") {
        const html = await upstream.text();
        response.writeHead(upstream.status, headers).end(html.replace(/<\/head\s*>/i, injection + "</head>"));
      } else {
        response.writeHead(upstream.status, headers);
        if (upstream.body) await new Promise((resolve, reject) => { const body = Readable.fromWeb(upstream.body); body.on("error", reject); response.on("close", resolve); body.pipe(response); });
        else response.end();
      }
    } catch { if (!response.headersSent) response.writeHead(500).end("Development preview failed"); else response.destroy(); }
    finally { if (site) { site.requests--; if (site.retired) await retire(site); } }
  });
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
    for (const input of configuration.watch) {
      const path = resolve(workspace, input);
      if (path !== workspace && !path.startsWith(workspace + sep)) throw new Error("Watch paths must be within the workspace");
      const directoryWatch = (await stat(path)).isDirectory();
      const root = directoryWatch ? path : dirname(path);
      const watcher = watch(root, { recursive: directoryWatch }, (_event, name) => {
        if (!name) { queueBuild(); return; }
        const relativeName = String(name);
        if (relativeName.split(/[\\/]/).some(part => part === ".git" || part === ".lake" || part === "node_modules" || part.startsWith("bazel-"))) return;
        if (directoryWatch || resolve(root, relativeName) === path) queueBuild();
      });
      watcher.on("error", error => publish({ status: "error", diagnostics: buildDiagnostics(error.message) }));
      watchers.push(watcher);
    }
  } catch (error) {
    for (const watcher of watchers) watcher.close();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
  queueBuild();
  return Object.freeze({
    url: `http://127.0.0.1:${server.address().port}`,
    get state() { return state; },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    rebuild() { if (closed) return Promise.resolve(state); const result = new Promise(resolve => idle.push(resolve)); queueBuild(); return result; },
    close() {
      if (closing) return closing;
      closed = true;
      clearTimeout(buildTimer);
      for (const watcher of watchers) watcher.close();
      closing = (async () => {
        await activeBuild?.stop();
        await stopApplication();
        if (building) await new Promise(resolve => idle.push(resolve));
        for (const response of subscribers) response.end();
        subscribers.clear();
        await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
        for (const site of [...sites]) { await site.server.close(); sites.delete(site); }
        await rm(directory, { recursive: true, force: true });
        publish({ status: "stopped" });
        const waiting = idle; idle = []; for (const resolve of waiting) resolve(state);
        listeners.clear();
      })();
      return closing;
    },
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [configurationFile, port] = process.argv.slice(2);
  if (!configurationFile) throw new Error("Usage: dev.mjs CONFIGURATION.json [PORT]");
  const configuration = JSON.parse(await readFile(configurationFile, "utf8"));
  if (port !== undefined) configuration.port = Number(port);
  const server = await createDevelopmentServer(configuration);
  console.log(server.url);
  server.subscribe(state => { if (state.status === "error") console.error(state.diagnostics.map(value => value.message).join("\n")); });
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void server.close());
}
