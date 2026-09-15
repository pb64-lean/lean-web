import WasmCompositionFixture.Program

namespace Web.WasmCompositionFixture

open Web.Runtime

private def ensure (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

private def checked [Repr Error] (value : Except Error α) : IO α :=
  match value with
  | .ok value => pure value
  | .error error => throw (IO.userError (reprStr error))

private def editorNode (runtime : TreeRuntime App.family effects) (key : String) : IO (TreeNode App.family) :=
  match runtime.tree.children.find? (fun child => child.reference.path.getLast?.map ChildKey.key == some key) with
  | some child => pure child
  | none => throw (IO.userError ("Missing editor " ++ key))

private def fieldNode (runtime : TreeRuntime App.family effects) (key : String) : IO (TreeNode App.family) := do
  match (← editorNode runtime key).children with
  | [field] => pure field
  | _ => throw (IO.userError "The imported editor must have one internal field")

private def fieldState (runtime : TreeRuntime App.family effects) (key : String) : IO Editor.Field := do
  match (← fieldNode runtime key).state? (App.Kind.editorKind .field) with
  | some state => pure state
  | none => throw (IO.userError "The imported field has the wrong state type")

private def editorState (runtime : TreeRuntime App.family effects) (key : String) : IO Editor.Model := do
  match (← editorNode runtime key).state? App.Kind.editor with
  | some state => pure state
  | none => throw (IO.userError "Missing composite state")

private def appState (runtime : TreeRuntime App.family effects) : IO Model := do
  match runtime.tree.state? App.Kind.app with
  | some state => pure state
  | none => throw (IO.userError "Missing application state")

private def settle (runtime : TreeRuntime App.family effects) (fuel : Nat := 20) :
    IO (TreeRuntime App.family effects) := do
  match fuel with
  | 0 => throw (IO.userError "The component output queue did not settle")
  | fuel + 1 =>
      let next := runtime.stepInactive program 64
      match next.progress with
      | .idle => pure next.runtime
      | .committed | .ignored => settle next.runtime fuel
      | .failed error => throw (IO.userError (reprStr error))

private def send (runtime : TreeRuntime App.family effects) (kind : App.Kind)
    (target : InstanceRef) (message : App.family.Msg kind) : IO (TreeRuntime App.family effects) :=
  settle (runtime.enqueue { kind, target, value := .message message })

private def edit (runtime : TreeRuntime App.family effects) (key value : String) :
    IO (TreeRuntime App.family effects) := do
  let field ← fieldNode runtime key
  send runtime (App.Kind.editorKind .field) field.reference
    (.edit (.observe { serial := 1, kind := .edit, snapshot := { draft := .text value } }))

private partial def findForm : Html (TreeMessage App.family) → Option (Html.FormBinding (TreeMessage App.family))
  | .form binding _ => some binding
  | .fragment children | .element _ _ _ _ children => children.findSome? findForm
  | .component _ content | .located _ content | .control _ content => findForm content
  | .keyed _ children => children.findSome? fun child => findForm child.2
  | _ => none

def run : IO Unit := do
  let initial ← checked serverRuntime
  let a ← fieldNode initial "a"
  let b ← fieldNode initial "b"
  ensure (a.reference != b.reference && initial.owners.isLive a.reference && initial.owners.isLive b.reference)
    "Imported instances must allocate independent internal owners"
  let edited ← edit initial "a" "saved A"
  let edited ← edit edited "b" "saved B"
  ensure (Editor.text (← fieldState edited "a").editing.snapshot == "saved A" &&
    Editor.text (← fieldState edited "b").editing.snapshot == "saved B")
    "Imported instances must preserve independent internal state"
  let state ← editorState edited "a"
  ensure (state.summary == "saved A" && state.changes == 1)
    "Internal outputs must reach the imported root"
  let state ← appState edited
  ensure (state.outputs == 2) "Imported root outputs must reach the application"
  let component := program.component (App.Kind.editorKind .field)
  let [.start _ task] := (component.activate "a" (← fieldState edited "a")).directives
    | throw (IO.userError "The imported field lost its activation task")
  ensure (match task.task with
    | .request (.inr (.sleep milliseconds)) _ => milliseconds == 50
    | _ => false) "Composite effect mapping must lift the original browser operation"
  let source ← checked (hydration.encode edited)
  let restored ← checked (hydration.initialize program 64 91 100 () (some source))
  ensure (Editor.text (← fieldState restored "a").editing.snapshot == "saved A" &&
    Editor.text (← fieldState restored "b").editing.snapshot == "saved B")
    "Lifted codecs must restore every nested instance"
  ensure ((← fieldNode restored "a").reference.session == 91 &&
    (← fieldState restored "a").ticks == 0)
    "Composite hydration must allocate fresh owners without starting activation"
  let some binding := findForm restored.tree.rendered | throw (IO.userError "Missing application form")
  let observation := fun (owner : InstanceRef) value => {
    identity := "draft", owner := some owner.formOwner,
    observation := { serial := 1, kind := .change, snapshot := { draft := .text value } }
  : Forms.ControlObservation }
  let payload := Forms.FormInput.submit { controls := [
    observation (← fieldNode restored "a").reference "form A",
    observation (← fieldNode restored "b").reference "form B"] }
  let some message := binding.handle payload | throw (IO.userError "Missing owned form message")
  let submitted ← settle (restored.enqueue message.input)
  ensure (Editor.text (← fieldState submitted "a").editing.snapshot == "form A" &&
    Editor.text (← fieldState submitted "b").editing.snapshot == "form B")
    "Application forms must adopt fields inside imported composites"
  let a ← editorNode submitted "a"
  let oldField ← fieldNode submitted "a"
  let sibling ← fieldNode submitted "b"
  let recovered ← send submitted .editor a.reference .fail
  let state ← editorState recovered "a"
  ensure (state.failure.isSome && (← editorNode recovered "a").children.isEmpty &&
    !recovered.owners.isLive oldField.reference && recovered.owners.isLive sibling.reference)
    "Imported recovery must remove failed descendants and preserve unrelated instances"
  let late ← send recovered (App.Kind.editorKind .field) oldField.reference .tick
  ensure ((← fieldState late "b").ticks == 0) "Removed imported descendants must ignore late events"
  let removedEditor ← editorNode edited "a"
  let removedField ← fieldNode edited "a"
  let removed ← send edited .app edited.tree.reference .remove
  ensure (!removed.owners.isLive removedEditor.reference && !removed.owners.isLive removedField.reference) "Removing an imported root must release its complete subtree"
  let remounted ← send removed .app removed.tree.reference .restore
  ensure ((← fieldNode remounted "a").reference != (← fieldNode edited "a").reference &&
    Editor.text (← fieldState remounted "a").editing.snapshot == "a-initial" &&
    Editor.text (← fieldState remounted "b").editing.snapshot == "saved B")
    "Remounting must initialize only the removed imported instance"

end Web.WasmCompositionFixture

def main : IO Unit := Web.WasmCompositionFixture.run
