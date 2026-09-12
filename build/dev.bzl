def _quote(value):
    return "'" + value.replace("'", "'\"'\"'") + "'"

def _runfile(ctx, file):
    return file.short_path[3:] if file.short_path.startswith("../") else ctx.workspace_name + "/" + file.short_path

def _development_impl(ctx):
    configuration = ctx.actions.declare_file(ctx.label.name + ".json")
    ctx.actions.write(configuration, json.encode({
        "target": ctx.attr.target,
        "watch": ctx.attr.watch,
        "port": ctx.attr.port,
        "application": {"target": ctx.attr.application, "arguments": ctx.attr.application_arguments,
                        "readyPattern": ctx.attr.application_ready} if ctx.attr.application else None,
    }))
    executable = ctx.actions.declare_file(ctx.label.name + ".sh")
    script = """#!/usr/bin/env bash
set -euo pipefail
runfiles="${RUNFILES_DIR:-${TEST_SRCDIR:-$0.runfiles}}"
exec "$runfiles/"%s --preserve-symlinks --preserve-symlinks-main "$runfiles/"%s "$runfiles/"%s "$@"
""" % tuple([_quote(_runfile(ctx, file)) for file in [ctx.file._node, ctx.file._command, configuration]])
    ctx.actions.write(executable, script, is_executable = True)
    return [DefaultInfo(executable = executable, runfiles = ctx.runfiles(files = [configuration, ctx.file._node,
        ctx.file._command, ctx.file._serve, ctx.file._static_handler, ctx.file._client, ctx.file._style]))]

_development = rule(
    implementation = _development_impl,
    executable = True,
    attrs = {
        "target": attr.string(mandatory = True),
        "watch": attr.string_list(mandatory = True),
        "port": attr.int(default = 8080),
        "application": attr.string(),
        "application_arguments": attr.string_list(),
        "application_ready": attr.string(),
        "_command": attr.label(default = Label("//build:dev.mjs"), allow_single_file = True),
        "_serve": attr.label(default = Label("//build:serve.mjs"), allow_single_file = True),
        "_static_handler": attr.label(default = Label("//build:static-handler.mjs"), allow_single_file = True),
        "_client": attr.label(default = Label("//build:dev-client.mjs"), allow_single_file = True),
        "_style": attr.label(default = Label("//build:dev.css"), allow_single_file = True),
        "_node": attr.label(default = Label("@lean_web_node//:bin/node"), allow_single_file = True, cfg = "exec"),
    },
)

def development(name, **kwargs):
    if "testonly" not in kwargs:
        kwargs["testonly"] = True
    _development(name = name, **kwargs)
