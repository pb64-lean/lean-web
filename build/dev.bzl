load("@aspect_rules_js//js:defs.bzl", "js_binary")

def _configuration_impl(ctx):
    configuration = ctx.actions.declare_file(ctx.label.name + ".json")
    ctx.actions.write(configuration, json.encode({
        "target": ctx.attr.target,
        "watch": ctx.attr.watch,
        "port": ctx.attr.port,
        "application": {
            "target": ctx.attr.application,
            "arguments": ctx.attr.application_arguments,
            "readyPattern": ctx.attr.application_ready,
        } if ctx.attr.application else None,
    }))
    return [DefaultInfo(files = depset([configuration]))]

_configuration = rule(
    implementation = _configuration_impl,
    attrs = {
        "target": attr.string(mandatory = True),
        "watch": attr.string_list(mandatory = True),
        "port": attr.int(default = 8080),
        "application": attr.string(),
        "application_arguments": attr.string_list(),
        "application_ready": attr.string(),
    },
)

def development(name, target, watch, port = 8080, application = "", application_arguments = [], application_ready = "", **kwargs):
    configuration = name + "_configuration"
    kwargs.setdefault("testonly", True)
    _configuration(
        name = configuration,
        target = target,
        watch = watch,
        port = port,
        application = application,
        application_arguments = application_arguments,
        application_ready = application_ready,
        testonly = kwargs["testonly"],
        visibility = ["//visibility:private"],
    )
    js_binary(
        name = name,
        entry_point = Label("//build:dev.mjs"),
        fixed_args = ["$(rootpath :%s)" % configuration],
        data = [
            ":" + configuration,
            Label("//build:serve.mjs"),
            Label("//build:static-handler.mjs"),
            Label("//build:dev-client.mjs"),
            Label("//build:dev.css"),
        ],
        node_options = ["--preserve-symlinks"],
        copy_data_to_bin = False,
        patch_node_fs = False,
        **kwargs
    )
