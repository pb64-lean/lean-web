load("@aspect_rules_js//js:defs.bzl", "js_library", "js_run_binary")
load("@bazel_lib//lib:copy_file.bzl", "COPY_FILE_TOOLCHAINS", "copy_file_action")
load("@rules_lean//lean:defs.bzl", "lean_binary")

def _import_name(value):
    if not value or any([not part or "«" in part or "»" in part or "\n" in part for part in value.split(".")]):
        fail("Invalid Lean module name: " + value)
    return ".".join(["«" + part + "»" for part in value.split(".")])

def _names(values):
    return "#[" + ", ".join(["String.toName " + json.encode(value) for value in values]) + "]"

def _source_path(file):
    return "external/" + file.short_path[3:] if file.short_path.startswith("../") else file.short_path

def _emitter_source_impl(ctx):
    imports = "\n".join(["import " + _import_name(module) for module in ctx.attr.imports])
    exports = ",\n    ".join([
        "{ name := String.toName %s, exportName := %s }" % (json.encode(symbol), json.encode(export))
        for export, symbol in ctx.attr.exports.items()
    ])
    bindings = ", ".join([
        "{ name := String.toName %s, runtimeSymbol := %s, domain := .%s }" % (json.encode(symbol), json.encode(binding[0]), binding[1])
        for symbol, binding in ctx.attr.foreign_bindings.items()
    ])
    available = {_source_path(file): file for file in ctx.files.effect_srcs}
    providers = []
    required = []
    for symbol, binding in ctx.attr.effect_providers.items():
        source = binding[0][2:] if binding[0].startswith("//") else (ctx.label.package + "/" if ctx.label.package else "") + binding[0]
        if source not in available:
            external = [path for path in available if path.startswith("external/") and path.endswith("/" + source)]
            if len(external) != 1:
                fail("Effect provider source must select one declared effect_srcs input: " + source)
            source = external[0]
        module = "./" + ctx.attr.effect_directory + "/" + source
        providers.append("{ name := String.toName %s, module := %s, exportName := %s }" % (json.encode(symbol), json.encode(module), json.encode(binding[1])))
        required.append({"source": source, "export": binding[1]})
    compiler = "compileEnvironmentMapped" if ctx.attr.source_map else "compileEnvironment"
    output_argument = " " + json.encode(ctx.attr.module_file) if ctx.attr.source_map else ""
    value = "artifact.source" if ctx.attr.source_map else "artifact"
    extra = """  let mapName := Lean.mkIdent (Lean.Name.mkSimple "generatedMap")
  Lean.Elab.Command.elabCommand (← `(def $mapName : String := $(Lean.quote artifact.sourceMap)))
""" if ctx.attr.source_map else ""
    write = """  | [output, map] => do
    IO.FS.writeFile output generatedModule
    IO.FS.writeFile map generatedMap""" if ctx.attr.source_map else "  | [output] => IO.FS.writeFile output generatedModule"
    source = """%s
import Compiler.Emit
import Lean.Elab.Command

run_cmd do
  let exports : Array Web.Compiler.JavaScript.Export := %s#[
    %s]
  let artifact ← match Web.Compiler.JavaScript.%s (← Lean.getEnv) exports%s
      { runtimeModule := %s, target := .%s, foreignBindings := #[%s], effectProviders := #[%s], initializers := %s, foreignCallbacks := %s } with
    | .ok artifact => pure artifact
    | .error diagnostic => throwError diagnostic.message
  let name := Lean.mkIdent (Lean.Name.mkSimple "generatedModule")
  Lean.Elab.Command.elabCommand (← `(def $name : String := $(Lean.quote %s)))
%s

def main (arguments : List String) : IO Unit := do
  match arguments with
%s
  | _ => throw (IO.userError "expected the declared JavaScript output paths")
""" % (imports, "".join([_import_name(name) + " ++ " for name in ctx.attr.export_sets]), exports,
       compiler, output_argument, json.encode(ctx.attr.runtime_module), ctx.attr.target, bindings, ", ".join(providers),
       _names(ctx.attr.initializers), _names(ctx.attr.foreign_callbacks), value, extra, write)
    ctx.actions.write(ctx.outputs.out, source)
    outputs = [ctx.outputs.out]
    if ctx.outputs.effects:
        ctx.actions.write(ctx.outputs.effects, json.encode({
            "target": ctx.attr.target,
            "required": required,
            "files": [{"source": file.path, "path": path} for path, file in available.items()],
        }))
        outputs.append(ctx.outputs.effects)
    return [DefaultInfo(files = depset(outputs))]

_emitter_source = rule(
    implementation = _emitter_source_impl,
    attrs = {
        "imports": attr.string_list(mandatory = True),
        "exports": attr.string_dict(mandatory = True),
        "export_sets": attr.string_list(),
        "runtime_module": attr.string(mandatory = True),
        "target": attr.string(mandatory = True, values = ["browser", "worker"]),
        "foreign_bindings": attr.string_list_dict(),
        "effect_providers": attr.string_list_dict(),
        "effect_srcs": attr.label_list(allow_files = True),
        "effect_directory": attr.string(),
        "initializers": attr.string_list(),
        "foreign_callbacks": attr.string_list(),
        "module_file": attr.string(mandatory = True),
        "source_map": attr.bool(),
        "out": attr.output(mandatory = True),
        "effects": attr.output(),
    },
)

def _runtime_files_impl(ctx):
    outputs = []
    sources = {_source_path(source): source for source in ctx.files.srcs}
    for source in sources.values():
        output = ctx.actions.declare_file(ctx.attr.directory + "/" + (_source_path(source) if ctx.attr.preserve_paths else source.basename))
        copy_file_action(ctx, source, output)
        outputs.append(output)
    return [DefaultInfo(files = depset(outputs))]

_runtime_files = rule(
    implementation = _runtime_files_impl,
    toolchains = COPY_FILE_TOOLCHAINS,
    attrs = {
        "srcs": attr.label_list(allow_files = True),
        "directory": attr.string(mandatory = True),
        "preserve_paths": attr.bool(),
    },
)

def lean_js_module(name, imports, exports, deps, export_sets = [], runtime_module = None, source_map = False, visibility = None,
                   target = "browser", foreign_bindings = {}, initializers = [], foreign_callbacks = [],
                   effect_providers = {}, effect_srcs = [], js_deps = [], tags = []):
    if not exports and not export_sets:
        fail("lean_js_module requires at least one export")
    if target not in ["browser", "worker"]:
        fail("lean_js_module target must be browser or worker")
    for symbol, binding in foreign_bindings.items():
        if not symbol or len(binding) != 2 or not binding[0] or binding[1] not in ["shared", "browser", "worker", "server"]:
            fail("foreign_bindings values must contain a runtime symbol and its execution domain")
    for symbol, binding in effect_providers.items():
        if not symbol or len(binding) != 2 or not binding[0] or not binding[1]:
            fail("effect_providers values must contain a declared JavaScript source and factory export")
    output_deps = []
    effect_directory = name + "_effects"
    if effect_srcs:
        _runtime_files(
            name = effect_directory,
            srcs = effect_srcs,
            directory = effect_directory,
            preserve_paths = True,
            visibility = ["//visibility:private"],
            tags = tags,
        )
        output_deps.append(":" + effect_directory)
    if runtime_module == None:
        runtime_name = name + "_runtime"
        _runtime_files(
            name = runtime_name,
            srcs = [Label("//runtime:lean")],
            directory = runtime_name,
            visibility = ["//visibility:private"],
            tags = tags,
        )
        output_deps.append(":" + runtime_name)
        runtime_module = "./" + runtime_name + "/lean.mjs"
    source_name = name + "_source"
    emitter_name = name + "_emitter"
    _emitter_source(
        name = source_name,
        imports = imports,
        exports = exports,
        export_sets = export_sets,
        runtime_module = runtime_module,
        target = target,
        foreign_bindings = foreign_bindings,
        effect_providers = effect_providers,
        effect_srcs = effect_srcs,
        effect_directory = effect_directory,
        initializers = initializers,
        foreign_callbacks = foreign_callbacks,
        module_file = name + ".mjs",
        source_map = source_map,
        out = name + ("_Emit.template" if effect_providers else "_Emit.lean"),
        effects = name + "_effects.json" if effect_providers else None,
        visibility = ["//visibility:private"],
        tags = tags,
    )
    if effect_providers:
        checked_name = source_name + "_checked"
        esbuild = Label("@aspect_rules_esbuild//esbuild:resolved_toolchain")
        js_run_binary(
            name = checked_name,
            tool = Label("//build:javascript_check"),
            srcs = [":" + name + "_effects.json", ":" + name + "_Emit.template", esbuild] + effect_srcs,
            outs = [name + "_Emit.lean"],
            args = [
                "$(location :%s_effects.json)" % name,
                "$(location %s)" % esbuild,
                "$(location :%s_Emit.template)" % name,
                "$(location :%s_Emit.lean)" % name,
            ],
            copy_srcs_to_bin = False,
            env = {"JS_BINARY__NO_CD_BINDIR": "1"},
            use_default_shell_env = True,
            mnemonic = "LeanEffectSources",
            visibility = ["//visibility:private"],
            tags = tags,
        )
        source_name = checked_name
    lean_binary(
        name = emitter_name,
        srcs = [":" + source_name],
        deps = deps + [Label("//lean/Web/Compiler")],
        visibility = ["//visibility:private"],
        tags = tags,
    )
    native.genrule(
        name = name + "_module",
        outs = [name + ".mjs"] + ([name + ".mjs.map"] if source_map else []),
        cmd = "$(location :%s) $(location %s.mjs)%s" % (
            emitter_name, name, " $(location %s.mjs.map)" % name if source_map else ""),
        tools = [":" + emitter_name],
        visibility = ["//visibility:private"],
        tags = tags,
    )
    js_library(
        name = name,
        srcs = [":" + name + "_module"] + output_deps,
        deps = js_deps,
        visibility = visibility,
        tags = tags,
    )
