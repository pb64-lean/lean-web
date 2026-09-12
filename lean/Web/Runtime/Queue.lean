namespace Web.Runtime

structure Queued (α : Type u) where
  sequence : Nat
  value : α
  deriving Repr, BEq, DecidableEq

inductive QueueFailure where
  | overflow (capacity : Nat)
  | failed (message : String)
  deriving Repr, BEq, DecidableEq

structure DispatchQueue (α : Type u) where
  capacity : Nat
  pending : List (Queued α) := []
  nextSequence : Nat := 0
  dispatchDepth : Nat := 0
  processing : Bool := false
  failure : Option QueueFailure := none
  deriving Repr, BEq, DecidableEq

namespace DispatchQueue

def enqueue (queue : DispatchQueue α) (value : α) : DispatchQueue α :=
  if queue.failure.isSome then queue
  else if queue.pending.length < queue.capacity then
    { queue with
      pending := queue.pending ++ [⟨queue.nextSequence, value⟩]
      nextSequence := queue.nextSequence + 1 }
  else
    { queue with failure := some (.overflow queue.capacity) }

def enterDispatch (queue : DispatchQueue α) : DispatchQueue α :=
  { queue with dispatchDepth := queue.dispatchDepth + 1 }

def leaveDispatch (queue : DispatchQueue α) : DispatchQueue α :=
  { queue with dispatchDepth := queue.dispatchDepth - 1 }

def ready (queue : DispatchQueue α) : Bool :=
  queue.failure.isNone && queue.dispatchDepth == 0 && !queue.processing

def beginNext (queue : DispatchQueue α) : DispatchQueue α × Option (Queued α) :=
  if queue.ready then
    match queue.pending with
    | [] => (queue, none)
    | input :: rest => ({ queue with pending := rest, processing := true }, some input)
  else
    (queue, none)

def finish (queue : DispatchQueue α) : DispatchQueue α :=
  { queue with processing := false }

def fail (queue : DispatchQueue α) (message : String) : DispatchQueue α :=
  { queue with failure := some (.failed message), processing := false }

def resume (fuel : Nat) (queue : DispatchQueue α)
    (handle : DispatchQueue α → Queued α → DispatchQueue α) : DispatchQueue α :=
  match fuel with
  | 0 => queue
  | fuel + 1 =>
    let (queue, input) := queue.beginNext
    match input with
    | none => queue
    | some input => resume fuel ((handle queue input).finish) handle

end DispatchQueue

end Web.Runtime
