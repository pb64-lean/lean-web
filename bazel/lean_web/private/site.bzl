load("@aspect_rules_esbuild//esbuild:defs.bzl", "esbuild")
load("@aspect_rules_js//js:libs.bzl", "js_binary_lib")
load("@aspect_rules_js//js:providers.bzl", "JsInfo")
load("@bazel_skylib//rules:native_binary.bzl", "native_binary")
load(":css.bzl", "CssInfo")

visibility("//bazel/lean_web")

def _source_path(file):
    if file.short_path.startswith("../"):
        return file.short_path[3:].split("/", 1)[1]
    return file.short_path

def _bin_path(ctx, file):
    if file.path.startswith(ctx.bin_dir.path + "/"):
        return file.path[len(ctx.bin_dir.path) + 1:]
    return file.path

def _site_inputs_impl(ctx):
    targets = [ctx.attr.entry] + ctx.attr.srcs + ctx.attr.worker_entries.keys()
    styles = [target[CssInfo].sources for target in targets if CssInfo in target]
    modules = [target[JsInfo].transitive_sources for target in targets if JsInfo in target]
    packages = [target[JsInfo].npm_sources for target in targets if JsInfo in target]
    sources = depset([ctx.file.entry] + ctx.files.srcs + ctx.files.worker_entries, transitive = styles + modules + packages)
    workers = {}
    for target, name in ctx.attr.worker_entries.items():
        if not name or len(name) > 64 or any([name[index] not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for index in range(len(name))]) or name in workers:
            fail("Invalid or repeated worker asset name: " + name)
        files = target[DefaultInfo].files.to_list()
        if len(files) != 1 or files[0].extension != "mjs":
            fail("Each worker entry must name one JavaScript module")
        workers[name] = _bin_path(ctx, files[0])
    ctx.actions.write(ctx.outputs.worker_args, json.encode({"entryPoints": workers}))
    worker_module = _bin_path(ctx, ctx.outputs.config)[:-len(".config.mjs")] + ".workers.mjs"
    ctx.actions.write(ctx.outputs.config, "export default " + json.encode({
        "entryNames": "app.[hash]",
        "chunkNames": "chunk.[hash]",
        "assetNames": "asset.[hash]",
        "alias": {"lean-web:workers": "./" + worker_module},
        "loader": {"." + extension: "file" for extension in ["svg", "png", "jpg", "jpeg", "gif", "webp", "avif", "woff", "woff2", "ttf", "otf"]},
        "outExtension": {".js": ".mjs"},
    }) + ";\n")
    ctx.actions.write(ctx.outputs.sources_info, json.encode({
        "entry": _bin_path(ctx, ctx.file.entry),
        "workers": workers,
        "files": [{"from": file.path, "path": _bin_path(ctx, file), "logical": _source_path(file), "directory": file.is_directory} for file in sources.to_list()],
    }))
    return [DefaultInfo(files = sources)]

_site_inputs = rule(
    implementation = _site_inputs_impl,
    attrs = {
        "entry": attr.label(allow_single_file = [".mjs"], mandatory = True),
        "srcs": attr.label_list(allow_files = True),
        "worker_entries": attr.label_keyed_string_dict(allow_files = [".mjs"]),
        "config": attr.output(mandatory = True),
        "worker_args": attr.output(mandatory = True),
        "sources_info": attr.output(mandatory = True),
    },
)

def _bundle(files):
    directories = [file for file in files if file.is_directory]
    metadata = [file for file in files if file.basename.endswith("_metadata.json")]
    if len(directories) != 1 or len(metadata) != 1:
        fail("Expected one esbuild output directory and metadata file")
    return {"directory": directories[0].path, "metadata": metadata[0].path}

def _worker_urls_impl(ctx):
    specification = ctx.actions.declare_file(ctx.label.name + ".inputs.json")
    ctx.actions.write(specification, json.encode({
        "root": ctx.bin_dir.path,
        "sources": ctx.file.sources_info.path,
        "bundle": _bundle(ctx.files.bundle) if ctx.attr.bundle else None,
        "module": ctx.outputs.module.path,
        "manifest": ctx.outputs.manifest.path,
    }))
    js_binary_lib.run_binary_action(
        ctx,
        use_default_shell_env = True,
        executable = ctx.attr._builder[DefaultInfo].files_to_run,
        arguments = [specification.path],
        env = {"JS_BINARY__NO_CD_BINDIR": "1"},
        inputs = [specification, ctx.file.sources_info] + ctx.files.bundle,
        outputs = [ctx.outputs.module, ctx.outputs.manifest],
        mnemonic = "LeanWebWorkerUrls",
    )
    return [DefaultInfo(files = depset([ctx.outputs.module, ctx.outputs.manifest]))]

_worker_urls = rule(
    implementation = _worker_urls_impl,
    attrs = {
        "sources_info": attr.label(allow_single_file = True, mandatory = True),
        "bundle": attr.label(allow_files = True),
        "module": attr.output(mandatory = True),
        "manifest": attr.output(mandatory = True),
        "_builder": attr.label(executable = True, cfg = "exec", default = Label("//bazel/lean_web/private:site_workers")),
    },
)

def _static_site_impl(ctx):
    output = ctx.actions.declare_directory(ctx.label.name)
    specification = ctx.actions.declare_file(ctx.label.name + ".inputs.json")
    public_assets = []
    public_files = []
    for target, destination in ctx.attr.public_assets.items():
        files = target[DefaultInfo].files.to_list()
        if len(files) != 1 or files[0].is_directory:
            fail("Each public asset must name one file")
        public_files.append(files[0])
        public_assets.append({"from": files[0].path, "to": destination})
    ctx.actions.write(specification, json.encode({
        "root": ctx.bin_dir.path,
        "sources": ctx.file.sources_info.path,
        "browserBundle": _bundle(ctx.files.browser_bundle),
        "workerBundle": _bundle(ctx.files.worker_bundle) if ctx.attr.worker_bundle else None,
        "workers": ctx.file.workers.path,
        "workerModule": {"from": ctx.file.worker_module.path, "path": _bin_path(ctx, ctx.file.worker_module), "logical": _source_path(ctx.file.worker_module)},
        "template": ctx.file.template.path,
        "publicAssets": public_assets,
        "output": output.path,
        "profile": ctx.executable._profile.path,
        "sourceMaps": ctx.attr.source_maps,
        "publishSourceMaps": ctx.attr.publish_source_maps,
        "hydrationSchemas": [json.decode(value) for value in ctx.attr.hydration_schemas],
    }))
    js_binary_lib.run_binary_action(
        ctx,
        use_default_shell_env = True,
        executable = ctx.attr._builder[DefaultInfo].files_to_run,
        arguments = [specification.path],
        env = {"JS_BINARY__NO_CD_BINDIR": "1"},
        inputs = [specification, ctx.file.sources_info, ctx.file.workers, ctx.file.worker_module, ctx.file.template] +
            public_files + ctx.files.srcs + ctx.files.browser_bundle + ctx.files.worker_bundle,
        tools = [ctx.attr._profile[DefaultInfo].files_to_run],
        outputs = [output],
        mnemonic = "LeanWebStaticSite",
    )
    return [DefaultInfo(files = depset([output]), runfiles = ctx.runfiles(files = [output]))]

_static_site = rule(
    implementation = _static_site_impl,
    attrs = {
        "template": attr.label(allow_single_file = [".html"], mandatory = True),
        "srcs": attr.label_list(allow_files = True),
        "sources_info": attr.label(allow_single_file = True, mandatory = True),
        "browser_bundle": attr.label(allow_files = True, mandatory = True),
        "worker_bundle": attr.label(allow_files = True),
        "workers": attr.label(allow_single_file = True, mandatory = True),
        "worker_module": attr.label(allow_single_file = True, mandatory = True),
        "public_assets": attr.label_keyed_string_dict(allow_files = True),
        "source_maps": attr.bool(),
        "publish_source_maps": attr.bool(),
        "hydration_schemas": attr.string_list(),
        "_builder": attr.label(executable = True, cfg = "exec", default = Label("//bazel/lean_web/private:site_builder")),
        "_profile": attr.label(executable = True, cfg = "exec", default = Label("//lean/Web/Compiler/Tool:profile")),
    },
)

def static_site(name, entry, template, srcs = [], worker_entries = {}, source_maps = False, publish_source_maps = False,
                hydration_schemas = [], **kwargs):
    if publish_source_maps and not source_maps:
        fail("Publishing source maps requires source map generation")
    internal = {"tags": kwargs.get("tags", []), "visibility": ["//visibility:private"]}
    if "testonly" in kwargs:
        internal["testonly"] = kwargs["testonly"]
    _site_inputs(
        name = name + "_inputs",
        entry = entry,
        srcs = srcs,
        worker_entries = worker_entries,
        config = name + ".config.mjs",
        worker_args = name + ".worker-args.json",
        sources_info = name + ".sources.json",
        **internal
    )
    bundling = {
        "srcs": [":" + name + "_inputs"] + [entry] + srcs + worker_entries.keys(),
        "format": "esm",
        "platform": "browser",
        "target": ["es2022"],
        "minify": True,
        "splitting": True,
        "output_dir": True,
        "metafile": True,
        "sources_content": True,
        "sourcemap": ("linked" if publish_source_maps else "external") if source_maps else "",
    }
    if worker_entries:
        esbuild(
            name = name + "_worker_bundle",
            entry_points = worker_entries.keys(),
            args_file = ":" + name + ".worker-args.json",
            config = {"entryNames": "worker.[name].[hash]", "chunkNames": "worker-chunk.[hash]", "outExtension": {".js": ".mjs"}},
            **dict(bundling, **internal)
        )
    _worker_urls(
        name = name + "_worker_urls",
        sources_info = ":" + name + ".sources.json",
        bundle = ":" + name + "_worker_bundle" if worker_entries else None,
        module = name + ".workers.mjs",
        manifest = name + ".workers.json",
        **internal
    )
    esbuild(
        name = name + "_browser_bundle",
        entry_point = entry,
        config = ":" + name + ".config.mjs",
        **dict(bundling, srcs = bundling["srcs"] + [":" + name + ".workers.mjs"], **internal)
    )
    _static_site(
        name = name,
        template = template,
        srcs = [":" + name + "_inputs"],
        sources_info = ":" + name + ".sources.json",
        browser_bundle = ":" + name + "_browser_bundle",
        worker_bundle = ":" + name + "_worker_bundle" if worker_entries else None,
        workers = ":" + name + ".workers.json",
        worker_module = ":" + name + ".workers.mjs",
        source_maps = source_maps,
        publish_source_maps = publish_source_maps,
        hydration_schemas = [json.encode(value) for value in hydration_schemas],
        **kwargs
    )

def wasm_static_site(name, entry, bundle, template, srcs = [], worker_entries = {}, source_maps = False,
                     publish_source_maps = False, hydration_schemas = [], public_assets = {}, additional_bundles = {}, **kwargs):
    assets = dict(public_assets)
    internal = {"visibility": ["//visibility:private"]}
    if "testonly" in kwargs:
        internal["testonly"] = kwargs["testonly"]
    bundles = [(bundle, "")] + additional_bundles.items()
    for index, (target, directory) in enumerate(bundles):
        if directory and (directory.startswith("/") or any([part in ["", ".", ".."] for part in directory.split("/")])):
            fail("Additional Wasm bundle directories must be relative paths")
        bundle_name = Label(target).name
        for output_group, extension in {"module": ".mjs", "wasm": ".wasm", "types": ".d.mts", "manifest": ".manifest.json"}.items():
            group = name + "_wasm_" + str(index) + "_" + output_group
            native.filegroup(
                name = group,
                srcs = [target],
                output_group = output_group,
                **internal
            )
            assets[":" + group] = "assets/" + (directory + "/" if directory else "") + bundle_name + extension
    static_site(
        name = name,
        entry = entry,
        template = template,
        srcs = srcs,
        worker_entries = worker_entries,
        source_maps = source_maps,
        publish_source_maps = publish_source_maps,
        hydration_schemas = hydration_schemas,
        public_assets = assets,
        **kwargs
    )

def _static_preview_impl(name, visibility, site, args, env, **kwargs):
    native_binary(
        name = name,
        visibility = visibility,
        src = Label("//lean/Web/Server/Tool:preview"),
        data = [site],
        args = ["$(rootpath %s)" % site] + args,
        env = env,
        **kwargs
    )

static_preview = macro(
    implementation = _static_preview_impl,
    inherit_attrs = "common",
    attrs = {
        "site": attr.label(mandatory = True, allow_single_file = True, configurable = False),
        "args": attr.string_list(configurable = False),
        "env": attr.string_dict(),
    },
)
