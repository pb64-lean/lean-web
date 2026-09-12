def _static_pages_impl(ctx):
    output = ctx.actions.declare_directory(ctx.label.name)
    specification = ctx.actions.declare_file(ctx.label.name + ".inputs.json")
    pages = []
    inputs = []
    for target, route in ctx.attr.pages.items():
        files = target[DefaultInfo].files.to_list()
        if len(files) != 1 or files[0].is_directory:
            fail("Each page input must name one file")
        inputs.append(files[0])
        pages.append({"input": files[0].path, "route": route})
    assets = []
    for target, destination in ctx.attr.public_assets.items():
        files = target[DefaultInfo].files.to_list()
        if len(files) != 1 or files[0].is_directory:
            fail("Each public asset must name one file")
        inputs.append(files[0])
        assets.append({"from": files[0].path, "to": destination})
    if ctx.file.client_site:
        if not ctx.file.client_site.is_directory:
            fail("client_site must be a static_site output directory")
        inputs.append(ctx.file.client_site)
    ctx.actions.write(specification, json.encode({
        "output": output.path,
        "renderer": ctx.executable.renderer.path,
        "pages": pages,
        "publicAssets": assets,
        "clientSite": ctx.file.client_site.path if ctx.file.client_site else None,
        "clientRoutes": ctx.attr.client_routes,
        "profile": ctx.executable._profile.path,
        "assurance": [file.path for file in ctx.files.assurance if file.extension == "json"],
    }))
    ctx.actions.run(
        executable = ctx.file._node,
        arguments = ["--preserve-symlinks", "--preserve-symlinks-main", ctx.file._builder.path, specification.path],
        inputs = depset(inputs + ctx.files.assurance + [specification, ctx.file._builder, ctx.file._formats, ctx.file._version]),
        tools = [ctx.attr.renderer[DefaultInfo].files_to_run, ctx.attr._profile[DefaultInfo].files_to_run],
        outputs = [output],
        execution_requirements = {"block-network": "1"},
        mnemonic = "LeanWebStaticPages",
    )
    return [DefaultInfo(files = depset([output]), runfiles = ctx.runfiles(files = [output]))]

_static_pages = rule(
    implementation = _static_pages_impl,
    attrs = {
        "renderer": attr.label(executable = True, cfg = "exec", mandatory = True),
        "pages": attr.label_keyed_string_dict(allow_files = True, mandatory = True),
        "client_site": attr.label(allow_single_file = True),
        "client_routes": attr.string_list(),
        "public_assets": attr.label_keyed_string_dict(allow_files = True),
        "assurance": attr.label(allow_files = True, default = Label("//:assurance_manifest")),
        "_builder": attr.label(allow_single_file = True, default = Label("//build:pages.mjs")),
        "_formats": attr.label(allow_single_file = True, default = Label("//build:formats.mjs")),
        "_version": attr.label(allow_single_file = True, default = Label("//runtime:version.mjs")),
        "_profile": attr.label(executable = True, cfg = "exec", default = Label("//lean/Web/Compiler/Tool:profile")),
        "_node": attr.label(allow_single_file = True, cfg = "exec", default = Label("@lean_web_node//:bin/node")),
    },
)

def static_pages(name, **kwargs):
    if "testonly" not in kwargs:
        kwargs["testonly"] = True
    _static_pages(name = name, **kwargs)
