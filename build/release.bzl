def _quote(value):
    return "'" + value.replace("'", "'\"'\"'") + "'"

def _runfile(ctx, file):
    return file.short_path[3:] if file.short_path.startswith("../") else ctx.workspace_name + "/" + file.short_path

def _label(target):
    return str(target.label).replace("@@//", "//")

def _release_impl(ctx):
    if not ctx.file.artifact.is_directory:
        fail("release requires an assembled output directory")
    if not ctx.attr.checks:
        fail("release requires application check targets")
    specification = ctx.actions.declare_file(ctx.label.name + ".json")
    ctx.actions.write(specification, json.encode({
        "artifact": _label(ctx.attr.artifact),
        "checks": [_label(target) for target in ctx.attr.checks],
        "assurance": _label(ctx.attr._assurance),
        "assuranceManifest": _label(ctx.attr._assurance_manifest),
        "buildOptions": ctx.attr.build_options,
    }))
    executable = ctx.actions.declare_file(ctx.label.name + ".sh")
    ctx.actions.write(executable, """#!/usr/bin/env bash
set -euo pipefail
runfiles="${RUNFILES_DIR:-${TEST_SRCDIR:-$0.runfiles}}"
exec "$runfiles/"%s --preserve-symlinks --preserve-symlinks-main "$runfiles/"%s "$runfiles/"%s "$@"
""" % tuple([_quote(_runfile(ctx, file)) for file in [ctx.file._node, ctx.file._tool, specification]]), is_executable = True)
    return [DefaultInfo(executable = executable, runfiles = ctx.runfiles(files = [ctx.file._node, ctx.file._tool, specification]))]

_release = rule(
    implementation = _release_impl,
    executable = True,
    attrs = {
        "artifact": attr.label(allow_single_file = True, mandatory = True),
        "checks": attr.label_list(mandatory = True),
        "build_options": attr.string_list(),
        "_assurance": attr.label(default = Label("//:assurance")),
        "_assurance_manifest": attr.label(default = Label("//:assurance_manifest")),
        "_node": attr.label(default = Label("@lean_web_node//:bin/node"), allow_single_file = True, cfg = "exec"),
        "_tool": attr.label(default = Label("//build:release.mjs"), allow_single_file = True),
    },
)

def release(name, **kwargs):
    _release(name = name, testonly = True, **kwargs)
