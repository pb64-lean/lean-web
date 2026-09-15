import Runtime.Runtime

open Web Web.Runtime

private def expect (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def unwrap [Repr ε] (result : Except ε α) : IO α :=
  match result with
  | .ok value => pure value
  | .error error => throw (IO.userError (reprStr error))

private def rejected (result : Except ε α) : Bool :=
  match result with
  | .error _ => true
  | .ok _ => false

private def counter : Component EffectSig.empty Nat Nat Nat Nat (Html Nat) where
  init := fun _ => 0
  receive := fun _ limit value => .stay (min value limit)
  update := fun limit value amount =>
    let next := min (value + amount) limit
    { state := next, outputs := [next] }
  view := fun _ value => .text (toString value)

private def preparationTest : IO Unit := do
  let owners := Ownership.init 31
  let root := Ownership.root 31
  let mounted ← unwrap (prepareMount counter owners root 10)
  expect (mounted.owner.current.state == 0 && mounted.plan.keys.isEmpty)
    "Mount must derive state and validate activation without executing work"
  let updated ← unwrap (prepareInput counter owners mounted.owner (.message 8))
  expect (updated.view.interpret.textContent == "8" && updated.outputs == [8])
    "Preparation must use the proposed state for both view and outputs"
  let received ← unwrap (prepareInput counter owners updated.owner (.props 3))
  expect (received.owner.current.props == 3 && received.owner.current.state == 3)
    "Props handling must finish before the proposed view is evaluated"
  let invalidPlan := { counter with
    update := fun _ value _ =>
      { state := value + 1, plan := ⟨[.cancel ⟨"same"⟩, .cancel ⟨"same"⟩]⟩ } }
  expect (rejected (prepareInput invalidPlan owners updated.owner (.message 1)))
    "A conflicting operation plan must fail during pure preparation"
  let invalidView := { counter with
    view := fun _ _ =>
      .keyed "rows" [("duplicate", .text "one"), ("duplicate", .text "two")] }
  expect (rejected (prepareInput invalidView owners updated.owner (.message 1)))
    "Dynamic duplicate keys must fail before a transition can be committed"
  let (disposed, _) := owners.dispose root
  expect (rejected (prepareInput counter disposed updated.owner (.message 1)))
    "Disposed component instances cannot prepare more transitions"

private def lifetimeTest : IO Unit := do
  let root := Ownership.root 17
  let owners := Ownership.init 17
  let (owners, rootResource) ← unwrap (owners.acquire root)
  let childKey : ChildKey := ⟨"editors", "Editor", "document-4"⟩
  let (owners, child) ← unwrap (owners.mount root childKey)
  expect (rejected (owners.mount root { childKey with componentType := "Other" }))
    "A slot/key collision must fail even when component types differ"
  let (owners, first) ← unwrap (owners.acquire child)
  let (owners, second) ← unwrap (owners.acquire child)
  let (owners, grandchild) ← unwrap (owners.mount child ⟨"tools", "Toolbar", "main"⟩)
  let (owners, nested) ← unwrap (owners.acquire grandchild)
  let (disposed, cleanup) := owners.dispose child
  expect (cleanup == [nested, second, first]) "Cleanup must be child-first and reverse acquisition"
  expect (disposed.isLive root && !disposed.isLive child && !disposed.isLive grandchild)
    "Disposing a child must retain its parent and remove descendants"
  expect ((disposed.dispose child).2.isEmpty) "Repeated disposal must not repeat cleanup"
  expect (rejected (disposed.acquire child)) "Disposed owners cannot acquire resources"
  let (remounted, replacement) ← unwrap (disposed.mount root childKey)
  expect (replacement.path == child.path && replacement.generation > child.generation)
    "Reusing a key must create a fresh generation"
  expect (!remounted.isLive child && remounted.isLive replacement)
    "A stale reference cannot reach its replacement"
  expect ((remounted.dispose child).1 == remounted) "A stale disposal must leave the replacement live"
  let (released, present) := remounted.release rootResource
  expect present "Acquired resources must be releasable"
  expect (!(released.release rootResource).2) "Resource release must be idempotent"

private def indexedOwnershipTest : IO Unit := do
  let root := Ownership.root 41
  let (owners, references) ← do
    let mut owners := Ownership.init 41
    let mut references := #[]
    for index in List.range 2048 do
      let (next, reference) ← unwrap (owners.mount root ⟨"rows", "Row", toString index⟩)
      owners := next
      references := references.push reference
    pure (owners, references)
  let first := references[0]?.getD root
  let last := references[2047]?.getD root
  expect (owners.parent? first == some root && owners.parent? last == some root)
    "Indexed parents must retain the exact live reference"
  expect (!owners.isLive { last with path := first.path } && !owners.isLive { last with session := 42 })
    "A generation match must not admit a forged path or another session"
  let (owners, firstChild) ← unwrap (owners.mount first ⟨"tools", "Tool", "nested"⟩)
  let (owners, lastChild) ← unwrap (owners.mount last ⟨"tools", "Tool", "nested"⟩)
  let (owners, firstResource) ← unwrap (owners.acquire first)
  let (owners, firstChildResource) ← unwrap (owners.acquire firstChild)
  let (owners, lastResource) ← unwrap (owners.acquire last)
  let (owners, lastChildResource) ← unwrap (owners.acquire lastChild)
  let (owners, cleanup) := owners.dispose root
  expect (cleanup == [lastChildResource, firstChildResource, lastResource, firstResource])
    "Indexed cleanup must preserve reverse generation and per-owner acquisition order"
  expect owners.scopes.isEmpty "Disposing a wide root must remove every indexed descendant"

private def completionTest : IO Unit := do
  let owners := Ownership.init 4
  let root := Ownership.root 4
  let (owners, child) ← unwrap (owners.mount root ⟨"panels", "Search", "one"⟩)
  let operation : OperationId := ⟨child, ⟨"search"⟩⟩
  let (operations, old, _) := ({} : Operations).start operation
  let (operations, active, cancelled) := operations.start operation
  expect (cancelled == [old] && active.revision > old.revision)
    "Replacement must invalidate its predecessor before host cancellation"
  let stale : Delivery String := ⟨child, "obsolete", some old⟩
  let result : Delivery String := ⟨child, "active", some active⟩
  expect (!(stale.accept owners operations).2) "Out-of-order old results must be ignored"
  let (completed, accepted) := result.accept owners operations
  expect (accepted && !(result.accept owners completed).2) "Terminal results must be accepted once"
  let wrongOwner : Delivery String := ⟨root, "misrouted", some active⟩
  expect (!(wrongOwner.accept owners operations).2) "Completion owner and message target must match"
  let (cancelledState, _) := operations.cancel operation
  expect (!(result.accept owners cancelledState).2) "Cancellation excludes an already queued completion"
  let (disposed, _) := owners.dispose child
  expect (!(result.accept disposed operations).2) "Disposed owners reject results without transport abort"
  let (retained, removed) := operations.retainLive disposed
  expect (retained.active.isEmpty && removed == [active]) "Scope disposal releases its operations"
  let parentOutput : Delivery String := ⟨root, "committed-output", none⟩
  expect (parentOutput.accept disposed operations).2
    "Committed parent output survives source-child removal"
  expect (!(result.accept (Ownership.init 5) operations).2) "Sessions isolate otherwise matching IDs"

private def queueTest : IO Unit := do
  let queue : DispatchQueue String := { capacity := 8 }
  let queue := queue.enterDispatch.enqueue "trigger"
  let queue := queue.enterDispatch.enqueue "nested"
  expect queue.beginNext.2.isNone "Native callbacks cannot reenter a guarded reducer"
  let queue := queue.leaveDispatch.enqueue "outcome"
  expect queue.beginNext.2.isNone "An inner callback cannot release the outer dispatch guard"
  let queue := queue.leaveDispatch
  let (processing, first) := queue.beginNext
  expect (first.map (·.value) == some "trigger") "The initiating message reserves the first position"
  expect processing.beginNext.2.isNone "An active transition cannot reenter"
  let queued := processing.enqueue "completion"
  let queued := queued.finish
  expect (queued.pending.map (·.value) == ["nested", "outcome", "completion"])
    "Reentrant notifications and immediate completions preserve arrival order"
  let yielded := queued.resume 1 (fun state _ => state)
  expect (yielded.pending.map (·.value) == ["outcome", "completion"])
    "A bounded scheduler yields only between whole inputs"
  expect (yielded.pending.map (·.sequence) == [2, 3]) "Yielding must not renumber queued inputs"
  let limited : DispatchQueue Nat := { capacity := 1 }
  let full := (limited.enqueue 1).enqueue 2
  expect (full.failure == some (.overflow 1) && full.pending.map (·.value) == [1])
    "Overflow must fail explicitly without silently evicting a queued message"
  expect full.beginNext.2.isNone "A failed root cannot start another transition"

def main : IO Unit := do
  preparationTest
  lifetimeTest
  indexedOwnershipTest
  completionTest
  queueTest
