import Compiler.Profile
import Lean.Compiler.IR.CompilerM
import Lean.Compiler.InitAttr
import Lean.Compiler.ImplementedByAttr
import Lean.DeclarationRange

namespace Web.Compiler.Pinned

open Lean IR

def supportedRevision : String := "24bef91f9a20a45f074729e869461d374687de1c"

def javascriptProfile (target : TargetDomain) : TargetProfile :=
  ⟨supportedRevision, 64, 1, target⟩

def browserProfile : TargetProfile := javascriptProfile .browser
def workerProfile : TargetProfile := javascriptProfile .worker
def serverProfile : TargetProfile := javascriptProfile .server

def validateJavascriptProfile (target : TargetDomain) (input : TargetProfile) : Except ProfileMismatch Unit := do
  unless target.isExecutable do
    throw ⟨"domain", "browser, worker, or server", target.label⟩
  (javascriptProfile target).validateInput input

def validateHost : Except ProfileMismatch Unit := do
  browserProfile.validateInput
    { browserProfile with leanRevision := Lean.githash, wordBits := System.Platform.numBits }

structure Forms where
  types : Array String := #[]
  expressions : Array String := #[]
  statements : Array String := #[]
  deriving BEq, Repr

structure DeclarationInventory where
  name : Name
  forms : Forms := {}
  directCalls : Array Name := #[]
  closureTargets : Array Name := #[]
  hasIndirectCalls : Bool := false
  statementCount : Nat := 0
  deriving Repr

private def insertOnce [BEq α] (values : Array α) (value : α) : Array α :=
  if values.contains value then values else values.push value

def typeKind : IRType → String
  | .float => "float"
  | .float32 => "float32"
  | .uint8 => "uint8"
  | .uint16 => "uint16"
  | .uint32 => "uint32"
  | .uint64 => "uint64"
  | .usize => "usize"
  | .erased => "erased"
  | .object => "object"
  | .tobject => "tobject"
  | .struct .. => "struct"
  | .union .. => "union"
  | .tagged => "tagged"
  | .void => "void"

def expressionKind : IR.Expr → String
  | .ctor .. => "ctor"
  | .reset .. => "reset"
  | .reuse .. => "reuse"
  | .proj .. => "proj"
  | .uproj .. => "uproj"
  | .sproj .. => "sproj"
  | .fap .. => "fap"
  | .pap .. => "pap"
  | .ap .. => "ap"
  | .box .. => "box"
  | .unbox .. => "unbox"
  | .lit .. => "lit"
  | .isShared .. => "isShared"

private inductive ScanItem where
  | type (value : IRType)
  | body (value : FnBody)

private def addExpression (inventory : DeclarationInventory) (expression : IR.Expr) :
    DeclarationInventory :=
  let inventory := { inventory with
    forms.expressions := insertOnce inventory.forms.expressions (expressionKind expression) }
  match expression with
  | .fap name _ => { inventory with directCalls := insertOnce inventory.directCalls name }
  | .pap name _ => { inventory with closureTargets := insertOnce inventory.closureTargets name }
  | .ap .. => { inventory with hasIndirectCalls := true }
  | _ => inventory

private def addStatement (inventory : DeclarationInventory) (kind : String) :
    DeclarationInventory :=
  { inventory with
    forms.statements := insertOnce inventory.forms.statements kind
    statementCount := inventory.statementCount + 1 }

def inspectDeclaration (declaration : IR.Decl) (limit : Nat := 100000) :
    Except IntakeFailure DeclarationInventory := do
  if let some dependency := declaration.getInfo.sorryDep? then
    throw (.incompleteDefinition dependency.toString)
  let mut inventory : DeclarationInventory := { name := declaration.name }
  let mut pending := ScanItem.type declaration.resultType ::
    (declaration.params.toList.map fun parameter => ScanItem.type parameter.ty)
  if let .fdecl (body := body) .. := declaration then
    pending := .body body :: pending
  for _ in [:limit] do
    match pending with
    | [] => return inventory
    | item :: rest =>
      pending := rest
      match item with
      | .type type =>
        inventory := { inventory with forms.types := insertOnce inventory.forms.types (typeKind type) }
        match type with
        | .struct _ children | .union _ children =>
          pending := (children.toList.map ScanItem.type) ++ pending
        | _ => pure ()
      | .body body =>
        match body with
        | .vdecl _ type expression next =>
          inventory := addExpression (addStatement inventory "vdecl") expression
          pending := .type type :: .body next :: pending
          if let .box type _ := expression then pending := .type type :: pending
        | .jdecl _ parameters body next =>
          inventory := addStatement inventory "jdecl"
          pending := (parameters.toList.map fun parameter => ScanItem.type parameter.ty) ++
            .body body :: .body next :: pending
        | .set _ _ _ next =>
          inventory := addStatement inventory "set"
          pending := .body next :: pending
        | .setTag _ _ next =>
          inventory := addStatement inventory "setTag"
          pending := .body next :: pending
        | .uset _ _ _ next =>
          inventory := addStatement inventory "uset"
          pending := .body next :: pending
        | .sset _ _ _ _ type next =>
          inventory := addStatement inventory "sset"
          pending := .type type :: .body next :: pending
        | .inc _ _ _ _ next =>
          inventory := addStatement inventory "inc"
          pending := .body next :: pending
        | .dec _ _ _ _ next =>
          inventory := addStatement inventory "dec"
          pending := .body next :: pending
        | .del _ next =>
          inventory := addStatement inventory "del"
          pending := .body next :: pending
        | .case _ _ type alternatives =>
          inventory := addStatement inventory "case"
          pending := .type type :: (alternatives.toList.map fun alternative =>
            match alternative with
            | .ctor _ body | .default body => ScanItem.body body) ++ pending
        | .ret _ => inventory := addStatement inventory "ret"
        | .jmp .. => inventory := addStatement inventory "jmp"
        | .unreachable => inventory := addStatement inventory "unreachable"
  if pending.isEmpty then return inventory
  throw (.limitExceeded "IR inspection" limit)

def DeclarationInventory.requireForms (inventory : DeclarationInventory) (available : Forms) :
    Except IntakeFailure Unit := do
  for kind in inventory.forms.types do
    unless available.types.contains kind do throw (.unsupportedType kind)
  for kind in inventory.forms.expressions do
    unless available.expressions.contains kind do throw (.unsupportedInstruction kind)
  for kind in inventory.forms.statements do
    unless available.statements.contains kind do throw (.unsupportedInstruction kind)

structure ForeignBinding where
  name : Name
  runtimeSymbol : String
  domain : TargetDomain
  deriving Repr

structure IntakeConfig where
  target : TargetDomain := .browser
  inputProfile : TargetProfile
  availableForms : Forms
  foreignBindings : Array ForeignBinding := #[]
  declarationLimit : Nat := 100000
  instructionLimit : Nat := 100000

structure Resolver where
  findDeclaration : Name → Option IR.Decl
  findInitializer : Name → Option Name := fun _ => none
  findImplementation : Name → Option Name := fun _ => none
  findSource : Name → Option SourceSpan := fun _ => none

structure EntryPoints where
  exports : Array Name
  /-- Runtime initializers selected by the build graph, in dependency order. -/
  initializers : Array Name := #[]
  foreignCallbacks : Array Name := #[]

structure ReachableProgram where
  profile : TargetProfile := browserProfile
  declarations : Array IR.Decl := #[]
  inventories : Array DeclarationInventory := #[]
  foreignBindings : Array ForeignBinding := #[]
  /-- Collected roots; this array does not establish their runtime execution order. -/
  initializers : Array Name := #[]
  initializedGlobals : Array (Name × Name) := #[]
  replacements : Array (Name × Name) := #[]

private structure PendingDeclaration where
  entryPoint : Name
  name : Name
  path : List Name
  implementationAncestors : List Name := []

private def diagnostic (resolver : Resolver) (pending : PendingDeclaration)
    (failure : IntakeFailure) : IntakeDiagnostic :=
  { entryPoint := pending.entryPoint.toString
    symbol := pending.name.toString
    dependencyPath := pending.path.map Name.toString
    source? := resolver.findSource pending.name
    failure }

private def nextDependency (pending : PendingDeclaration) (name : Name) : PendingDeclaration :=
  { pending with name, path := pending.path ++ [name], implementationAncestors := [] }

def collect (resolver : Resolver) (config : IntakeConfig) (entryPoints : EntryPoints) :
    Except IntakeDiagnostic ReachableProgram := do
  let roots := entryPoints.exports ++ entryPoints.initializers ++ entryPoints.foreignCallbacks
  let root := roots[0]?.getD Name.anonymous
  let initial : PendingDeclaration := { entryPoint := root, name := root, path := [root] }
  if roots.isEmpty then throw (diagnostic resolver initial .emptyRoots)
  if let .error mismatch := validateJavascriptProfile config.target config.inputProfile then
    throw (diagnostic resolver initial (.profile mismatch))
  let mut registered : Std.HashSet Name := {}
  for binding in config.foreignBindings do
    let pending := nextDependency initial binding.name
    if registered.contains binding.name then
      throw (diagnostic resolver pending .duplicateForeignBinding)
    if binding.runtimeSymbol.isEmpty then
      throw (diagnostic resolver pending .emptyForeignSymbol)
    registered := registered.insert binding.name
  let mut program : ReachableProgram := { profile := config.inputProfile, initializers := entryPoints.initializers }
  let mut seen : Std.HashSet Name := {}
  let mut pending := roots.toList.map fun name =>
    { entryPoint := name, name, path := [name] : PendingDeclaration }
  for _ in [:config.declarationLimit] do
    match pending with
    | [] => return program
    | item :: rest =>
      pending := rest
      let implementation := resolver.findImplementation item.name
      if seen.contains item.name &&
          (item.implementationAncestors.isEmpty || implementation.isNone) then continue
      seen := seen.insert item.name
      if let some initializer := resolver.findInitializer item.name then
        program := { program with
          initializers := insertOnce program.initializers initializer
          initializedGlobals := insertOnce program.initializedGlobals (item.name, initializer) }
        pending := nextDependency item initializer :: pending
      if let some implementation := implementation then
        if item.name == implementation || item.implementationAncestors.contains implementation then
          throw (diagnostic resolver (nextDependency item implementation) .cyclicImplementation)
        program := { program with replacements := insertOnce program.replacements (item.name, implementation) }
        pending := { nextDependency item implementation with
          implementationAncestors := item.name :: item.implementationAncestors } :: pending
        continue
      let some declaration := resolver.findDeclaration item.name |
        throw (diagnostic resolver item .missingDefinition)
      let inventory ← match inspectDeclaration declaration config.instructionLimit with
        | .ok inventory => pure inventory
        | .error failure => throw (diagnostic resolver item failure)
      if let .error failure := inventory.requireForms config.availableForms then
        throw (diagnostic resolver item failure)
      if declaration.isExtern then
        let some binding := config.foreignBindings.find? (·.name == item.name) |
          throw (diagnostic resolver item .missingForeignBinding)
        unless config.inputProfile.domain.accepts binding.domain do
          throw (diagnostic resolver item (.foreignDomain binding.domain config.inputProfile.domain))
        program := { program with foreignBindings := program.foreignBindings.push binding }
      program := { program with
        declarations := program.declarations.push declaration
        inventories := program.inventories.push inventory }
      let dependencies := inventory.directCalls ++ inventory.closureTargets
      pending := (dependencies.toList.map (nextDependency item)) ++ pending
  if pending.isEmpty then return program
  let item := pending.head?.getD initial
  throw (diagnostic resolver item (.limitExceeded "declaration traversal" config.declarationLimit))

def environmentResolver (env : Environment) : Resolver where
  findDeclaration := IR.findEnvDecl env
  findInitializer := getInitFnNameFor? env
  findImplementation := Lean.Compiler.getImplementedBy? env
  findSource name := do
    let ranges ← declRangeExt.find? (level := .exported) env name <|>
      declRangeExt.find? (level := .server) env name
    let moduleName := match env.getModuleIdxFor? name with
      | none => env.mainModule
      | some index => env.header.moduleNames[index.toNat]?.getD env.mainModule
    return {
      moduleName := moduleName.toString
      startLine := ranges.selectionRange.pos.line
      startColumn := ranges.selectionRange.pos.column
      endLine := ranges.selectionRange.endPos.line
      endColumn := ranges.selectionRange.endPos.column }

def collectEnvironment (env : Environment) (config : IntakeConfig) (entryPoints : EntryPoints) :
    Except IntakeDiagnostic ReachableProgram := do
  if let .error mismatch := validateHost then
    let root := entryPoints.exports[0]?.getD Name.anonymous
    throw (diagnostic (environmentResolver env)
      { entryPoint := root, name := root, path := [root] } (.profile mismatch))
  collect (environmentResolver env) config entryPoints

end Web.Compiler.Pinned
