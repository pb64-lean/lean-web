load("@aspect_rules_js//js:defs.bzl", "js_library")
load("@bazel_lib//lib:copy_file.bzl", "COPY_FILE_TOOLCHAINS", "copy_file_action")
load("@rules_lean//lean:defs.bzl", "lean_binary")

visibility("//bazel/lean_web")

_RuntimeFilesInfo = provider(fields = ["sources"])
_JQ_TOOLCHAIN = Label("@jq.bzl//jq/toolchain:type")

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
    available = ctx.attr.effect_files[_RuntimeFilesInfo].sources if ctx.attr.effect_files else {}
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
        required.append("export {%s as factory%d} from %s;\n" % (json.encode(binding[1]), len(required), json.encode(module)))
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
    if required:
        template = ctx.actions.declare_file(ctx.outputs.out.basename[:-len(".lean")] + ".template", sibling = ctx.outputs.out)
        entry = ctx.actions.declare_file(ctx.label.name + ".effects.mjs")
        checked = ctx.actions.declare_file(ctx.label.name + ".checked.mjs")
        metadata = ctx.actions.declare_file(ctx.label.name + ".metadata.json")
        ctx.actions.write(template, source)
        ctx.actions.write(entry, "".join(required))
        inputs = [entry] + available.values()
        args = ctx.actions.args()
        args.add(entry)
        args.add_all(["--bundle", "--format=esm", "--platform=browser", "--log-level=error", "--preserve-symlinks", "--tsconfig-raw={}"])
        args.add(checked, format = "--outfile=%s")
        args.add(metadata, format = "--metafile=%s")
        ctx.actions.run(
            executable = ctx.file._esbuild,
            arguments = [args],
            inputs = inputs,
            outputs = [checked, metadata],
            mnemonic = "LeanEffectSources",
        )
        jq = ctx.toolchains[_JQ_TOOLCHAIN].jqinfo.bin
        # The emitter source depends on these checks even with --norun_validations.
        ctx.actions.run_shell(
            tools = [jq],
            inputs = [metadata, template],
            outputs = [ctx.outputs.out],
            arguments = [jq.path, ctx.outputs.out.path, "--exit-status", "--join-output",
                         "--argjson", "allowed", json.encode([file.path for file in inputs]),
                         "--rawfile", "source", template.path,
                         'if ((.inputs | keys) - $allowed | length) == 0 then $source else error("Effect provider imported an undeclared source") end',
                         metadata.path],
            command = 'tool="$1"; output="$2"; shift 2; "$tool" "$@" > "$output"',
            mnemonic = "LeanEffectInputs",
            toolchain = _JQ_TOOLCHAIN,
        )
    else:
        ctx.actions.write(ctx.outputs.out, source)
    return [DefaultInfo(files = depset([ctx.outputs.out]))]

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
        "effect_files": attr.label(providers = [_RuntimeFilesInfo]),
        "effect_directory": attr.string(),
        "initializers": attr.string_list(),
        "foreign_callbacks": attr.string_list(),
        "module_file": attr.string(mandatory = True),
        "source_map": attr.bool(),
        "out": attr.output(mandatory = True),
        "_esbuild": attr.label(allow_single_file = True, cfg = "exec", default = Label("@aspect_rules_esbuild//esbuild:resolved_toolchain")),
    },
    toolchains = [_JQ_TOOLCHAIN],
)

def _runtime_files_impl(ctx):
    outputs = {}
    sources = {_source_path(source): source for source in ctx.files.srcs}
    for path, source in sources.items():
        if source.is_directory or path.startswith("/") or any([part in ["", ".", ".."] for part in path.split("/")]):
            fail("Runtime source must be a file with a workspace relative path: " + path)
        output = ctx.actions.declare_file(ctx.attr.directory + "/" + (path if ctx.attr.preserve_paths else source.basename))
        copy_file_action(ctx, source, output)
        outputs[path] = output
    return [DefaultInfo(files = depset(outputs.values())), _RuntimeFilesInfo(sources = outputs)]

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
        effect_files = ":" + effect_directory if effect_srcs else None,
        effect_directory = effect_directory,
        initializers = initializers,
        foreign_callbacks = foreign_callbacks,
        module_file = name + ".mjs",
        source_map = source_map,
        out = name + "_Emit.lean",
        visibility = ["//visibility:private"],
        tags = tags,
    )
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
