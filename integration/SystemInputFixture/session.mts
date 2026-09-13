import type { SystemTools } from "./checks.mjs";
import type { ChildProcess } from "node:child_process";
import type { FileHandle } from "node:fs/promises";
import { spawn, execFile as execute } from "node:child_process";
import { readFile, writeFile, open } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
const exec = promisify(execute);
const session = process.env.SYSTEM_INPUT_SESSION!;
const output = process.env.SYSTEM_INPUT_OUTPUT!;
const tools = JSON.parse(await readFile(join(session, "tools.json"), "utf8")) as SystemTools;
Object.assign(process.env, {
  PATH: [tools.ibus, tools.xdotool, tools.setxkbmap, tools.glib, tools.python, tools.dbus].map(path => join(path, "bin")).join(":") + ":" + process.env.PATH,
  XDG_DATA_DIRS: `${tools.ibus}/share:${tools.atspi}/share:${tools.schemas}/share`,
  GI_TYPELIB_PATH: `${tools.atspi}/lib/girepository-1.0:${tools.glibLibrary}/lib/girepository-1.0:${tools.ibus}/lib/girepository-1.0`,
  GTK_IM_MODULE: "ibus", XMODIFIERS: "@im=ibus", QT_IM_MODULE: "ibus",
  GTK_A11Y: "always", ACCESSIBILITY_ENABLED: "1", GNOME_ACCESSIBILITY: "1",
  GTK_IM_MODULE_FILE: join(session, "immodules.cache"),
});
delete process.env.NO_AT_BRIDGE;
await writeFile(process.env.GTK_IM_MODULE_FILE!, `"${tools.ibus}/lib/gtk-3.0/3.0.0/immodules/im-ibus.so"\n"ibus" "Intelligent Input Bus" "ibus10" "${tools.ibus}/share/locale" "ja:ko:zh:*"\n`);
const children: ChildProcess[] = [], logs: FileHandle[] = [];
async function start(path: string, args: string[], name: string) {
  const log = await open(join(output, name + ".log"), "w"); logs.push(log);
  const child = spawn(path, args, { env: process.env, stdio: ["ignore", log.fd, log.fd] });
  children.push(child);
  return child;
}
try {
  await start(join(tools.ibus, "bin/ibus-daemon"), ["--xim", "--panel=disable", "--emoji-extension=disable"], "ibus");
  await start(join(tools.atspi, "libexec/at-spi-bus-launcher"), ["--launch-immediately"], "atspi");
  for (let attempt = 0; ; attempt++) {
    try { await exec("ibus", ["engine", "xkb:us::eng"]); break; }
    catch (error) { if (attempt === 49) throw error; await new Promise(resolve => setTimeout(resolve, 100)); }
  }
  for (const property of ["IsEnabled", "ScreenReaderEnabled"]) await exec("gdbus", ["call", "--session", "--dest", "org.a11y.Bus", "--object-path", "/org/a11y/bus", "--method", "org.freedesktop.DBus.Properties.Set", "org.a11y.Status", property, "<true>"]);
  const address = await exec("gdbus", ["call", "--session", "--dest", "org.a11y.Bus", "--object-path", "/org/a11y/bus", "--method", "org.a11y.Bus.GetAddress"]);
  process.env.AT_SPI_BUS_ADDRESS = /^\('([^']+)',\)/.exec(address.stdout)?.[1];
  const { runSystemChecks } = await import("./checks.mjs");
  await runSystemChecks({ tools, output, session, start });
} finally {
  for (const child of children.reverse()) {
    if (child.exitCode !== null) continue;
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 2000);
    await new Promise(resolve => child.once("exit", resolve));
    clearTimeout(timer);
  }
  for (const log of logs) await log.close();
}
