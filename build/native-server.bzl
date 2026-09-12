def _runtime_repository_impl(ctx):
    nix_store = ctx.which("nix-store")
    if not nix_store:
        fail("Native runtime discovery requires nix-store")
    for root in ctx.attr.roots:
        if not root.startswith("/nix/store/") or len(root.split("/")) != 4:
            fail("Native runtime roots must be explicit Nix store paths")
    realized = ctx.execute([nix_store, "--realise"] + ctx.attr.roots, timeout = 3600, quiet = True)
    if realized.return_code:
        fail("Cannot realize pinned native runtime roots: " + realized.stderr)
    closure = ctx.execute([nix_store, "--query", "--requisites"] + ctx.attr.roots, quiet = True)
    if closure.return_code:
        fail("Cannot read pinned native runtime closure: " + closure.stderr)
    roots = sorted(closure.stdout.strip().split("\n"))
    entries = []
    seen = {}
    for root in roots:
        pending = [ctx.path(root + "/lib"), ctx.path(root + "/lib64")]
        for _ in range(16):
            children = []
            for directory in pending:
                if not directory.exists or not directory.is_dir:
                    continue
                for path in directory.readdir():
                    if path.is_dir:
                        children.append(path)
                    elif path.basename.endswith(".so") or ".so." in path.basename:
                        original = str(path)
                        if original in seen:
                            continue
                        seen[original] = True
                        destination = "files/" + original[len("/nix/store/"):]
                        ctx.symlink(path, destination)
                        entries.append({"path": original, "file": destination})
            pending = children
        if pending:
            fail("Native runtime library directory nesting exceeds the supported limit")
    ctx.file("runtime.json", json.encode({"roots": ctx.attr.roots, "closure": roots, "files": entries}) + "\n")
    names = [entry["file"] for entry in entries]
    ctx.file("BUILD.bazel", "exports_files(" + repr(["runtime.json"] + names) + ", visibility = [\"//visibility:public\"])\n" +
        "filegroup(name=\"files\", srcs=" + repr(names) + ", visibility=[\"//visibility:public\"])\n")

_runtime_repository = repository_rule(implementation = _runtime_repository_impl, attrs = {"roots": attr.string_list(mandatory = True)})

def _runtime_extension_impl(ctx):
    for module in ctx.modules:
        for runtime in module.tags.runtime:
            _runtime_repository(name = runtime.name, roots = runtime.roots)
    return ctx.extension_metadata(reproducible = True)

native_runtime = module_extension(
    implementation = _runtime_extension_impl,
    tag_classes = {"runtime": tag_class(attrs = {"name": attr.string(mandatory = True), "roots": attr.string_list(mandatory = True)})},
)

def _source_path(file):
    return file.short_path[3:].split("/", 1)[1] if file.short_path.startswith("../") else file.short_path

def _native_server_impl(ctx):
    output = ctx.actions.declare_directory(ctx.label.name)
    specification = ctx.actions.declare_file(ctx.label.name + ".inputs.json")
    if ctx.file.site and not ctx.file.site.is_directory:
        fail("Native site input must be a static_site or static_pages output directory")
    ctx.actions.write(specification, json.encode({
        "executable": ctx.executable.executable.path,
        "site": ctx.file.site.path if ctx.file.site else None,
        "declaredSiteTree": True,
        "output": output.path,
        "runtimeManifest": ctx.file._runtime_manifest.path,
        "runtimeFiles": [{"from": file.path, "to": _source_path(file)} for file in ctx.files._runtime_files],
        "profile": ctx.executable._profile.path,
        "assurance": [file.path for file in ctx.files.assurance if file.extension == "json"],
    }))
    ctx.actions.run(
        executable = ctx.file._node,
        arguments = ["--preserve-symlinks", "--preserve-symlinks-main", ctx.file._builder.path, specification.path],
        inputs = depset([specification, ctx.file._builder, ctx.file._version, ctx.executable.executable,
            ctx.file._runtime_manifest] + ctx.files._runtime_files + ctx.files.site + ctx.files.assurance),
        tools = [ctx.attr._profile[DefaultInfo].files_to_run],
        outputs = [output],
        mnemonic = "LeanWebNativeServer",
        execution_requirements = {"block-network": "1"},
    )
    return [DefaultInfo(files = depset([output]), runfiles = ctx.runfiles(files = [output]))]

_native_server = rule(
    implementation = _native_server_impl,
    attrs = {
        "executable": attr.label(executable = True, cfg = "target", mandatory = True),
        "site": attr.label(allow_single_file = True),
        "assurance": attr.label(allow_files = True, default = Label("//:assurance_manifest")),
        "_runtime_manifest": attr.label(allow_single_file = True, default = Label("@lean_web_native_runtime//:runtime.json")),
        "_runtime_files": attr.label(default = Label("@lean_web_native_runtime//:files")),
        "_builder": attr.label(allow_single_file = True, default = Label("//build:native-server.mjs")),
        "_version": attr.label(allow_single_file = True, default = Label("//runtime:version.mjs")),
        "_profile": attr.label(executable = True, cfg = "exec", default = Label("//lean/Web/Compiler/Tool:profile")),
        "_node": attr.label(allow_single_file = True, cfg = "exec", default = Label("@lean_web_node//:bin/node")),
    },
)

def native_server(name, **kwargs):
    if "testonly" not in kwargs:
        kwargs["testonly"] = True
    _native_server(name = name, **kwargs)
