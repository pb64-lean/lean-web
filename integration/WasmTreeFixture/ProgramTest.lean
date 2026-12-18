import WasmTreeFixture.Program

namespace Web.WasmTreeFixture

open Web.Runtime
open Editors

private def checked [Repr Error] (result : Except Error α) : IO α :=
  match result with
  | .ok value => pure value
  | .error error => throw (IO.userError (reprStr error))

private def ensure (value : Bool) (message : String) : IO Unit :=
  unless value do throw (IO.userError message)

private def failed : Except α β → Bool
  | .error _ => true
  | .ok _ => false

private partial def findForm {Message : Type} : Html Message → Option (Html.FormBinding Message)
  | .form binding _ => some binding
  | .fragment children | .element _ _ _ _ children => children.findSome? findForm
  | .component _ content | .located _ content | .control _ content => findForm content
  | .conditional _ condition left right => findForm (if condition then left else right)
  | .keyed _ children => children.findSome? fun child => findForm child.2
  | _ => none

private def child (runtime : TreeRuntime family Wasm.Browser.effects) (key : String) : IO (TreeNode family) :=
  match runtime.tree.children.find? (fun node => node.reference.path.getLast?.map ChildKey.key == some key) with
  | some node => pure node
  | none => throw (IO.userError "Missing editor")

private def draft (node : TreeNode family) : String :=
  match node.state? Kind.editor with
  | some editor => match editor.editing.snapshot.draft with
    | .text value => value
    | _ => ""
  | none => ""

private def advance (runtime : TreeRuntime family Wasm.Browser.effects) (input : TreeInput family) :
    IO (TreeRuntime family Wasm.Browser.effects) := do
  let next := (runtime.enqueue input).step program 64
  match next.progress with
  | .committed => pure next.runtime
  | _ => throw (IO.userError (reprStr next.progress))

def main : IO Unit := do
  let (runtime, _) ← checked (TreeRuntime.initialize program 64 17 100 Kind.app ())
  let a ← child runtime "a"
  let b ← child runtime "b"
  let some binding := findForm runtime.tree.rendered | throw (IO.userError "Missing form")
  let observation := fun (owner : InstanceRef) value => {
    identity := "value"
    owner := some owner.formOwner
    observation := { serial := 1, kind := .change, snapshot := { draft := .text value } }
  : Forms.ControlObservation }
  let payload := Forms.FormInput.submit { controls := [observation a.reference "A", observation b.reference "B"] }
  let some message := binding.handle payload | throw (IO.userError "Missing form message")
  let updated ← advance runtime message.input
  ensure (draft (← child updated "a") == "A" && draft (← child updated "b") == "B")
    "One form transition must update both independently owned controls"
  let state ← checked (Wasm.Tree.rootState (family := family) Kind.app updated.tree)
  ensure (state.state.submitted == "A|B") "The parent submission must use both browser values"
  let removed ← advance runtime {
    kind := Kind.app, target := runtime.tree.reference, value := .message .remove
  }
  let stale ← advance removed message.input
  ensure (draft (← child stale "b") == "b") "A stale form batch must leave every child unchanged"
  let state ← checked (Wasm.Tree.rootState (family := family) Kind.app stale.tree)
  ensure state.state.submitted.isEmpty "A stale form batch must not dispatch the parent submission"
  let unknown := Forms.FormInput.submit { controls := [observation ⟨99, 99, []⟩ "injected"] }
  let some invalid := binding.handle unknown | throw (IO.userError "Missing invalid form message")
  ensure (match prepareTreeInput program 64 runtime.owners runtime.tree invalid.input with
    | .error (.invalidForm _ _) => true
    | _ => false) "Unknown contributors must be rejected"
  let large := String.ofList (List.replicate 270000 'x')
  let settings : Wasm.TreeHydration.Settings family .app := { hydration with
    limits.maxStringBytes := 300000
    propsCodec := Codec.transform Codec.string (fun _ => large) (fun _ => .ok ()) }
  let item ← checked (settings.body updated)
  let page : Render.Document := { title := "Tree", body := [item] }
  ensure ((← checked page.render).contains large) "Tree hydration lost its configured string limit"
  ensure (failed ({ settings with limits.maxStringBytes := 269999 }.body updated))
    "Tree hydration accepted an oversized string"
  let source ← checked (hydration.encode updated)
  let restored ← checked (hydration.initialize program 64 71 100 () (some source))
  ensure (draft (← child restored "a") == "A" && draft (← child restored "b") == "B")
    "Hydration must restore each independently owned child state"
  let state ← checked (Wasm.Tree.rootState (family := family) Kind.app restored.tree)
  ensure (state.state.submitted == "A|B") "Hydration must restore the parent state"
  ensure (restored.tree.reference.session == 71 && restored.queue.pending.isEmpty)
    "Hydration must create fresh owners without running activation"
  let restoredA ← child restored "a"
  let restoredEditor : Option Editor := TreeNode.state? (family := family) Kind.editor restoredA
  ensure (match restoredEditor with
    | some state => state.activated == "waiting" && state.ticks == 0
    | _ => false) "Hydration must not start child effects"
  let some restoredForm := findForm restored.tree.rendered | throw (IO.userError "Missing restored form")
  let early := Forms.FormInput.hydrateAdopt [
    observation (← child restored "a").reference "early A",
    observation (← child restored "b").reference "early B"]
  let some message := restoredForm.handle early | throw (IO.userError "Missing hydration adoption message")
  let adopted := (restored.enqueue message.input).stepInactive program 64
  ensure (draft (← child adopted.runtime "a") == "early A" && draft (← child adopted.runtime "b") == "early B")
    "Hydration adoption must update both children before activation"
  ensure (match adopted.progress with | .committed => true | _ => false)
    "A restored tree must accept owned form adoption"
  let corrupt ← checked (Codec.parse source)
  let .object fields := corrupt | throw (IO.userError "Expected hydration envelope")
  let changed ← checked (Codec.serialize (.object (fields.map fun (name, value) =>
    (name, if name == "paths" then .array [] else value))))
  ensure (failed (hydration.initialize program 64 71 100 () (some changed)))
    "Hydration must reject mismatched server paths"
  let .object snapshot := hydration.snapshot updated.tree | throw (IO.userError "Expected tree snapshot")
  let missing := Codec.Value.object (snapshot.map fun (name, value) =>
    (name, if name == "children" then .array [] else value))
  ensure (failed (hydration.restore program 64 71 100 () missing))
    "Hydration must reject missing child snapshots"
  let wrongKind := Codec.Value.object (snapshot.map fun (name, value) =>
    (name, if name == "kind" then .string "other" else value))
  ensure (failed (hydration.restore program 64 71 100 () wrongKind))
    "Hydration must reject the wrong root kind"

end Web.WasmTreeFixture

def main : IO Unit := Web.WasmTreeFixture.main
