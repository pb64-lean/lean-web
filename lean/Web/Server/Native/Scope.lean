import Std.Async.ContextAsync
import Std.Sync.Mutex

namespace Web.Server.Native

open Std Async

inductive CloseReason where
  | completed | cancelled | timeout | disconnected | shutdown | failed
  deriving BEq, DecidableEq, Repr

def CloseReason.cancellation : CloseReason → CancellationReason
  | .timeout => .deadline
  | .shutdown => .shutdown
  | .disconnected => .custom "peer-disconnected"
  | .failed => .custom "request-failed"
  | .completed | .cancelled => .cancel

private structure Resource where
  id : Nat
  release : IO Unit

private structure ScopeState where
  reason : Option CloseReason := none
  next : Nat := 0
  resources : List Resource := []

structure Scope where
  context : CancellationContext
  private state : Mutex ScopeState
  private finished : IO.Promise Unit
  private onCleanupError : Array IO.Error → IO Unit

namespace Scope

def new (parent : CancellationContext) (onCleanupError : Array IO.Error → IO Unit := fun _ => pure ()) : IO Scope := do
  return { context := ← parent.fork, state := ← Mutex.new {}, finished := ← IO.Promise.new, onCleanupError }

def reason (scope : Scope) : IO (Option CloseReason) :=
  scope.state.atomically do return (← get).reason

def isClosed (scope : Scope) : IO Bool := return (← scope.reason).isSome

def check (scope : Scope) : IO Unit := do
  if (← scope.isClosed) || (← scope.context.isCancelled) then throw <| IO.userError "WEB_CANCELLED"

private def report (scope : Scope) (errors : Array IO.Error) : IO Unit := do
  unless errors.isEmpty do
    try scope.onCleanupError errors catch _ => pure ()

def close (scope : Scope) (reason : CloseReason := .completed) : IO Unit := do
  let resources ← scope.state.atomically do
    let state ← get
    if state.reason.isSome then return none
    set { state with reason := some reason, resources := [] }
    return some state.resources
  if let some resources := resources then
    scope.context.cancel reason.cancellation
    let mut errors := #[]
    for resource in resources do
      try resource.release catch error => errors := errors.push error
    scope.report errors
    scope.finished.resolve ()

def wait (scope : Scope) : Async Unit := await scope.finished

def acquire (scope : Scope) (cleanup : IO Unit) : IO (IO Unit) := do
  let active ← Mutex.new true
  let once : IO Unit := do
    let acquired ← active.atomically do
      let value ← get
      set false
      return value
    if acquired then cleanup
  let id ← scope.state.atomically do
    let state ← get
    if state.reason.isSome || (← scope.context.isCancelled) then return none
    set { state with next := state.next + 1, resources := ⟨state.next, once⟩ :: state.resources }
    return some state.next
  match id with
  | none =>
    try once catch error => scope.report #[error]
    return pure ()
  | some id => return do
    scope.state.atomically do modify fun state => { state with resources := state.resources.filter (·.id != id) }
    try once catch error => scope.report #[error]

def watch (scope : Scope) : Async Unit := do
  await (← scope.context.done)
  let reason ← scope.context.getCancellationReason
  scope.close (match reason with
    | some .deadline => .timeout
    | some .shutdown => .shutdown
    | some (.custom "peer-disconnected") => .disconnected
    | _ => .cancelled)

def run (scope : Scope) (action : Scope → Async α) : Async α := do
  try
    let result ← action scope
    scope.close .completed
    return result
  catch error =>
    scope.close .failed
    throw error

end Scope
private structure GroupState where
  closed : Bool := false
  next : Nat := 0
  scopes : List (Nat × Scope) := []

structure RequestGroup where
  private state : Mutex GroupState

namespace RequestGroup

def new : IO RequestGroup := return ⟨← Mutex.new {}⟩

def add (group : RequestGroup) (scope : Scope) : IO Unit := do
  let id ← group.state.atomically do
    let state ← get
    if state.closed then return none
    set { state with next := state.next + 1, scopes := (state.next, scope) :: state.scopes }
    return some state.next
  match id with
  | none => scope.close .cancelled
  | some id =>
    BaseIO.chainTask scope.finished.result! fun _ =>
      group.state.atomically (modify fun state => { state with scopes := state.scopes.filter (·.1 != id) })

def close (group : RequestGroup) (reason : CloseReason) : Async Unit := do
  let scopes ← group.state.atomically do
    let state ← get
    set { state with closed := true, scopes := [] }
    return state.scopes
  for (_, scope) in scopes do scope.close reason
  for (_, scope) in scopes do scope.wait

end RequestGroup

end Web.Server.Native
