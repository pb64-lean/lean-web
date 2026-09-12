import Compiler.Emit
import Lean.Elab.Command

open Lean IR Web.Compiler Web.Compiler.Pinned Web.Compiler.JavaScript

namespace Web.Compiler.JavaScript.Test

@[extern "lean_nat_add"]
def classifiedAdd (left right : Nat) : Nat := left + right

def portableIdentity (value : Nat) : Nat := value

run_cmd do
  if validateHost.isOk then
    let env ← Lean.getEnv
    let exports : Array Export := #[⟨``classifiedAdd, "add", #[]⟩]
    let identity : Array Export := #[⟨``portableIdentity, "identity", #[]⟩]
    for target in [TargetDomain.browser, .worker] do
      for implementation in [TargetDomain.shared, .browser, .worker, .server] do
        let options : Options := { target, foreignBindings := #[⟨``classifiedAdd, "lean_nat_add", implementation⟩] }
        let result := compileEnvironment env exports options
        match result with
        | .ok _ => unless target.accepts implementation do throwError "wrong-domain registered implementation was compiled"
        | .error diagnostic =>
          unless !target.accepts implementation && diagnostic.failure == .foreignDomain implementation target do
            throwError diagnostic.message
        if !target.accepts implementation then
          for roots in [({ options with initializers := #[``classifiedAdd] } : Options),
              { options with foreignCallbacks := #[``classifiedAdd] }] do
            match compileEnvironment env identity roots with
            | .error diagnostic =>
              unless diagnostic.failure == .foreignDomain implementation target &&
                  diagnostic.entryPoint == toString ``classifiedAdd do throwError diagnostic.message
            | .ok _ => throwError "wrong-domain auxiliary root was omitted"
      match compileEnvironment env #[⟨``IO.getEnv, "readEnvironment", #[]⟩] { target } with
      | .error { failure := .missingForeignBinding, .. } => pure ()
      | .error diagnostic => throwError diagnostic.message
      | .ok _ => throwError "unsupported native operation was compiled"
    for target in [TargetDomain.shared, .server] do
      match compileEnvironment env identity { target } with
      | .error { failure := .profile mismatch, .. } =>
        unless mismatch == ⟨"domain", "browser or worker", target.label⟩ do
          throwError "wrong unsupported target diagnostic"
      | _ => throwError "unsupported JavaScript target was compiled"

private def parameter (id : Nat) (type : IRType := .object) : Param := ⟨⟨id⟩, false, type⟩

private def function (name : Name) (body : FnBody) (result : IRType := .object)
    (params : Array Param := #[]) : IR.Decl := .fdecl name params result body {}

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def expectFailure (program : ReachableProgram) (failure : IntakeFailure)
    (exports : Array Export := #[{ name := `entry, exportName := "entry" }]) : IO Unit := do
  match emitModule program exports with
  | .ok _ => throw (IO.userError "invalid emission input was accepted")
  | .error diagnostic => ensure (diagnostic.failure == failure) diagnostic.message

private def rejectionCases : IO Unit := do
  expectFailure {} .missingDefinition
  let identity := function `entry (.ret (.var ⟨0⟩)) .object #[parameter 0]
  expectFailure { declarations := #[identity] }
    (.unsupportedInstruction "invalid JavaScript export name") #[{ name := `entry, exportName := "bad-name" }]
  expectFailure { declarations := #[identity] }
    (.unsupportedInstruction "duplicate JavaScript export name") #[{ name := `entry, exportName := "same" }, { name := `entry, exportName := "same" }]
  expectFailure { declarations := #[identity], initializedGlobals := #[(`entry, `init)] }
    (.unsupportedInstruction "IO global initialization")
  expectFailure { declarations := #[function `entry (.ret .erased) (.struct none #[])] }
    (.unsupportedType "struct")
  expectFailure { declarations := #[function `entry (.case ``Nat ⟨0⟩ .tobject #[]) .tobject
    #[parameter 0 .tobject]] } (.unsupportedInstruction "unlowered primitive case Nat")
  let external := IR.Decl.extern `entry #[] .object { entries := [.standard `all "unknown"] }
  expectFailure { declarations := #[external], foreignBindings := #[⟨`entry, "unknown", .shared⟩] }
    .missingForeignBinding
  expectFailure { declarations := #[external], foreignBindings := #[⟨`entry, "lean_nat_add", .server⟩] }
    (.foreignDomain .server .browser)
  let call := function `entry (.vdecl ⟨0⟩ .object (.fap `target #[]) (.ret (.var ⟨0⟩)))
  expectFailure { declarations := #[call, function `target (.ret .erased) .object #[parameter 0]] }
    (.unsupportedInstruction "full application arity for target")
  let primitiveCase := function `entry (.vdecl ⟨0⟩ .float (.lit (.num 0)) (.ret (.var ⟨0⟩)))
  expectFailure { declarations := #[primitiveCase] }
    (.unsupportedInstruction "numeric literal of type float")
  let incomplete := IR.Decl.fdecl `entry #[] .object (.ret .erased) { sorryDep? := some `unfinished }
  expectFailure { declarations := #[incomplete] } (.incompleteDefinition "unfinished")
  expectFailure { declarations := #[identity] }
    (.unsupportedInstruction "export parameter 0 is used")
    #[⟨`entry, "entry", #[0]⟩]
  expectFailure { declarations := #[identity] }
    (.unsupportedInstruction "export parameter index 1")
    #[⟨`entry, "entry", #[1]⟩]
  let captured := function `entry
    (.jdecl ⟨0⟩ #[] (.ret (.var ⟨0⟩)) (.jmp ⟨0⟩ #[])) .object #[parameter 0]
  expectFailure { declarations := #[captured] }
    (.unsupportedInstruction "export parameter 0 is used")
    #[⟨`entry, "entry", #[0]⟩]

private def allocationCases : IO Unit := do
  let scalarConstructor : CtorInfo := ⟨`Scalar.mk, 0, 0, 0, 4⟩
  let scalar := function `entry
    (.vdecl ⟨0⟩ .object (.ctor scalarConstructor #[])
      (.vdecl ⟨1⟩ .uint32 (.lit (.num 42))
        (.sset ⟨0⟩ 0 0 ⟨1⟩ .uint32 (.ret (.var ⟨0⟩)))))
  let source ← match emitModule { declarations := #[scalar] } #[{ name := `entry, exportName := "entry" }] with
    | .ok source => pure source
    | .error diagnostic => throw (IO.userError diagnostic.message)
  ensure (source.contains "({tag:0,fields:[],usizes:[],scalars:{}})")
    "scalar-only allocation lost its object representation"
  let wrapped := function `entry (.ret (.var ⟨0⟩)) .object #[parameter 0]
  let source ← match emitModule { declarations := #[wrapped], replacements := #[(`alias, `entry)] }
      #[{ name := `alias, exportName := "default" }] { runtimeModule := "./quoted\"module.mjs" } with
    | .ok source => pure source
    | .error diagnostic => throw (IO.userError diagnostic.message)
  ensure (source.contains "export {f0 as \"default\"};") "replacement export was lost"
  ensure (source.contains "./quoted\\\"module.mjs") "runtime import was not escaped"
  let generic := function `entry (.ret (.var ⟨1⟩)) .object
    #[parameter 0 .erased, parameter 1, parameter 2 .erased, parameter 3 .uint8]
  let source ← match emitModule { declarations := #[generic] } #[{ name := `entry, exportName := "generic" }] with
    | .ok source => pure source
    | .error diagnostic => throw (IO.userError diagnostic.message)
  ensure (source.contains "function e0(x1,x3){return f0(0,x1,0,x3);}")
    "public generic exports must omit erased parameters and preserve internal positions"
  let phantom := function `entry (.ret (.var ⟨1⟩)) .object #[parameter 0, parameter 1]
  let source ← match emitModule { declarations := #[phantom] } #[⟨`entry, "phantom", #[0]⟩] with
    | .ok source => pure source
    | .error diagnostic => throw (IO.userError diagnostic.message)
  ensure (source.contains "function e0(x1){return f0(0,x1);}")
    "explicitly omitted unused parameters must retain their internal positions"
  let source ← match emitModule { declarations := #[phantom] }
      #[{ name := `entry, exportName := "phantom" }] with
    | .ok source => pure source
    | .error diagnostic => throw (IO.userError diagnostic.message)
  ensure (source.contains "export {f0 as \"phantom\"};")
    "unused explicit parameters must stay visible without an omission request"

private def targetCases : IO Unit := do
  let external := IR.Decl.extern `entry #[parameter 0, parameter 1] .object
    { entries := [.standard `all "lean_nat_add"] }
  let exports : Array Export := #[⟨`entry, "entry", #[]⟩]
  for target in [TargetDomain.browser, .worker] do
    let profile := javascriptProfile target
    for implementation in [TargetDomain.shared, .browser, .worker, .server] do
      let program : ReachableProgram := {
        profile, declarations := #[external], foreignBindings := #[⟨`entry, "lean_nat_add", implementation⟩] }
      match emitModule program exports { target } with
      | .ok source =>
        ensure (target.accepts implementation) "wrong-domain foreign implementation was emitted"
        ensure (source.contains s!"\"target\":\"{target.label}\"") "generated target metadata is incorrect"
        ensure (source.contains "\"wordBits\":64") "JavaScript target lost its 64-bit profile"
        ensure (source.contains "rt.assertAbi(1)") "target omitted its ABI check"
      | .error diagnostic =>
        ensure (!target.accepts implementation && diagnostic.failure == .foreignDomain implementation target)
          diagnostic.message
    let missing : ReachableProgram := {
      profile, declarations := #[external], foreignBindings := #[⟨`entry, "unsupported_native_io", target⟩] }
    match emitModule missing exports { target } with
    | .error diagnostic => ensure (diagnostic.failure == .missingForeignBinding) diagnostic.message
    | .ok _ => throw (IO.userError "target allowed an unsupported runtime symbol")
    let initialized : ReachableProgram := { profile, declarations := #[external], initializers := #[`initializeIO] }
    match emitModule initialized exports { target } with
    | .error diagnostic => ensure (diagnostic.failure == .unsupportedInstruction "IO global initialization") diagnostic.message
    | .ok _ => throw (IO.userError "target silently omitted runtime initialization")
    for input in [browserProfile, workerProfile, { browserProfile with domain := .server }] do
      if input.domain != target then
        match emitModule { profile := input } exports { target } with
        | .error { failure := .profile mismatch, .. } =>
          ensure (mismatch.field == "domain" && mismatch.expected == target.label) "wrong target mismatch"
        | _ => throw (IO.userError "emitter accepted IR selected for another target")
  for target in [TargetDomain.shared, .server] do
    match emitModule { profile := javascriptProfile target, declarations := #[external] } exports { target } with
    | .error { failure := .profile mismatch, .. } =>
      ensure (mismatch == ⟨"domain", "browser or worker", target.label⟩) "wrong unsupported target diagnostic"
    | _ => throw (IO.userError "unsupported JavaScript target was emitted")
  expectFailure { declarations := #[external] } (.unsupportedInstruction "invalid JavaScript export name")
    #[⟨`entry, "__leanWebProfile", #[]⟩]

end Web.Compiler.JavaScript.Test

def main : IO Unit := do
  Web.Compiler.JavaScript.Test.rejectionCases
  Web.Compiler.JavaScript.Test.allocationCases
  Web.Compiler.JavaScript.Test.targetCases
