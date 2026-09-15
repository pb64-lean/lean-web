load("@aspect_rules_js//js:providers.bzl", "JsInfo", "js_info")
load("@lean-wasm//bazel/lean_wasm:defs.bzl", "lean_wasm_binary")
load("@lean-wasm//bazel/lean_wasm:providers.bzl", "LeanWasmBundleInfo")
load("@rules_lean//lean:defs.bzl", "lean_binary", "lean_library")
load(":css.bzl", "CssInfo")
load(":site.bzl", "wasm_static_site")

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
    configuration = json.encode(_relative(output, ctx.file.configuration))
    styles = "\n".join(["import %s;" % json.encode(_relative(output, style)) for style in ctx.files.styles])
    host_imports = []
    host_calls = []
    for index, (target, entry) in enumerate(ctx.attr.host_modules.items()):
        host_imports.append("import hostModule%d from %s;" % (index, json.encode(_relative(output, _find_source(target, entry)))))
        host_calls.append("await hostModule%d(hostScope)" % index)
    styles += "\n" + "\n".join(host_imports)
    startup = """const hostSelector = configuration.host;
const host = document.querySelector(hostSelector);
if (host === null) throw new Error(`The Lean application host ${hostSelector} is missing`);
host.setAttribute("aria-busy", "true");
const startupStatus = document.createElement("p");
startupStatus.setAttribute("role", "status");
startupStatus.textContent = "Loading application…";
host.replaceChildren(startupStatus);
const startupFailure = error => {
  host.removeAttribute("aria-busy");
  const message = document.createElement("p");
  message.setAttribute("role", "alert");
  message.textContent = `Unable to start application: ${error instanceof Error ? error.message : String(error)}`;
  host.replaceChildren(message);
};
"""
    if ctx.attr.execution == "worker":
        source = """import configuration from %s;
import { startWasmBrowserApplication, combineWasmRendererOptions } from %s;
import { BrowserEffectProvider, connectLeanApplicationWorker, combineBrowserHostModules, ResourceScope } from %s;
import { workers } from "lean-web:workers";
%s
%s
let loaded;
let provider;
const hostScope = new ResourceScope();
try {
const hostModules = [%s];
const services = combineBrowserHostModules(hostModules);
const workerUrl = workers[%s];
if (workerUrl === undefined) throw new Error("The Lean application worker is missing from this site");
loaded = await connectLeanApplicationWorker(
  new Worker(new URL(workerUrl, import.meta.url), { type: "module", name: "lean-wasm-application", credentials: "same-origin" }),
  new URL(%s, import.meta.url),
  { maxMessageBytes: configuration.maxMessageBytes },
);
provider = new BrowserEffectProvider(services.capabilities, {
  parentScope: hostScope,
  extensions: services.extensions,
  allowedCapabilities: loaded.manifest.capabilities,
  maxJsonChars: configuration.maxJsonChars,
});
await startWasmBrowserApplication({
  runtimeInfo: loaded.runtimeInfo,
  createClient(options) { return loaded.createClient(provider, options); },
  async close() {
    const closing = loaded.dispose();
    try { await provider.dispose(); }
    finally { try { await hostScope.dispose(); } finally { await closing; } }
  },
}, {
  host: hostSelector,
  renderer: combineWasmRendererOptions(hostModules.map(module => module.renderer)),
  maxJsonChars: configuration.maxJsonChars,
  maxSubscriptions: configuration.maxSubscriptions,
  maxEffects: configuration.maxEffects,
  maxOutputs: configuration.maxOutputs,
  maxQueuedCommands: configuration.maxQueuedCommands,
  maxWaitingCompletions: configuration.maxWaitingCompletions,
});
host.removeAttribute("aria-busy");
} catch (error) {
  try { await provider?.dispose(); } catch {}
  try { await loaded?.dispose(); } catch {}
  try { await hostScope.dispose(); } catch {}
  startupFailure(error);
  throw error;
}
""" % (
            configuration,
            json.encode(_relative(output, ctx.file._runtime)),
            json.encode(_relative(output, wasm_runtime)),
            styles,
            startup,
            ",".join(host_calls),
            json.encode(ctx.attr.worker_name),
            json.encode("./" + bundle.manifest.basename),
        )
    else:
        source = """import configuration from %s;
import { startWasmBrowserApplication, combineWasmRendererOptions } from %s;
import { BrowserEffectProvider, LeanApplicationClient, combineBrowserHostModules, ResourceScope, loadLeanWasm, mainThreadApplicationRuntimeInfo } from %s;
%s
%s
let loaded;
let provider;
const hostScope = new ResourceScope();
try {
const hostModules = [%s];
const services = combineBrowserHostModules(hostModules);
loaded = await loadLeanWasm(new URL(%s, import.meta.url), {
  maxInputBytes: configuration.maxInputBytes,
  maxOutputBytes: configuration.maxOutputBytes,
});
provider = new BrowserEffectProvider(services.capabilities, {
  parentScope: hostScope,
  extensions: services.extensions,
  allowedCapabilities: loaded.manifest.capabilities,
  maxJsonChars: configuration.maxJsonChars,
});
await startWasmBrowserApplication({
  runtimeInfo: mainThreadApplicationRuntimeInfo(loaded),
  createClient(options) {
    return new LeanApplicationClient(value => Promise.resolve(loaded.runtime.invokeText(value)), provider, options);
  },
  async close() {
    try { await provider.dispose(); }
    finally { try { await hostScope.dispose(); } finally { loaded.runtime.dispose(); } }
  },
}, {
  host: hostSelector,
  renderer: combineWasmRendererOptions(hostModules.map(module => module.renderer)),
  maxJsonChars: configuration.maxJsonChars,
  maxSubscriptions: configuration.maxSubscriptions,
  maxEffects: configuration.maxEffects,
  maxOutputs: configuration.maxOutputs,
  maxQueuedCommands: configuration.maxQueuedCommands,
  maxWaitingCompletions: configuration.maxWaitingCompletions,
});
host.removeAttribute("aria-busy");
} catch (error) {
  try { await provider?.dispose(); } catch {}
  try { loaded?.runtime.dispose(); } catch {}
  try { await hostScope.dispose(); } catch {}
  startupFailure(error);
  throw error;
}
""" % (
            configuration,
            json.encode(_relative(output, ctx.file._runtime)),
            json.encode(_relative(output, wasm_runtime)),
            styles,
            startup,
            ",".join(host_calls),
            json.encode("./" + bundle.manifest.basename),
        )
    ctx.actions.write(output, source)
    styles = [target[CssInfo].sources for target in ctx.attr.styles if CssInfo in target]
    style_sources = depset(ctx.files.styles, transitive = styles)
    dependencies = [ctx.attr.configuration, ctx.attr._runtime_library, ctx.attr._wasm_runtime] + ctx.attr.styles + ctx.attr.host_modules.keys()
    infos = [target[JsInfo] for target in dependencies if JsInfo in target]
    sources = depset([output])
    transitive_sources = depset([ctx.file.configuration], transitive = [sources, style_sources] + [info.transitive_sources for info in infos])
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

_wasm_browser_entry = rule(
    implementation = _wasm_browser_entry_impl,
    attrs = {
        "bundle": attr.label(mandatory = True, providers = [LeanWasmBundleInfo]),
        "configuration": attr.label(mandatory = True, allow_single_file = [".json"]),
        "execution": attr.string(default = "main", values = ["main", "worker"]),
        "styles": attr.label_list(allow_files = [".css"]),
        "host_modules": attr.label_keyed_string_dict(providers = [JsInfo]),
        "worker_name": attr.string(default = "application"),
        "_runtime": attr.label(default = Label("//runtime:wasm-application.mjs"), allow_single_file = True),
        "_runtime_library": attr.label(default = Label("//runtime:browser"), providers = [JsInfo]),
        "_wasm_runtime": attr.label(default = Label("@lean-wasm//runtime:runtime"), providers = [JsInfo]),
    },
)

def _wasm_worker_entry_impl(ctx):
    output = ctx.actions.declare_file(ctx.label.name + ".mjs")
    wasm_runtime = _find_source(ctx.attr._wasm_runtime, "index.mjs")
    ctx.actions.write(output, """import configuration from %s;
import { installLeanApplicationWorker } from %s;
await installLeanApplicationWorker(globalThis, {
  maxInputBytes: configuration.maxInputBytes,
  maxOutputBytes: configuration.maxOutputBytes,
  maxMessageBytes: configuration.maxMessageBytes,
});
""" % (json.encode(_relative(output, ctx.file.configuration)), json.encode(_relative(output, wasm_runtime))))
    info = ctx.attr._wasm_runtime[JsInfo]
    sources = depset([output])
    transitive_sources = depset([ctx.file.configuration], transitive = [sources, info.transitive_sources])
    return [
        DefaultInfo(files = sources, runfiles = ctx.runfiles(transitive_files = transitive_sources).merge_all([
            ctx.attr.configuration[DefaultInfo].default_runfiles,
            ctx.attr._wasm_runtime[DefaultInfo].default_runfiles,
        ])),
        js_info(
            target = ctx.label,
            sources = sources,
            transitive_sources = transitive_sources,
            transitive_types = info.transitive_types,
            npm_sources = info.npm_sources,
            npm_package_store_infos = info.npm_package_store_infos,
        ),
    ]

_wasm_worker_entry = rule(
    implementation = _wasm_worker_entry_impl,
    attrs = {
        "configuration": attr.label(mandatory = True, allow_single_file = [".json"]),
        "_wasm_runtime": attr.label(default = Label("@lean-wasm//runtime:runtime"), providers = [JsInfo]),
    },
)

def _make_wasm_browser_entry(name, bundle, configuration, styles = [], execution = "main", worker_name = "application", host_modules = {}, **kwargs):
    _wasm_browser_entry(
        name = name,
        bundle = bundle,
        configuration = configuration,
        styles = styles,
        execution = execution,
        worker_name = worker_name,
        host_modules = host_modules,
        **kwargs
    )
    if execution == "worker":
        worker_kwargs = {key: kwargs[key] for key in ["visibility", "testonly", "tags"] if key in kwargs}
        _wasm_worker_entry(name = name + "_worker", configuration = configuration, **worker_kwargs)

def _lean_name(value):
    if not value or any([not part or "«" in part or "»" in part or "\n" in part for part in value.split(".")]):
        fail("Invalid Lean name: " + value)
    return ".".join(["«" + part + "»" for part in value.split(".")])

_IDENTIFIER_ESCAPES = {
    "!": "_x21",
    "\"": "_x22",
    "#": "_x23",
    "$": "_x24",
    "%": "_x25",
    "&": "_x26",
    "'": "_x27",
    "(": "_x28",
    ")": "_x29",
    "*": "_x2a",
    "+": "_x2b",
    ",": "_x2c",
    "-": "_x2d",
    ".": "_x2e",
    "/": "_x2f",
    ":": "_x3a",
    ";": "_x3b",
    "<": "_x3c",
    "=": "_x3d",
    ">": "_x3e",
    "?": "_x3f",
    "@": "_x40",
    "[": "_x5b",
    "\\": "_x5c",
    "]": "_x5d",
    "^": "_x5e",
    "_": "_x5f",
    "`": "_x60",
    "{": "_x7b",
    "|": "_x7c",
    "}": "_x7d",
    "~": "_x7e",
}

def _identifier(value):
    result = ""
    for char in value.elems():
        if (char >= "a" and char <= "z") or (char >= "A" and char <= "Z") or (char >= "0" and char <= "9"):
            result += char
        elif char in _IDENTIFIER_ESCAPES:
            result += _IDENTIFIER_ESCAPES[char]
        else:
            fail("Application package and target names must use non-whitespace printable ASCII characters")
    return result

def _wasm_application_source_impl(ctx):
    source = """%s
import Wasm.Application

namespace %s

initialize dispatcher : IO.Ref (Option LeanWasm.Application.Dispatcher) ← IO.mkRef none

initialize dispatcherReady : Unit ← do
  dispatcher.set (some (← LeanWasm.Application.Runtime.createDispatcher
    (Web.Wasm.Application.description %s)))

@[export %s]
def dispatch (source : String) : IO String := do
  let some current ← dispatcher.get | throw (IO.userError "The application runtime is unavailable")
  current.dispatch source

end %s
""" % (
        "\n".join(["import " + _lean_name(module) for module in ctx.attr.imports]),
        _lean_name(ctx.attr.namespace),
        _lean_name(ctx.attr.declaration),
        ctx.attr.dispatch_function,
        _lean_name(ctx.attr.namespace),
    )
    ctx.actions.write(ctx.outputs.out, source)
    return [DefaultInfo(files = depset([ctx.outputs.out]))]

_wasm_application_source = rule(
    implementation = _wasm_application_source_impl,
    attrs = {
        "imports": attr.string_list(mandatory = True),
        "declaration": attr.string(mandatory = True),
        "namespace": attr.string(mandatory = True),
        "dispatch_function": attr.string(mandatory = True),
        "out": attr.output(mandatory = True),
    },
)

def _wasm_application_configuration_source_impl(ctx):
    source = """%s
import Wasm.Application

def main (arguments : List String) : IO Unit := do
  match arguments with
  | [output] =>
    match Web.Wasm.Application.configuration %s with
    | .ok configuration => IO.FS.writeFile output configuration
    | .error message => throw (IO.userError message)
  | _ => throw (IO.userError "expected the Wasm application configuration output path")
""" % (
        "\n".join(["import " + _lean_name(module) for module in ctx.attr.imports]),
        _lean_name(ctx.attr.declaration),
    )
    ctx.actions.write(ctx.outputs.out, source)
    return [DefaultInfo(files = depset([ctx.outputs.out]))]

_wasm_application_configuration_source = rule(
    implementation = _wasm_application_configuration_source_impl,
    attrs = {
        "imports": attr.string_list(mandatory = True),
        "declaration": attr.string(mandatory = True),
        "out": attr.output(mandatory = True),
    },
)

def _wasm_application_configuration_impl(ctx):
    output = ctx.actions.declare_file(ctx.label.name + ".json")
    ctx.actions.run(
        executable = ctx.executable.emitter,
        arguments = [output.path],
        outputs = [output],
        mnemonic = "LeanWasmApplicationConfiguration",
    )
    return [DefaultInfo(files = depset([output]), runfiles = ctx.runfiles(files = [output]))]

_wasm_application_configuration = rule(
    implementation = _wasm_application_configuration_impl,
    attrs = {
        "emitter": attr.label(mandatory = True, executable = True, cfg = "exec"),
    },
)

def wasm_application(
        name,
        imports,
        declaration,
        deps,
        template,
        styles = [],
        execution = "worker",
        bundle_id = "",
        capabilities = [],
        host_modules = {},
        source_maps = False,
        publish_source_maps = False,
        visibility = None,
        tags = [],
        testonly = False):
    if execution not in ["main", "worker"]:
        fail("execution must be main or worker")
    identity = _identifier(native.package_name() + ":" + name)
    module = "LeanWebGenerated_" + identity
    namespace = "LeanWeb.Generated." + identity
    dispatch_function = "lean_web_" + identity + "_dispatch"
    internal = {
        "visibility": ["//visibility:private"],
        "tags": tags,
        "testonly": testonly,
    }
    _wasm_application_source(
        name = name + "_application_source",
        imports = imports,
        declaration = declaration,
        namespace = namespace,
        dispatch_function = dispatch_function,
        out = module + ".lean",
        **internal
    )
    _wasm_application_configuration_source(
        name = name + "_configuration_source",
        imports = imports,
        declaration = declaration,
        out = name + "_Configuration.lean",
        **internal
    )
    lean_binary(
        name = name + "_configuration_emitter",
        srcs = [":" + name + "_configuration_source"],
        deps = deps + [Label("//lean/Web/Wasm")],
        **internal
    )
    _wasm_application_configuration(
        name = name + "_configuration",
        emitter = ":" + name + "_configuration_emitter",
        **internal
    )
    lean_library(
        name = name + "_application",
        srcs = [":" + name + "_application_source"],
        strip_module_prefix = native.package_name(),
        deps = deps + [Label("//lean/Web/Wasm")],
        **internal
    )
    lean_wasm_binary(
        name = name + "_bundle",
        bundle_id = bundle_id,
        capabilities = capabilities,
        dispatch_function = dispatch_function,
        dispatch_mode = "io",
        entry_module = module,
        lean = ":" + name + "_application",
        uses_lean_api = False,
        **internal
    )
    worker_name = "application"
    _make_wasm_browser_entry(
        name = name + "_entry",
        bundle = ":" + name + "_bundle",
        configuration = ":" + name + "_configuration",
        execution = execution,
        styles = styles,
        worker_name = worker_name,
        host_modules = host_modules,
        **internal
    )
    wasm_static_site(
        name = name,
        bundle = ":" + name + "_bundle",
        entry = ":" + name + "_entry",
        template = template,
        worker_entries = ({":" + name + "_entry_worker": worker_name} if execution == "worker" else {}),
        source_maps = source_maps,
        publish_source_maps = publish_source_maps,
        visibility = visibility,
        tags = tags,
        testonly = testonly,
    )
