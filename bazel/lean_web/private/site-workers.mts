import { readFile, writeFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";

interface Configuration {
  sources: string;
  root: string;
  bundle: { directory: string; metadata: string } | null;
  module: string;
  manifest: string;
}

const configuration = JSON.parse(await readFile(process.argv[2], "utf8")) as Configuration;
const sources = JSON.parse(await readFile(configuration.sources, "utf8")) as { workers: { [name: string]: string } };
const root = resolve(configuration.root);
const workers: { [name: string]: string } = Object.create(null);
if (configuration.bundle) {
  const directory = resolve(configuration.bundle.directory);
  const metadata = JSON.parse(await readFile(configuration.bundle.metadata, "utf8")) as {
    outputs: { [path: string]: { entryPoint?: string } };
  };
  for (const [name, entry] of Object.entries(sources.workers)) {
    const matches = Object.entries(metadata.outputs).filter(([path, value]) =>
      path.endsWith(".mjs") && value.entryPoint && resolve(root, value.entryPoint) === resolve(root, entry));
    if (matches.length !== 1) throw new Error("Worker entry output is ambiguous");
    const absolute = resolve(root, matches[0][0]);
    if (!absolute.startsWith(directory + sep)) throw new Error("Worker output is outside its output directory");
    workers[name] = "/assets/" + relative(directory, absolute).split(sep).join("/");
  }
}
await writeFile(configuration.module, "export const workers=Object.freeze(Object.fromEntries(" + JSON.stringify(Object.entries(workers)) + "));\n");
await writeFile(configuration.manifest, JSON.stringify(workers) + "\n");
