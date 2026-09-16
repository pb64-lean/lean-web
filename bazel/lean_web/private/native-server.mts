import { chmod, copyFile, mkdir, readFile, realpath, readdir, stat, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { basename, dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

export interface InputFile {
  from: string;
  to: string;
}

export interface NativeConfiguration {
  output: string;
  executable: string;
  profile: string;
  runtimeManifest: string;
  runtimeFiles: InputFile[];
  noticeFiles?: InputFile[];
  site?: string | null;
  declaredSiteTree?: boolean;
}

export interface RuntimeManifest {
  roots: string[];
  files: { path: string; file: string }[];
  notices: string[];
}

export interface CompilerProfile {
  leanRevision: string;
  runtimeAbi: number;
  viewFormat: number;
  wordBits: number;
}

interface ClientBuild extends CompilerProfile {
  sourceMaps?: { path: string; published: boolean }[];
}

export interface FileMetadata {
  path: string;
  bytes: number;
  sha256: string;
}

interface NativeFile extends FileMetadata {
  source?: string;
  needed?: string[];
}

interface PublicAssets {
  assets: (FileMetadata & { immutable: boolean })[];
}

export interface NativeBuild extends CompilerProfile {
  target: "native";
  platform: "linux-x86_64";
  entry: string;
  loader: string;
  runtimeRoots: string[];
  files: NativeFile[];
  client: boolean;
  hostRequirements: string[];
}

export interface LicenseMetadata {
  name: string;
  version: string;
  source: string;
  licenses: string[];
  runtimeException: string | null;
  notices: FileMetadata[];
}

interface RuntimeLicense extends Omit<LicenseMetadata, "notices"> {
  notices: string[];
}

export interface ElfInfo {
  interpreter: string | null;
  needed: string[];
  runpath: string[];
  soname: string | null;
}

interface ElfEntry {
  tag: number;
  value: number;
}

interface RuntimeLibrary {
  original: string;
  bytes: Buffer;
  elf: ElfInfo;
}

const fail: (message: string) => never = message => { throw new Error("Native assembly: " + message); };
const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const safePath = (path: unknown): path is string => typeof path === "string" && !/[\\\u0000-\u001f\u007f:]/.test(path) && path.split("/").every(part => part && part !== "." && part !== "..");
const json = (path: string, value: unknown) => writeFile(path, JSON.stringify(value, null, 2) + "\n");

export function runtimeInitializerHeader(sources: readonly string[]): string {
  const names = new Set<string>();
  for (const source of sources) {
    for (const match of source.matchAll(/\blean_object\s*\*\s*(initialize_(?:Init|Std)(?:_[A-Za-z0-9_]+)?)\s*\(uint8_t builtin\);/g)) names.add(match[1]);
  }
  // The pinned standard libraries expose separate runtime and compile-time initialization.
  return [...names].sort().map(name => `#define ${name} runtime_${name}\n`).join("");
}

export function inspectElf(input: Uint8Array): ElfInfo {
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const check = (offset: number, size: number) => { if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(size) || offset < 0 || size < 0 || offset + size > bytes.length) fail("invalid ELF bounds"); };
  const nat = (value: bigint) => { const number = Number(value); if (!Number.isSafeInteger(number)) fail("ELF integer exceeds supported bounds"); return number; };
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
  const string = (offset: number, limit: number) => {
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
  const readString = (entry: ElfEntry) => {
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

export async function assembleNativeServer(configuration: NativeConfiguration): Promise<void> {
  const output = resolve(configuration.output);
  await mkdir(output, { recursive: true });
  if ((await readdir(output)).length) fail("output directory must be empty");
  const profile = JSON.parse(execFileSync(resolve(configuration.profile), [], { encoding: "utf8" })) as CompilerProfile;
  const runtime = JSON.parse(await readFile(configuration.runtimeManifest, "utf8")) as RuntimeManifest;
  const inputs = new Map(configuration.runtimeFiles.map(file => [file.to, file.from]));
  const declared = new Map<string, string>();
  for (const entry of runtime.files) {
    if (!entry.path.startsWith("/nix/store/") || !inputs.has(entry.file) || declared.has(entry.path)) fail("invalid declared runtime input");
    declared.set(entry.path, inputs.get(entry.file)!);
  }
  const binary = await readFile(configuration.executable);
  const executable = inspectElf(binary);
  if (!executable.interpreter || !declared.has(executable.interpreter)) fail("ELF interpreter is not a declared pinned runtime input");
  const selected = new Map<string, RuntimeLibrary>();
  const queue = [{ original: resolve(configuration.executable), bytes: binary, elf: executable }];
  const add = async (name: string, original: string) => {
    if (selected.has(name)) return;
    if (!safePath(name) || name.includes("/")) fail("invalid runtime library name");
    const source = declared.get(original);
    if (!source) fail("undeclared runtime dependency: " + original);
    const bytes = await readFile(source), elf = inspectElf(bytes);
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
  const files: NativeFile[] = [{ path: "server/main", bytes: binary.length, sha256: hash(binary) }];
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
  if (configuration.site) {
    const staged = await realpath(resolve(configuration.site));
    let site = staged;
    if (configuration.declaredSiteTree) {
      site = dirname(dirname(await realpath(join(staged, "manifests/assets.json"))));
      for (const name of ["assets.json", "routes.json", "build.json"]) {
        if (await realpath(join(staged, "manifests", name)) !== join(site, "manifests", name)) fail("inconsistent declared site tree");
      }
    }
    const client = JSON.parse(await readFile(join(site, "manifests/build.json"), "utf8")) as ClientBuild;
    for (const key of ["leanRevision", "runtimeAbi", "viewFormat", "wordBits"] as const) if (client[key] !== profile[key]) fail("client/native profile mismatch: " + key);
    const assets = JSON.parse(await readFile(join(site, "manifests/assets.json"), "utf8")) as PublicAssets;
    if (!Array.isArray(assets.assets) || assets.assets.length > 10000) fail("invalid asset manifest");
    let size = 0;
    const names = new Set<string>();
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
  const noticeInputs = new Map((configuration.noticeFiles ?? []).map(file => [file.to, file.from]));
  const packageSource = noticeInputs.get("notices/packages.json");
  if (!packageSource) fail("pinned runtime license metadata is required");
  const packages = JSON.parse(await readFile(packageSource, "utf8")) as { [name: string]: RuntimeLicense };
  const used = new Set(["lean"]);
  for (const value of selected.values()) {
    const root = value.original.split("/")[3];
    const name = value.original.startsWith(runtime.roots[0] + "/") ? "lean" :
      root.includes("-glibc-") ? "glibc" : root.includes("-gcc-") ? "gcc" :
      root.includes("-libuv-") ? "libuv" : root.includes("-gmp-") ? "gmp" :
      root.includes("-openssl-") ? "openssl" : null;
    if (!name) fail("missing runtime license classification: " + value.original);
    used.add(name);
  }
  const licenses: { [name: string]: LicenseMetadata } = {};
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
    runtimeRoots: runtime.roots, files, client: Boolean(configuration.site), hostRequirements: ["Linux x86_64", "POSIX /bin/sh"] });
  await chmod(join(output, "run"), 0o755);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length === 4 && process.argv[2] === "--runtime-initializers") {
    const configuration = JSON.parse(await readFile(process.argv[3], "utf8")) as { sources: string[]; output: string };
    const sources = await Promise.all(configuration.sources.map(path => readFile(path, "utf8")));
    await writeFile(configuration.output, runtimeInitializerHeader(sources));
  } else {
    if (process.argv.length !== 3) fail("expected configuration JSON");
    await assembleNativeServer(JSON.parse(await readFile(process.argv[2], "utf8")) as NativeConfiguration);
  }
}
