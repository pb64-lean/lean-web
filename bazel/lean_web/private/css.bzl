load("@bazel_lib//lib:copy_file.bzl", "COPY_FILE_TOOLCHAINS", "copy_file_action")
load("@rules_lean//lean:defs.bzl", "lean_binary")

visibility("//bazel/lean_web")

CssInfo = provider(fields = ["sources"])

def _name(value):
    if not value or any([not part or "«" in part or "»" in part or "\n" in part for part in value.split(".")]):
        fail("Invalid Lean name: " + value)
    return ".".join(["«" + part + "»" for part in value.split(".")])

def _asset_name(index, file):
    extension = file.extension.lower() or "bin"
    if any([extension[position] not in "abcdefghijklmnopqrstuvwxyz0123456789" for position in range(len(extension))]):
        fail("Stylesheet asset extensions must contain only letters and digits")
    return "asset-%d.%s" % (index, extension)

def _assets(targets):
    result = []
    seen = {}
    for target, name in targets.items():
        files = target[DefaultInfo].files.to_list()
        if len(files) != 1 or files[0].is_directory:
            fail("Each stylesheet asset must name one file")
        if not name or name in seen:
            fail("Stylesheet asset identifiers must be nonempty and distinct")
        seen[name] = True
        result.append((files[0], name))
    return result

def _source_impl(ctx):
    assets = []
    directory = ctx.attr.style_name.split("/")[-1] + ".assets"
    for index, (file, name) in enumerate(_assets(ctx.attr.assets)):
        path = directory + "/" + _asset_name(index, file)
        assets.append("  | %s => .ok %s" % (json.encode(name), json.encode(path)))
    source = """%s
import Css.Model

private def resolveAsset (asset : Web.Css.AssetId) : Except String String :=
  match asset.name with
%s
  | _ => Web.Css.noAssets asset

def main (arguments : List String) : IO Unit := do
  match arguments with
  | [output] =>
    match Web.Css.Stylesheet.render %s resolveAsset with
    | .ok css => IO.FS.writeFile output css
    | .error message => throw (IO.userError message)
  | _ => throw (IO.userError "expected the declared CSS output path")
""" % ("\n".join(["import " + _name(module) for module in ctx.attr.imports]), "\n".join(assets), _name(ctx.attr.declaration))
    ctx.actions.write(ctx.outputs.out, source)
    return [DefaultInfo(files = depset([ctx.outputs.out]))]

_source = rule(
    implementation = _source_impl,
    attrs = {
        "imports": attr.string_list(mandatory = True),
        "declaration": attr.string(mandatory = True),
        "style_name": attr.string(mandatory = True),
        "assets": attr.label_keyed_string_dict(allow_files = True),
        "out": attr.output(mandatory = True),
    },
)

def _stylesheet_impl(ctx):
    output = ctx.actions.declare_file(ctx.label.name + ".css")
    assets = []
    for index, (file, _) in enumerate(_assets(ctx.attr.assets)):
        asset = ctx.actions.declare_file(ctx.label.name + ".assets/" + _asset_name(index, file))
        copy_file_action(ctx, file, asset)
        assets.append(asset)
    ctx.actions.run(
        executable = ctx.executable.emitter,
        arguments = [output.path],
        inputs = assets,
        outputs = [output],
        mnemonic = "LeanStylesheet",
    )
    sources = depset([output] + assets)
    return [DefaultInfo(files = depset([output]), runfiles = ctx.runfiles(transitive_files = sources)), CssInfo(sources = sources)]

_stylesheet = rule(
    implementation = _stylesheet_impl,
    toolchains = COPY_FILE_TOOLCHAINS,
    attrs = {
        "emitter": attr.label(mandatory = True, executable = True, cfg = "exec"),
        "assets": attr.label_keyed_string_dict(allow_files = True),
    },
)

def lean_stylesheet(name, imports, declaration, deps, assets = {}, visibility = None, tags = [], testonly = False):
    if not name or any([name[index] not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-./" for index in range(len(name))]) or any([part in ["", ".", ".."] for part in name.split("/")]):
        fail("Stylesheet target names must use URL-safe path segments containing ASCII letters, digits, underscores, hyphens, or periods")
    _source(
        name = name + "_source",
        imports = imports,
        declaration = declaration,
        style_name = name,
        assets = assets,
        out = name + "_Emit.lean",
        visibility = ["//visibility:private"],
        tags = tags,
        testonly = testonly,
    )
    lean_binary(
        name = name + "_emitter",
        srcs = [":" + name + "_source"],
        deps = deps + [Label("//lean/Web/Css:Model")],
        visibility = ["//visibility:private"],
        tags = tags,
        testonly = testonly,
    )
    _stylesheet(
        name = name,
        emitter = ":" + name + "_emitter",
        assets = assets,
        visibility = visibility,
        tags = tags,
        testonly = testonly,
    )
