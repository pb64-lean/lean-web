import { readFile } from "node:fs/promises";

export function createInterpreter() {
  return { run: path => ({ promise: readFile(path, "utf8").then(value => ({ ok: true, value })) }) };
}
