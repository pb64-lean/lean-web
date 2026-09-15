import Core.Plan

namespace Web.Policy

structure Ticket where
  value : Nat
  deriving BEq, ReflBEq, LawfulBEq, DecidableEq, Repr, Inhabited

inductive Event (α : Type) where
  | completed (ticket : Ticket) (value : α)
  | cancelled (ticket : Ticket) (value : α)
  deriving BEq, DecidableEq, Repr

structure Change (effects : EffectSig) (State Msg : Type) where
  state : State
  plan : Plan effects Msg := .empty

inductive Error where
  | invalidLimit
  | capacityExceeded
  | invalidState
  deriving BEq, DecidableEq, Repr

def taskKey (name : OperationKey) (ticket : Ticket) : OperationKey :=
  ⟨name.value ++ "/task/" ++ toString ticket.value⟩

def taggedStart (ticket : Ticket) (start : TaskStart effects α) : TaskStart effects (Event α) where
  task := start.task.bind fun value => .pure (.completed ticket value)
  cancelled := start.cancelled.map (.cancelled ticket)
  resources := start.resources

structure Submission (effects : EffectSig) (α : Type) where
  ticket : Ticket
  start : TaskStart effects α

def validTickets (next : Nat) (tickets : List Ticket) : Bool :=
  decide tickets.Nodup && tickets.all (fun ticket => ticket.value < next)

end Web.Policy
