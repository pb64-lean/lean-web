load("@aspect_rules_js//js:providers.bzl", "JsInfo", "js_info")
load("@lean-wasm//bazel/lean_wasm:providers.bzl", "LeanWasmBundleInfo")
load(":css.bzl", "CssInfo")

visibility("//bazel/lean_web")

def _source_path(file):
    return "external/" + file.short_path[3:] if file.short_path.startswith("../") else file.short_path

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
    style_sources = depset(ctx.files.styles, transitive = styles)
    dependencies = [ctx.attr.module, ctx.attr._runtime_library] + ctx.attr.styles
    infos = [target[JsInfo] for target in dependencies if JsInfo in target]
    sources = depset([output])
    transitive_sources = depset(transitive = [sources, style_sources] + [info.transitive_sources for info in infos])
    runfiles = ctx.runfiles(transitive_files = transitive_sources)
    runfiles = runfiles.merge_all([target[DefaultInfo].default_runfiles for target in dependencies])
    return [
        DefaultInfo(files = sources, runfiles = runfiles),
        CssInfo(sources = style_sources),
        js_info(
            target = ctx.label,
            sources = sources,
            transitive_sources = transitive_sources,
            transitive_types = depset(transitive = [info.transitive_types for info in infos]),
            npm_sources = depset(transitive = [info.npm_sources for info in infos]),
            npm_package_store_infos = depset(transitive = [info.npm_package_store_infos for info in infos]),
        ),
    ]

browser_entry = rule(
    implementation = _browser_entry_impl,
    attrs = {
        "module": attr.label(mandatory = True, allow_files = True),
        "styles": attr.label_list(allow_files = [".css"]),
        "_runtime": attr.label(default = Label("//runtime:application.mjs"), allow_single_file = True),
        "_runtime_library": attr.label(default = Label("//runtime:browser"), providers = [JsInfo]),
    },
)

def _find_source(target, basename):
    matches = [file for file in target[JsInfo].transitive_sources.to_list() if file.basename == basename]
    if len(matches) != 1:
        fail("Expected one %s source, found %s" % (basename, [file.path for file in matches]))
    return matches[0]

def _wasm_browser_entry_impl(ctx):
    output = ctx.actions.declare_file(ctx.label.name + ".mjs")
    bundle = ctx.attr.bundle[LeanWasmBundleInfo]
    wasm_runtime = _find_source(ctx.attr._wasm_runtime, "index.mjs")
    source = """import { startWasmBrowserApplication } from %s;
import { BrowserEffectProvider, LeanApplicationClient, createBrowserCapabilities, loadLeanWasm } from %s;
%s
const loaded = await loadLeanWasm(new URL(%s, import.meta.url));
const provider = new BrowserEffectProvider(createBrowserCapabilities(), {
  allowedCapabilities: loaded.manifest.capabilities,
});
await startWasmBrowserApplication({
  createClient(options) {
    return new LeanApplicationClient(value => Promise.resolve(loaded.runtime.invokeText(value)), provider, options);
  },
  async close() {
    try { await provider.dispose(); }
    finally { loaded.runtime.dispose(); }
  },
}, { host: %s });
""" % (
        json.encode(_relative(output, ctx.file._runtime)),
        json.encode(_relative(output, wasm_runtime)),
        "\n".join(["import %s;" % json.encode(_relative(output, style)) for style in ctx.files.styles]),
        json.encode("./" + bundle.manifest.basename),
        json.encode(ctx.attr.host),
    )
    ctx.actions.write(output, source)
    styles = [target[CssInfo].sources for target in ctx.attr.styles if CssInfo in target]
    style_sources = depset(ctx.files.styles, transitive = styles)
    dependencies = [ctx.attr._runtime_library, ctx.attr._wasm_runtime] + ctx.attr.styles
    infos = [target[JsInfo] for target in dependencies if JsInfo in target]
    sources = depset([output])
    transitive_sources = depset(transitive = [sources, style_sources] + [info.transitive_sources for info in infos])
    runfiles = ctx.runfiles(
        files = [bundle.module, bundle.wasm, bundle.manifest],
        transitive_files = transitive_sources,
    )
    runfiles = runfiles.merge_all([target[DefaultInfo].default_runfiles for target in dependencies])
    return [
        DefaultInfo(files = sources, runfiles = runfiles),
        CssInfo(sources = style_sources),
        js_info(
            target = ctx.label,
            sources = sources,
            transitive_sources = transitive_sources,
            transitive_types = depset(transitive = [info.transitive_types for info in infos]),
            npm_sources = depset(transitive = [info.npm_sources for info in infos]),
            npm_package_store_infos = depset(transitive = [info.npm_package_store_infos for info in infos]),
        ),
    ]

wasm_browser_entry = rule(
    implementation = _wasm_browser_entry_impl,
    attrs = {
        "bundle": attr.label(mandatory = True, providers = [LeanWasmBundleInfo]),
        "host": attr.string(default = "#app"),
        "styles": attr.label_list(allow_files = [".css"]),
        "_runtime": attr.label(default = Label("//runtime:wasm-application.mjs"), allow_single_file = True),
        "_runtime_library": attr.label(default = Label("//runtime:browser"), providers = [JsInfo]),
        "_wasm_runtime": attr.label(default = Label("@lean-wasm//runtime:runtime"), providers = [JsInfo]),
    },
)
