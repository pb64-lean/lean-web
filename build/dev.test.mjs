import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { buildDiagnostics, createDevelopmentServer, spawnManaged } from "./dev.mjs";

export async function runDevelopmentTests() {
  const check = (condition, message) => { if (!condition) throw new Error(message); };
  const parsed = buildDiagnostics("bazel-out/k8/bin/example/Library.lib/Example/Main.lean:7:4: error(lean.unknownIdentifier): unknown identifier 'broken'\n");
  check(parsed[0].source === "lean:///Example/Main.lean" && parsed[0].line === 7 && parsed[0].column === 4, "logical Lean source location");
  check(buildDiagnostics("x".repeat(100000))[0].message.length === 4000, "bounded diagnostics");
  let output = "";
  const child = spawnManaged([process.execPath, "-e", "process.on('SIGTERM',()=>process.exit(0)); console.log('ready'); setInterval(()=>{},1000)"], { onOutput: text => { output += text; } });
  await child.started;
  for (let step = 0; !output.includes("ready") && step < 100; step++) await new Promise(resolve => setTimeout(resolve, 5));
  check(output.includes("ready"), "child readiness output");
  const stopped = await child.stop();
  check(stopped.code === 0, "child stopped cleanly");
  await child.stop();
  output = "";
  const stubborn = spawnManaged([process.execPath, "-e", "process.on('SIGTERM',()=>{}); console.log('ready'); setInterval(()=>{},1000)"], { stopTimeoutMs: 20, onOutput: text => { output += text; } });
  await stubborn.started;
  for (let step = 0; !output.includes("ready") && step < 100; step++) await new Promise(resolve => setTimeout(resolve, 5));
  check(output.includes("ready"), "unresponsive child readiness output");
  const killed = await stubborn.stop();
  check(killed.signal === "SIGKILL", "unresponsive child terminated");
  const workspace = await mkdtemp(join(tmpdir(), "lean-web-dev-unit-"));
  let server;
  try {
    const manifests = join(workspace, "site/manifests");
    await mkdir(manifests, { recursive: true });
    await mkdir(join(workspace, "site/public"));
    await writeFile(join(workspace, "site/public/index.html"), "<!doctype html><html><head></head><body>Retained build</body></html>");
    await writeFile(join(manifests, "build.json"), JSON.stringify({ sourceMaps: [] }));
    await writeFile(join(manifests, "assets.json"), JSON.stringify({ assets: [] }));
    await writeFile(join(manifests, "routes.json"), JSON.stringify({ mode: "spa", fallback: "index.html", exclude: ["/assets/"], methods: ["GET", "HEAD"], accepts: "text/html" }));
    await chmod(manifests, 0o555);
    await writeFile(join(workspace, "source.txt"), "watched");
    await writeFile(join(workspace, "mode"), "ready");
    const command = join(workspace, "build.mjs");
    await writeFile(command, `import { readFileSync } from "node:fs";
const mode = readFileSync("mode", "utf8");
if (process.argv[2] === "cquery") console.log("site");
else if (mode === "error") { console.error("Fixture.lib/Fixture/Main.lean:2:3: error: broken"); process.exitCode = 1; }
else if (mode === "waiting") setInterval(() => {}, 1000);
`);
    server = await createDevelopmentServer({ workspace, bazel: process.execPath, startupArguments: [command],
      target: "//:site", watch: ["source.txt"], debounceMs: 1 });
    const initial = await server.rebuild();
    check(initial.status === "ready", "static artifact initialized");
    await writeFile(join(workspace, "mode"), "error");
    const failed = await server.rebuild();
    check(failed.status === "error" && failed.revision === initial.revision, "failed build retains published revision");
    check((await (await fetch(server.url)).text()).includes("Retained build"), "failed build serves successful artifact");
    await writeFile(join(workspace, "mode"), "ready");
    check((await server.rebuild()).revision === 2, "read-only Bazel directories can be retired");
    await writeFile(join(workspace, "mode"), "waiting");
    const pending = server.rebuild();
    await new Promise(resolve => setTimeout(resolve, 50));
    await server.close();
    await pending;
    check(server.state.status === "stopped", "active build stops with development server");
  } finally {
    await server?.close();
    await chmod(join(workspace, "site/manifests"), 0o755).catch(() => {});
    await rm(workspace, { recursive: true, force: true });
  }
  return ["mapped bounded compiler diagnostics", "managed child readiness and clean shutdown", "artifact retention, replacement and active build shutdown"];
}
