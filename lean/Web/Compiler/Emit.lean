import Compiler.Capability
import Compiler.Pinned
import Compiler.Foreign
import Compiler.SourceMap
import Lean.Data.Json.Printer

namespace Web.Compiler.JavaScript

open Lean IR Pinned

structure Export where
  name : Name
  exportName : String
  omittedParameters : Array Nat := #[]
  deriving Repr

structure Options where
  runtimeModule : String := "./runtime/lean.mjs"
  target : TargetDomain := .browser
  foreignBindings : Array ForeignBinding := #[]
  effectProviders : Array Capability.Declaration := #[]
  initializers : Array Name := #[]
  foreignCallbacks : Array Name := #[]
  instructionLimit : Nat := 100000
  declarationLimit : Nat := 100000
  deriving Repr

def supportedForms : Forms := {
  types := #["float", "float32", "uint8", "uint16", "uint32", "uint64", "usize",
    "erased", "object", "tobject", "tagged", "void"]
  expressions := #["ctor", "reset", "reuse", "proj", "uproj", "sproj", "fap", "pap", "ap",
    "box", "unbox", "lit", "isShared"]
  statements := #["vdecl", "jdecl", "set", "setTag", "uset", "sset", "inc", "dec", "del",
    "case", "ret", "jmp", "unreachable"] }

private def quoted (value : String) : String := Json.compress (.str value)

private def varName (id : VarId) : String := s!"x{id.idx}"

private def argument : Arg → String
  | .var id => varName id
  | .erased => "0"

private def arguments (values : Array Arg) : String :=
  String.intercalate "," (values.toList.map argument)

private def parameters (values : Array Param) : String :=
  String.intercalate "," (values.toList.map fun value => varName value.x)

private def scalarSlot (wordOffset byteOffset : Nat) : String := quoted s!"{wordOffset}_{byteOffset}"

private def resolvedName (program : ReachableProgram) (name : Name) : Except IntakeFailure Name := do
  let mut current := name
  for _ in [:program.replacements.size + 1] do
    match program.replacements.find? (·.1 == current) with
    | some (_, replacement) => current := replacement
    | none => return current
  throw .cyclicImplementation

private structure Symbol where
  id : String
  declaration : IR.Decl

private def resolve (program : ReachableProgram) (name : Name) : Except IntakeFailure Symbol := do
  let name ← resolvedName program name
  for index in [:program.declarations.size] do
    if let some declaration := program.declarations[index]? then
      if declaration.name == name then return ⟨s!"f{index}", declaration⟩
  throw .missingDefinition

private def constructor (info : CtorInfo) (values : Array Arg) : Except IntakeFailure String := do
  unless values.size == info.size do
    throw (.unsupportedInstruction "constructor object-field count")
  if info.size == 0 && info.usize == 0 && info.ssize == 0 then return toString info.cidx
  return "({tag:" ++ toString info.cidx ++ ",fields:[" ++ arguments values ++
    "],usizes:[],scalars:{}})"

private def expression (program : ReachableProgram) (type : IRType) (value : IR.Expr) :
    Except IntakeFailure String := do
  match value with
  | .ctor info values | .reuse _ info _ values => constructor info values
  | .reset .. => return "0"
  | .proj index id => return s!"{varName id}.fields[{index}]"
  | .uproj index id => return s!"{varName id}.usizes[{index}]"
  | .sproj index offset id => return s!"{varName id}.scalars[{scalarSlot index offset}]"
  | .fap name values =>
    let symbol ← resolve program name
    unless values.size == symbol.declaration.params.size do
      throw (.unsupportedInstruction s!"full application arity for {name}")
    return s!"{symbol.id}({arguments values})"
  | .pap name values =>
    let symbol ← resolve program name
    unless values.size < symbol.declaration.params.size do
      throw (.unsupportedInstruction s!"partial application arity for {name}")
    return s!"rt.pap({symbol.id}$step,{symbol.declaration.params.size},[{arguments values}])"
  | .ap id values => return s!"rt.apply({varName id},[{arguments values}])"
  | .box _ id | .unbox id => return varName id
  | .lit (.str value) => return quoted value
  | .lit (.num value) =>
    match type with
    | .uint8 | .uint16 | .uint32 => return toString value
    | .uint64 | .usize | .tagged | .tobject | .object => return s!"{value}n"
    | _ => throw (.unsupportedInstruction s!"numeric literal of type {typeKind type}")
  | .isShared id => return s!"rt.isShared({varName id})"

private def returnsVariable (id : VarId) (body : FnBody) (limit : Nat) : Bool := Id.run do
  let mut current := body
  for _ in [:limit] do
    match current with
    | .ret (.var result) => return id == result
    | .inc _ _ _ _ next | .dec _ _ _ _ next | .del _ next => current := next
    | _ => return false
  return false

private inductive RenderItem where
  | text (value : String)
  | body (value : FnBody)

private def renderBody (program : ReachableProgram) (body : FnBody) (limit : Nat) :
    Except IntakeFailure String := do
  let mut pending := [RenderItem.body body]
  let mut output := ""
  for _ in [:limit] do
    match pending with
    | [] => return output
    | item :: rest =>
      pending := rest
      match item with
      | .text value => output := output ++ value
      | .body body =>
        match body with
        | .vdecl id type value next =>
          let mut tail := false
          if returnsVariable id next limit then
            match value with
            | .fap name values =>
              let symbol ← resolve program name
              unless values.size == symbol.declaration.params.size do
                throw (.unsupportedInstruction s!"full application arity for {name}")
              if !symbol.declaration.params.isEmpty then
                output := output ++ s!"return rt.tailCall({symbol.id}$step,[{arguments values}]);\n"
                tail := true
            | .ap closure values =>
              output := output ++ s!"return rt.applyStep({varName closure},[{arguments values}]);\n"
              tail := true
            | _ => pure ()
          unless tail do
            output := output ++ s!"let {varName id}={← expression program type value};\n"
            pending := .body next :: pending
        | .jdecl id params body next =>
          output := output ++ s!"function j{id.idx}({parameters params})" ++ "{\n"
          pending := .body body :: .text "}\n" :: .body next :: pending
        | .set id index value next =>
          output := output ++ s!"{varName id}.fields[{index}]={argument value};\n"
          pending := .body next :: pending
        | .setTag id tag next =>
          output := output ++ s!"{varName id}.tag={tag};\n"
          pending := .body next :: pending
        | .uset id index value next =>
          output := output ++ s!"{varName id}.usizes[{index}]={varName value};\n"
          pending := .body next :: pending
        | .sset id index offset value _ next =>
          output := output ++ s!"{varName id}.scalars[{scalarSlot index offset}]={varName value};\n"
          pending := .body next :: pending
        | .inc _ _ _ _ next | .dec _ _ _ _ next | .del _ next =>
          pending := .body next :: pending
        | .case typeName id type alternatives =>
          if typeName == ``Nat || typeName == ``Int then
            throw (.unsupportedInstruction s!"unlowered primitive case {typeName}")
          let discriminant := match type with
            | .uint8 | .uint16 | .uint32 => varName id
            | _ => s!"rt.tag({varName id})"
          output := output ++ s!"switch({discriminant})" ++ "{\n"
          let branches := alternatives.toList.flatMap fun alternative =>
            match alternative with
            | .ctor info body =>
              [.text (s!"case {info.cidx}:" ++ "{\n"), .body body, .text "}\n"]
            | .default body => [.text "default:{\n", .body body, .text "}\n"]
          let fallback := if alternatives.any Alt.isDefault then "" else
            "default: throw new Error(\"invalid constructor tag\");\n"
          pending := branches ++ .text (fallback ++ "}\n") :: pending
        | .ret value => output := output ++ s!"return {argument value};\n"
        | .jmp id values =>
          output := output ++ s!"return rt.tailCall(j{id.idx},[{arguments values}]);\n"
        | .unreachable => output := output ++ "throw new Error(\"unreachable Lean IR\");\n"
  if pending.isEmpty then return output
  throw (.limitExceeded "JavaScript emission" limit)

private def emissionDiagnostic (name : Name) (failure : IntakeFailure) : IntakeDiagnostic :=
  { entryPoint := name.toString, symbol := name.toString, dependencyPath := [name.toString], failure }

private def validExportName (name : String) : Bool :=
  let chars := name.toList
  let start := fun c => c.isAlpha && c.toNat < 128 || c == '_' || c == '$'
  match chars with
  | [] => false
  | first :: rest => start first && rest.all (fun c => start c || c.isDigit)

private def renderDeclaration (program : ReachableProgram) (symbol : Symbol) (options : Options)
    (source : Option SourceSpan := none) :
    Except IntakeFailure String := do
  let declaration := symbol.declaration
  let body ← match declaration with
    | .fdecl _ _ _ body _ => renderBody program body options.instructionLimit
    | .extern name params _ _ => do
      let some binding := program.foreignBindings.find? (·.name == name) |
        throw .missingForeignBinding
      unless supportedForeignSymbols.contains binding.runtimeSymbol do
        throw .missingForeignBinding
      unless options.target.accepts binding.domain do
        throw (.foreignDomain binding.domain options.target)
      let args := params.filterMap fun param =>
        if param.ty == .erased then none else some (varName param.x)
      pure s!"return rt[{quoted binding.runtimeSymbol}]({String.intercalate "," args.toList});\n"
  let body := match source with
    | none => body
    | some source =>
      let location := Json.compress (.mkObj [
        ("name", .str declaration.name.toString), ("module", .str source.moduleName),
        ("line", toJson source.startLine), ("column", toJson source.startColumn),
        ("endLine", toJson source.endLine), ("endColumn", toJson source.endColumn),
        ("columnEncoding", .str "unicode-scalar")])
      "return rt.withSource(" ++ location ++ ",()=>{\n" ++ body ++ "});\n"
  let step := s!"function {symbol.id}$step({parameters declaration.params})" ++ "{\n" ++ body ++ "}\n"
  if declaration.params.isEmpty then
    pure <| step ++ s!"let {symbol.id}$state=0,{symbol.id}$value;\n" ++
      s!"function {symbol.id}()" ++ "{\n" ++
      s!"if({symbol.id}$state===2)return {symbol.id}$value;\n" ++
      s!"if({symbol.id}$state===1)throw new Error(\"cyclic Lean global\");\n" ++
      s!"{symbol.id}$state=1;\ntry" ++ "{\n" ++
      s!"{symbol.id}$value=rt.run({symbol.id}$step,[]);\n{symbol.id}$state=2;\nreturn {symbol.id}$value;\n" ++
      "}catch(error){\n" ++ s!"{symbol.id}$state=0;throw error;\n" ++ "}\n}\n"
  else
    pure <| step ++ s!"function {symbol.id}(...args)" ++
      "{return rt.run(" ++ symbol.id ++ "$step,args);}\n"

private def argumentUses (wanted : VarId) : Arg → Bool
  | .var id => id == wanted
  | .erased => false

private def expressionUses (wanted : VarId) : IR.Expr → Bool
  | .ctor _ values | .fap _ values | .pap _ values => values.any (argumentUses wanted)
  | .reset _ id | .proj _ id | .uproj _ id | .sproj _ _ id | .box _ id
    | .unbox id | .isShared id => id == wanted
  | .reuse id _ _ values | .ap id values => id == wanted || values.any (argumentUses wanted)
  | .lit _ => false

private def bodyUses (body : FnBody) (wanted : VarId) (limit : Nat) : Except IntakeFailure Bool := do
  let mut pending := [body]
  for _ in [:limit] do
    match pending with
    | [] => return false
    | body :: rest =>
      pending := rest
      match body with
      | .vdecl _ _ value next =>
        if expressionUses wanted value then return true
        pending := next :: pending
      | .jdecl _ _ body next => pending := body :: next :: pending
      | .set id _ value next =>
        if id == wanted || argumentUses wanted value then return true
        pending := next :: pending
      | .uset id _ value next | .sset id _ _ value _ next =>
        if id == wanted || value == wanted then return true
        pending := next :: pending
      | .setTag id _ next | .inc id _ _ _ next | .dec id _ _ _ next | .del id next =>
        if id == wanted then return true
        pending := next :: pending
      | .case _ id _ alternatives =>
        if id == wanted then return true
        pending := alternatives.toList.map Alt.body ++ pending
      | .ret value => if argumentUses wanted value then return true
      | .jmp _ values => if values.any (argumentUses wanted) then return true
      | .unreachable => pure ()
  if pending.isEmpty then return false
  throw (.limitExceeded "export parameter analysis" limit)

private def exportParameters (declaration : IR.Decl) (entry : Export) (limit : Nat) :
    Except IntakeFailure (Array Param × Array String) := do
  for index in entry.omittedParameters do
    let some parameter := declaration.params[index]? |
      throw (.unsupportedInstruction s!"export parameter index {index}")
    if parameter.ty != .erased then
      let used ← match declaration with
        | .fdecl _ _ _ body _ => bodyUses body parameter.x limit
        | .extern .. => pure true
      if used then throw (.unsupportedInstruction s!"export parameter {index} is used")
  let mut visible := #[]
  let mut values := #[]
  for index in [:declaration.params.size] do
    let some parameter := declaration.params[index]? | continue
    if parameter.ty == .erased || entry.omittedParameters.contains index then
      values := values.push "0"
    else
      visible := visible.push parameter
      values := values.push (varName parameter.x)
  return (visible, values)

private def renderModule (program : ReachableProgram) (exports : Array Export) (options : Options)
    (findSource : Name → Option SourceSpan) (requirements : Array Capability.Requirement := #[]) :
    Except IntakeDiagnostic (String × Array SourceMap.Mapping) := do
  if exports.isEmpty then throw (emissionDiagnostic .anonymous .emptyRoots)
  if let .error mismatch := validateJavascriptProfile options.target program.profile then
    throw (emissionDiagnostic (exports[0]?.map (·.name) |>.getD .anonymous) (.profile mismatch))
  if !program.initializedGlobals.isEmpty || !program.initializers.isEmpty then
    throw (emissionDiagnostic (exports[0]?.map (·.name) |>.getD .anonymous)
      (.unsupportedInstruction "IO global initialization"))
  let mut exportNames : Array String := #[]
  for entry in exports do
    unless validExportName entry.exportName && entry.exportName != "__leanWebProfile" && entry.exportName != "__leanWebEffects" do
      throw (emissionDiagnostic entry.name (.unsupportedInstruction "invalid JavaScript export name"))
    if exportNames.contains entry.exportName then
      throw (emissionDiagnostic entry.name (.unsupportedInstruction "duplicate JavaScript export name"))
    exportNames := exportNames.push entry.exportName
  let profile := Json.compress (.mkObj [
    ("target", .str program.profile.domain.label),
    ("leanRevision", .str program.profile.leanRevision),
    ("wordBits", toJson program.profile.wordBits),
    ("runtimeAbi", toJson program.profile.runtimeAbi)])
  let mut output := s!"import * as rt from {quoted options.runtimeModule};\nrt.assertAbi({program.profile.runtimeAbi});\n" ++
    "export const __leanWebProfile=Object.freeze(" ++ profile ++ ");\n"
  let providers := requirements.foldl (fun result required =>
    if result.any (fun provider => provider.name == required.provider.name) then result
    else result.push required.provider) (#[] : Array Capability.Declaration)
  for index in [:providers.size] do
    let some provider := providers[index]? | continue
    output := output ++ "import {" ++ quoted provider.exportName ++ s!" as capabilityFactory{index}" ++
      "} from " ++ quoted provider.module ++ ";\n"
  let mut line := output.toList.count '\n'
  let mut mappings := #[]
  for index in [:program.declarations.size] do
    if let some declaration := program.declarations[index]? then
      let result := do
        let inventory ← inspectDeclaration declaration options.instructionLimit
        inventory.requireForms supportedForms
        renderDeclaration program ⟨s!"f{index}", declaration⟩ options (findSource declaration.name)
      match result with
      | .ok source =>
        let count := source.toList.count '\n'
        if let some span := findSource declaration.name then
          for offset in [:count] do
            mappings := mappings.push {
              generatedLine := line + offset
              file := "lean:///" ++ span.moduleName.replace "." "/" ++ ".lean"
              originalLine := span.startLine - 1
              name := declaration.name.toString }
        line := line + count
        output := output ++ source
      | .error failure => throw (emissionDiagnostic declaration.name failure)
  let mut references : Array String := #[]
  for index in [:exports.size] do
    let some entry := exports[index]? | continue
    match resolve program entry.name with
    | .ok symbol =>
      let (visible, values) ← match exportParameters symbol.declaration entry options.instructionLimit with
        | .ok result => pure result
        | .error failure => throw (emissionDiagnostic entry.name failure)
      if visible.size != symbol.declaration.params.size then
        let wrapper := s!"e{index}"
        references := references.push wrapper
        output := output ++ s!"function {wrapper}({parameters visible})" ++ "{return " ++
          symbol.id ++ "(" ++ String.intercalate "," values.toList ++ ");}\n" ++
          "export {" ++ wrapper ++ " as " ++ quoted entry.exportName ++ "};\n"
      else
        references := references.push symbol.id
        output := output ++ "export {" ++ symbol.id ++ " as " ++ quoted entry.exportName ++ "};\n"
    | .error failure => throw (emissionDiagnostic entry.name failure)
  let mut descriptors := #[]
  for index in [:providers.size] do
    let some provider := providers[index]? | continue
    let reference := fun suffix => Id.run do
      let some position := exports.findIdx? (·.exportName == s!"__leanWebEffect{index}{suffix}") | return ""
      return references[position]!
    let helper := fun suffix => Id.run do
      let some position := exports.findIdx? (·.exportName == s!"__leanWebEffect{suffix}") | return ""
      return references[position]!
    let entries := requirements.filterMap fun required =>
      if required.provider.name != provider.name then none else
      some (.str ((exports.find? (·.name == required.entry)).map (·.exportName) |>.getD required.entry.toString))
    output := output ++ s!"const capabilityValue{index}=" ++ reference "Provider" ++ "();\n"
    let field := fun name suffix => name ++ ":(operation,value)=>" ++ helper suffix ++
      s!"(capabilityValue{index},operation,value)"
    descriptors := descriptors.push ("Object.freeze({name:" ++ quoted provider.name.toString ++
      ",entries:Object.freeze(" ++ Json.compress (.arr entries) ++ s!"),create:capabilityFactory{index}," ++
      String.intercalate "," [field "encodeValues" "EncodeValues", field "encodeErrors" "EncodeErrors",
        field "successValues" "SuccessValues", field "successErrors" "SuccessErrors",
        field "failureValues" "FailureValues", field "failureErrors" "FailureErrors"] ++ "})")
  output := output ++ "export const __leanWebEffects=Object.freeze([" ++ String.intercalate "," descriptors.toList ++ "]);\n"
  return (output, mappings)

def emitModule (program : ReachableProgram) (exports : Array Export) (options : Options := {}) :
    Except IntakeDiagnostic String :=
  (renderModule program exports options (fun _ => none)).map Prod.fst


private def discoverBindings (resolver : Resolver) (entries : Array Name) (options : Options) :
    Except IntakeDiagnostic (Array ForeignBinding) := do
  let mut pending := entries.toList
  let mut visited : Std.HashSet Name := {}
  let mut bindings := options.foreignBindings
  for _ in [:options.declarationLimit] do
    match pending with
    | [] => return bindings
    | name :: rest =>
      pending := rest
      unless visited.contains name do
        visited := visited.insert name
        if let some initializer := resolver.findInitializer name then
          pending := initializer :: pending
        if let some replacement := resolver.findImplementation name then
          pending := replacement :: pending
        else if let some declaration := resolver.findDeclaration name then
          match declaration with
          | .extern _ _ _ data =>
            if let some (.standard _ symbol) := getExternEntryFor data `c then
              if supportedForeignSymbols.contains symbol && !(bindings.any (·.name == name)) then
                bindings := bindings.push ⟨name, symbol, .shared⟩
          | .fdecl .. =>
            if let .ok inventory := inspectDeclaration declaration options.instructionLimit then
              pending := inventory.directCalls.toList ++ inventory.closureTargets.toList ++ pending
  if pending.isEmpty then return bindings
  throw (emissionDiagnostic (entries[0]?.getD .anonymous)
    (.limitExceeded "foreign binding discovery" options.declarationLimit))

private def dependencyPath (program : ReachableProgram) (roots : Array Name) (target : Name)
    (limit : Nat) : List Name := Id.run do
  let mut pending := roots.toList.map fun root => (root, [root])
  let mut visited : Std.HashSet Name := {}
  for _ in [:limit] do
    match pending with
    | [] => return [target]
    | (name, path) :: rest =>
      pending := rest
      if name == target then return path
      unless visited.contains name do
        visited := visited.insert name
        let mut children := #[]
        if let some (_, replacement) := program.replacements.find? (·.1 == name) then
          children := children.push replacement
        if let some (_, initializer) := program.initializedGlobals.find? (·.1 == name) then
          children := children.push initializer
        if let some inventory := program.inventories.find? (·.name == name) then
          children := children ++ inventory.directCalls ++ inventory.closureTargets
        pending := (children.toList.map fun child => (child, path ++ [child])) ++ pending
  return [target]

private def attachSource (env : Environment) (program : ReachableProgram) (roots : Array Name)
    (options : Options) (diagnostic : IntakeDiagnostic) : IntakeDiagnostic := Id.run do
  let names := roots ++ program.declarations.map (·.name)
  let some name := names.find? (·.toString == diagnostic.symbol) | return diagnostic
  let path := dependencyPath program roots name options.declarationLimit
  return { diagnostic with
    entryPoint := (path.headD name).toString
    dependencyPath := path.map Name.toString
    source? := (environmentResolver env).findSource name }

private def environmentProgram (env : Environment) (exports : Array Export) (options : Options) :
    Except IntakeDiagnostic ReachableProgram := do
  let roots := exports.map (·.name) ++ options.initializers ++ options.foreignCallbacks
  let bindings ← discoverBindings (environmentResolver env) roots options
  collectEnvironment env {
    target := options.target
    inputProfile := javascriptProfile options.target
    availableForms := supportedForms
    foreignBindings := bindings
    instructionLimit := options.instructionLimit
    declarationLimit := options.declarationLimit } {
      exports := exports.map (·.name), initializers := options.initializers, foreignCallbacks := options.foreignCallbacks }

private def capabilityExports (exports : Array Export) (requirements : Array Capability.Requirement) : Array Export := Id.run do
  if requirements.isEmpty then return exports
  let mut result := exports ++ #[
    ⟨``Capability.encodeValues, "__leanWebEffectEncodeValues", #[0, 1]⟩,
    ⟨``Capability.encodeErrors, "__leanWebEffectEncodeErrors", #[0, 1]⟩,
    ⟨``Capability.successValues, "__leanWebEffectSuccessValues", #[0, 1]⟩,
    ⟨``Capability.successErrors, "__leanWebEffectSuccessErrors", #[0, 1]⟩,
    ⟨``Capability.failureValues, "__leanWebEffectFailureValues", #[0, 1]⟩,
    ⟨``Capability.failureErrors, "__leanWebEffectFailureErrors", #[0, 1]⟩]
  let mut providers : Array Name := #[]
  for required in requirements do
    unless providers.contains required.provider.name do
      result := result.push ⟨required.provider.name, s!"__leanWebEffect{providers.size}Provider", #[]⟩
      providers := providers.push required.provider.name
  return result

private def capabilityDiagnostic (env : Environment) (exports : Array Export) (options : Options)
    (message : String) : IntakeDiagnostic := Id.run do
  let roots := exports.map (·.name) ++ options.initializers ++ options.foreignCallbacks
  let entry := (roots.find? fun name => message.startsWith (name.toString ++ ":")).getD
    (roots[0]?.getD .anonymous)
  let diagnostic := emissionDiagnostic entry (.unsupportedType message)
  return { diagnostic with source? := (environmentResolver env).findSource entry }

def compileEnvironment (env : Environment) (exports : Array Export) (options : Options := {}) :
    Except IntakeDiagnostic String := do
  let requirements ← match Capability.analyze env
      (exports.map (·.name) ++ options.initializers ++ options.foreignCallbacks)
      options.effectProviders options.target options.declarationLimit with
    | .ok requirements => pure requirements
    | .error message => throw (capabilityDiagnostic env exports options message)
  let exports := capabilityExports exports requirements
  let program ← environmentProgram env exports options
  match (renderModule program exports options (fun _ => none) requirements).map Prod.fst with
  | .ok source => return source
  | .error diagnostic => throw (attachSource env program
      (exports.map (·.name) ++ options.initializers ++ options.foreignCallbacks) options diagnostic)

structure MappedModule where
  source : String
  sourceMap : String

private def enclosingSource (env : Environment) (name : Name) : Option SourceSpan := Id.run do
  let mut candidate := name
  for _ in [:name.components.length] do
    if let some source := (environmentResolver env).findSource candidate then return some source
    candidate := candidate.getPrefix
  return none

def compileEnvironmentMapped (env : Environment) (exports : Array Export) (outputFile : String)
    (options : Options := {}) : Except IntakeDiagnostic MappedModule := do
  unless !outputFile.isEmpty && outputFile.toList.all (fun char =>
      (char.isAlphanum && char.toNat < 128) || ['.', '_', '-', '/'].contains char) do
    throw (emissionDiagnostic .anonymous (.unsupportedInstruction "invalid source map output filename"))
  let requirements ← match Capability.analyze env
      (exports.map (·.name) ++ options.initializers ++ options.foreignCallbacks)
      options.effectProviders options.target options.declarationLimit with
    | .ok requirements => pure requirements
    | .error message => throw (capabilityDiagnostic env exports options message)
  let exports := capabilityExports exports requirements
  let program ← environmentProgram env exports options
  let (source, mappings) ← match renderModule program exports options (enclosingSource env) requirements with
    | .ok result => pure result
    | .error diagnostic => throw (attachSource env program
        (exports.map (·.name) ++ options.initializers ++ options.foreignCallbacks) options diagnostic)
  let sourceMap ← match SourceMap.encode outputFile mappings with
    | .ok value => pure value
    | .error message => throw (emissionDiagnostic .anonymous (.unsupportedInstruction message))
  let basename := (outputFile.splitOn "/").getLast?.getD outputFile
  return { source := source ++ "//# sourceMappingURL=" ++ basename ++ ".map\n", sourceMap }

end Web.Compiler.JavaScript
