import Runtime.Tree
import Runtime.TreeTheorems

namespace Web.Runtime.TreeTest

inductive Kind where
  | app
  | editor
  | counter
  deriving DecidableEq

def Kind.name : Kind → String
  | .app => "App"
  | .editor => "Editor"
  | .counter => "Counter"

structure AppState where
  keys : List String := ["a", "b"]
  saved : List (String × String) := []
  receives : Nat := 0
  counterAtA : Bool := false

structure EditorProps where
  title : String
  limit : Nat
  deriving DecidableEq

structure EditorState where
  draft : String
  receives : Nat := 0
  preview : Nat := 0

inductive AppMsg where
  | reverse
  | remove (key : String)
  | append (key : String)
  | duplicate
  | replaceA
  | saved (key value : String)

inductive EditorMsg where
  | edit (draft : String)
  | save
  | count (value : Nat)

inductive CounterMsg where
  | increment

def slotName : (kind : Kind) → (match kind with | .counter => Empty | _ => Unit) → String
  | .app, _ => "editors"
  | .editor, _ => "counter"
  | .counter, slot => nomatch slot

abbrev family : TreeFamily where
  Kind := Kind
  kindEq := inferInstance
  kindName := Kind.name
  kindName_injective := by
    intro left right equal
    cases left <;> cases right <;> simp_all [Kind.name]
  Props
    | .app => Nat
    | .editor => EditorProps
    | .counter => Nat
  State
    | .app => AppState
    | .editor => EditorState
    | .counter => Nat
  Msg
    | .app => AppMsg
    | .editor => EditorMsg
    | .counter => CounterMsg
  Output
    | .app => Empty
    | .editor => String
    | .counter => Nat
  Slot kind := match kind with | .counter => Empty | _ => Unit
  slotName := slotName
  slotName_injective := by
    intro kind
    cases kind <;> intro left right _
    · exact Subsingleton.elim _ _
    · exact Subsingleton.elim _ _
    · exact Empty.elim left
  childAllowed
    | .app, _, .editor | .app, _, .counter | .editor, _, .counter => True
    | .app, _, .app | .editor, _, .app | .editor, _, .editor => False
    | .counter, slot, _ => nomatch slot
  Key := fun _ _ => String
  keyName := fun _ _ key => key
  keyName_injective := fun _ _ _ _ equal => equal

def app : Component EffectSig.empty Nat AppState AppMsg Empty (TreeView family .app) where
  init := fun _ => {}
  receive := fun _ _ state => .stay { state with receives := state.receives + 1 }
  update := fun _ state message => .stay <| match message with
    | .reverse => { state with keys := state.keys.reverse }
    | .remove key => { state with keys := state.keys.filter (· != key) }
    | .append key => { state with keys := state.keys ++ [key] }
    | .duplicate => { state with keys := ["a", "a"] }
    | .replaceA => { state with counterAtA := true }
    | .saved key value => { state with saved := state.saved ++ [(key, value)] }
  view := fun limit state => .fragment (state.keys.map fun key =>
    if state.counterAtA && key == "a" then
      .child ⟨(), key, .counter, trivial, limit, fun value => .saved key s!"counter:{value}"⟩
    else .child ⟨(), key, .editor, trivial, ⟨key, limit⟩, AppMsg.saved key⟩)

def editor : Component EffectSig.empty EditorProps EditorState EditorMsg String
    (TreeView family .editor) where
  init := fun props => ⟨props.title, 0, 0⟩
  receive := fun _ _ state => .stay { state with receives := state.receives + 1 }
  update := fun _ state message => match message with
    | .edit draft => .stay { state with draft }
    | .save => ⟨state, .empty, [state.draft]⟩
    | .count value => ⟨{ state with preview := value }, .empty, [s!"{state.draft}:{value}"]⟩
  view := fun props state => .fragment [
    .html (.text state.draft),
    .child ⟨(), "main", .counter, trivial, props.limit, EditorMsg.count⟩
  ]

def counter : Component EffectSig.empty Nat Nat CounterMsg Nat (TreeView family .counter) where
  init := fun _ => 0
  receive := fun _ limit state => .stay (min limit state)
  update := fun limit state _ =>
    let count := min limit (state + 1)
    ⟨count, .empty, [count]⟩
  view := fun _ state => .html (.text (toString state))

def program : TreeProgram family EffectSig.empty where
  component
    | .app => app
    | .editor => editor
    | .counter => counter

private def unwrap [Repr ε] : Except ε α → IO α
  | .ok value => pure value
  | .error error => throw (IO.userError (reprStr error))

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def child (node : TreeNode family) (key : String) : IO (TreeNode family) :=
  match node.children.find? (fun candidate =>
      (candidate.reference.path.getLast?).map ChildKey.key == some key) with
  | some found => pure found
  | none => throw (IO.userError s!"missing child {key}")

private def state (kind : Kind) (node : TreeNode family) : IO (family.State kind) :=
  match node.state? kind with
  | some value => pure value
  | none => throw (IO.userError "unexpected component kind")

private def input (kind : Kind) (node : TreeNode family) (message : family.Msg kind) :
    TreeInput family :=
  ⟨kind, node.reference, .message message, none, .ok []⟩

private def committed (advance : TreeAdvance family EffectSig.empty) :
    IO (TreeRuntime family EffectSig.empty) :=
  match advance.progress with
  | .committed => pure advance.runtime
  | progress => throw (IO.userError s!"expected commit: {reprStr progress}")

private def send (runtime : TreeRuntime family EffectSig.empty) (message : TreeInput family) :
    IO (TreeRuntime family EffectSig.empty) :=
  committed ((runtime.enqueue message).step program 16)

def nestedTest : IO Unit := do
  let (runtime, _) ← unwrap (TreeRuntime.mount program 16 71 32 .app 10)
  let originalA ← child runtime.tree "a"
  let originalB ← child runtime.tree "b"
  let countA ← child originalA "main"
  let draft ← state .editor originalA
  ensure (draft.receives == 0) "A new child must initialize without receive"
  let runtime ← send runtime (input .editor originalA (.edit "draft preserved"))
  let changedA ← child runtime.tree "a"
  ensure ((← state .editor changedA).draft == "draft preserved") "Editor message must update local state"
  ensure ((← state .editor (← child runtime.tree "b")).receives == 0)
    "A child update must not deliver sibling props"
  ensure ((← state .app runtime.tree).receives == 0) "A child update must not deliver ancestor props"
  let advance := (runtime.enqueue (input .app runtime.tree .reverse)).step program 16
  let runtime ← committed advance
  let reorderedA ← child runtime.tree "a"
  let reorderedB ← child runtime.tree "b"
  ensure (reorderedA.reference == originalA.reference && reorderedB.reference == originalB.reference)
    "Reordering must preserve both child generations"
  ensure ((← child reorderedA "main").reference == countA.reference)
    "Reordering must preserve nested component generations"
  ensure ((← state .editor reorderedA).draft == "draft preserved") "Reordering must preserve private drafts"
  ensure ((← state .editor reorderedA).receives == 1) "Retained child receives props once"
  ensure (advance.phases.beforeDom.map (·.owner) ==
      [runtime.tree.reference, reorderedB.reference, (← child reorderedB "main").reference,
        reorderedA.reference, countA.reference])
    "Traversal must prepare parents before descendants in new view order"
  let runtime ← send runtime (input .counter countA .increment)
  ensure (runtime.queue.pending.length == 1) "Counter output must queue one editor message"
  ensure ((← state .app runtime.tree).saved.isEmpty) "Counter outputs must not synchronously update the root"
  let runtime ← committed (runtime.step program 16)
  ensure (runtime.queue.pending.length == 1) "Editor output must queue one root message"
  let runtime ← committed (runtime.step program 16)
  ensure ((← state .app runtime.tree).saved == [("a", "draft preserved:1")])
    "Typed output mappings must cross both child boundaries"
  ensure (runtime.tree.rendered.interpret.textContent == "b0draft preserved1")
    "Child updates must refresh cached ancestor rendering"
  let runtime ← send runtime ⟨.app, runtime.tree.reference, .props 0, none, .ok []⟩
  ensure ((← state .counter (← child (← child runtime.tree "a") "main")) == 0)
    "Root props changes must reach and clamp the nested counter"

def removalTest : IO Unit := do
  let (runtime, _) ← unwrap (TreeRuntime.mount program 16 81 32 .app 10)
  let editorA ← child runtime.tree "a"
  let counterA ← child editorA "main"
  let (owners, editorResource) ← unwrap (runtime.owners.acquire editorA.reference)
  let (owners, counterResource) ← unwrap (owners.acquire counterA.reference)
  let runtime := { runtime with owners }
  let queued := (runtime.enqueue (input .editor editorA .save)).enqueue
    (input .app runtime.tree (.remove "a"))
  let runtime ← committed (queued.step program 16)
  let advance := runtime.step program 16
  let runtime ← committed advance
  ensure (advance.phases.cleanup == [counterResource, editorResource])
    "Removing a component must dispose descendant resources before its own"
  ensure (!runtime.owners.isLive counterA.reference && !runtime.owners.isLive editorA.reference)
    "Removed scopes must become inactive before cleanup is interpreted"
  let runtime ← committed (runtime.step program 16)
  ensure ((← state .app runtime.tree).saved == [("a", "a")])
    "An already committed output must survive removal of its source child"
  let runtime ← send runtime (input .app runtime.tree (.append "a"))
  let replacement ← child runtime.tree "a"
  ensure (replacement.reference.generation > editorA.reference.generation)
    "A reintroduced key must initialize a fresh generation"
  ensure ((← state .editor replacement).draft == "a") "Remount must initialize private state"
  let stale := (runtime.enqueue (input .editor editorA (.edit "obsolete"))).step program 16
  match stale.progress with
  | .ignored => pure ()
  | _ => throw (IO.userError "Removed-generation input must be ignored")
  ensure ((← state .editor (← child stale.runtime.tree "a")).draft == "a")
    "Stale input must not change replacement state"

def failureTest : IO Unit := do
  let (runtime, _) ← unwrap (TreeRuntime.mount program 16 91 4 .app 10)
  let duplicate := input .app runtime.tree .duplicate
  match prepareTreeInput program 16 runtime.owners runtime.tree duplicate with
  | .error (.duplicateChild _ "editors" "a") => pure ()
  | _ => throw (IO.userError "Duplicate keys must fail during preparation")
  ensure (runtime.owners.scopes.length == 5) "Rejected preparation cannot alter committed ownership"
  let failed := (runtime.enqueue duplicate).step program 16
  ensure (failed.runtime.owners.scopes.isEmpty && failed.phases.afterDom.isEmpty)
    "Preparation failure must stop the root without executing its plans"
  let guarded := { runtime with queue := runtime.queue.enterDispatch }
  let blocked := (guarded.enqueue (input .app runtime.tree .reverse)).step program 16
  ensure (blocked.runtime.queue.pending.length == 1) "Dispatch guards must defer tree updates"
  let tiny := { runtime with queue := { capacity := 0 } }
  let overflow := (tiny.enqueue (input .app runtime.tree .reverse)).step program 16
  ensure overflow.runtime.owners.scopes.isEmpty "Queue overflow must dispose the affected root"

def typeReplacementTest : IO Unit := do
  let (runtime, _) ← unwrap (TreeRuntime.mount program 16 101 32 .app 10)
  let oldEditor ← child runtime.tree "a"
  let oldCounter ← child oldEditor "main"
  let advance := (runtime.enqueue (input .app runtime.tree .replaceA)).step program 16
  let runtime ← committed advance
  let replacement ← child runtime.tree "a"
  ensure (decide (replacement.kind = .counter)) "A slot must permit a declared alternative child kind"
  ensure (replacement.reference.generation > oldEditor.reference.generation)
    "Changing kind under the same slot/key must allocate a fresh generation"
  ensure ((replacement.reference.path.getLast?).map (fun part => (part.slot, part.key)) ==
      (oldEditor.reference.path.getLast?).map (fun part => (part.slot, part.key)))
    "The type-replacement fixture must retain its slot and key"
  ensure (!runtime.owners.isLive oldEditor.reference && !runtime.owners.isLive oldCounter.reference)
    "Type replacement must dispose the old component and its descendants"
  ensure ((← state .counter replacement) == 0) "Replacement state must use the new kind's initializer"
  let runtime ← send runtime (input .counter replacement .increment)
  let runtime ← committed (runtime.step program 16)
  ensure ((← state .app runtime.tree).saved == [("a", "counter:1")])
    "Replacement outputs must use the new kind's typed mapping"
  let mixed : TreeView family .app := .fragment [
    .child ⟨(), "a", .editor, trivial, ⟨"a", 10⟩, AppMsg.saved "a"⟩,
    .child ⟨(), "a", .counter, trivial, 10, fun value => .saved "a" (toString value)⟩
  ]
  let mixedProgram : TreeProgram family EffectSig.empty := {
    component := fun kind => match kind with
      | .app => { app with view := fun _ _ => mixed }
      | .editor => editor
      | .counter => counter }
  match prepareTreeMount mixedProgram 16 102 .app 10 with
  | .error (.duplicateChild _ "editors" "a") => pure ()
  | _ => throw (IO.userError "Different child kinds cannot coexist under the same slot/key")

def recoveryTest : IO Unit := do
  let guarded := (program.withView .editor fun props current =>
    if current.draft == "recovered" then .html (.text "Editor unavailable")
    else if current.draft == "broken" then .fragment [
      .child ⟨(), "duplicate", .counter, trivial, props.limit, EditorMsg.count⟩,
      .child ⟨(), "duplicate", .counter, trivial, props.limit, EditorMsg.count⟩]
    else editor.view props current).withErrorBoundary .editor fun _ current _ =>
      { state := { current with draft := "recovered" }, outputs := ["recovered"] }
  let (runtime, _) ← unwrap (TreeRuntime.mount guarded 16 111 32 .app 10)
  let first ← child runtime.tree "a"
  let second ← child runtime.tree "b"
  let nested ← child first "main"
  let (owners, resource) ← unwrap (runtime.owners.acquire nested.reference)
  let runtime := { runtime with owners }
  let advance := (runtime.enqueue (input .editor first (.edit "broken"))).step guarded 16
  let recovered ← committed advance
  ensure ((← state .editor (← child recovered.tree "a")).draft == "recovered")
    "A failed child view must use its closest typed fallback"
  ensure ((← child recovered.tree "b").reference == second.reference &&
      (← state .editor (← child recovered.tree "b")).receives == 0)
    "Recovery must preserve sibling identity and state"
  ensure (advance.phases.cleanup == [resource] && !recovered.owners.isLive nested.reference)
    "Recovery must release descendants removed by its fallback"
  let recovered ← committed (recovered.step guarded 16)
  ensure ((← state .app recovered.tree).saved == [("a", "recovered")])
    "Recovery outputs must use the normal typed parent mapping"
  let hostFailure := runtime.recover guarded 16 nested.reference (.host nested.reference "widget failed")
  let hostRecovered ← committed hostFailure
  ensure ((← state .editor (← child hostRecovered.tree "a")).draft == "recovered")
    "Host failures must propagate from an unhandled child to its nearest boundary"
  let stale := hostRecovered.recover guarded 16 nested.reference (.host nested.reference "late failure")
  ensure (match stale.progress with | .ignored => true | _ => false)
    "A late host failure from a disposed generation must be ignored"
  let formFailure := { input .editor first .save with before := .error "invalid child value" }
  let formRecovered ← committed ((runtime.enqueue formFailure).step guarded 16)
  ensure ((← state .editor (← child formRecovered.tree "a")).draft == "recovered")
    "Form contributor decoding errors must reach the owning boundary"
  let invalidPlan : Plan EffectSig.empty EditorMsg := ⟨[.cancel ⟨"same"⟩, .cancel ⟨"same"⟩]⟩
  let activationProgram : TreeProgram family EffectSig.empty := {
    guarded with component := fun kind => match kind with
      | .app => guarded.component .app
      | .counter => guarded.component .counter
      | .editor => { guarded.component .editor with activate := fun _ current =>
          if current.draft == "recovered" then .empty else invalidPlan }
  }
  let (inactive, _) ← unwrap (TreeRuntime.initialize activationProgram 16 112 32 .app 10)
  let (activated, _) ← unwrap (inactive.activate activationProgram 16)
  ensure ((← state .editor (← child activated.tree "a")).draft == "recovered" &&
      (← state .editor (← child activated.tree "b")).draft == "recovered")
    "Activation failures must recover before starting invalid effect plans"
  let brokenFallback := program.withErrorBoundary .editor fun _ current _ => .stay current
  match (runtime.recover brokenFallback 16 nested.reference (.host nested.reference "failed")).progress with
  | .committed => pure ()
  | _ => throw (IO.userError "A valid explicit fallback must commit even when it keeps its view")

def wideTreeTest : IO Unit := do
  let wide : TreeProgram family EffectSig.empty := {
    program with component := fun kind => match kind with
      | .app => { app with
          init := fun count => { keys := (List.range count).map toString }
          receive := fun _ count current => .stay { current with keys := current.keys.take count } }
      | .editor => editor
      | .counter => counter
  }
  let count := 1024
  let (runtime, initial) ← unwrap (TreeRuntime.mount wide 16 120 32 .app count)
  ensure (runtime.owners.scopes.length == count * 2 + 1 && initial.beforeDom.length == count * 2 + 1)
    "A wide tree must initialize every nested owner and activation exactly once"
  let first ← child runtime.tree "0"
  let last ← child runtime.tree (toString (count - 1))
  let edited ← committed ((runtime.enqueue (input .editor first (.edit "private draft"))).step wide 16)
  ensure ((← state .editor (← child edited.tree "1")).receives == 0)
    "A local update must leave unrelated sibling lifecycle state untouched"
  let reversed := (edited.enqueue (input .app edited.tree .reverse)).step wide 16
  let runtime ← committed reversed
  ensure (runtime.tree.children.head?.map TreeNode.reference == some last.reference &&
      runtime.tree.children.getLast?.map TreeNode.reference == some first.reference)
    "Indexed reconciliation must preserve generations and requested order"
  ensure ((← state .editor (← child runtime.tree "0")).draft == "private draft")
    "Indexed reconciliation must retain private state across a wide reorder"
  ensure (reversed.phases.beforeDom.length == count * 2 + 1)
    "A parent update must retain every required receive phase"
  let memoized := wide.memoizeProps .editor
  let cached := (runtime.enqueue (input .app runtime.tree .reverse)).step memoized 16
  ensure (cached.phases.beforeDom.map (·.owner) == [runtime.tree.reference])
    "Equal props may reuse every nested subtree during a wide reorder"
  let reduced ← committed ((runtime.enqueue ⟨.app, runtime.tree.reference, .props (count / 2), none, .ok []⟩).step wide 16)
  ensure (reduced.owners.scopes.length == count + 1 && !reduced.owners.isLive first.reference &&
      reduced.owners.isLive last.reference)
    "Removing many sibling subtrees must remove only their indexed descendants"
  let fresh ← committed ((reduced.enqueue (input .app reduced.tree (.append "0"))).step wide 16)
  let replacement ← child fresh.tree "0"
  ensure (replacement.reference.generation > first.reference.generation &&
      (← state .editor replacement).draft == "0")
    "An emptied child index must allow the same key with a fresh lifetime"
  let stale := (fresh.enqueue (input .editor first (.edit "stale"))).step wide 16
  ensure (match stale.progress with | .ignored => true | _ => false)
    "A stale reference must remain inactive after indexed remounting"

def wideFormTest : IO Unit := do
  let wide : TreeProgram family EffectSig.empty := {
    program with component := fun kind => match kind with
      | .app => { app with init := fun count => { keys := (List.range count).map toString } }
      | .editor => editor
      | .counter => counter
  }
  let (runtime, _) ← unwrap (TreeRuntime.mount wide 16 121 32 .app 1024)
  let deliveries : List (TreeDelivery family) := runtime.tree.children.map fun child =>
    ⟨.editor, child.reference, .edit ("draft " ++ (child.reference.path.getLast?.getD ⟨"", "", ""⟩).key)⟩
  let submit := { input .app runtime.tree .reverse with before := .ok deliveries }
  let result := (runtime.enqueue submit).step wide 16
  let runtime ← committed result
  ensure ((← state .editor (← child runtime.tree "0")).draft == "draft 0" &&
      (← state .editor (← child runtime.tree "1023")).draft == "draft 1023")
    "A wide form must apply every independent field observation before its own message"
  ensure ((← state .editor (← child runtime.tree "512")).receives == 1)
    "Form observations must not trigger unrelated component receive handlers"
  ensure (runtime.tree.rendered.interpret.textContent.startsWith "draft 10230draft 10220")
    "The committed form view must include all observed drafts in final parent order"
  ensure (result.phases.beforeDom.length == 1024 * 4 + 1)
    "Deferring ancestor presentation must preserve every field and final form lifecycle phase"

def memoizedPropsTest : IO Unit := do
  let indexed := program.withView .app fun limit current =>
    .fragment (current.keys.mapIdx fun index key =>
      .child ⟨(), key, .editor, trivial, ⟨key, limit⟩, AppMsg.saved (toString index)⟩)
  let memoized := (indexed.memoizeProps .editor).memoizeProps .counter
  let (runtime, _) ← unwrap (TreeRuntime.mount memoized 16 122 32 .app 10)
  let oldA ← child runtime.tree "a"
  let reversed := (runtime.enqueue (input .app runtime.tree .reverse)).step memoized 16
  let runtime ← committed reversed
  let currentA ← child runtime.tree "a"
  ensure (currentA.reference == oldA.reference &&
      (← state .editor currentA).receives == 0 &&
      reversed.phases.beforeDom.map (·.owner) == [runtime.tree.reference])
    "Memoized child props must preserve private state and skip descendant receive phases"
  ensure (runtime.tree.rendered.interpret.textContent == "b0a0")
    "Memoized views must follow their parent's new placement order"
  let edited := (runtime.enqueue (input .editor currentA (.edit "kept"))).step memoized 16
  let runtime ← committed edited
  ensure (edited.phases.beforeDom.map (·.owner) == [currentA.reference] &&
      runtime.tree.rendered.interpret.textContent == "b0kept0")
    "Local messages must update a memoized child and its enclosing rendered view"
  let runtime ← committed ((runtime.enqueue (input .editor currentA .save)).step memoized 16)
  let runtime ← committed (runtime.step memoized 16)
  ensure ((← state .app runtime.tree).saved == [("1", "kept")])
    "Reusing a child must refresh the parent's output mapping"
  let runtime ← committed ((runtime.enqueue ⟨.app, runtime.tree.reference, .props 0, none, .ok []⟩).step memoized 16)
  ensure ((← state .editor (← child runtime.tree "a")).receives == 1)
    "Changed props must resume ordinary receive and view phases"

end Web.Runtime.TreeTest

def main : IO Unit := do
  Web.Runtime.TreeTest.nestedTest
  Web.Runtime.TreeTest.removalTest
  Web.Runtime.TreeTest.failureTest
  Web.Runtime.TreeTest.typeReplacementTest
  Web.Runtime.TreeTest.recoveryTest
  Web.Runtime.TreeTest.wideTreeTest
  Web.Runtime.TreeTest.wideFormTest
  Web.Runtime.TreeTest.memoizedPropsTest
