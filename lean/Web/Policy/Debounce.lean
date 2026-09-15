import Policy.Types

namespace Web.Policy

inductive InFlight where
  | keep
  | cancel
  deriving BEq, DecidableEq, Repr

inductive DebounceEvent (α : Type) where
  | ready (ticket : Ticket)
  | completed (ticket : Ticket) (value : α)
  | cancelled (ticket : Ticket) (value : α)
  deriving BEq, DecidableEq, Repr

structure DebounceConfig where
  name : OperationKey
  milliseconds : Nat
  inFlight : InFlight

structure Debounce (effects : EffectSig) (α : Type) where
  config : DebounceConfig
  nextTicket : Nat := 0
  pending : Option (Submission effects α) := none
  active : List Ticket := []

namespace Debounce

def timerKey (state : Debounce effects α) : OperationKey :=
  ⟨state.config.name.value ++ "/delay"⟩

def validate (state : Debounce effects α) : Except Error Unit :=
  if validTickets state.nextTicket
      (state.active ++ state.pending.toList.map (·.ticket)) then .ok ()
  else .error .invalidState

def submit (state : Debounce effects α) (delay : Nat → Task effects Unit)
    (start : TaskStart effects α) :
    Except Error (Change effects (Debounce effects α) (DebounceEvent α)) := do
  state.validate
  let ticket := Ticket.mk state.nextTicket
  let stop := if state.config.inFlight == .cancel then
    state.active.map fun id => Directive.cancel (taskKey state.config.name id)
    else []
  let timer : TaskStart effects (DebounceEvent α) :=
    { task := (delay state.config.milliseconds).bind fun _ => .pure (.ready ticket) }
  let next := { state with
    nextTicket := state.nextTicket + 1
    pending := some ⟨ticket, start⟩
    active := if state.config.inFlight == .cancel then [] else state.active }
  return ⟨next, ⟨stop ++ [.start state.timerKey timer]⟩⟩

def accept (state : Debounce effects α) (event : DebounceEvent α) :
    Except Error (Change effects (Debounce effects α) (DebounceEvent α)) := do
  state.validate
  match event with
  | .ready ticket =>
    match state.pending with
    | some submission =>
      if submission.ticket != ticket then return ⟨state, .empty⟩
      let task : TaskStart effects (DebounceEvent α) := {
        task := submission.start.task.bind fun value => .pure (.completed ticket value)
        cancelled := submission.start.cancelled.map (.cancelled ticket)
        resources := submission.start.resources
      }
      return ⟨{ state with pending := none, active := state.active ++ [ticket] },
        .single (.start (taskKey state.config.name ticket) task)⟩
    | none => return ⟨state, .empty⟩
  | .completed ticket _ | .cancelled ticket _ =>
    return ⟨{ state with active := state.active.filter (· != ticket) }, .empty⟩

def cancelPending (state : Debounce effects α) :
    Except Error (Change effects (Debounce effects α) (DebounceEvent α)) := do
  state.validate
  return ⟨{ state with pending := none },
    if state.pending.isSome then .single (.cancel state.timerKey) else .empty⟩

def cancelAll (state : Debounce effects α) :
    Except Error (Change effects (Debounce effects α) (DebounceEvent α)) := do
  let next ← state.cancelPending
  return ⟨{ next.state with active := [] }, next.plan ++
    ⟨state.active.map fun ticket => .cancel (taskKey state.config.name ticket)⟩⟩

end Debounce

end Web.Policy
