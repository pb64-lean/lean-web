load("@rules_lean//lean:defs.bzl", "lean_binary")

def _import_name(value):
    if not value or any([not part or "«" in part or "»" in part or "\n" in part for part in value.split(".")]):
        fail("Invalid Lean module name: " + value)
    return ".".join(["«" + part + "»" for part in value.split(".")])

def _names(values):
    return "#[" + ", ".join(["String.toName " + json.encode(value) for value in values]) + "]"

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
      { runtimeModule := %s, target := .%s, foreignBindings := #[%s], initializers := %s, foreignCallbacks := %s } with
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
       compiler, output_argument, json.encode(ctx.attr.runtime_module), ctx.attr.target, bindings,
       _names(ctx.attr.initializers), _names(ctx.attr.foreign_callbacks), value, extra, write)
    ctx.actions.write(ctx.outputs.out, source)
    return [DefaultInfo(files = depset([ctx.outputs.out]))]

_emitter_source = rule(
    implementation = _emitter_source_impl,
    attrs = {
        "imports": attr.string_list(mandatory = True),
        "exports": attr.string_dict(mandatory = True),
        "export_sets": attr.string_list(),
        "runtime_module": attr.string(mandatory = True),
        "target": attr.string(mandatory = True, values = ["browser", "worker", "server"]),
        "foreign_bindings": attr.string_list_dict(),
        "initializers": attr.string_list(),
        "foreign_callbacks": attr.string_list(),
        "module_file": attr.string(mandatory = True),
        "source_map": attr.bool(),
        "out": attr.output(mandatory = True),
    },
)

def _runtime_files_impl(ctx):
    outputs = []
    for source in ctx.files.srcs:
        output = ctx.actions.declare_file(ctx.attr.directory + "/" + source.basename)
        ctx.actions.run_shell(
            inputs = [source],
            outputs = [output],
            arguments = [source.path, output.path],
            command = 'cp "$1" "$2"',
        )
        outputs.append(output)
    return [DefaultInfo(files = depset(outputs))]

_runtime_files = rule(
    implementation = _runtime_files_impl,
    attrs = {
        "srcs": attr.label_list(allow_files = True),
        "directory": attr.string(mandatory = True),
    },
)

def lean_js_module(name, imports, exports, deps, export_sets = [], runtime_module = None, source_map = False, visibility = None,
                   target = "browser", foreign_bindings = {}, initializers = [], foreign_callbacks = []):
    if not exports and not export_sets:
        fail("lean_js_module requires at least one export")
    if target not in ["browser", "worker", "server"]:
        fail("lean_js_module target must be browser, worker, or server")
    for symbol, binding in foreign_bindings.items():
        if not symbol or len(binding) != 2 or not binding[0] or binding[1] not in ["shared", "browser", "worker", "server"]:
            fail("foreign_bindings values must contain a runtime symbol and its execution domain")
    output_deps = []
    if runtime_module == None:
        runtime_name = name + "_runtime"
        _runtime_files(
            name = runtime_name,
            srcs = [Label("//runtime:lean")],
            directory = runtime_name,
            visibility = ["//visibility:private"],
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
        initializers = initializers,
        foreign_callbacks = foreign_callbacks,
        module_file = name + ".mjs",
        source_map = source_map,
        out = name + "_Emit.lean",
        visibility = ["//visibility:private"],
    )
    lean_binary(
        name = emitter_name,
        srcs = [":" + source_name],
        deps = deps + [Label("//lean/Web/Compiler")],
        visibility = ["//visibility:private"],
    )
    native.genrule(
        name = name + "_module",
        outs = [name + ".mjs"] + ([name + ".mjs.map"] if source_map else []),
        cmd = "$(location :%s) $(location %s.mjs)%s" % (
            emitter_name, name, " $(location %s.mjs.map)" % name if source_map else ""),
        tools = [":" + emitter_name],
        visibility = ["//visibility:private"],
    )
    native.filegroup(
        name = name,
        srcs = [":" + name + "_module"] + output_deps,
        visibility = visibility,
    )
