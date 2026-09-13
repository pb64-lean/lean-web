load("@aspect_rules_js//js:libs.bzl", "js_binary_lib")

visibility("//bazel/lean_web")

def _static_pages_impl(ctx):
    if not ctx.attr.pages or len(ctx.attr.pages) > 10000:
        fail("Static generation requires a finite nonempty page list of at most 10000 pages")
    output = ctx.actions.declare_directory(ctx.label.name)
    specification = ctx.actions.declare_file(ctx.label.name + ".inputs.json")
    pages = []
    inputs = []
    for index, (target, route) in enumerate(ctx.attr.pages.items()):
        files = target[DefaultInfo].files.to_list()
        if len(files) != 1 or files[0].is_directory:
            fail("Each page input must name one file")
        rendered = ctx.actions.declare_file(ctx.label.name + ".pages/" + str(index) + ".json")
        js_binary_lib.run_binary_action(
            ctx,
            executable = ctx.attr._builder[DefaultInfo].files_to_run,
            env = {"JS_BINARY__NO_CD_BINDIR": "1"},
            use_default_shell_env = True,
            arguments = ["render", ctx.executable.renderer.path, files[0].path, route, rendered.path],
            inputs = depset(files),
            tools = [ctx.attr.renderer[DefaultInfo].files_to_run],
            outputs = [rendered],
            execution_requirements = {"block-network": "1"},
            mnemonic = "LeanWebRenderPage",
            progress_message = "Rendering static page " + route,
        )
        inputs.append(rendered)
        pages.append({"result": rendered.path, "route": route})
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
        "pages": pages,
        "publicAssets": assets,
        "clientSite": ctx.file.client_site.path if ctx.file.client_site else None,
        "clientRoutes": ctx.attr.client_routes,
        "profile": ctx.executable._profile.path,
    }))
    js_binary_lib.run_binary_action(
        ctx,
        executable = ctx.attr._builder[DefaultInfo].files_to_run,
        env = {"JS_BINARY__NO_CD_BINDIR": "1"},
        use_default_shell_env = True,
        arguments = ["assemble", specification.path],
        inputs = depset(inputs + [specification]),
        tools = [ctx.attr._profile[DefaultInfo].files_to_run],
        outputs = [output],
        execution_requirements = {"block-network": "1"},
        mnemonic = "LeanWebStaticPages",
    )
    return [DefaultInfo(files = depset([output]), runfiles = ctx.runfiles(files = [output]))]

static_pages = rule(
    implementation = _static_pages_impl,
    attrs = {
        "renderer": attr.label(executable = True, cfg = "exec", mandatory = True),
        "pages": attr.label_keyed_string_dict(allow_files = True, mandatory = True),
        "client_site": attr.label(allow_single_file = True),
        "client_routes": attr.string_list(),
        "public_assets": attr.label_keyed_string_dict(allow_files = True),
        "_builder": attr.label(executable = True, cfg = "exec", default = Label("//bazel/lean_web/private:pages_builder")),
        "_profile": attr.label(executable = True, cfg = "exec", default = Label("//lean/Web/Compiler/Tool:profile")),
    },
)
