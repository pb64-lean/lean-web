import Compiler.Emit
import Core.Transition
import Std.Data.ExtTreeMap.Basic
import Lean.Elab.Command

open Lean Web Web.Compiler Web.Compiler.Capability Web.Compiler.JavaScript

namespace Web.Compiler.Capability.Test

abbrev effects : EffectSig := ⟨Nat, fun _ => Nat, fun _ => String⟩

def provider : Provider effects .browser where
  encode := .ok ∘ toString
  success _ value := match value.toNat? with | some value => .ok value | none => .error "expected Nat"
  failure _ value := .ok value

def task : Task effects Nat := .request 3 fun result => .pure (result.toOption.getD 0)

def transition (value : Nat) : Step effects Nat Nat Empty :=
  ⟨value, .single (.start ⟨"job"⟩ { task }), []⟩

structure Wrapped where
  entries : List (Nat → Option (Task effects Nat))

def wrapped : Wrapped := ⟨[fun _ => some task]⟩

def quotientTask : Quot (@Eq (Task effects Nat)) := Quot.mk _ task

def quotientForwarded {e : EffectSig} (value : Quot (@Eq (Task e Nat))) : Quot (@Eq (Task e Nat)) := value

def quotientIdentity (value : Quot (@Eq Nat)) : Quot (@Eq Nat) := value

def indexedMap : Std.ExtTreeMap Nat String :=
  (({} : Std.ExtTreeMap Nat String).insert 3 "three").insert 7 "seven"

def indexedLookup (values : Std.ExtTreeMap Nat String) (key : Nat) : Option String := values[key]?

def forwarded {e : EffectSig} (value : Task e Nat) : Task e Nat := value

structure Request (e : EffectSig) where
  operation : e.Operation
  resume : e.Outcome operation → Task e Nat

def forwardedRequest {e : EffectSig} (value : Request e) (result : e.Result value.operation) : Task e Nat :=
  value.resume (.ok result)

def forwardedPlan {e : EffectSig} (value : Plan e Nat) : Option (Plan e Nat) := some value

abbrev noOperations : EffectSig := ⟨Empty, fun _ => Nat, fun _ => String⟩
def emptyTask : Task noOperations Nat := .pure 3

theorem erasedWitness : ∃ _value : Task effects Nat, True := ⟨task, trivial⟩

def generic {e : EffectSig} (operation : e.Operation) : Task e (e.Outcome operation) :=
  Task.perform operation

def outgoing (callback : Task effects Nat → Nat) : Nat := callback task

def incoming {e : EffectSig} (source : Unit → Task e Nat) : Task e Nat := source ()

def counterfeit {e : EffectSig} (_consumer : Task e Nat → Unit) (operation : e.Operation) :
    Task e (e.Outcome operation) := Task.perform operation

structure Packed where
  carrier : Type
  value : carrier

def packed : Packed := ⟨Task effects Nat, task⟩

def forgedType {α : Type} (same : α = Task effects Nat) : α := same.symm ▸ task

def forgedPacked (input : Packed) (same : input.carrier = Task effects Nat) : input.carrier :=
  same.symm ▸ task

def transport {α β : Type} (same : α = β) (value : α) : β := same ▸ value

def forgedHelper {α : Type} (same : α = Task effects Nat) : α := transport same.symm task

def forwardedValue {α : Type} (value : α) : α := value

def forwardedPacked (input : Packed) : input.carrier := input.value

def reflexiveTransport {α : Type} (value : α) (same : α = α) : α := same ▸ value

def reflexiveHelper {α : Type} (value : α) : α := transport rfl value

def equalHelper {α : Type} (value : α) (same : α = α) : α := transport same value

def ignoredEquality {α : Type} (_same : α = Task effects Nat) : Nat := 7

def Choice : Bool → Type
  | true => Task effects Nat
  | false => Nat

def selected : (value : Bool) → Choice value
  | true => task
  | false => Nat.zero

inductive Indexed (α : Type) : Nat → Nat → Type where
  | leaf (value : α) : Indexed α 0 0
  | join {first middle last : Nat} (left : Indexed α first middle) (right : Indexed α middle last) :
      Indexed α first last

def indexed : Indexed Nat 0 0 := .join (.leaf 3) (.leaf 4)

def interpreted : Option Nat := Task.run (effects := effects) 2 (fun _ => .ok 7) task

def translated : Task EffectSig.empty Nat := Task.translate (source := effects) (fun _ => .pure (.ok 9)) task

def summed : Task (effects.sum EffectSig.empty) Nat := task.left

def sumProvider : Provider (effects.sum EffectSig.empty) .browser where
  encode
    | .inl value => .ok (toString value)
    | .inr impossible => nomatch impossible
  success
    | .inl _, value => match value.toNat? with | some value => .ok value | none => .error "expected Nat"
    | .inr impossible, _ => nomatch impossible
  failure
    | .inl _, value => .ok value
    | .inr impossible, _ => nomatch impossible

run_cmd do
  let env ← getEnv
  let declaration : Declaration := ⟨``provider, "./interpreter.mjs", "createInterpreter"⟩
  for entry in [``task, ``transition, ``wrapped, ``outgoing, ``selected, ``quotientTask] do
    match analyze env #[entry] #[] .browser with
    | .error message => unless message.contains "missing effect interpreter" do throwError message
    | .ok _ => throwError "escaping task compiled without its provider"
    match analyze env #[entry] #[declaration] .browser with
    | .ok requirements => unless requirements.size == 1 do throwError "provider requirement was lost"
    | .error message => throwError message
  for entry in [``forwarded, ``forwardedRequest, ``forwardedPlan, ``incoming, ``emptyTask, ``erasedWitness, ``interpreted, ``translated, ``quotientForwarded] do
    match analyze env #[entry] #[] .browser with
    | .ok requirements => unless requirements.isEmpty do throwError "pure or forwarding function acquired an interpreter"
    | .error message => throwError message
  for entry in [``forwardedValue, ``forwardedPacked, ``reflexiveTransport, ``reflexiveHelper, ``equalHelper, ``ignoredEquality, ``quotientIdentity, ``indexedMap, ``indexedLookup] do
    match analyze env #[entry] #[] .browser with
    | .ok requirements => unless requirements.isEmpty do throwError "an incoming erased value acquired an interpreter"
    | .error message => throwError message
    match compileEnvironment env #[⟨entry, "forward", #[]⟩] with
    | .ok _ => pure ()
    | .error diagnostic => throwError diagnostic.message
  for entry in [``forgedType, ``forgedPacked, ``forgedHelper] do
    for providers in [#[], #[declaration]] do
      match compileEnvironment env #[⟨entry, "forged", #[]⟩] { effectProviders := providers } with
      | .error diagnostic => unless diagnostic.message.contains "unresolved" do throwError diagnostic.message
      | .ok _ => throwError "an equality transport concealed a fresh task in an erased carrier"
  match compileEnvironment env #[⟨``selected, "selected", #[]⟩] with
  | .error diagnostic => unless diagnostic.message.contains "missing effect interpreter" do throwError diagnostic.message
  | .ok _ => throwError "a dynamic type family concealed a task signature"
  match analyze env #[``generic] #[] .browser with
  | .error message => unless message.contains "unresolved" do throwError message
  | .ok _ => throwError "open producer bypassed effect availability"
  match analyze env #[``counterfeit] #[] .browser with
  | .error message => unless message.contains "unresolved" do throwError message
  | .ok _ => throwError "an incoming consumer supplied a task signature"
  match compileEnvironment env #[⟨``packed, "packed", #[]⟩] with
  | .error diagnostic => unless diagnostic.message.contains "erased unresolved type" do throwError diagnostic.message
  | .ok _ => throwError "an erased existential concealed a task signature"
  match analyze env #[``indexed] #[] .browser 100 with
  | .ok requirements => unless requirements.isEmpty do throwError "indexed values acquired an interpreter"
  | .error message => throwError message
  match analyze env #[``summed] #[declaration] .browser with
  | .error message => unless message.contains "missing effect interpreter" do throwError message
  | .ok _ => throwError "a provider for one side covered a composed signature"
  match analyze env #[``summed] #[⟨``sumProvider, "./sum.mjs", "createInterpreter"⟩] .browser with
  | .ok requirements => unless requirements.size == 1 do throwError "composed requirement was lost"
  | .error message => throwError message
  for target in [TargetDomain.worker, .server] do
    match compileEnvironment env #[⟨``task, "task", #[]⟩] { target, effectProviders := #[declaration] } with
    | .error diagnostic => unless diagnostic.message.contains "belongs to browser" do throwError diagnostic.message
    | .ok _ => throwError "wrong-target task provider compiled"
  match compileEnvironment env #[⟨``wrapped, "wrapped", #[]⟩] with
  | .error diagnostic => unless diagnostic.message.contains "missing effect interpreter" do throwError diagnostic.message
  | .ok _ => throwError "nested task was erased before capability checking"
  for options in [{ initializers := #[``task] }, { foreignCallbacks := #[``wrapped] }] do
    match compileEnvironment env #[⟨``interpreted, "pureValue", #[]⟩] options with
    | .error diagnostic => unless diagnostic.message.contains "missing effect interpreter" do throwError diagnostic.message
    | .ok _ => throwError "an additional entry escaped effect availability checking"

end Web.Compiler.Capability.Test

def main : IO Unit := IO.println "Typed effect availability checks passed"
