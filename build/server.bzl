def _source_path(file):
    return file.short_path[3:].split("/", 1)[1] if file.short_path.startswith("../") else file.short_path

def _runfile(ctx, file):
    return file.short_path[3:] if file.short_path.startswith("../") else ctx.workspace_name + "/" + file.short_path

def _quote(value):
    return "'" + value.replace("'", "'\"'\"'") + "'"

def _node_server_impl(ctx):
    output = ctx.actions.declare_directory(ctx.label.name)
    specification = ctx.actions.declare_file(ctx.label.name + ".inputs.json")
    sources = depset([ctx.file.entry] + ctx.files.srcs).to_list()
    private_files = []
    private_inputs = []
    for target, destination in ctx.attr.private_files.items():
        files = target[DefaultInfo].files.to_list()
        if len(files) != 1 or files[0].is_directory:
            fail("Each private file must name one file")
        private_inputs.append(files[0])
        private_files.append({"from": files[0].path, "to": destination})
    if ctx.file.site and not ctx.file.site.is_directory:
        fail("site must be a static_site or static_pages output directory")
    ctx.actions.write(specification, json.encode({
        "entry": _source_path(ctx.file.entry),
        "files": [{"from": file.path, "to": _source_path(file)} for file in sources],
        "privateFiles": private_files,
        "site": ctx.file.site.path if ctx.file.site else None,
        "declaredSiteTree": True,
        "output": output.path,
        "esbuild": ctx.file._esbuild.path,
        "profile": ctx.executable._profile.path,
        "sourceMaps": ctx.attr.source_maps,
        "assurance": [file.path for file in ctx.files.assurance if file.extension == "json"],
    }))
    ctx.actions.run(
        executable = ctx.file._node,
        arguments = ["--preserve-symlinks", "--preserve-symlinks-main", ctx.file._builder.path, specification.path],
        inputs = depset([specification, ctx.file._builder, ctx.file._version] + sources + private_inputs +
            ctx.files.site + ctx.files.assurance),
        tools = [ctx.file._esbuild, ctx.attr._profile[DefaultInfo].files_to_run],
        outputs = [output],
        mnemonic = "LeanWebNodeServer",
        execution_requirements = {"block-network": "1"},
    )
    executable = ctx.actions.declare_file(ctx.label.name + ".sh")
    bootstrap = """const {realpathSync}=require('node:fs');
const {dirname}=require('node:path');
const {pathToFileURL}=require('node:url');
const entry=realpathSync(process.argv[1]);
process.env.LEAN_WEB_SERVER_ARTIFACT=dirname(dirname(entry));
process.argv=[process.execPath,entry,...process.argv.slice(2)];
import(pathToFileURL(entry).href).catch(error=>{console.error(error);process.exitCode=1});"""
    ctx.actions.write(executable, """#!/usr/bin/env bash
set -euo pipefail
runfiles="${RUNFILES_DIR:-${TEST_SRCDIR:-$0.runfiles}}"
exec "$runfiles/"%s --enable-source-maps -e %s "$runfiles/"%s/server/main.mjs "$@"
""" % (_quote(_runfile(ctx, ctx.file._node)), _quote(bootstrap), _quote(_runfile(ctx, output))), is_executable = True)
    return [DefaultInfo(files = depset([output]), executable = executable,
        runfiles = ctx.runfiles(files = [ctx.file._node, output]))]

_node_server = rule(
    implementation = _node_server_impl,
    executable = True,
    attrs = {
        "entry": attr.label(allow_single_file = [".mjs"], mandatory = True),
        "srcs": attr.label_list(allow_files = True),
        "site": attr.label(allow_single_file = True),
        "private_files": attr.label_keyed_string_dict(allow_files = True),
        "source_maps": attr.bool(default = True),
        "assurance": attr.label(allow_files = True, default = Label("//:assurance_manifest")),
        "_builder": attr.label(allow_single_file = True, default = Label("//build:server.mjs")),
        "_version": attr.label(allow_single_file = True, default = Label("//runtime:version.mjs")),
        "_profile": attr.label(executable = True, cfg = "exec", default = Label("//lean/Web/Compiler/Tool:profile")),
        "_node": attr.label(allow_single_file = True, default = Label("@lean_web_node//:bin/node"), cfg = "exec"),
        "_esbuild": attr.label(allow_single_file = True, default = Label("@lean_web_node//:bin/esbuild"), cfg = "exec"),
    },
)

def node_server(name, **kwargs):
    if "testonly" not in kwargs:
        kwargs["testonly"] = True
    _node_server(name = name, **kwargs)
