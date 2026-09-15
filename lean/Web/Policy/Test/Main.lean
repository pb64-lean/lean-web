import Policy.Policy

namespace Web.PolicyTest

open Policy

deriving instance DecidableEq for Except

inductive Operation where
  | wait (milliseconds : Nat)
  | attempt (index : Nat) (mode : RetryMode)

def effects : EffectSig where
  Operation := Operation
  Result
    | .wait _ => Unit
    | .attempt _ _ => Nat
  Error
    | .wait _ => Empty
    | .attempt _ _ => String

structure ClockState where
  milliseconds : Nat := 0
  outcomes : List (Except String Nat) := []
  calls : List (Nat × RetryMode) := []
  delays : List Nat := []

def handle : (operation : effects.Operation) → ClockState → effects.Outcome operation × ClockState
  | .wait milliseconds, state =>
    (.ok (), { state with
      milliseconds := state.milliseconds + milliseconds
      delays := state.delays ++ [milliseconds] })
  | .attempt index mode, state =>
    match state.outcomes with
    | [] => (.error "missing scripted outcome", { state with calls := state.calls ++ [(index, mode)] })
    | outcome :: outcomes =>
      (outcome, { state with outcomes, calls := state.calls ++ [(index, mode)] })

def delay (milliseconds : Nat) : Task effects Unit :=
  .request (.wait milliseconds) fun outcome =>
    match outcome with
    | .ok value => .pure value
    | .error impossible => nomatch impossible

def attempt (index : Nat) (mode : RetryMode) : Task effects (Except String Nat) :=
  Task.perform (effects := effects) (.attempt index mode)

def assertEqual [DecidableEq α] [Repr α] (name : String) (actual expected : α) : IO Unit :=
  unless actual = expected do
    throw (IO.userError s!"{name}: expected {repr expected}, got {repr actual}")

def expectOk [Repr ε] (value : Except ε α) : IO α :=
  match value with
  | .ok result => pure result
  | .error error => throw (IO.userError s!"unexpected failure: {repr error}")

def expectError [DecidableEq ε] [Repr ε] (name : String)
    (value : Except ε α) (expected : ε) : IO Unit :=
  match value with
  | .ok _ => throw (IO.userError s!"{name}: expected failure")
  | .error error => assertEqual name error expected

def checked (value : Except Policy.Error (Change effects State Msg)) :
    IO (Change effects State Msg) := do
  let result ← expectOk value
  assertEqual "policy plans use distinct operation names" result.plan.validate (.ok ())
  pure result

def pureStart (value : Nat) : TaskStart effects Nat :=
  { task := .pure value, cancelled := some (1000 + value) }

def started (plan : Plan effects Msg) : IO (TaskStart effects Msg) :=
  match plan.directives.findSome? (fun directive => match directive with
    | .start _ start => some start
    | _ => none) with
  | some start => pure start
  | none => throw (IO.userError "expected a task start")

def runStarted (plan : Plan effects Msg) (clock : ClockState := {}) : IO (Msg × ClockState) := do
  let start ← started plan
  match start.task.runState 32 clock handle with
  | some result => pure result
  | none => throw (IO.userError "task exceeded the test request budget")

def queueChecks : IO Unit := do
  let initial := Queue.sequential (effects := effects) (α := Nat) ⟨"writes"⟩ 2
  let first ← checked (initial.submit (pureStart 10))
  let second ← checked (first.state.submit (pureStart 20))
  let third ← checked (second.state.submit (pureStart 30))
  assertEqual "sequential starts only its first task" first.plan.keys [⟨"writes/task/0"⟩]
  assertEqual "pending task has no external operation" second.plan.keys []
  assertEqual "submissions retain FIFO tickets" (third.state.pending.map (·.ticket)) [⟨1⟩, ⟨2⟩]
  expectError "pending capacity rejects rather than evicts" (third.state.submit (pureStart 40)) .capacityExceeded
  assertEqual "overflow does not consume a ticket" third.state.nextTicket 3
  let cancelledPending ← checked (third.state.cancel ⟨1⟩)
  assertEqual "pending cancellation acquires no host task" cancelledPending.plan.keys []
  let (completed, _) ← runStarted first.plan
  assertEqual "task message carries its policy ticket" completed (.completed ⟨0⟩ 10)
  let next ← checked (cancelledPending.state.accept completed)
  assertEqual "accepted outcome releases the next pending task" next.plan.keys [⟨"writes/task/2"⟩]
  assertEqual "cancelled pending task is skipped" next.state.active [⟨2⟩]
  let stale ← checked (next.state.accept completed)
  assertEqual "duplicate completion cannot advance the queue" stale.plan.keys []
  assertEqual "queue remains valid after duplicate input" stale.state.validate (.ok ())
  let stopped ← checked (third.state.cancel ⟨0⟩)
  assertEqual "active cancellation stops before its successor starts" stopped.plan.keys
    [⟨"writes/task/0"⟩, ⟨"writes/task/1"⟩]
  let start ← started first.plan
  assertEqual "cancellation maps to a distinct typed policy event" start.cancelled
    (some (.cancelled ⟨0⟩ 1010))
  let notice ← checked (stopped.state.accept (.cancelled ⟨0⟩ 1010))
  assertEqual "cancel notification cannot release a second successor" notice.plan.keys []
  let all ← checked (notice.state.cancelAll)
  assertEqual "cancel all removes pending tasks" all.state.pending.length 0
  assertEqual "cancel all removes active tasks" all.state.active []

  let paused := Queue.sequential (effects := effects) (α := Nat) ⟨"paused"⟩ 2 .pause
  let one ← checked (paused.submit (pureStart 1))
  let two ← checked (one.state.submit (pureStart 2))
  let stop ← checked (two.state.cancel ⟨0⟩)
  assertEqual "declared pause holds queued work after cancellation" stop.state.paused true
  assertEqual "pause cancellation starts no successor" stop.plan.keys [⟨"paused/task/0"⟩]
  let resumed ← checked stop.state.resume
  assertEqual "explicit resume starts held work" resumed.plan.keys [⟨"paused/task/1"⟩]

  let bounded ← expectOk (Queue.bounded (effects := effects) (α := Nat) ⟨"pool"⟩ 2 2)
  let a ← checked (bounded.submit (pureStart 0))
  let b ← checked (a.state.submit (pureStart 1))
  let c ← checked (b.state.submit (pureStart 2))
  let d ← checked (c.state.submit (pureStart 3))
  assertEqual "bounded tasks never exceed the active limit" d.state.active [⟨0⟩, ⟨1⟩]
  expectError "bounded pending overflow is explicit" (d.state.submit (pureStart 4)) .capacityExceeded
  let afterSecond ← checked (d.state.accept (.completed ⟨1⟩ 1))
  assertEqual "out-of-order completion fills one slot" afterSecond.state.active [⟨0⟩, ⟨2⟩]
  let afterFirst ← checked (afterSecond.state.accept (.completed ⟨0⟩ 0))
  assertEqual "pending FIFO is independent of completion order" afterFirst.state.active [⟨2⟩, ⟨3⟩]
  expectError "zero concurrency is rejected"
    (Queue.bounded (effects := effects) (α := Nat) ⟨"invalid"⟩ 0 4) .invalidLimit
  let invalid := { afterFirst.state with active := [⟨2⟩, ⟨2⟩] }
  expectError "malformed policy state is rejected" (invalid.submit (pureStart 5)) .invalidState

def debounceChecks : IO Unit := do
  let initial : Debounce effects Nat := { config := ⟨⟨"search"⟩, 25, .keep⟩ }
  let first ← checked (initial.submit delay (pureStart 10))
  let second ← checked (first.state.submit delay (pureStart 20))
  assertEqual "debounce reuses the timer identity" first.plan.keys second.plan.keys
  let obsolete ← checked (second.state.accept (.ready ⟨0⟩))
  assertEqual "old timer cannot start work" obsolete.plan.keys []
  let (ready, elapsed) ← runStarted second.plan
  assertEqual "timer delivers only the latest ticket" ready (.ready ⟨1⟩)
  assertEqual "debounce uses the injected virtual duration" elapsed.milliseconds 25
  let running ← checked (second.state.accept ready)
  assertEqual "accepted timer starts work" running.plan.keys [⟨"search/task/1"⟩]
  let pending ← checked (running.state.submit delay (pureStart 30))
  assertEqual "keep policy does not stop in-flight work" pending.plan.keys [⟨"search/delay"⟩]
  assertEqual "keep policy retains active ticket" pending.state.active [⟨1⟩]
  let next ← checked (pending.state.accept (.ready ⟨2⟩))
  assertEqual "separate debounced work can overlap when selected" next.state.active [⟨1⟩, ⟨2⟩]
  let completed ← checked (next.state.accept (.completed ⟨1⟩ 20))
  assertEqual "older retained work may complete" completed.state.active [⟨2⟩]
  let noPending ← checked pending.state.cancelPending
  assertEqual "cancel pending timer leaves in-flight work" noPending.state.active [⟨1⟩]
  let late ← checked (noPending.state.accept (.ready ⟨2⟩))
  assertEqual "cancelled timer cannot start work" late.plan.keys []

  let cancelState := { running.state with config := { running.state.config with inFlight := .cancel } }
  let replaced ← checked (cancelState.submit delay (pureStart 40))
  assertEqual "explicit in-flight cancellation stops work before replacing timer" replaced.plan.keys
    [⟨"search/task/1"⟩, ⟨"search/delay"⟩]
  assertEqual "in-flight cancellation clears active policy tickets" replaced.state.active []
  let all ← checked replaced.state.cancelAll
  assertEqual "cancel all removes pending debounce" all.state.pending.isNone true
  assertEqual "cancel all plans stay unique" all.plan.keys [⟨"search/delay"⟩]

def resourceChecks : IO Unit := do
  let start := { pureStart 7 with resources := .component }
  let queue := Queue.sequential (effects := effects) (α := Nat) ⟨"resources"⟩ 2
  let queued ← checked (queue.submit start)
  assertEqual "queued tasks retain component resources" (← started queued.plan).resources .component
  let debounce : Debounce effects Nat := { config := ⟨⟨"resources"⟩, 25, .keep⟩ }
  let pending ← checked (debounce.submit delay start)
  assertEqual "debounce timers use task resources" (← started pending.plan).resources .task
  let ready ← checked (pending.state.accept (.ready ⟨0⟩))
  assertEqual "debounced tasks retain component resources" (← started ready.plan).resources .component

def retryChecks : IO Unit := do
  let config : RetryConfig String := ⟨3, (· == "temporary"), fun index _ => index * 10⟩
  let task := retry config (.idempotent "request-17") delay attempt
  let initial : ClockState := { outcomes := [.error "temporary", .error "temporary", .ok 7] }
  let some (result, clock) := task.runState 8 initial handle
    | throw (IO.userError "retry did not terminate within its request budget")
  assertEqual "retry returns the selected successful attempt" result (.ok 7)
  assertEqual "retry delays follow the application policy" clock.delays [10, 20]
  assertEqual "retry clock advances without sleeping" clock.milliseconds 30
  assertEqual "every write attempt receives the same idempotency key" clock.calls
    [(1, .idempotent "request-17"), (2, .idempotent "request-17"), (3, .idempotent "request-17")]
  let exhausted := retry { config with maxAttempts := 2 } .readOnly delay attempt
  let some (failure, stopped) := exhausted.runState 8 initial handle
    | throw (IO.userError "bounded retry did not stop")
  assertEqual "maximum attempts includes the first request" failure (.error (.exhausted 2 "temporary"))
  assertEqual "exhaustion has no trailing timer" stopped.delays [10]
  let some (rejected, immediate) := task.runState 8 { outcomes := [.error "denied"] } handle
    | throw (IO.userError "non-retryable failure did not stop")
  assertEqual "only selected failures retry" rejected (.error (.rejected 1 "denied"))
  assertEqual "non-retryable failure has no timer" immediate.delays []
  assertEqual "zero attempts runs no operation"
    ((retry { config with maxAttempts := 0 } .readOnly delay attempt).run 0 (fun op => (handle op initial).1))
    (some (.error .invalidAttempts))
  assertEqual "write retries require a nonempty idempotency key"
    ((retry config (.idempotent "") delay attempt).run 0 (fun op => (handle op initial).1))
    (some (.error .invalidIdempotencyKey))
  assertEqual "typed timer effect has no failure constructor"
    ((Timer.sleep 5).run 1 (fun _ => .ok ())) (some ())

end Web.PolicyTest

def main : IO Unit := do
  Web.PolicyTest.queueChecks
  Web.PolicyTest.debounceChecks
  Web.PolicyTest.resourceChecks
  Web.PolicyTest.retryChecks
