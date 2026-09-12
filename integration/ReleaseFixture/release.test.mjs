import assert from "node:assert/strict";
import test from "node:test";
import { execFile } from "node:child_process";
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { assembleRelease, artifactFiles } from "../../build/release.mjs";

const exec = promisify(execFile);

async function writable(directory) {
  await chmod(directory, 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.isDirectory()) await writable(join(directory, entry.name));
  }
}

test("real Bazel checks bind release bytes and a failing declared test prevents output", { timeout: 180000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "lean-web-release-test-"));
  const workspace = join(directory, "workspace");
  const startupArguments = ["--output_base=" + join(directory, "bazel-output"), "--host_jvm_args=-Xmx512m"];
  const environment = { ...process.env };
  for (const name of Object.keys(environment)) if (name.startsWith("TEST_") || name.startsWith("RUNFILES_") || name === "BUILD_WORKSPACE_DIRECTORY") delete environment[name];
  await mkdir(workspace);
  await writeFile(join(workspace, ".bazelversion"), "8.5.0\n");
  await writeFile(join(workspace, "MODULE.bazel"), 'module(name = "release_fixture")\n');
  await writeFile(join(workspace, ".bazelrc"), "common --enable_bzlmod\ncommon --lockfile_mode=error\nbuild --jobs=2\n");
  await writeFile(join(workspace, "assurance.json"), '{"checked":true}\n');
  await writeFile(join(workspace, "different-assurance.json"), '{"checked":false}\n');
  await writeFile(join(workspace, "public.txt"), "Public application\n");
  await writeFile(join(workspace, "check.sh"), '#!/usr/bin/env bash\nset -euo pipefail\ntest "$(cat "$TEST_SRCDIR/_main/site/public/index.html")" = "Public application"\n');
  await writeFile(join(workspace, "rules.bzl"), `def _site(ctx):
    output = ctx.actions.declare_directory(ctx.label.name)
    ctx.actions.run_shell(inputs = [ctx.file.page, ctx.file.assurance], outputs = [output], arguments = [output.path, ctx.file.page.path, ctx.file.assurance.path, ctx.var["COMPILATION_MODE"]], command = 'mkdir -p "$1/public" "$1/manifests" && cp "$2" "$1/public/index.html" && cp "$3" "$1/manifests/assurance.json" && if [ "$4" = opt ]; then echo "Optimized application" > "$1/public/index.html"; fi')
    return [DefaultInfo(files = depset([output]))]
site = rule(implementation = _site, attrs = {"page": attr.label(allow_single_file = True), "assurance": attr.label(allow_single_file = True)})
def _check(ctx):
    output = ctx.actions.declare_file(ctx.label.name + ".sh")
    if ctx.file.script:
        ctx.actions.run_shell(inputs = [ctx.file.script], outputs = [output], arguments = [ctx.file.script.path, output.path], command = 'cp "$1" "$2" && chmod +x "$2"')
    else:
        ctx.actions.write(output, "#!/usr/bin/env bash\\nexit 0\\n", is_executable = True)
    return [DefaultInfo(executable = output, runfiles = ctx.runfiles(files = ctx.files.artifact))]
release_check_test = rule(implementation = _check, test = True, attrs = {"artifact": attr.label(allow_files = True), "script": attr.label(allow_single_file = True)})
`);
  await writeFile(join(workspace, "BUILD.bazel"), `load(":rules.bzl", "site", "release_check_test")
filegroup(name = "assurance_manifest", srcs = ["assurance.json"])
site(name = "site", page = "public.txt", assurance = "assurance.json")
site(name = "different_site", page = "public.txt", assurance = "different-assurance.json")
release_check_test(name = "assurance")
release_check_test(name = "site_check", artifact = ":site", script = "check.sh")
release_check_test(name = "different_site_check", artifact = ":different_site")
release_check_test(name = "unrelated_check")
`);
  const options = { workspace, startupArguments, environment };
  const configuration = { artifact: "//:site", checks: ["//:site_check"], assurance: "//:assurance", assuranceManifest: "//:assurance_manifest" };
  try {
    await exec("bazel", [...startupArguments, "test", "//...", "--lockfile_mode=update"], { cwd: workspace, env: environment });
    const good = join(directory, "good");
    const result = await assembleRelease(configuration, { ...options, output: good });
    assert.deepEqual(result.checks, [{ target: "//:assurance", status: "passed" }, { target: "//:site_check", status: "passed" }]);
    assert.equal(await readFile(join(good, "public/index.html"), "utf8"), "Public application\n");
    assert.deepEqual(JSON.parse(await readFile(join(good, "manifests/release.json"), "utf8")), result);
    assert.deepEqual((await artifactFiles(good)).filter(file => file.path !== "manifests/release.json"), result.files);
    await assert.rejects(assembleRelease(configuration, { ...options, output: good }), /already exists/);
    const unrelated = join(directory, "unrelated");
    await assert.rejects(assembleRelease({ ...configuration, checks: ["//:unrelated_check"] }, { ...options, output: unrelated }), /does not depend/);
    await assert.rejects(lstat(unrelated), { code: "ENOENT" });
    const different = join(directory, "different-report");
    await assert.rejects(assembleRelease({ ...configuration, artifact: "//:different_site", checks: ["//:different_site_check"] },
      { ...options, output: different }), /assurance report differs/);
    await assert.rejects(lstat(different), { code: "ENOENT" });
    await writeFile(join(workspace, "check.sh"), "#!/usr/bin/env bash\nexit 1\n");
    const failed = join(directory, "failed");
    await assert.rejects(assembleRelease(configuration, { ...options, output: failed }), error => error.code === 3);
    await assert.rejects(lstat(failed), { code: "ENOENT" });
    assert.equal(await readFile(join(good, "public/index.html"), "utf8"), "Public application\n");
    await writeFile(join(workspace, ".bazelrc"), "common --enable_bzlmod\ncommon --lockfile_mode=error\ntest --compilation_mode=opt\n");
    await writeFile(join(workspace, "check.sh"), '#!/usr/bin/env bash\nset -euo pipefail\ntest "$(cat "$TEST_SRCDIR/_main/site/public/index.html")" = "Optimized application"\n');
    const mismatched = join(directory, "mismatched");
    await assert.rejects(assembleRelease(configuration, { ...options, output: mismatched }), error => error.code === 3);
    await assert.rejects(lstat(mismatched), { code: "ENOENT" });
    const optimized = join(directory, "optimized");
    const selected = await assembleRelease({ ...configuration, buildOptions: ["--compilation_mode=opt"] }, { ...options, output: optimized });
    assert.deepEqual(selected.buildOptions, ["--compilation_mode=opt"]);
    assert.equal(await readFile(join(optimized, "public/index.html"), "utf8"), "Optimized application\n");
  } finally {
    await exec("bazel", [...startupArguments, "shutdown"], { cwd: workspace, env: environment }).catch(() => {});
    await writable(directory);
    await rm(directory, { recursive: true, force: true });
  }
});
