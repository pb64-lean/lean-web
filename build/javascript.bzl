load("@rules_lean//lean:defs.bzl", "lean_binary")

def _import_name(value):
    if not value or any([not part or "«" in part or "»" in part or "\n" in part for part in value.split(".")]):
        fail("Invalid Lean module name: " + value)
    return ".".join(["«" + part + "»" for part in value.split(".")])

def _emitter_source_impl(ctx):
    imports = "\n".join(["import " + _import_name(module) for module in ctx.attr.imports])
    exports = ",\n    ".join([
        "{ name := String.toName %s, exportName := %s }" % (json.encode(symbol), json.encode(export))
        for export, symbol in ctx.attr.exports.items()
    ])
    source = """%s
import Compiler.Emit
import Lean.Elab.Command

run_cmd do
  let exports : Array Web.Compiler.JavaScript.Export := %s#[
    %s]
  let source ← match Web.Compiler.JavaScript.compileEnvironment (← Lean.getEnv) exports
      { runtimeModule := %s } with
    | .ok source => pure source
    | .error diagnostic => throwError diagnostic.message
  let name := Lean.mkIdent (Lean.Name.mkSimple "generatedModule")
  Lean.Elab.Command.elabCommand (← `(def $name : String := $(Lean.quote source)))

def main (arguments : List String) : IO Unit := do
  match arguments with
  | [output] => IO.FS.writeFile output generatedModule
  | _ => throw (IO.userError "expected the JavaScript output path")
""" % (imports, "".join([_import_name(name) + " ++ " for name in ctx.attr.export_sets]), exports, json.encode(ctx.attr.runtime_module))
    ctx.actions.write(ctx.outputs.out, source)
    return [DefaultInfo(files = depset([ctx.outputs.out]))]

_emitter_source = rule(
    implementation = _emitter_source_impl,
    attrs = {
        "imports": attr.string_list(mandatory = True),
        "exports": attr.string_dict(mandatory = True),
        "export_sets": attr.string_list(),
        "runtime_module": attr.string(mandatory = True),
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

def lean_js_module(name, imports, exports, deps, export_sets = [], runtime_module = None, visibility = None):
    if not exports and not export_sets:
        fail("lean_js_module requires at least one export")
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
        outs = [name + ".mjs"],
        cmd = "$(location :%s) $@" % emitter_name,
        tools = [":" + emitter_name],
        visibility = ["//visibility:private"],
    )
    native.filegroup(
        name = name,
        srcs = [":" + name + "_module"] + output_deps,
        visibility = visibility,
    )
