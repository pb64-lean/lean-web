import { chmod, cp, mkdtemp, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

async function writable(directory) {
  await chmod(directory, (await stat(directory)).mode | 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) await writable(join(directory, entry.name));
  }
}

export async function copyArtifact(source) {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-render-"));
  await cp(source, directory, { recursive: true, dereference: true });
  await writable(directory);
  return { directory, close: () => rm(directory, { recursive: true, force: true }) };
}
