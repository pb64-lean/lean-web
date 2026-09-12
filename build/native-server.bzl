load("@rules_cc//cc:find_cc_toolchain.bzl", "CC_TOOLCHAIN_ATTRS", "find_cpp_toolchain", "use_cc_toolchain")
load("@rules_cc//cc/common:cc_common.bzl", "cc_common")
load("@rules_cc//cc/common:cc_info.bzl", "CcInfo")
load("@rules_lean//lean:providers.bzl", "LeanInfo")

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
                for path in sorted(directory.readdir(), key = str):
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
    archives = []
    for name in ["libInit.a", "libStd.a", "libLean.a", "libleanrt.a", "libleancpp.a", "libleanmanifest.a"]:
        original = ctx.attr.roots[0] + "/lib/lean/" + name
        if not ctx.path(original).exists:
            fail("Pinned Lean static archive is missing: " + original)
        destination = "archives/" + name
        ctx.symlink(original, destination)
        archives.append(destination)
    link_libraries = []
    for original in ctx.attr.link_libraries:
        matched = [entry for entry in entries if entry["path"] == original]
        if len(matched) != 1:
            fail("Expected one pinned native link library: " + original)
        link_libraries.append(matched[0])
    for label in [ctx.attr._notices, ctx.attr._nixpkgs, ctx.attr._nixpkgs_pins]:
        ctx.watch(ctx.path(label))
    notice_result = ctx.execute([ctx.which("nix-build"), str(ctx.path(ctx.attr._notices)), "--argstr", "nixpkgsPath", str(ctx.path(ctx.attr._nixpkgs)), "--no-out-link"], timeout = 3600, quiet = True)
    if notice_result.return_code:
        fail("Cannot prepare pinned native license notices: " + notice_result.stderr)
    notices_root = notice_result.stdout.strip().split("\n")[-1]
    notice_files = []
    for package in sorted(ctx.path(notices_root).readdir(), key = str):
        if package.is_dir:
            for file in sorted(package.readdir(), key = str):
                if file.is_dir:
                    fail("Unexpected native license directory")
                destination = "notices/" + package.basename + "/" + file.basename
                ctx.symlink(file, destination)
                notice_files.append(destination)
        else:
            ctx.symlink(package, "notices/" + package.basename)
            notice_files.append("notices/" + package.basename)
    ctx.file("runtime.json", json.encode({"roots": ctx.attr.roots, "closure": roots, "files": entries, "notices": notice_files}) + "\n")
    names = [entry["file"] for entry in entries]
    ctx.file("BUILD.bazel", "exports_files(" + repr(["runtime.json"] + names + archives + notice_files) + ", visibility = [\"//visibility:public\"])\n" +
        "filegroup(name=\"files\", srcs=" + repr(names) + ", visibility=[\"//visibility:public\"])\n" +
        "filegroup(name=\"archives\", srcs=" + repr(archives) + ", visibility=[\"//visibility:public\"])\n" +
        "filegroup(name=\"link_libraries\", srcs=" + repr([entry["file"] for entry in link_libraries]) + ", visibility=[\"//visibility:public\"])\n" +
        "filegroup(name=\"notices\", srcs=" + repr(notice_files) + ", visibility=[\"//visibility:public\"])\n")

_runtime_repository = repository_rule(implementation = _runtime_repository_impl, attrs = {
    "roots": attr.string_list(mandatory = True),
    "link_libraries": attr.string_list(mandatory = True),
    "_notices": attr.label(default = Label("//build:native-notices.nix"), allow_single_file = True),
    "_nixpkgs": attr.label(default = Label("@rules_lean//:nixpkgs.nix"), allow_single_file = True),
    "_nixpkgs_pins": attr.label(default = Label("@rules_lean//:nixpkgs.json"), allow_single_file = True),
})

def _runtime_extension_impl(ctx):
    for module in ctx.modules:
        for runtime in module.tags.runtime:
            _runtime_repository(name = runtime.name, roots = runtime.roots, link_libraries = runtime.link_libraries)
    return ctx.extension_metadata(reproducible = True)

native_runtime = module_extension(
    implementation = _runtime_extension_impl,
    tag_classes = {"runtime": tag_class(attrs = {"name": attr.string(mandatory = True), "roots": attr.string_list(mandatory = True), "link_libraries": attr.string_list(mandatory = True)})},
)

def _source_path(file):
    return file.short_path[3:].split("/", 1)[1] if file.short_path.startswith("../") else file.short_path

_NativeLinkInfo = provider(fields = ["inputs", "lean_libraries"])

def _as_list(value):
    return value.to_list() if type(value) == "depset" else value

def _native_link_aspect_impl(target, ctx):
    inputs = []
    recompiled = []
    for name in ["deps", "implementation_deps", "exports"]:
        if not hasattr(ctx.rule.attr, name):
            continue
        dependencies = getattr(ctx.rule.attr, name)
        if type(dependencies) != "list":
            dependencies = [dependencies]
        for dependency in dependencies:
            if _NativeLinkInfo in dependency:
                inputs.append(dependency[_NativeLinkInfo].inputs)
                recompiled.append(dependency[_NativeLinkInfo].lean_libraries)
    direct = []
    libraries = []
    if CcInfo in target:
        direct = _as_list(target[CcInfo].linking_context.linker_inputs)
        if LeanInfo in target and target[LeanInfo].c_files.to_list():
            for linker_input in direct:
                if linker_input.owner == target.label:
                    libraries.extend([struct(library = library, sources = tuple(target[LeanInfo].c_files.to_list()))
                        for library in _as_list(linker_input.libraries)])
    return [_NativeLinkInfo(
        inputs = depset(direct, transitive = inputs),
        lean_libraries = depset(libraries, transitive = recompiled),
    )]

_native_link_aspect = aspect(
    implementation = _native_link_aspect_impl,
    attr_aspects = ["deps", "implementation_deps", "exports"],
    provides = [_NativeLinkInfo],
)

def _native_linking_context(ctx, toolchain):
    info = ctx.attr.executable[_NativeLinkInfo]
    sources = {file: True for file in ctx.attr.executable[LeanInfo].transitive_c_files.to_list()}
    recompiled = {entry.library: True for entry in info.lean_libraries.to_list()
        if all([source in sources for source in entry.sources])}
    runtimes = {}
    for name in ["shared_runtime_cc_info", "static_runtime_cc_info"]:
        runtime = getattr(toolchain, name, None)
        if runtime:
            for linker_input in _as_list(runtime.linking_context.linker_inputs):
                runtimes[linker_input] = True
    inputs = []
    for linker_input in info.inputs.to_list():
        if linker_input in runtimes:
            continue
        # Recompiled Lean archives are replaced while their native options remain.
        original_libraries = _as_list(linker_input.libraries)
        libraries = [library for library in original_libraries if library not in recompiled]
        if len(libraries) == len(original_libraries):
            inputs.append(linker_input)
            continue
        inputs.append(cc_common.create_linker_input(
            owner = linker_input.owner,
            libraries = depset(libraries),
            user_link_flags = depset(_as_list(linker_input.user_link_flags)),
            additional_inputs = depset(_as_list(linker_input.additional_inputs)),
        ))
    return cc_common.create_linking_context(linker_inputs = depset(inputs))

def _native_link_impl(ctx):
    toolchain = ctx.toolchains["@rules_lean//lean:toolchain_type"].lean_toolchain
    cc_toolchain = find_cpp_toolchain(ctx)
    features = cc_common.configure_features(ctx = ctx, cc_toolchain = cc_toolchain,
        requested_features = ctx.features, unsupported_features = ctx.disabled_features)
    sources = ctx.attr.executable[LeanInfo].transitive_c_files.to_list()
    if not sources:
        fail("Native release linking requires generated Lean C sources")
    initializers = ctx.actions.declare_file(ctx.label.name + ".runtime.h")
    initializer_inputs = ctx.actions.declare_file(ctx.label.name + ".runtime.json")
    ctx.actions.write(initializer_inputs, json.encode({"sources": [file.path for file in sources], "output": initializers.path}))
    ctx.actions.run(
        executable = ctx.file._node,
        arguments = ["--preserve-symlinks", "--preserve-symlinks-main", ctx.file._builder.path, "--runtime-initializers", initializer_inputs.path],
        inputs = sources + [initializer_inputs, ctx.file._builder, ctx.file._version],
        outputs = [initializers],
        mnemonic = "LeanWebNativeInitialization",
        execution_requirements = {"block-network": "1"},
    )
    includes = [file.path[:-len("/lean/lean.h")] for file in toolchain.runtime_headers if file.path.endswith("/lean/lean.h")]
    if len(includes) != 1:
        fail("Native release linking requires one declared Lean runtime header root")
    _, objects = cc_common.compile(
        actions = ctx.actions, name = ctx.label.name, feature_configuration = features,
        cc_toolchain = cc_toolchain, srcs = sources, private_hdrs = toolchain.runtime_headers + [initializers],
        includes = includes,
        user_compile_flags = ["-O3", "-ffunction-sections", "-fdata-sections", "-include", initializers.path],
    )
    runtime_paths = {}
    for file in ctx.files._link_libraries:
        original = "/nix/store/" + _source_path(file)[len("files/"):]
        runtime_paths[original.rsplit("/", 1)[0]] = True
    link = cc_common.link(
        actions = ctx.actions, name = ctx.label.name, feature_configuration = features,
        cc_toolchain = cc_toolchain, output_type = "executable", link_deps_statically = True,
        compilation_outputs = objects,
        linking_contexts = [_native_linking_context(ctx, toolchain)],
        additional_inputs = ctx.files._archives + ctx.files._link_libraries,
        user_link_flags = ["-Wl,--gc-sections", "-Wl,--as-needed", "-Wl,--start-group"] +
            [file.path for file in ctx.files._archives] + ["-Wl,--end-group"] +
            [file.path for file in ctx.files._link_libraries] + ["-lm", "-ldl", "-lpthread"] +
            ["-Wl,-rpath," + path for path in sorted(runtime_paths)],
    )
    return [DefaultInfo(files = depset([link.executable]), executable = link.executable)]

_native_link = rule(
    implementation = _native_link_impl, executable = True,
    attrs = {
        "executable": attr.label(providers = [LeanInfo], mandatory = True, aspects = [_native_link_aspect]),
        "_archives": attr.label(default = Label("@lean_web_native_runtime//:archives")),
        "_link_libraries": attr.label(default = Label("@lean_web_native_runtime//:link_libraries")),
        "_builder": attr.label(allow_single_file = True, default = Label("//build:native-server.mjs")),
        "_version": attr.label(allow_single_file = True, default = Label("//runtime:version.mjs")),
        "_node": attr.label(allow_single_file = True, cfg = "exec", default = Label("@lean_web_node//:bin/node")),
    } | CC_TOOLCHAIN_ATTRS,
    fragments = ["cpp"], toolchains = ["@rules_lean//lean:toolchain_type"] + use_cc_toolchain(),
)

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
        "noticeFiles": [{"from": file.path, "to": _source_path(file)} for file in ctx.files._notices],
        "profile": ctx.executable._profile.path,
        "assurance": [file.path for file in ctx.files.assurance if file.extension == "json"],
    }))
    ctx.actions.run(
        executable = ctx.file._node,
        arguments = ["--preserve-symlinks", "--preserve-symlinks-main", ctx.file._builder.path, specification.path],
        inputs = depset([specification, ctx.file._builder, ctx.file._version, ctx.executable.executable,
            ctx.file._runtime_manifest] + ctx.files._runtime_files + ctx.files._notices + ctx.files.site + ctx.files.assurance),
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
        "_notices": attr.label(default = Label("@lean_web_native_runtime//:notices")),
        "_builder": attr.label(allow_single_file = True, default = Label("//build:native-server.mjs")),
        "_version": attr.label(allow_single_file = True, default = Label("//runtime:version.mjs")),
        "_profile": attr.label(executable = True, cfg = "exec", default = Label("//lean/Web/Compiler/Tool:profile")),
        "_node": attr.label(allow_single_file = True, cfg = "exec", default = Label("@lean_web_node//:bin/node")),
    },
)

def native_server(name, executable, **kwargs):
    if "testonly" not in kwargs:
        kwargs["testonly"] = True
    _native_link(name = name + "_link", executable = executable, testonly = kwargs["testonly"])
    _native_server(name = name, executable = ":" + name + "_link", **kwargs)
