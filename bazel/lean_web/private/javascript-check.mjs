import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, copyFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

const [manifestFile, bundlerFile, template, output] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
const temporary = mkdtempSync(join(tmpdir(), "lean-web-effects-"));
try {
  if (!["browser", "worker"].includes(manifest.target)) throw new Error("JavaScript target must be browser or worker");
  const available = new Set();
  for (const file of manifest.files) {
    if (file.path.startsWith("/") || file.path.split("/").some(part => !part || part === "." || part === "..")) {
      throw new Error("Effect source must have a workspace relative path");
    }
    const destination = join(temporary, file.path);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(file.source, destination);
    available.add(resolve(destination));
  }
  const entry = join(temporary, "entry.mjs");
  writeFileSync(entry, manifest.required.map((item, index) =>
    `import {${JSON.stringify(item.export)} as factory${index}} from ${JSON.stringify("./" + item.source)};\n` +
    `export {factory${index}};\n`).join(""));
  available.add(entry);
  const metadata = join(temporary, "metadata.json");
  execFileSync(resolve(bundlerFile), [entry, "--bundle", "--format=esm", "--log-level=error",
    "--platform=browser",
    `--outfile=${join(temporary, "checked.mjs")}`, `--metafile=${metadata}`], { cwd: temporary, stdio: "pipe" });
  for (const source of Object.keys(JSON.parse(readFileSync(metadata, "utf8")).inputs)) {
    if (!available.has(resolve(temporary, source))) throw new Error("Effect provider imported an undeclared source");
  }
  copyFileSync(template, output);
} catch (error) {
  process.stderr.write(error.stderr ?? `${error.message}\n`);
  process.exitCode = 1;
} finally {
  rmSync(temporary, { recursive: true, force: true });
}
