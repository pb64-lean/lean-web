import type { Readable } from "node:stream";
import type { SystemTools } from "./checks.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, writeFile, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const toolsPath = fileURLToPath(new URL("../../../+system_input+lean_web_system_input/tools.json", import.meta.url));

test("NixOS X11: IBus Hangul and Orca on headed Chromium GTK3", { timeout: 180000 }, async () => {
  const tools = JSON.parse(await readFile(toolsPath, "utf8")) as SystemTools;
  const output = process.env.TEST_UNDECLARED_OUTPUTS_DIR || await mkdtemp(join(tmpdir(), "lean-web-system-input-"));
  const session = await mkdtemp(join(tmpdir(), "lean-web-system-session-"));
  const log = await open(join(output, "xvfb.log"), "w");
  const xserver = spawn(join(tools.xorg, "bin/Xvfb"), ["-displayfd", "3", "-screen", "0", "1280x900x24", "-nolisten", "tcp"],
    { stdio: ["ignore", log.fd, log.fd, "pipe"] });
  try {
    const display = await new Promise<string>((resolve, reject) => {
      xserver.once("error", reject);
      xserver.once("exit", code => reject(new Error(`Xvfb exited ${code}`)));
      (xserver.stdio[3] as Readable).once("data", value => resolve(":" + String(value).trim()));
    });
    for (const name of ["config", "cache", "data", "run"]) await mkdir(join(session, name), { mode: 0o700 });
    await writeFile(join(session, "tools.json"), JSON.stringify(tools));
    const env: NodeJS.ProcessEnv = { ...process.env, DISPLAY: display,
      XDG_CONFIG_HOME: join(session, "config"), XDG_CACHE_HOME: join(session, "cache"),
      XDG_DATA_HOME: join(session, "data"), XDG_RUNTIME_DIR: join(session, "run"),
      SYSTEM_INPUT_SESSION: session, SYSTEM_INPUT_OUTPUT: output,
    };
    delete env.WAYLAND_DISPLAY;
    const runLog = await open(join(output, "session.log"), "w");
    try {
      const child = spawn(join(tools.dbus, "bin/dbus-run-session"), ["--", process.execPath,
        "--preserve-symlinks", "--preserve-symlinks-main", fileURLToPath(new URL("./session.mjs", import.meta.url))],
      { env, stdio: ["ignore", runLog.fd, runLog.fd] });
      const code = await new Promise((resolve, reject) => { child.once("error", reject); child.once("exit", resolve); });
      assert.equal(code, 0, await readFile(join(output, "session.log"), "utf8"));
      const result = JSON.parse(await readFile(join(output, "results.json"), "utf8"));
      assert.equal(result.status, "passed");
      console.log(JSON.stringify(result.summary));
    } finally { await runLog.close(); }
  } finally {
    xserver.kill("SIGTERM");
    await new Promise<void>(resolve => { if (xserver.exitCode !== null) resolve(); else xserver.once("exit", () => resolve()); });
    await log.close();
    await rm(session, { recursive: true, force: true });
  }
});
