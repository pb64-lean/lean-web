import { chmod, copyFile, mkdir, readFile, realpath, readdir, stat, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { ABI_VERSION, VIEW_FORMAT, WORD_BITS } from "../runtime/version.mjs";

const fail = message => { throw new Error("Native assembly: " + message); };
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const safePath = path => typeof path === "string" && !/[\\\u0000-\u001f\u007f:]/.test(path) && path.split("/").every(part => part && part !== "." && part !== "..");
const json = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + "\n");

export function runtimeInitializerHeader(sources) {
  const names = new Set();
  for (const source of sources) {
    for (const match of source.matchAll(/\blean_object\s*\*\s*(initialize_(?:Init|Std)(?:_[A-Za-z0-9_]+)?)\s*\(uint8_t builtin\);/g)) names.add(match[1]);
  }
  // The pinned standard libraries expose separate runtime and compile-time initialization.
  return [...names].sort().map(name => `#define ${name} runtime_${name}\n`).join("");
}

export function inspectElf(input) {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const check = (offset, size) => { if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > bytes.length) fail("invalid ELF bounds"); };
  const nat = value => { const number = Number(value); if (!Number.isSafeInteger(number)) fail("ELF integer exceeds supported bounds"); return number; };
  check(0, 64);
  if (bytes.subarray(0, 4).toString("hex") !== "7f454c46" || bytes[4] !== 2 || bytes[5] !== 1 || bytes[6] !== 1 ||
      bytes.readUInt16LE(18) !== 62 || ![2, 3].includes(bytes.readUInt16LE(16))) fail("only Linux x86_64 ELF64 little-endian executables are supported");
  const header = nat(bytes.readBigUInt64LE(32)), size = bytes.readUInt16LE(54), count = bytes.readUInt16LE(56);
  if (size !== 56 || count > 1024) fail("unsupported ELF program headers");
  check(header, size * count);
  const segments = [];
  for (let index = 0; index < count; index++) {
    const offset = header + index * size;
    const segment = { type: bytes.readUInt32LE(offset), offset: nat(bytes.readBigUInt64LE(offset + 8)),
      address: nat(bytes.readBigUInt64LE(offset + 16)), size: nat(bytes.readBigUInt64LE(offset + 32)) };
    check(segment.offset, segment.size); segments.push(segment);
  }
  const string = (offset, limit) => {
    check(offset, limit);
    const end = bytes.indexOf(0, offset);
    if (end < offset || end >= offset + limit) fail("unterminated ELF string");
    const value = bytes.subarray(offset, end).toString("utf8");
    if (!Buffer.from(value).equals(bytes.subarray(offset, end))) fail("invalid UTF-8 ELF string");
    return value;
  };
  const interpreters = segments.filter(segment => segment.type === 3);
  if (interpreters.length > 1) fail("multiple ELF interpreters");
  const interpreter = interpreters.length ? string(interpreters[0].offset, interpreters[0].size) : null;
  const dynamic = segments.filter(segment => segment.type === 2);
  if (dynamic.length !== 1 || dynamic[0].size % 16) fail("one dynamic ELF segment is required");
  const entries = [];
  for (let offset = dynamic[0].offset; offset < dynamic[0].offset + dynamic[0].size; offset += 16) {
    const tag = nat(bytes.readBigUInt64LE(offset)), value = nat(bytes.readBigUInt64LE(offset + 8));
    if (!tag) break;
    entries.push({ tag, value });
  }
  const table = entries.find(entry => entry.tag === 5), tableSize = entries.find(entry => entry.tag === 10);
  if (!table || !tableSize) fail("ELF dynamic string table is required");
  const containing = segments.find(segment => segment.type === 1 && table.value >= segment.address && table.value + tableSize.value <= segment.address + segment.size);
  if (!containing) fail("ELF string table is outside file segments");
  const start = containing.offset + table.value - containing.address;
  const readString = entry => {
    if (entry.value >= tableSize.value) fail("invalid dynamic string offset");
    return string(start + entry.value, tableSize.value - entry.value);
  };
  if (entries.some(entry => entry.tag === 15)) fail("DT_RPATH is unsupported; the native deployment profile requires DT_RUNPATH");
  const needed = entries.filter(entry => entry.tag === 1).map(readString);
  if (needed.some(name => !safePath(name) || name.includes("/"))) fail("only shared-library SONAME dependencies are supported");
  const runpaths = entries.filter(entry => entry.tag === 29);
  if (runpaths.length > 1) fail("multiple ELF RUNPATH entries");
  const sonames = entries.filter(entry => entry.tag === 14);
  return { interpreter, needed, runpath: runpaths.length ? readString(runpaths[0]).split(":") : [],
    soname: sonames.length ? readString(sonames[0]) : null };
}

export function requireApplicationSymbols(input, requireFullTable = false) {
  inspectElf(input);
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const offset = Number(bytes.readBigUInt64LE(40)), size = bytes.readUInt16LE(58), count = bytes.readUInt16LE(60);
  const valid = (start, length) => Number.isSafeInteger(start) && Number.isSafeInteger(length) && start >= 0 && length >= 0 && start + length <= bytes.length;
  if (size !== 64 || !count || !valid(offset, size * count)) fail("ELF section headers are required for development-tool exclusion");
  const sections = [];
  for (let index = 0; index < count; index++) {
    const start = offset + index * size;
    sections.push({ type: bytes.readUInt32LE(start + 4), offset: Number(bytes.readBigUInt64LE(start + 24)),
      size: Number(bytes.readBigUInt64LE(start + 32)), link: bytes.readUInt32LE(start + 40), entrySize: Number(bytes.readBigUInt64LE(start + 56)),
      executable: Boolean(bytes.readUInt32LE(start + 8) & 4) });
  }
  const tables = sections.filter(section => section.type === 2 || section.type === 11);
  if (!tables.length || requireFullTable && !tables.some(table => table.type === 2)) fail("unstripped ELF symbols are required before native assembly");
  for (const table of tables) {
    const strings = sections[table.link];
    if (!strings || strings.type !== 3 || !valid(strings.offset, strings.size) || !valid(table.offset, table.size) || table.entrySize !== 24 || table.size % 24) fail("invalid ELF symbol table");
    for (let position = table.offset; position < table.offset + table.size; position += 24) {
      if (!bytes.readUInt16LE(position + 6)) continue;
      const start = strings.offset + bytes.readUInt32LE(position);
      const end = bytes.indexOf(0, start);
      if (start < strings.offset || start >= strings.offset + strings.size || end < start || end >= strings.offset + strings.size) fail("invalid ELF symbol name");
      const name = bytes.toString("utf8", start, end);
      // Init.Meta.Defs shares these namespaces for scalar defaults; executable sections identify tooling code.
      const code = [2, 10].includes(bytes[position + 4] & 15) || sections[bytes.readUInt16LE(position + 6)]?.executable;
      if (!code) continue;
      if (/^(?:(?:_init_)?(?:l___private_|l_|initialize_)Lean_(?:Elab|Meta|Compiler|Parser|Server|Language|Linter|PrettyPrinter|Kernel)(?:_|$)|(?:_init_)?(?:l___private_|l_|initialize_)Lake_|initialize_Lean$|lean_main$)/.test(name)) {
        fail("development-tool symbol is reachable: " + name + "; native entries require runtime imports without Lean tooling initialization");
      }
    }
  }
}

export async function assembleNativeServer(configuration) {
  if (process.platform !== "linux" || process.arch !== "x64") fail("the native release profile is Linux x86_64");
  const output = resolve(configuration.output);
  await mkdir(output, { recursive: true });
  if ((await readdir(output)).length) fail("output directory must be empty");
  const profile = JSON.parse(execFileSync(resolve(configuration.profile), [], { encoding: "utf8" }));
  if (profile.runtimeAbi !== ABI_VERSION || profile.viewFormat !== VIEW_FORMAT || profile.wordBits !== WORD_BITS) fail("compiler/runtime profile mismatch");
  const runtime = JSON.parse(await readFile(configuration.runtimeManifest, "utf8"));
  const inputs = new Map(configuration.runtimeFiles.map(file => [file.to, file.from]));
  const declared = new Map();
  for (const entry of runtime.files) {
    if (!entry.path.startsWith("/nix/store/") || !inputs.has(entry.file) || declared.has(entry.path)) fail("invalid declared runtime input");
    declared.set(entry.path, inputs.get(entry.file));
  }
  const binary = await readFile(configuration.executable);
  const executable = inspectElf(binary);
  requireApplicationSymbols(binary, true);
  if (!executable.interpreter || !declared.has(executable.interpreter)) fail("ELF interpreter is not a declared pinned runtime input");
  const selected = new Map();
  const queue = [{ original: resolve(configuration.executable), bytes: binary, elf: executable }];
  const add = async (name, original) => {
    if (selected.has(name)) return;
    if (!safePath(name) || name.includes("/")) fail("invalid runtime library name");
    const source = declared.get(original);
    if (!source) fail("undeclared runtime dependency: " + original);
    const bytes = await readFile(source), elf = inspectElf(bytes);
    requireApplicationSymbols(bytes);
    selected.set(name, { original, bytes, elf });
    queue.push({ original, bytes, elf });
  };
  await add(basename(executable.interpreter), executable.interpreter);
  for (let index = 0; index < queue.length; index++) {
    if (queue.length > 256) fail("runtime shared-library limit exceeded");
    const item = queue[index];
    if (item.elf.needed.every(name => selected.has(name))) continue;
    const paths = item.elf.runpath.map(path => {
      const value = path.replaceAll("${ORIGIN}", dirname(item.original)).replaceAll("$ORIGIN", dirname(item.original));
      if (!value.startsWith("/") || value.includes("$")) fail("unsupported native RUNPATH in " + item.original + ": " + path);
      return resolve(value);
    });
    for (const name of item.elf.needed) {
      if (selected.has(name)) continue;
      const original = paths.map(path => join(path, name)).find(path => declared.has(path));
      if (!original) fail("unresolved declared runtime dependency: " + name);
      await add(name, original);
    }
  }
  const serverDir = join(output, "server"), runtimeDir = join(output, "runtime"), manifests = join(output, "manifests");
  await mkdir(serverDir); await mkdir(runtimeDir); await mkdir(manifests);
  await writeFile(join(serverDir, "main"), binary, { mode: 0o755 });
  const files = [{ path: "server/main", bytes: binary.length, sha256: hash(binary) }];
  for (const [name, value] of [...selected].sort(([left], [right]) => left < right ? -1 : 1)) {
    await writeFile(join(runtimeDir, name), value.bytes, { mode: 0o755 });
    files.push({ path: "runtime/" + name, bytes: value.bytes.length, sha256: hash(value.bytes), source: value.original, needed: value.elf.needed });
  }
  const loader = "runtime/" + basename(executable.interpreter);
  const launch = `#!/bin/sh
set -eu
case "$0" in */*) location=\${0%/*};; *) location=.;; esac
artifact=$(CDPATH= cd -- "$location" && pwd -P)
unset LD_LIBRARY_PATH LD_PRELOAD LD_AUDIT
export LEAN_WEB_SERVER_ARTIFACT="$artifact"
exec "$artifact/${loader}" --inhibit-cache --library-path "$artifact/runtime" "$artifact/server/main" "$@"
`;
  await writeFile(join(output, "run"), launch, { mode: 0o755 });
  files.push({ path: "run", bytes: Buffer.byteLength(launch), sha256: hash(launch) });
  const list = execFileSync(join(output, loader), ["--inhibit-cache", "--library-path", runtimeDir, "--list", join(serverDir, "main")], {
    encoding: "utf8", env: { PATH: "", LC_ALL: "C" },
  });
  for (const line of list.trim().split("\n")) {
    if (line.trim().startsWith("linux-vdso.so.")) continue;
    const matched = line.match(/=>\s+(.+?)\s+\(0x[0-9a-f]+\)$/i);
    const path = matched?.[1] ?? line.trim().replace(/\s+\(0x[0-9a-f]+\)$/i, "");
    if (!path.startsWith(runtimeDir + sep)) fail("loader resolved a library outside the artifact: " + line.trim());
  }
  if (configuration.site) {
    const staged = await realpath(resolve(configuration.site));
    let site = staged;
    if (configuration.declaredSiteTree) {
      site = dirname(dirname(await realpath(join(staged, "manifests/assets.json"))));
      for (const name of ["assets.json", "routes.json", "build.json"]) {
        if (await realpath(join(staged, "manifests", name)) !== join(site, "manifests", name)) fail("inconsistent declared site tree");
      }
    }
    const client = JSON.parse(await readFile(join(site, "manifests/build.json"), "utf8"));
    for (const key of ["leanRevision", "runtimeAbi", "viewFormat", "wordBits"]) if (client[key] !== profile[key]) fail("client/native profile mismatch: " + key);
    const assets = JSON.parse(await readFile(join(site, "manifests/assets.json"), "utf8"));
    if (!Array.isArray(assets.assets) || assets.assets.length > 10000) fail("invalid asset manifest");
    let size = 0;
    const names = new Set();
    for (const asset of assets.assets) {
      if (!safePath(asset.path) || ["server", "runtime", "manifests", "maps", "api"].includes(asset.path.split("/")[0]) || names.has(asset.path) ||
          !Number.isSafeInteger(asset.bytes) || asset.bytes < 0 || typeof asset.immutable !== "boolean") fail("invalid public asset metadata");
      names.add(asset.path); size += asset.bytes;
      if (size > 67108864) fail("public asset byte limit exceeded");
      const source = await realpath(join(staged, "public", asset.path));
      const expected = join(site, "public", asset.path);
      if (!source.startsWith(join(site, "public") + sep) || configuration.declaredSiteTree && source !== expected || !(await stat(source)).isFile()) fail("invalid public file path");
      const bytes = await readFile(source);
      if (bytes.length !== asset.bytes || hash(bytes) !== asset.sha256) fail("public file hash mismatch");
      const destination = join(output, "public", asset.path);
      await mkdir(dirname(destination), { recursive: true }); await writeFile(destination, bytes);
    }
    await json(join(manifests, "assets.json"), assets);
    await copyFile(join(site, "manifests/routes.json"), join(manifests, "routes.json"));
    await json(join(manifests, "client-build.json"), { ...client, sourceMaps: (client.sourceMaps ?? []).filter(map => map.published) });
  }
  if (configuration.assurance.length !== 1) fail("one JSON assurance report is required");
  await copyFile(configuration.assurance[0], join(manifests, "assurance.json"));
  const noticeInputs = new Map((configuration.noticeFiles ?? []).map(file => [file.to, file.from]));
  const packageSource = noticeInputs.get("notices/packages.json");
  if (!packageSource) fail("pinned runtime license metadata is required");
  const packages = JSON.parse(await readFile(packageSource, "utf8"));
  const used = new Set(["lean"]);
  for (const value of selected.values()) {
    const root = value.original.split("/")[3];
    const name = root.includes("-glibc-") ? "glibc" : root.includes("-gcc-") ? "gcc" :
      root.includes("-libuv-") ? "libuv" : root.includes("-gmp-") ? "gmp" : null;
    if (!name) fail("missing runtime license classification: " + value.original);
    used.add(name);
  }
  const licenses = {};
  for (const name of [...used].sort()) {
    const metadata = packages[name];
    if (!metadata || !Array.isArray(metadata.notices) || !metadata.notices.length) fail("missing runtime license metadata: " + name);
    const notices = [];
    for (const file of metadata.notices) {
      if (!safePath(file) || file.includes("/")) fail("invalid license notice path");
      const source = noticeInputs.get("notices/" + name + "/" + file);
      if (!source) fail("undeclared license notice: " + name + "/" + file);
      const path = "licenses/" + name + "/" + file;
      const bytes = await readFile(source);
      await mkdir(dirname(join(output, path)), { recursive: true });
      await writeFile(join(output, path), bytes);
      notices.push({ path, bytes: bytes.length, sha256: hash(bytes) });
    }
    licenses[name] = { ...metadata, notices };
  }
  await json(join(manifests, "licenses.json"), licenses);
  await json(join(manifests, "build.json"), { ...profile, target: "native", platform: "linux-x86_64", entry: "run", loader,
    runtimeRoots: runtime.roots, leanLink: "static", initialization: "runtime", excludedDevelopmentTools: true, files, client: Boolean(configuration.site), hostRequirements: ["Linux x86_64", "POSIX /bin/sh"] });
  await chmod(join(output, "run"), 0o755);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length === 4 && process.argv[2] === "--runtime-initializers") {
    const configuration = JSON.parse(await readFile(process.argv[3], "utf8"));
    const sources = await Promise.all(configuration.sources.map(path => readFile(path, "utf8")));
    await writeFile(configuration.output, runtimeInitializerHeader(sources));
  } else {
    if (process.argv.length !== 3) fail("expected configuration JSON");
    await assembleNativeServer(JSON.parse(await readFile(process.argv[2], "utf8")));
  }
}
