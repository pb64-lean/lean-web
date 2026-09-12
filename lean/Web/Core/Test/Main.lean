import Core.Core

namespace Web.CoreTest

deriving instance DecidableEq for Except

inductive Operation where
  | lookup (name : String)
  | format (value : Nat)
  deriving DecidableEq

abbrev effects : EffectSig where
  Operation := Operation
  Result
    | .lookup _ => Nat
    | .format _ => String
  Error := fun _ => String

def handle : (op : effects.Operation) → List String → effects.Outcome op × List String
  | .lookup name, trace =>
    let result := match name with
      | "left" => .ok 7
      | "right" => .ok 11
      | _ => .error "missing value"
    (result, trace ++ [s!"lookup:{name}"])
  | .format value, trace => (.ok (toString value), trace ++ [s!"format:{value}"])

def sumTask (rightName : String) : Task effects (Except String String) :=
  ExceptT.run do
    let left ← ExceptT.mk (Task.perform (effects := effects) (.lookup "left"))
    let right ← ExceptT.mk (Task.perform (effects := effects) (.lookup rightName))
    ExceptT.mk (Task.perform (effects := effects) (.format (left + right)))

inductive Message where
  | finished (value : String)
  | failed (message : String)
  | cancelled
  deriving BEq, DecidableEq, Repr

def start : TaskStart effects Message :=
  .ofTask (sumTask "right") .finished .failed (some .cancelled)

def subscription : Subscription effects Message where
  operation := .lookup "left"
  success value := .finished (toString value)
  failure := .failed

def key (value : String) : OperationKey := ⟨value⟩

inductive CounterMessage where
  | increment
  | decrement

def counter : Component EffectSig.empty Nat Nat CounterMessage Unit Nat where
  init := fun _ => 0
  receive := fun _ limit value => .stay (min value limit)
  update := fun limit value message =>
    .stay <| match message with
      | .increment => min (value + 1) limit
      | .decrement => value - 1
  view := fun _ value => value

def assertEqual [DecidableEq α] [Repr α] (name : String) (actual expected : α) : IO Unit :=
  unless actual = expected do
    throw (IO.userError s!"{name}: expected {repr expected}, got {repr actual}")

def taskChecks : IO Unit := do
  assertEqual "ordered dependent operations"
    ((sumTask "right").runState 3 [] handle)
    (some (.ok "18", ["lookup:left", "lookup:right", "format:18"]))
  assertEqual "typed failure stops later task operations"
    ((sumTask "unknown").runState 3 [] handle)
    (some (.error "missing value", ["lookup:left", "lookup:unknown"]))
  assertEqual "bounded interpreter stops before final request"
    ((sumTask "right").runState 2 [] handle) none
  assertEqual "pure task needs no operation budget"
    ((Task.pure 42 : Task effects Nat).runState 0 [] handle) (some (42, []))
  let combined : Task (effects.sum effects) (Option Nat × Option String) := do
    let first ← (Task.perform (effects := effects) (.lookup "left")).left
    let second ← (Task.perform (effects := effects) (.format 9)).right
    pure (first.toOption, second.toOption)
  let combinedHandler : (effects.sum effects).Handler := fun op =>
    match op with
    | .inl inner => (handle inner []).1
    | .inr inner => (handle inner []).1
  assertEqual "composed signatures retain typed results" (combined.run 2 combinedHandler)
    (some (some 7, some "9"))

def planChecks : IO Unit := do
  let plan ← (pure ⟨[
    .start (key "search") start,
    .setSubscription (key "clock") subscription,
    .removeSubscription (key "resize")
  ]⟩ : IO (Plan effects Message))
  assertEqual "plan validates distinct names" plan.validate (.ok ())
  assertEqual "plan preserves declaration order" plan.keys
    [key "search", key "clock", key "resize"]
  assertEqual "message mapping preserves operation names" (plan.map some).keys plan.keys
  assertEqual "message mapping includes cancellation" (start.map some).cancelled
    (some (some .cancelled))
  assertEqual "typed task success maps to a message"
    (start.task.run 3 (fun op => (handle op []).1)) (some (.finished "18"))
  let failed : TaskStart effects Message :=
    .ofTask (sumTask "unknown") .finished .failed
  assertEqual "typed task failure maps to a message"
    (failed.task.run 3 (fun op => (handle op []).1)) (some (.failed "missing value"))
  assertEqual "message mapping includes task outcomes"
    ((start.map some).task.run 3 (fun op => (handle op []).1))
    (some (some (.finished "18")))
  let conflict := plan ++ Plan.single (.cancel (key "search"))
  assertEqual "cross-directive duplicate rejected" conflict.validate
    (.error (.duplicateOperation (key "search")))
  assertEqual "empty plan leaves registrations unchanged"
    (Plan.empty : Plan effects Message).keys []
  let changed : Subscription effects Message := { subscription with operation := .lookup "right" }
  assertEqual "subscription configuration includes operation inputs"
    (subscription.sameConfiguration changed) false

def componentChecks : IO Unit := do
  assertEqual "component initializes state independently" (counter.init 10) 0
  assertEqual "startup defaults to empty plan" (counter.activate 10 0).keys []
  assertEqual "props reduction clamps owned state" (counter.receive 10 3 8).state 3
  assertEqual "message transition enforces limit" (counter.update 3 3 .increment).state 3
  assertEqual "natural decrement remains nonnegative" (counter.update 3 0 .decrement).state 0
  let revised := (counter.transition ⟨10, 8⟩ (.props 3)).state
  assertEqual "props transition installs supplied props" revised.props 3
  assertEqual "message transition uses installed props"
    (counter.transition revised (.message .increment)).state.state 3

end Web.CoreTest

def main : IO Unit := do
  Web.CoreTest.taskChecks
  Web.CoreTest.planChecks
  Web.CoreTest.componentChecks
