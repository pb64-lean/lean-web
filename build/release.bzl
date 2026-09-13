load("@aspect_rules_js//js:defs.bzl", "js_binary")

def _label(target):
    return str(target.label).replace("@@//", "//")

def _configuration_impl(ctx):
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
    return [DefaultInfo(files = depset([specification]))]

_configuration = rule(
    implementation = _configuration_impl,
    attrs = {
        "artifact": attr.label(allow_single_file = True, mandatory = True),
        "checks": attr.label_list(mandatory = True),
        "build_options": attr.string_list(),
        "_assurance": attr.label(default = Label("//:assurance")),
        "_assurance_manifest": attr.label(default = Label("//:assurance_manifest")),
    },
)

def release(name, artifact, checks, build_options = [], **kwargs):
    configuration = name + "_configuration"
    _configuration(
        name = configuration,
        artifact = artifact,
        checks = checks,
        build_options = build_options,
        testonly = True,
        visibility = ["//visibility:private"],
    )
    js_binary(
        name = name,
        entry_point = Label("//build:release.mjs"),
        data = [":" + configuration],
        fixed_args = ["$(rootpath :%s)" % configuration],
        node_options = ["--preserve-symlinks"],
        copy_data_to_bin = False,
        patch_node_fs = False,
        testonly = True,
        **kwargs
    )
