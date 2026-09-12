def _node_repository_impl(ctx):
    nix_build = ctx.which("nix-build")
    if not nix_build:
        fail("Building the pinned Node tool requires nix-build on PATH")
    nix_file = ctx.path(ctx.attr.nix_file)
    ctx.watch(nix_file)
    for dependency in ctx.attr.nix_file_deps:
        ctx.watch(ctx.path(dependency))
    result = ctx.execute([
        nix_build,
        "-I",
        "nixpkgs=" + str(nix_file),
        "-E",
        "import <nixpkgs> { config = {}; overlays = []; }",
        "-A",
        "nodejs_22",
        "--out-link",
        str(ctx.path(".node-toolchain-root")),
    ], timeout = 3600, quiet = False)
    if result.return_code:
        fail("Pinned Node build failed: " + result.stderr)
    prefix = result.stdout.strip().split("\n")[-1]
    version = ctx.execute([prefix + "/bin/node", "--version"])
    if version.return_code or version.stdout.strip() != "v22.16.0":
        fail("Expected Node v22.16.0, received " + version.stdout + version.stderr)
    ctx.symlink(prefix + "/bin/node", "bin/node")
    bundler = ctx.execute([
        nix_build, "-I", "nixpkgs=" + str(nix_file),
        "-E", "import <nixpkgs> { config = {}; overlays = []; }",
        "-A", "esbuild", "--out-link", str(ctx.path(".esbuild-root")),
    ], timeout = 3600, quiet = True)
    if bundler.return_code:
        fail("Pinned esbuild build failed: " + bundler.stderr)
    bundler_prefix = bundler.stdout.strip().split("\n")[-1]
    bundler_version = ctx.execute([bundler_prefix + "/bin/esbuild", "--version"])
    if bundler_version.return_code or bundler_version.stdout.strip() != "0.24.0":
        fail("Expected esbuild 0.24.0, received " + bundler_version.stdout + bundler_version.stderr)
    ctx.symlink(bundler_prefix + "/bin/esbuild", "bin/esbuild")
    ctx.file("BUILD.bazel", 'exports_files(["bin/node", "bin/esbuild"], visibility = ["//visibility:public"])\n')

_node_repository = repository_rule(
    implementation = _node_repository_impl,
    attrs = {
        "nix_file": attr.label(default = Label("@rules_lean//:nixpkgs.nix"), allow_single_file = True),
        "nix_file_deps": attr.label_list(default = [Label("@rules_lean//:nixpkgs.json")], allow_files = True),
    },
)

def _node_extension_impl(ctx):
    _node_repository(name = "lean_web_node")
    return ctx.extension_metadata(reproducible = True)

node = module_extension(implementation = _node_extension_impl)

def _quote(value):
    return "'" + value.replace("'", "'\"'\"'") + "'"

def _runfile(ctx, file):
    if file.short_path.startswith("../"):
        return file.short_path[3:]
    return ctx.workspace_name + "/" + file.short_path

def _node_test_impl(ctx):
    executable = ctx.actions.declare_file(ctx.label.name + ".sh")
    script = """#!/usr/bin/env bash
set -euo pipefail
runfiles="${RUNFILES_DIR:-${TEST_SRCDIR:-$0.runfiles}}"
exec "$runfiles/"%s --preserve-symlinks --preserve-symlinks-main --test "$runfiles/"%s "$@"
""" % (_quote(_runfile(ctx, ctx.file._node)), _quote(_runfile(ctx, ctx.file.src)))
    ctx.actions.write(executable, script, is_executable = True)
    runfiles = ctx.runfiles(files = [ctx.file._node, ctx.file.src] + ctx.files.data)
    for target in ctx.attr.data:
        runfiles = runfiles.merge(target[DefaultInfo].default_runfiles)
    return [DefaultInfo(executable = executable, runfiles = runfiles)]

node_test = rule(
    implementation = _node_test_impl,
    test = True,
    attrs = {
        "src": attr.label(allow_single_file = [".mjs", ".js"], mandatory = True),
        "data": attr.label_list(allow_files = True),
        "_node": attr.label(default = Label("@lean_web_node//:bin/node"), allow_single_file = True, cfg = "exec"),
    },
)
