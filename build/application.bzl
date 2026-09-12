load(":css.bzl", "CssInfo")

def _source_path(file):
    if file.short_path.startswith("../"):
        return file.short_path[3:].split("/", 1)[1]
    return file.short_path

def _relative(source, destination):
    left = _source_path(source).split("/")[:-1]
    right = _source_path(destination).split("/")
    common = 0
    for index in range(min(len(left), len(right))):
        if left[index] != right[index]:
            break
        common += 1
    value = "/".join([".."] * (len(left) - common) + right[common:])
    return value if value.startswith(".") else "./" + value

def _browser_entry_impl(ctx):
    output = ctx.actions.declare_file(ctx.label.name + ".mjs")
    modules = [file for file in ctx.files.module if file.basename == ctx.attr.module.label.name + ".mjs"]
    if len(modules) != 1:
        fail("browser_entry requires one lean_js_module output")
    source = "import * as api from %s;\nimport { startBrowserApplication } from %s;\n" % (
        json.encode(_relative(output, modules[0])), json.encode(_relative(output, ctx.file._runtime)))
    source += "".join(["import %s;\n" % json.encode(_relative(output, style)) for style in ctx.files.styles])
    source += "startBrowserApplication(api);\n"
    ctx.actions.write(output, source)
    styles = [target[CssInfo].sources for target in ctx.attr.styles if CssInfo in target]
    return [DefaultInfo(files = depset([output])), CssInfo(sources = depset(ctx.files.styles, transitive = styles))]

browser_entry = rule(
    implementation = _browser_entry_impl,
    attrs = {
        "module": attr.label(mandatory = True, allow_files = True),
        "styles": attr.label_list(allow_files = [".css"]),
        "_runtime": attr.label(default = Label("//runtime:application.mjs"), allow_single_file = True),
    },
)
