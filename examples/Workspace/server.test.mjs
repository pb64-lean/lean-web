import assert from "node:assert/strict";
import { request } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as api from "./server_program.mjs";

const siteDirectory = fileURLToPath(new URL("./dist", import.meta.url));
const executable = fileURLToPath(new URL("./Server/main", import.meta.url));

async function startWorkspaceServer({ siteDirectory, dataFile, port = 0, hostname = "127.0.0.1",
  program = executable, environment = process.env }) {
  const child = spawn(program, [...(siteDirectory === undefined ? [] : ["--site", siteDirectory]), "--host", hostname,
    "--port", String(port), "--data", dataFile], { stdio: ["ignore", "pipe", "pipe"], env: environment });
  let output = "", errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error("Server startup timed out: " + errors)); }, 15000);
    child.once("error", error => { clearTimeout(timer); reject(error); });
    child.once("exit", code => { clearTimeout(timer); reject(new Error("Server exited " + code + ": " + errors)); });
    child.stdout.on("data", chunk => {
      output += chunk;
      if (output.includes("\n")) {
        clearTimeout(timer);
        try { resolve(JSON.parse(output.split("\n")[0]).url); } catch (error) { child.kill("SIGKILL"); reject(error); }
      }
    });
  });
  let stopped;
  return { url, close() {
    return stopped ??= (async () => {
      if (child.exitCode === null && child.signalCode === null) {
        const done = once(child, "exit");
        child.kill("SIGTERM");
        const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
        try { await done; } finally { clearTimeout(timer); }
      }
      assert.equal(child.exitCode, 0, errors);
      assert.equal(errors, "");
    })();
  } };
}

async function fixture(run, initial) {
  const directory = await mkdtemp(join(tmpdir(), "lean-workspace-"));
  const dataFile = join(directory, "private", "workspace.json");
  const options = { api, siteDirectory, dataFile, port: 0 };
  if (initial !== undefined) {
    await mkdir(join(directory, "private"));
    await writeFile(dataFile, JSON.stringify(initial));
  }
  let server = await startWorkspaceServer(options);
  try {
    await run({ directory, dataFile, options, get server() { return server; },
      async restart() { await server.close(); server = await startWorkspaceServer(options); } });
  } finally { await server.close(); await rm(directory, { recursive: true, force: true }); }
}

async function workspace(server) {
  const response = await fetch(server.url + "/api/workspace");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  return response.json();
}

const command = (state, kind, item) => ({ kind, expectedRevision: state.revision, item });
const draft = (state, title = "Prepare the customer interview") => ({ ...state.items[0], id: "0", title, status: "backlog", due: "2026-10-02" });
const send = (server, body, headers = {}) => fetch(server.url + "/api/workspace", {
  method: "POST", headers: { "content-type": "application/json", ...headers },
  body: typeof body === "string" || body instanceof Uint8Array ? body : JSON.stringify(body),
});

test("native server finds its declared site without a site argument", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-workspace-default-site-"));
  let server;
  try {
    const environment = { ...process.env };
    delete environment.LEAN_WEB_SERVER_ARTIFACT;
    server = await startWorkspaceServer({ dataFile: join(directory, "workspace.json"), environment });
    const page = await fetch(server.url + "/");
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Harbor/);
    assert.deepEqual(await workspace(server), JSON.parse(api.initialWorkspace()));
  } finally {
    await server?.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test("compiled Lean mutations persist create, update, delete, and restore across a restart", async () => {
  await fixture(async f => {
    let state = await workspace(f.server);
    assert.deepEqual(state, JSON.parse(api.initialWorkspace()));
    assert.equal(api.validateWorkspace(await readFile(f.dataFile, "utf8")), "");
    assert.equal((await stat(f.dataFile)).mode & 0o777, 0o600);
    const nextId = state.nextId;
    let response = await send(f.server, command(state, "create", draft(state)), { origin: f.server.url });
    assert.equal(response.status, 200);
    state = await response.json();
    const created = state.items.find(item => item.id === nextId);
    assert.equal(created.title, "Prepare the customer interview");
    assert.equal(state.revision, "1");
    const edited = { ...created, title: "Share the customer interview", status: "review", assignee: "Jules" };
    response = await send(f.server, command(state, "update", edited));
    assert.equal(response.status, 200);
    state = await response.json();
    assert.deepEqual(state.items.find(item => item.id === created.id), edited);
    response = await send(f.server, command(state, "delete", edited));
    assert.equal(response.status, 200);
    state = await response.json();
    assert(!state.items.some(item => item.id === created.id));
    response = await send(f.server, command(state, "restore", edited));
    assert.equal(response.status, 200);
    state = await response.json();
    assert.equal(state.revision, "4");
    assert.deepEqual(state.items.find(item => item.id === created.id), edited);
    assert.match(state.activity[0].text, /Restored/);
    assert.deepEqual(JSON.parse(await readFile(f.dataFile, "utf8")), state);
    await f.restart();
    assert.deepEqual(await workspace(f.server), state);
    assert.deepEqual(await readdir(join(f.directory, "private")), ["workspace.json"]);
  });
});

test("simultaneous writes use the same serialized revision check", async () => {
  await fixture(async f => {
    const before = await workspace(f.server);
    const responses = await Promise.all([
      send(f.server, command(before, "create", draft(before, "First concurrent edit"))),
      send(f.server, command(before, "create", draft(before, "Second concurrent edit"))),
    ]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
    const failed = await responses.find(response => response.status === 409).json();
    assert.match(failed.error, /^conflict:/);
    const state = await workspace(f.server);
    assert.equal(state.revision, "1");
    assert.equal(state.items.length, before.items.length + 1);
    assert.deepEqual(JSON.parse(await readFile(f.dataFile, "utf8")), state);
  });
});

test("a full workspace with maximum escaped descriptions remains editable and durable", async () => {
  const initial = JSON.parse(api.initialWorkspace());
  const template = initial.items[0];
  initial.items = Array.from({ length: 200 }, (_, index) => ({ ...template,
    id: String(index + 1), title: "Detailed task " + (index + 1), description: "\\\n".repeat(1000) }));
  initial.nextId = "201";
  const encoded = JSON.stringify(initial);
  assert(Buffer.byteLength(encoded) > 262144);
  assert(Buffer.byteLength(JSON.stringify({ ok: true, value: encoded, error: "" })) > 1048576);
  assert.equal(api.validateWorkspace(encoded), "");
  await fixture(async f => {
    const changed = { ...initial.items[199], title: "Finish the detailed review", status: "review" };
    const body = JSON.stringify(command(initial, "update", changed));
    assert(Buffer.byteLength(body) < 65536);
    const response = await send(f.server, body);
    const state = await response.json();
    assert.equal(response.status, 200, state.error);
    assert.equal(state.revision, "1");
    assert.equal(state.items.length, 200);
    assert.deepEqual(state.items[199], changed);
    assert.deepEqual(JSON.parse(await readFile(f.dataFile, "utf8")), state);
    await f.restart();
    assert.deepEqual(await workspace(f.server), state);
    const extra = await send(f.server, command(state, "create", draft(state)));
    assert.equal(extra.status, 422);
    assert.deepEqual(await workspace(f.server), state);
  }, initial);
});

test("invalid input and cross-origin writes preserve the saved workspace", async () => {
  await fixture(async f => {
    const before = await workspace(f.server);
    const saved = await readFile(f.dataFile, "utf8");
    for (const body of ["{", "null", {}, { ...command(before, "create", draft(before)), extra: true },
      command(before, "create", { ...draft(before), title: "" }),
      command(before, "create", { ...draft(before), due: "2026-02-30" }),
      command(before, "create", { ...draft(before), project: "42" }),
      command(before, "reset", draft(before))]) {
      const response = await send(f.server, body);
      assert.equal(response.status, 422);
      assert.equal(typeof (await response.json()).error, "string");
    }
    let response = await send(f.server, command(before, "create", draft(before)), { origin: "https://other.example" });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    response = await send(f.server, command(before, "create", draft(before)), { origin: "null" });
    assert.equal(response.status, 403);
    response = await send(f.server, command(before, "create", draft(before)), { "sec-fetch-site": "cross-site" });
    assert.equal(response.status, 403);
    response = await send(f.server, "{}", { "content-type": "text/plain" });
    assert.equal(response.status, 415);
    response = await send(f.server, new Uint8Array([0xc3, 0x28]));
    assert.equal(response.status, 400);
    response = await send(f.server, " ".repeat(65537));
    assert.equal(response.status, 413);
    response = await fetch(f.server.url + "/api/workspace", { method: "DELETE" });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET, HEAD, POST");
    assert.deepEqual(await workspace(f.server), before);
    assert.equal(await readFile(f.dataFile, "utf8"), saved);
  });
});

test("chunked request bodies are bounded without requiring Content-Length", async () => {
  await fixture(async f => {
    const before = await workspace(f.server);
    const status = await new Promise((resolveStatus, reject) => {
      const outgoing = request(f.server.url + "/api/workspace", { method: "POST", headers: { "content-type": "application/json" } }, response => {
        response.resume();
        response.once("end", () => resolveStatus(response.statusCode));
      });
      outgoing.once("error", reject);
      outgoing.write(" ".repeat(32768));
      outgoing.end(" ".repeat(32769));
    });
    assert.equal(status, 413);
    assert.deepEqual(await workspace(f.server), before);
  });
});

test("file replacement failures leave the running state unchanged and allow a later retry", async () => {
  await fixture(async f => {
    const before = await workspace(f.server);
    const backup = f.dataFile + ".backup";
    await rename(f.dataFile, backup);
    await mkdir(f.dataFile);
    const response = await send(f.server, command(before, "create", draft(before)));
    assert.equal(response.status, 500);
    assert.deepEqual(await workspace(f.server), before);
    assert.deepEqual(JSON.parse(await readFile(backup, "utf8")), before);
    assert(!(await readdir(join(f.directory, "private"))).some(name => name.endsWith(".tmp")));
    await rm(f.dataFile, { recursive: true });
    await rename(backup, f.dataFile);
    const retry = await send(f.server, command(before, "create", draft(before)));
    assert.equal(retry.status, 200);
    assert.equal((await workspace(f.server)).revision, "1");
  });
});

test("startup rejects damaged files without changing their contents", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-workspace-invalid-"));
  const dataFile = join(directory, "workspace.json");
  try {
    for (const content of ["not json", "{}", Buffer.from([0xc3, 0x28])]) {
      await writeFile(dataFile, content);
      await assert.rejects(startWorkspaceServer({ api, siteDirectory, dataFile, port: 0 }));
      assert.deepEqual(await readFile(dataFile), Buffer.from(content));
    }
    await assert.rejects(startWorkspaceServer({ api, siteDirectory,
      dataFile: join(siteDirectory, "public", "workspace.json"), port: 0 }), /outside the public directory/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("static site mappings cannot redirect assets into unrelated private files", async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-workspace-site-"));
  try {
    const site = join(directory, "site");
    await mkdir(join(site, "manifests"), { recursive: true });
    await mkdir(join(site, "public"));
    for (const name of ["assets.json", "routes.json"]) {
      await symlink(await realpath(join(siteDirectory, "manifests", name)), join(site, "manifests", name));
    }
    const privateFile = join(directory, "private.txt");
    await writeFile(privateFile, "Private server content");
    const manifest = JSON.parse(await readFile(join(siteDirectory, "manifests", "assets.json"), "utf8"));
    const asset = manifest.assets[0].path;
    const target = join(site, "public", asset);
    await mkdir(join(target, ".."), { recursive: true });
    await symlink(privateFile, target);
    await assert.rejects(startWorkspaceServer({ api, siteDirectory: site,
      dataFile: join(directory, "workspace.json"), port: 0 }), /same artifact/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test("the same origin serves direct page routes and keeps private paths unavailable", async () => {
  await fixture(async f => {
    const index = await fetch(f.server.url + "/", { headers: { accept: "text/html" } });
    assert.equal(index.status, 200);
    const html = await index.text();
    assert.match(html, /<html/i);
    for (const path of ["/tasks", "/projects/2", "/activity", "/page-that-does-not-exist"]) {
      const response = await fetch(f.server.url + path, { headers: { accept: "text/html" } });
      assert.equal(response.status, 200);
      assert.equal(await response.text(), html);
    }
    for (const path of ["/api/missing", "/manifests/assets.json", "/%6danifests/routes.json", "/maps/main.mjs.map", "/server/main.mjs"]) {
      const response = await fetch(f.server.url + path, { headers: { accept: "text/html" } });
      assert.equal(response.status, 404, path);
    }
    let response = await fetch(f.server.url + "/missing.css");
    assert.equal(response.status, 404);
    response = await fetch(f.server.url + "/api/workspace", { method: "HEAD" });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "");
    const manifest = JSON.parse(await readFile(join(siteDirectory, "manifests", "assets.json"), "utf8"));
    const asset = manifest.assets.find(value => value.immutable);
    assert(asset);
    response = await fetch(f.server.url + "/" + asset.path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /immutable/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  });
});


test("relocated native deployment saves and restores private data with an empty PATH", async () => {
  const directory = await mkdtemp(join(tmpdir(), "harbor-deployment-"));
  const artifact = join(directory, "site");
  const dataFile = join(directory, "private", "workspace.json");
  let server;
  try {
    await cp(fileURLToPath(new URL("./Server/server_artifact", import.meta.url)), artifact,
      { recursive: true, dereference: true });
    const options = { siteDirectory: artifact, dataFile, hostname: "localhost",
      program: join(artifact, "run"), environment: { PATH: "" } };
    server = await startWorkspaceServer(options);
    const before = await workspace(server);
    const response = await send(server, command(before, "create", draft(before, "Saved by the native deployment")));
    assert.equal(response.status, 200);
    const saved = await response.json();
    assert.equal(saved.revision, "1");
    assert.deepEqual(JSON.parse(await readFile(dataFile, "utf8")), saved);
    await server.close();
    server = await startWorkspaceServer(options);
    assert.deepEqual(await workspace(server), saved);
    const page = await fetch(server.url + "/tasks", { headers: { accept: "text/html" } });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<html/i);
  } finally {
    await server?.close();
    await rm(directory, { recursive: true, force: true });
  }
});
