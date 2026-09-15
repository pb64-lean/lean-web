import Forms.Controls
import Wasm.Browser
import Wasm.Hydration

namespace Web.Integration.WasmHydrationFixture

structure Snapshot where
  text : String
  number : Nat

def snapshotCodec : Codec Snapshot where
  encode value := .object [("text", .string value.text), ("number", .number (toString value.number))]
  decode value := do
    let fields ← Codec.objectFields ["text", "number"] value
    let text ← Codec.requiredField "text" Codec.string fields
    let numberCodec : Codec Nat := {
      encode := fun value => .number (toString value)
      decode := fun
        | .number text => match text.toNat? with
          | some value => .ok value
          | none => .error { kind := .invalidValue "Expected a natural number" }
        | _ => .error { kind := .invalidValue "Expected a number" }
    }
    return ⟨text, ← Codec.requiredField "number" numberCodec fields⟩

structure Model where
  editing : Forms.EditingState
  note : Forms.EditingState := { snapshot := { draft := .text "\nserver note" } }
  checked : Forms.EditingState := { snapshot := { draft := .checked true, capabilities := { draft := .checked, selection := false } } }
  choice : Forms.EditingState := { snapshot := { draft := .options ["two"], capabilities := { draft := .options, selection := false } } }
  empty : Forms.EditingState := { snapshot := { draft := .options [], capabilities := { draft := .options, selection := false } } }
  number : Nat := 0
  activated : String := "waiting"
  activations : Nat := 0
  clicks : Nat := 0
  submitted : String := ""

def initial (text : String) : Model := { editing := { snapshot := { draft := .text text } } }
def restore (_ : String) (snapshot : Snapshot) : Model := { initial snapshot.text with number := snapshot.number }
def textValue (state : Model) : String := match state.editing.snapshot.draft with | .text text => text | _ => ""

inductive Msg where
  | input (value : Forms.Input)
  | field (identity : String) (value : Forms.Input)
  | form (value : Forms.FormInput)
  | activated (value : String)
  | failed (message : String)
  | click

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)
def element (name id : String) (children : List (Html Msg)) : Html Msg :=
  .element ⟨.html, name⟩ [attr "id" id] [] [] children

def view (_ : String) (state : Model) : Html Msg :=
  element "section" "editor" [
    element "h1" "title" [.text "Hydrated editor"],
    Forms.form { identity := "editor-form", mode := .intercept, handle := some ∘ Msg.form }
      [attr "id" "editor-form"] [
      Forms.textInput { identity := "name", state := state.editing, handle := some ∘ Msg.input }
        [attr "id" "name", attr "aria-label" "Name", attr "type" "text"],
      Forms.textArea { identity := "note", state := state.note, handle := some ∘ Msg.field "note" }
        [attr "id" "note"] [.customText "defaultValue" "reset note"],
      Forms.checkbox { identity := "checked", state := state.checked, handle := some ∘ Msg.field "checked" }
        [attr "id" "checked"] [.customBoolean "defaultChecked" false],
      .control { identity := "choice", state := state.choice, handle := some ∘ Msg.field "choice" }
        (.element ⟨.html, "select"⟩ [attr "id" "choice"] [] [] [
          .element ⟨.html, "option"⟩ [.boolean ⟨none, "selected"⟩ true] [.value "one"] [] [.text "One"],
          .element ⟨.html, "option"⟩ [] [.value "two"] [] [.text "Two"]]),
      Forms.select { identity := "empty", state := state.empty, handle := some ∘ Msg.field "empty" }
        [("one", "One"), ("two", "Two")] [attr "id" "empty"],
      .element ⟨.html, "button"⟩ [attr "type" "submit", attr "id" "submit"] [] [] [.text "Submit"],
      .element ⟨.html, "button"⟩ [attr "type" "reset", attr "id" "reset"] [] [] [.text "Reset"]],
    .element ⟨.html, "button"⟩ [attr "type" "button", attr "id" "increment"] []
      [{ eventType := .click, handle := fun _ => some .click }] [.text "Increment"],
    element "output" "clicks" [.text (toString state.clicks)],
    element "output" "draft" [.text (textValue state)],
    element "output" "note-draft" [.text (match state.note.snapshot.draft with | .text value => value | _ => "")],
    element "output" "checked-draft" [.text (match state.checked.snapshot.draft with | .checked value => toString value | _ => "")],
    element "output" "choice-draft" [.text (match state.choice.snapshot.draft with | .options value => String.intercalate "," value | _ => "")],
    element "output" "empty-draft" [.text (match state.empty.snapshot.draft with | .options value => String.intercalate "," value | _ => "")],
    element "output" "serial" [.text (toString state.editing.lastObservation)],
    element "output" "number" [.text (toString state.number)],
    element "output" "activated" [.text state.activated],
    element "output" "activations" [.text (toString state.activations)],
    element "output" "submitted" [.text state.submitted]]

def fieldUpdate (state : Model) (identity : String) (input : Forms.Input) : Model :=
  match identity with
  | "name" => { state with editing := Forms.reduce {} state.editing input }
  | "note" => { state with note := Forms.reduce {} state.note input }
  | "checked" => { state with checked := Forms.reduce {} state.checked input }
  | "choice" => { state with choice := Forms.reduce {} state.choice input }
  | "empty" => { state with empty := Forms.reduce {} state.empty input }
  | _ => state

def update (state : Model) : Msg → Model
  | .input input => fieldUpdate state "name" input
  | .field identity input => fieldUpdate state identity input
  | .form input =>
    let controls := match input with
      | .reset controls | .hydrateAdopt controls => controls
      | .submit submission => submission.controls
    let next := controls.foldl (fun state control =>
      fieldUpdate state control.identity (.observe control.observation)) state
    match input with
    | .submit _ => { next with submitted := textValue next }
    | _ => next
  | .activated value => { state with activated := value, activations := state.activations + 1 }
  | .failed message => { state with activated := "failed: " ++ message }
  | .click => { state with clicks := state.clicks + 1 }

def component : Component Wasm.Browser.effects String Model Msg Unit (Html Msg) where
  init := initial
  receive _ _ state := .stay state
  update _ state message := .stay (update state message)
  view := view
  activate _ state := .single (.start ⟨"activation"⟩ {
    task := do
      match ← Wasm.Browser.monotonicNanos with
      | .ok _ => return .activated (textValue state)
      | .error error => return .failed error.message
  })

def identity : Render.Identity := {
  build := "wasm-hydration-fixture"
  runtimeAbi := 1
  schema := 1
  root := "app"
  template := "editor"
  viewFormat := 4
}

def hydration : Wasm.Hydration.Settings String Model Snapshot := {
  identity
  propsCodec := Codec.string
  snapshotCodec
  restore := fun props snapshot => .ok (restore props snapshot)
}

def serverSnapshot : Snapshot := ⟨"server snapshot", 900719925474099312345678901234567890⟩

end Web.Integration.WasmHydrationFixture
