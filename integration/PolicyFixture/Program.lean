import Policy.Policy
import Core.Transition

namespace Web.Integration.PolicyFixture

open Policy

inductive Operation where
  | wait (milliseconds : Nat)
  | job (value attempt : Nat) (mode : RetryMode)

def effects : EffectSig where
  Operation := Operation
  Result
    | .wait _ => Unit
    | .job .. => Nat
  Error
    | .wait _ => Empty
    | .job .. => String

def delay (milliseconds : Nat) : Task effects Unit :=
  .request (.wait milliseconds) fun outcome =>
    match outcome with
    | .ok value => .pure value
    | .error impossible => nomatch impossible

def job (value attempt : Nat) (mode : RetryMode) : Task effects (Except String Nat) :=
  Task.perform (effects := effects) (.job value attempt mode)

def work (value : Nat) : TaskStart effects Nat where
  task := (job value 1 .readOnly).bind fun outcome =>
    .pure (match outcome with | .ok result => result | .error _ => 0)
  cancelled := some value

structure Model where
  queue : Queue effects Nat
  debounce : Debounce effects Nat
  results : List String := []
  errors : List String := []

inductive Msg where
  | submitQueue (value : Nat)
  | cancelQueue (ticket : Nat)
  | resumeQueue
  | queue (event : Event Nat)
  | submitDebounce (value : Nat)
  | cancelDebounce
  | debounce (event : DebounceEvent Nat)
  | submitRetry (value attempts : Nat) (key : String)
  | cancelRetry
  | retried (outcome : Except (RetryError String) Nat)
  | retryCancelled

def errorName : Policy.Error → String
  | .invalidLimit => "invalid-limit"
  | .capacityExceeded => "capacity"
  | .invalidState => "invalid-state"

def queueChange (state : Model)
    (result : Except Policy.Error (Change effects (Queue effects Nat) (Event Nat))) :
    Step effects Model Msg Empty :=
  match result with
  | .ok changed => ⟨{ state with queue := changed.state }, changed.plan.map Msg.queue, []⟩
  | .error error => .stay { state with errors := state.errors ++ [errorName error] }

def debounceChange (state : Model)
    (result : Except Policy.Error (Change effects (Debounce effects Nat) (DebounceEvent Nat))) :
    Step effects Model Msg Empty :=
  match result with
  | .ok changed => ⟨{ state with debounce := changed.state }, changed.plan.map Msg.debounce, []⟩
  | .error error => .stay { state with errors := state.errors ++ [errorName error] }

def appInit (limit pendingCapacity : Nat) (pause cancelInFlight : Bool) : Model where
  queue := { config := ⟨⟨"queue"⟩, limit, pendingCapacity, if pause then .pause else .continue⟩ }
  debounce := { config := ⟨⟨"debounce"⟩, 25, if cancelInFlight then .cancel else .keep⟩ }

def appActivate (_state : Model) : Plan effects Msg := .empty

def appUpdate (state : Model) : Msg → Step effects Model Msg Empty
  | .submitQueue value => queueChange state (state.queue.submit (work value))
  | .cancelQueue ticket => queueChange state (state.queue.cancel ⟨ticket⟩)
  | .resumeQueue => queueChange state state.queue.resume
  | .queue event =>
    let output := match event with
      | .completed ticket value => "queue:" ++ toString ticket.value ++ ":" ++ toString value
      | .cancelled ticket _ => "queue-cancelled:" ++ toString ticket.value
    queueChange { state with results := state.results ++ [output] } (state.queue.accept event)
  | .submitDebounce value => debounceChange state (state.debounce.submit delay (work value))
  | .cancelDebounce => debounceChange state state.debounce.cancelAll
  | .debounce event =>
    let results := match event with
      | .ready _ => state.results
      | .completed ticket value => state.results ++ ["debounce:" ++ toString ticket.value ++ ":" ++ toString value]
      | .cancelled ticket _ => state.results ++ ["debounce-cancelled:" ++ toString ticket.value]
    debounceChange { state with results } (state.debounce.accept event)
  | .submitRetry value attempts key =>
    let config : RetryConfig String := ⟨attempts, (· == "temporary"), fun index _ => index * 10⟩
    let task := (retry config (.idempotent key) delay (job value)).bind fun outcome => .pure (.retried outcome)
    ⟨state, .single (.start ⟨"retry"⟩ { task, cancelled := some .retryCancelled }), []⟩
  | .cancelRetry => ⟨state, .single (.cancel ⟨"retry"⟩), []⟩
  | .retried outcome =>
    let result := match outcome with
      | .ok value => "retry:" ++ toString value
      | .error (.exhausted attempts error) => "exhausted:" ++ toString attempts ++ ":" ++ error
      | .error (.rejected attempts error) => "rejected:" ++ toString attempts ++ ":" ++ error
      | .error .invalidAttempts => "invalid-attempts"
      | .error .invalidIdempotencyKey => "invalid-idempotency-key"
    .stay { state with results := state.results ++ [result] }
  | .retryCancelled => .stay { state with results := state.results ++ ["retry-cancelled"] }

def submitQueue (value : Nat) : Msg := .submitQueue value
def cancelQueue (ticket : Nat) : Msg := .cancelQueue ticket
def resumeQueue : Msg := .resumeQueue
def submitDebounce (value : Nat) : Msg := .submitDebounce value
def cancelDebounce : Msg := .cancelDebounce
def submitRetry (value attempts : Nat) (key : String) : Msg := .submitRetry value attempts key
def cancelRetry : Msg := .cancelRetry

def stateResults (state : Model) : Array String := state.results.toArray
def stateErrors (state : Model) : Array String := state.errors.toArray
def queueActive (state : Model) : Array Nat := (state.queue.active.map (·.value)).toArray
def queuePending (state : Model) : Array Nat := (state.queue.pending.map (·.ticket.value)).toArray
def queuePaused (state : Model) : Bool := state.queue.paused

def operationKind : Operation → String
  | .wait _ => "timer"
  | .job .. => "job"

def operationMilliseconds : Operation → Nat
  | .wait value => value
  | .job .. => 0

def operationValue : Operation → Nat
  | .wait _ => 0
  | .job value _ _ => value

def operationAttempt : Operation → Nat
  | .wait _ => 0
  | .job _ index _ => index

def operationKey : Operation → String
  | .wait _ => ""
  | .job _ _ .readOnly => ""
  | .job _ _ (.idempotent key) => key

def operationUnit (_operation : Operation) : Unit := ()

end Web.Integration.PolicyFixture
