load(":css.bzl", "CssInfo")

def _source_path(file):
    if file.short_path.startswith("../"):
        return file.short_path[3:].split("/", 1)[1]
    return file.short_path

def _static_site_impl(ctx):
    output = ctx.actions.declare_directory(ctx.label.name)
    specification = ctx.actions.declare_file(ctx.label.name + ".inputs.json")
    styles = [target[CssInfo].sources for target in [ctx.attr.entry] + ctx.attr.srcs if CssInfo in target]
    sources = depset([ctx.file.entry] + ctx.files.srcs + ctx.files.worker_entries, transitive = styles).to_list()
    workers = []
    for target, name in ctx.attr.worker_entries.items():
        files = target[DefaultInfo].files.to_list()
        if len(files) != 1 or files[0].extension != "mjs":
            fail("Each worker entry must name one JavaScript module")
        workers.append({"name": name, "entry": _source_path(files[0])})
    public_assets = []
    public_files = []
    for target, destination in ctx.attr.public_assets.items():
        files = target[DefaultInfo].files.to_list()
        if len(files) != 1 or files[0].is_directory:
            fail("Each public asset must name one file")
        public_files.append(files[0])
        public_assets.append({"from": files[0].path, "to": destination})
    ctx.actions.write(specification, json.encode({
        "entry": _source_path(ctx.file.entry),
        "template": ctx.file.template.path,
        "files": [{"from": file.path, "to": _source_path(file)} for file in sources],
        "publicAssets": public_assets,
        "workers": workers,
        "output": output.path,
        "esbuild": ctx.file._esbuild.path,
        "profile": ctx.executable._profile.path,
        "sourceMaps": ctx.attr.source_maps,
        "publishSourceMaps": ctx.attr.publish_source_maps,
        "hydrationSchemas": [json.decode(value) for value in ctx.attr.hydration_schemas],
        "assurance": [file.path for file in ctx.files.assurance if file.extension == "json"],
    }))
    ctx.actions.run(
        executable = ctx.file._node,
        arguments = ["--preserve-symlinks", "--preserve-symlinks-main", ctx.file._builder.path, specification.path],
        inputs = depset([specification, ctx.file._builder, ctx.file._formats, ctx.file._version, ctx.file.entry, ctx.file.template] +
            public_files + sources + ctx.files.assurance),
        tools = [ctx.file._esbuild, ctx.attr._profile[DefaultInfo].files_to_run],
        outputs = [output],
        mnemonic = "LeanWebStaticSite",
    )
    return [DefaultInfo(files = depset([output]), runfiles = ctx.runfiles(files = [output]))]

_static_site = rule(
    implementation = _static_site_impl,
    attrs = {
        "entry": attr.label(allow_single_file = [".mjs"], mandatory = True),
        "template": attr.label(allow_single_file = [".html"], mandatory = True),
        "srcs": attr.label_list(allow_files = True),
        "public_assets": attr.label_keyed_string_dict(allow_files = True),
        "worker_entries": attr.label_keyed_string_dict(allow_files = [".mjs"]),
        "assurance": attr.label(allow_files = True, default = Label("//:assurance_manifest")),
        "source_maps": attr.bool(),
        "publish_source_maps": attr.bool(),
        "hydration_schemas": attr.string_list(),
        "_formats": attr.label(allow_single_file = True, default = Label("//build:formats.mjs")),
        "_builder": attr.label(allow_single_file = True, default = Label("//build:site.mjs")),
        "_version": attr.label(allow_single_file = True, default = Label("//runtime:version.mjs")),
        "_profile": attr.label(executable = True, cfg = "exec", default = Label("//lean/Web/Compiler/Tool:profile")),
        "_node": attr.label(allow_single_file = True, default = Label("@lean_web_node//:bin/node"), cfg = "exec"),
        "_esbuild": attr.label(allow_single_file = True, default = Label("@lean_web_node//:bin/esbuild"), cfg = "exec"),
    },
)

def static_site(name, hydration_schemas = [], **kwargs):
    if "testonly" not in kwargs:
        kwargs["testonly"] = True
    _static_site(name = name, hydration_schemas = [json.encode(value) for value in hydration_schemas], **kwargs)

def _runfile(ctx, file):
    return file.short_path[3:] if file.short_path.startswith("../") else ctx.workspace_name + "/" + file.short_path

def _quote(value):
    return "'" + value.replace("'", "'\"'\"'") + "'"

def _static_preview_impl(ctx):
    site = ctx.file.site
    if not site.is_directory:
        fail("static_preview requires a static_site output directory")
    executable = ctx.actions.declare_file(ctx.label.name + ".sh")
    script = """#!/usr/bin/env bash
set -euo pipefail
runfiles="${RUNFILES_DIR:-${TEST_SRCDIR:-$0.runfiles}}"
exec "$runfiles/"%s --preserve-symlinks --preserve-symlinks-main "$runfiles/"%s "$runfiles/"%s "$@"
""" % tuple([_quote(_runfile(ctx, file)) for file in [ctx.file._node, ctx.file._server, site]])
    ctx.actions.write(executable, script, is_executable = True)
    return [DefaultInfo(executable = executable, runfiles = ctx.runfiles(files = [ctx.file._node, ctx.file._server, ctx.file._static_handler, site]))]

_static_preview = rule(
    implementation = _static_preview_impl,
    executable = True,
    attrs = {
        "site": attr.label(mandatory = True, allow_single_file = True),
        "_server": attr.label(default = Label("//build:serve.mjs"), allow_single_file = True),
        "_static_handler": attr.label(default = Label("//build:static-handler.mjs"), allow_single_file = True),
        "_node": attr.label(default = Label("@lean_web_node//:bin/node"), allow_single_file = True, cfg = "exec"),
    },
)

def static_preview(name, **kwargs):
    if "testonly" not in kwargs:
        kwargs["testonly"] = True
    _static_preview(name = name, **kwargs)
