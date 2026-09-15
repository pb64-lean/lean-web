import Browser.Browser
import Compiler.CapabilityTypes

namespace Web.Integration.CapabilityFixture

inductive Operation where
  | add (value : Nat)
  | reject (message : String)
  | invalid

abbrev effects : EffectSig := ⟨Operation, fun _ => Nat, fun _ => String⟩

def provider : Compiler.Capability.Provider effects .browser where
  encode
    | .add value => .ok ("add:" ++ toString value)
    | .reject message => .ok ("reject:" ++ message)
    | .invalid => .error "invalid operation input"
  success _ value := match value.toNat? with | some value => .ok value | none => .error "expected a natural number"
  failure _ value := .ok value

def task (value : Nat) : Task effects Nat := do
  match ← Task.perform (effects := effects) (.add value) with
  | .ok result => return result
  | .error _ => return 0

def rejected : Task effects (Except String Nat) := Task.perform (effects := effects) (.reject "denied")
def invalid : Task effects (Except String Nat) := Task.perform (effects := effects) .invalid

def appInit (value : Nat) := value

def appView (value : Nat) : Html Nat := .text (toString value)

def appActivate (value : Nat) : Plan effects Nat :=
  .single (.start ⟨"initial"⟩ {task := task value})

def appUpdate (_ : Nat) (message : Nat) : Step effects Nat Nat Empty := .stay message

def appReceive (_ : Nat) (value : Nat) : Step effects Nat Nat Empty := .stay value

def nativeValues : Array Nat := #[3, 8, 9007199254740993123456789].map fun value =>
  (Task.run (effects := effects) 2 (fun operation => match operation with
    | .add value => .ok (value + 1)
    | .reject message => .error message
    | .invalid => .error "invalid") (task value)).getD 0

end Web.Integration.CapabilityFixture
