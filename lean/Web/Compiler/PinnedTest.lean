import Compiler.Pinned
import Lean.Elab.Command

open Lean IR
open Web.Compiler Web.Compiler.Pinned

namespace Web.Compiler.Test

def identityFixture (value : Nat) : Nat := value

private def forms : Forms := {
  types := #["object", "tobject", "erased", "uint8", "uint64", "usize", "void", "struct", "union", "tagged"]
  expressions := #["fap", "pap", "ap", "lit", "box"]
  statements := #["vdecl", "ret", "jdecl", "jmp", "case", "unreachable", "inc"] }

private def config : IntakeConfig :=
  { inputProfile := browserProfile, availableForms := forms }

run_cmd do
  let env ← Lean.getEnv
  let result := collectEnvironment env config { exports := #[`Web.Compiler.Test.identityFixture] }
  if Lean.githash == supportedRevision && System.Platform.numBits == 64 then
    match result with
    | .ok program =>
      unless program.declarations.size == 1 do
        throwError "identity intake did not select one definition"
      unless (environmentResolver env).findSource `Web.Compiler.Test.identityFixture |>.isSome do
        throwError "identity source location is unavailable"
    | .error diagnostic => throwError diagnostic.message
  else
    match result with
    | .error { failure := .profile _, .. } => pure ()
    | _ => throwError "unsupported host was accepted"

private def varId (index : Nat) : VarId := ⟨index⟩

private def function (name : Name) (body : FnBody) (type : IRType := .object) : IR.Decl :=
  .fdecl name #[] type body {}

private def leaf (name : Name) : IR.Decl := function name (.ret .erased)

private def external (name : Name) : IR.Decl :=
  .extern name #[] .object { entries := [.standard `all "native_symbol"] }

private def call (name : Name) : FnBody :=
  .vdecl (varId 1) .object (.fap name #[]) (.ret (.var (varId 1)))

private def fixtureSource : SourceSpan := ⟨"Compiler.Fixture", 7, 3, 7, 8⟩

private def resolver (declarations : Array IR.Decl) : Resolver := {
  findDeclaration name := declarations.find? (·.name == name)
  findSource := fun _ => some fixtureSource }

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def expectFailure (result : Except IntakeDiagnostic ReachableProgram)
    (failure : IntakeFailure) (path : List String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError "intake unexpectedly succeeded")
  | .error diagnostic =>
    ensure (diagnostic.failure == failure) diagnostic.message
    ensure (diagnostic.dependencyPath == path) "incorrect dependency path"
    ensure (diagnostic.source? == some fixtureSource) "source location was lost"

private def profileCases : IO Unit := do
  let changes : Array (TargetProfile × String) := #[
    ({ browserProfile with leanRevision := "different" }, "leanRevision"),
    ({ browserProfile with wordBits := 32 }, "wordBits"),
    ({ browserProfile with runtimeAbi := 2 }, "runtimeAbi"),
    ({ browserProfile with domain := .server }, "domain")]
  for (input, field) in changes do
    match browserProfile.validateInput input with
    | .ok _ => throw (IO.userError "incompatible input profile was accepted")
    | .error mismatch => ensure (mismatch.field == field) "incorrect profile mismatch"
  ensure (TargetDomain.browser.accepts .shared) "shared primitive was rejected"
  ensure (!(TargetDomain.browser.accepts .server)) "server primitive was accepted"

private def reachabilityCases : IO Unit := do
  let root := function `root
    (.vdecl (varId 0) .object (.pap `callback #[])
      (.vdecl (varId 1) .object (.ap (varId 0) #[]) (call `callee)))
  let declarations := #[root, function `callee (call `root), leaf `callback, leaf `initializeValue,
    leaf `foreignCallback, leaf `moduleInitialize]
  let lookup := { resolver declarations with
    findInitializer := fun name => if name == `root then some `initializeValue else none }
  let result := collect lookup config {
    exports := #[`root], initializers := #[`moduleInitialize], foreignCallbacks := #[`foreignCallback] }
  let program ← match result with
    | .ok program => pure program
    | .error diagnostic => throw (IO.userError diagnostic.message)
  ensure (program.declarations.size == 6) "reachable definitions were omitted or duplicated"
  ensure (program.initializers == #[`moduleInitialize, `initializeValue]) "initializers were omitted"
  ensure (program.initializedGlobals == #[(`root, `initializeValue)]) "initialized global mapping was lost"
  ensure (program.inventories.any (·.hasIndirectCalls)) "indirect call was not identified"
  let replacement := { resolver #[leaf `implementation] with
    findImplementation := fun name => if name == `root then some `implementation else none }
  match collect replacement config { exports := #[`root] } with
  | .error diagnostic => throw (IO.userError diagnostic.message)
  | .ok selected =>
    ensure (selected.declarations.map IR.Decl.name == #[`implementation]) "implementation was omitted"
    ensure (selected.replacements == #[(`root, `implementation)]) "replacement mapping was lost"
  let recursiveReplacement := { resolver #[function `root (call `replacement)] with
    findImplementation name := if name == `replacement then some `root else none }
  match collect recursiveReplacement config { exports := #[`root] } with
  | .error diagnostic => throw (IO.userError diagnostic.message)
  | .ok selected => ensure (selected.declarations.size == 1) "recursive implementation was duplicated"

private def targetCases : IO Unit := do
  let closure := function `root
    (.vdecl (varId 0) .object (.pap `callback #[]) (.ret (.var (varId 0))))
  let declarations := #[closure, function `callback (call `foreign), external `foreign, leaf `plain]
  for target in [TargetDomain.browser, .worker] do
    let selected := { config with target, inputProfile := javascriptProfile target }
    for implementation in [TargetDomain.shared, .browser, .worker, .server] do
      let binding : ForeignBinding := ⟨`foreign, "lean_nat_add", implementation⟩
      let configured := { selected with foreignBindings := #[binding] }
      let result := collect (resolver declarations) configured { exports := #[`root] }
      if target.accepts implementation then
        let program ← match result with
          | .ok program => pure program
          | .error diagnostic => throw (IO.userError diagnostic.message)
        ensure (program.profile == javascriptProfile target) "collected target profile was lost"
        ensure (program.foreignBindings.size == 1) "reachable closure binding was omitted"
      else
        expectFailure result (.foreignDomain implementation target) ["root", "callback", "foreign"]
        let lookup := { resolver declarations with
          findInitializer name := if name == `plain then some `callback else none }
        expectFailure (collect lookup configured { exports := #[`plain] })
          (.foreignDomain implementation target) ["plain", "callback", "foreign"]
        expectFailure (collect (resolver declarations) configured { exports := #[`plain], initializers := #[`callback] })
          (.foreignDomain implementation target) ["callback", "foreign"]
        expectFailure (collect (resolver declarations) configured { exports := #[`plain], foreignCallbacks := #[`callback] })
          (.foreignDomain implementation target) ["callback", "foreign"]
    expectFailure (collect (resolver declarations) selected { exports := #[`root] })
      .missingForeignBinding ["root", "callback", "foreign"]
    for input in [browserProfile, workerProfile, { browserProfile with domain := .server }] do
      if input.domain != target then
        expectFailure (collect (resolver declarations) { selected with inputProfile := input } { exports := #[`plain] })
          (.profile ⟨"domain", target.label, input.domain.label⟩) ["plain"]
    expectFailure (collect (resolver declarations)
      { selected with inputProfile.wordBits := 32 } { exports := #[`plain] })
      (.profile ⟨"wordBits", "64", "32"⟩) ["plain"]
  for target in [TargetDomain.shared, .server] do
    expectFailure (collect (resolver declarations)
      { config with target, inputProfile := javascriptProfile target } { exports := #[`plain] })
      (.profile ⟨"domain", "browser or worker", target.label⟩) ["plain"]

private def failureCases : IO Unit := do
  let declarations := #[function `root (call `middle), function `middle (call `missing)]
  expectFailure (collect (resolver declarations) config { exports := #[`root] })
    .missingDefinition ["root", "middle", "missing"]
  let foreignDeclarations := #[function `root (call `foreign), external `foreign]
  expectFailure (collect (resolver foreignDeclarations) config { exports := #[`root] })
    .missingForeignBinding ["root", "foreign"]
  let binding : ForeignBinding := ⟨`foreign, "foreignCall", .server⟩
  expectFailure (collect (resolver foreignDeclarations)
    { config with foreignBindings := #[binding] } { exports := #[`root] })
    (.foreignDomain .server .browser) ["root", "foreign"]
  let browserBinding := { binding with domain := .browser }
  match collect (resolver foreignDeclarations)
      { config with foreignBindings := #[browserBinding] } { exports := #[`root] } with
  | .error diagnostic => throw (IO.userError diagnostic.message)
  | .ok program => ensure (program.foreignBindings.size == 1) "foreign binding was not selected"
  expectFailure (collect (resolver foreignDeclarations)
    { config with foreignBindings := #[browserBinding, browserBinding] } { exports := #[`root] })
    .duplicateForeignBinding ["root", "foreign"]
  expectFailure (collect (resolver #[function `root (call `root)])
    { config with availableForms.expressions := #[] } { exports := #[`root] })
    (.unsupportedInstruction "fap") ["root"]
  let aggregate := function `root (.ret .erased) (.struct none #[.object, .union `Result #[.float32]])
  expectFailure (collect (resolver #[aggregate]) config { exports := #[`root] })
    (.unsupportedType "float32") ["root"]
  expectFailure (collect (resolver #[leaf `root])
    { config with instructionLimit := 0 } { exports := #[`root] })
    (.limitExceeded "IR inspection" 0) ["root"]
  expectFailure (collect (resolver #[leaf `root])
    { config with declarationLimit := 0 } { exports := #[`root] })
    (.limitExceeded "declaration traversal" 0) ["root"]
  let unfinished : IR.Decl := .fdecl `root #[] .object (.ret .erased) { sorryDep? := some `unfinished }
  expectFailure (collect (resolver #[unfinished]) config { exports := #[`root] })
    (.incompleteDefinition "unfinished") ["root"]
  let cyclic : Resolver := { resolver #[] with
    findImplementation name := if name == `root then some `other else some `root }
  expectFailure (collect cyclic config { exports := #[`root] })
    .cyclicImplementation ["root", "other", "root"]
  expectFailure (collect cyclic config { exports := #[`root, `other] })
    .cyclicImplementation ["root", "other", "root"]
  let branch := function `root
    (.jdecl ⟨0⟩ #[] (call `hiddenJoin)
      (.case `Choice (varId 0) .object #[.default (call `hiddenBranch)]))
  expectFailure (collect (resolver #[branch, leaf `hiddenJoin]) config { exports := #[`root] })
    .missingDefinition ["root", "hiddenBranch"]

def run : IO Unit := do
  profileCases
  reachabilityCases
  targetCases
  failureCases

end Web.Compiler.Test

def main : IO Unit := Web.Compiler.Test.run
