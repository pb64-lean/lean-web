import Policy.Types

namespace Web.Policy

inductive AfterCancellation where
  | continue
  | pause
  deriving BEq, DecidableEq, Repr

structure QueueConfig where
  name : OperationKey
  limit : Nat := 1
  pendingCapacity : Nat := 64
  afterCancellation : AfterCancellation := .continue

structure Queue (effects : EffectSig) (α : Type) where
  config : QueueConfig
  nextTicket : Nat := 0
  active : List Ticket := []
  pending : List (Submission effects α) := []
  paused : Bool := false

namespace Queue

def sequential (name : OperationKey) (pendingCapacity : Nat)
    (afterCancellation : AfterCancellation := .continue) : Queue effects α :=
  ⟨⟨name, 1, pendingCapacity, afterCancellation⟩, 0, [], [], false⟩

def bounded (name : OperationKey) (limit pendingCapacity : Nat)
    (afterCancellation : AfterCancellation := .continue) : Except Error (Queue effects α) :=
  if limit = 0 then .error .invalidLimit
  else .ok ⟨⟨name, limit, pendingCapacity, afterCancellation⟩, 0, [], [], false⟩

def validate (state : Queue effects α) : Except Error Unit :=
  if state.config.limit = 0 then .error .invalidLimit
  else if state.active.length > state.config.limit ||
      state.pending.length > state.config.pendingCapacity ||
      (!state.paused && !state.pending.isEmpty && state.active.length < state.config.limit) ||
      !validTickets state.nextTicket (state.active ++ state.pending.map (·.ticket)) then
    .error .invalidState
  else .ok ()

def Internal.fill (remaining : Nat) (state : Queue effects α)
    (plan : Plan effects (Event α)) : Change effects (Queue effects α) (Event α) :=
  match remaining, state.pending with
  | 0, _ | _, [] => ⟨state, plan⟩
  | slots + 1, submission :: pending =>
    if state.paused then ⟨state, plan⟩
    else
      let directive := Directive.start (taskKey state.config.name submission.ticket)
        (taggedStart submission.ticket submission.start)
      let next := { state with active := state.active ++ [submission.ticket], pending }
      Internal.fill slots next (plan ++ .single directive)

def submit (state : Queue effects α) (start : TaskStart effects α) :
    Except Error (Change effects (Queue effects α) (Event α)) := do
  state.validate
  let ticket := Ticket.mk state.nextTicket
  if !state.paused && state.active.length < state.config.limit then
    let next := { state with nextTicket := state.nextTicket + 1, active := state.active ++ [ticket] }
    return ⟨next, .single (.start (taskKey state.config.name ticket) (taggedStart ticket start))⟩
  else if state.pending.length < state.config.pendingCapacity then
    return ⟨{ state with
      nextTicket := state.nextTicket + 1
      pending := state.pending ++ [⟨ticket, start⟩] }, .empty⟩
  else
    throw .capacityExceeded

def Internal.finish (state : Queue effects α) (ticket : Ticket) (cancelled : Bool) :
    Change effects (Queue effects α) (Event α) :=
  if state.active.contains ticket then
    let next := { state with
      active := state.active.filter (· != ticket)
      paused := state.paused || (cancelled && state.config.afterCancellation == .pause) }
    Internal.fill (next.config.limit - next.active.length) next .empty
  else ⟨state, .empty⟩

def accept (state : Queue effects α) (event : Event α) :
    Except Error (Change effects (Queue effects α) (Event α)) := do
  state.validate
  return match event with
    | .completed ticket _ => Internal.finish state ticket false
    | .cancelled ticket _ => Internal.finish state ticket true

def cancel (state : Queue effects α) (ticket : Ticket) :
    Except Error (Change effects (Queue effects α) (Event α)) := do
  state.validate
  if state.active.contains ticket then
    let next := Internal.finish state ticket true
    return { next with plan := .single (.cancel (taskKey state.config.name ticket)) ++ next.plan }
  else
    return ⟨{ state with pending := state.pending.filter (·.ticket != ticket) }, .empty⟩

def cancelAll (state : Queue effects α) :
    Except Error (Change effects (Queue effects α) (Event α)) := do
  state.validate
  return ⟨{ state with active := [], pending := [] },
    ⟨state.active.map fun ticket => .cancel (taskKey state.config.name ticket)⟩⟩

def resume (state : Queue effects α) :
    Except Error (Change effects (Queue effects α) (Event α)) := do
  state.validate
  let next := { state with paused := false }
  return Internal.fill (next.config.limit - next.active.length) next .empty

end Queue

end Web.Policy
