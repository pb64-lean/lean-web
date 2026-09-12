import Core.Plan

namespace Web.Route

inductive NavigationMode where
  | push
  | replace
  deriving BEq, DecidableEq, Repr

structure Location where
  sequence : Nat
  target : String
  fragment : Option String
  deriving BEq, DecidableEq, Repr

inductive NavigationOperation where
  | current
  | changes
  | navigate (mode : NavigationMode) (target : String) (fragment : Option String)
  | committed (sequence : Nat)
  deriving BEq, DecidableEq, Repr

def navigationEffects : EffectSig where
  Operation := NavigationOperation
  Result
    | .current | .changes => Location
    | .navigate .. | .committed _ => Unit
  Error _ := String

def navigate (mode : NavigationMode) (target : String) (fragment : Option String := none) :
    Task navigationEffects (Except String Unit) :=
  Task.perform (effects := navigationEffects) (.navigate mode target fragment)

def currentLocation : Task navigationEffects (Except String Location) := Task.perform (effects := navigationEffects) .current

def locationChanges (success : Location → Msg) (failure : String → Msg) : Subscription navigationEffects Msg :=
  ⟨.changes, success, failure⟩

def navigationCommitted (sequence : Nat) : Task navigationEffects (Except String Unit) :=
  Task.perform (effects := navigationEffects) (.committed sequence)

end Web.Route
