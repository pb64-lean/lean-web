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
  -- Counts the close pass and explicit releases until their callbacks finish.
  releasing : Nat := 0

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

private def finishRelease (scope : Scope) : IO Unit := do
  let done ← scope.state.atomically do
    let state ← get
    set { state with releasing := state.releasing - 1 }
    return state.reason.isSome && state.releasing == 1
  if done then scope.finished.resolve ()

def close (scope : Scope) (reason : CloseReason := .completed) : IO Unit := do
  let first ← scope.state.atomically do
    let state ← get
    if state.reason.isSome then return false
    set { state with reason := some reason, releasing := state.releasing + 1 }
    return true
  unless first do return
  scope.context.cancel reason.cancellation
  let mut errors := #[]
  while true do
    let next ← scope.state.atomically do
      let state ← get
      let resource :: rest := state.resources | return none
      set { state with resources := rest }
      return some resource
    let some resource := next | break
    try resource.release catch error => errors := errors.push error
  scope.report errors
  scope.finishRelease

def wait (scope : Scope) : Async Unit := await scope.finished

def acquire (scope : Scope) (cleanup : IO Unit) : IO (IO Unit) := do
  let id ← scope.state.atomically do
    let state ← get
    if state.reason.isSome || (← scope.context.isCancelled) then
      set { state with releasing := state.releasing + 1 }
      return none
    set { state with next := state.next + 1, resources := ⟨state.next, cleanup⟩ :: state.resources }
    return some state.next
  let release : IO Unit := do
    try cleanup catch error => scope.report #[error]
    scope.finishRelease
  match id with
  | none =>
    release
    return pure ()
  | some id => return do
    let claimed ← scope.state.atomically do
      let state ← get
      unless state.resources.any (·.id == id) do return false
      set { state with resources := state.resources.eraseP (·.id == id), releasing := state.releasing + 1 }
      return true
    if claimed then release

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
  finally scope.wait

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
