import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const lines = text => text.trim().split(/\r?\n/).filter(Boolean);
const label = value => {
  if (typeof value !== "string" || !/^(?:@@?[A-Za-z0-9_+~.-]+)?\/\/[A-Za-z0-9_/.+-]*:[A-Za-z0-9_/.+-]+$/.test(value)) throw new Error("Invalid release target label");
  return value;
};

export async function artifactFiles(directory, prefix = "") {
  const files = [];
  for (const name of (await readdir(directory)).sort()) {
    if (/[\u0000-\u001f\u007f\\]/.test(name)) throw new Error("Unsupported release file name");
    const path = join(directory, name);
    const info = await lstat(path);
    if (info.isDirectory()) files.push(...await artifactFiles(path, prefix + name + "/"));
    else if (info.isFile()) files.push({ path: prefix + name, bytes: info.size, executable: Boolean(info.mode & 0o111), sha256: hash(await readFile(path)) });
    else throw new Error("Release artifacts must contain ordinary files and directories");
  }
  return files;
}

export async function assembleRelease(configuration, options) {
  const workspace = resolve(options.workspace);
  const output = resolve(options.output);
  const artifact = label(configuration.artifact);
  const checks = [...new Set(configuration.checks?.map(label))];
  if (!checks.length) throw new Error("Release requires application checks");
  const assurance = label(configuration.assurance);
  const assuranceManifest = label(configuration.assuranceManifest);
  const buildOptions = configuration.buildOptions ?? [];
  if (!Array.isArray(buildOptions) || buildOptions.some(value => typeof value !== "string" ||
      !/^--(?:compilation_mode|platforms|cpu|define|features|copt|cxxopt|linkopt|host_copt|host_cxxopt|extra_toolchains|jobs)=.+$/.test(value))) {
    throw new Error("Unsupported release build option");
  }
  try { await lstat(output); throw new Error("Release output already exists"); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const run = async (command, args) => {
    const result = await exec(options.bazel ?? "bazel", [...(options.startupArguments ?? []), "--ignore_all_rc_files", command,
      ...args, ...buildOptions, "--lockfile_mode=error"],
      { cwd: workspace, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, env: options.environment ?? process.env });
    if (options.onOutput && result.stderr) options.onOutput(result.stderr);
    return result.stdout;
  };
  for (const check of checks) {
    const kind = lines(await run("cquery", [`kind('.*_test rule', ${check})`, "--output=label"]));
    if (!kind.length) throw new Error("Release check must be a test target: " + check);
    if (!lines(await run("cquery", [`somepath(${check}, ${artifact})`, "--output=label"])).length) {
      throw new Error("Release check does not depend on the selected artifact: " + check);
    }
  }
  await run("build", [artifact, assuranceManifest]);
  const outputs = lines(await run("cquery", [artifact, "--output=files"]));
  if (outputs.length !== 1) throw new Error("Release requires one assembled output directory");
  const source = resolve(workspace, outputs[0]);
  if (!(await lstat(source)).isDirectory() || output === source || output.startsWith(source + sep) || source.startsWith(output + sep)) {
    throw new Error("Release output must be separate from its assembled input");
  }
  for (const check of checks) {
    const paths = lines(await run("cquery", [`allpaths(${check}, ${artifact})`, "--output=files"]));
    if (!paths.includes(outputs[0])) throw new Error("Release check uses a different artifact configuration: " + check);
  }
  const files = await artifactFiles(source);
  if (!files.length || files.some(file => file.path === "manifests/release.json")) throw new Error("Invalid release input directory");
  const reports = lines(await run("cquery", [assuranceManifest, "--output=files"])).filter(path => path.endsWith(".json"));
  if (reports.length !== 1) throw new Error("Expected the exact JSON assurance report");
  const reportHash = hash(await readFile(resolve(workspace, reports[0])));
  if (!files.some(file => file.path === "manifests/assurance.json" && file.sha256 === reportHash)) {
    throw new Error("Assembled assurance report differs from the checked target");
  }
  const requiredChecks = [...new Set([assurance, ...checks])];
  await run("test", [...requiredChecks, "--test_output=errors"]);
  if (JSON.stringify(await artifactFiles(source)) !== JSON.stringify(files)) throw new Error("Assembled artifact changed during release checks");
  await mkdir(dirname(output), { recursive: true });
  const staged = await mkdtemp(join(dirname(output), ".lean-web-release-"));
  try {
    for (const file of files) {
      const destination = join(staged, file.path);
      await mkdir(dirname(destination), { recursive: true });
      await copyFile(join(source, file.path), destination);
      await chmod(destination, file.executable ? 0o755 : 0o644);
    }
    if (JSON.stringify(await artifactFiles(staged)) !== JSON.stringify(files)) throw new Error("Release copy differs from the checked artifact");
    const result = { format: 1, artifact, buildOptions, artifactSha256: hash(JSON.stringify(files)), assuranceSha256: reportHash,
      checks: requiredChecks.map(target => ({ target, status: "passed" })), files };
    await writeFile(join(staged, "manifests/release.json"), JSON.stringify(result, null, 2) + "\n");
    await rename(staged, output);
    return result;
  } finally { await rm(staged, { recursive: true, force: true }); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 4 || !process.env.BUILD_WORKSPACE_DIRECTORY) throw new Error("Usage: bazel run :release -- OUTPUT_DIRECTORY");
  try {
    const result = await assembleRelease(JSON.parse(await readFile(process.argv[2], "utf8")), {
      workspace: process.env.BUILD_WORKSPACE_DIRECTORY, output: process.argv[3], onOutput: text => process.stderr.write(text),
    });
    console.log("Release assembled: " + result.artifactSha256);
  } catch (error) {
    if (error.stdout) process.stderr.write(error.stdout);
    if (error.stderr) process.stderr.write(error.stderr);
    console.error(error.stderr ? "Release checks failed" : error.message);
    process.exitCode = 1;
  }
}
