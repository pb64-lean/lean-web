import Browser.Browser
import Forms.Controls

namespace Web.Integration.TreeBrowserFixture

open Runtime

inductive Kind where
  | app
  | editor
  deriving DecidableEq

def Kind.name : Kind → String
  | .app => "App"
  | .editor => "Editor"

structure Props where
  rootId : String
  limit : Nat

structure EditorProps where
  rootId : String
  key : String
  limit : Nat

structure AppState where
  rows : Forms.EditableList String := ⟨["a", "b"], none, []⟩
  saved : String := ""

inductive ValidationError where
  | tooLong (limit actual : Nat)
  | wrongDraft
  deriving DecidableEq, Repr

def validateDraft (limit : Nat) : Forms.Draft → Except ValidationError String
  | .text value => if value.length ≤ limit then .ok value else .error (.tooLong limit value.length)
  | _ => .error .wrongDraft

structure EditorState where
  draft : Forms.Field String ValidationError
  result : String := ""
  widget : String := ""
  receives : Nat := 0

inductive EditorOutput where
  | saved (value : String)
  | composition (active : Bool)

inductive AppMsg where
  | reverse
  | toggleA
  | child (key : String) (output : EditorOutput)

inductive EditorMsg where
  | edit (input : Forms.Input)
  | found (value : String)
  | failed (value : String)
  | form (input : Forms.FormInput)
  | widget (value : String)

inductive Operation where
  | search (key query : String)

abbrev effects : EffectSig := ⟨Operation, fun _ => String, fun _ => String⟩

def slotName : (kind : Kind) → (match kind with | .app => Unit | .editor => Empty) → String
  | .app, _ => "editors"
  | .editor, slot => nomatch slot

abbrev family : TreeFamily where
  Kind := Kind
  kindEq := inferInstance
  kindName := Kind.name
  kindName_injective := by
    intro left right equal
    cases left <;> cases right <;> simp_all [Kind.name]
  Props
    | .app => Props
    | .editor => EditorProps
  State
    | .app => AppState
    | .editor => EditorState
  Msg
    | .app => AppMsg
    | .editor => EditorMsg
  Output
    | .app => String
    | .editor => EditorOutput
  Slot kind := match kind with | .app => Unit | .editor => Empty
  slotName := slotName
  slotName_injective := by
    intro kind
    cases kind <;> intro left right _
    · exact Subsingleton.elim _ _
    · exact Empty.elim left
  childAllowed
    | .app, _, .editor => True
    | .app, _, .app => False
    | .editor, slot, _ => nomatch slot
  Key := fun _ _ => String
  keyName := fun _ _ key => key
  keyName_injective := fun _ _ _ _ equal => equal

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

def button (identity label : String) (message : Msg) : Html Msg :=
  .element ⟨.html, "button"⟩ [attr "id" identity, attr "type" "button"] []
    [{ eventType := .click, handle := fun _ => some message }] [.text label]

def app : Component effects Props AppState AppMsg String (TreeView family .app) where
  init _ := {}
  receive _ _ state := .stay state
  update _ state message := match message with
    | .reverse => .stay { state with rows := state.rows.request .fallback .defer state.rows.renderedOrder.reverse }
    | .toggleA =>
      let keys := state.rows.renderedOrder
      let keys := if keys.contains "a" then keys.filter (· != "a") else keys ++ ["a"]
      .stay { state with rows := state.rows.request .fallback .replace keys }
    | .child key (.composition active) =>
      .stay { state with rows := state.rows.setComposition key active }
    | .child key (.saved value) =>
      let saved := key ++ ":" ++ value
      ⟨{ state with saved }, .empty, [saved]⟩
  view props state := .element ⟨.html, "main"⟩ [] [] [] [
    .html (button (props.rootId ++ "-reverse") "Reverse" .reverse),
    .html (button (props.rootId ++ "-toggle") "Toggle A" .toggleA),
    .html (.element ⟨.html, "output"⟩ [attr "id" (props.rootId ++ "-limit")] [] [] [.text (toString props.limit)]),
    .element ⟨.html, "div"⟩ [attr "id" (props.rootId ++ "-rows")] [] []
      (state.rows.renderedOrder.map fun key => .child ⟨(), key, .editor, trivial,
        ⟨props.rootId, key, props.limit⟩, AppMsg.child key⟩),
    .html (.element ⟨.html, "output"⟩ [attr "id" (props.rootId ++ "-saved")] [] [] [.text state.saved])]

def editor : Component effects EditorProps EditorState EditorMsg EditorOutput (TreeView family .editor) where
  init props := { draft := Forms.Field.init (validateDraft props.limit) {} }
  receive _ props state := .stay { state with
    draft := state.draft.receive (validateDraft props.limit) {}, receives := state.receives + 1 }
  update props state message := match message with
    | .edit input =>
      let draft := state.draft.update (validateDraft props.limit) {} input
      let active := draft.editing.snapshot.composition != .inactive
      let oldActive := state.draft.editing.snapshot.composition != .inactive
      let outputs := if active != oldActive then [EditorOutput.composition active] else []
      if draft.editing.editRevision != state.draft.editing.editRevision then
        let value := match draft.editing.snapshot.draft with | .text value => value | _ => ""
        ⟨{ state with draft, result := "waiting" },
          .single (.start ⟨"search"⟩ (TaskStart.ofTask
            (Task.perform (effects := effects) (.search props.key value)) EditorMsg.found EditorMsg.failed)), outputs⟩
      else ⟨{ state with draft }, .empty, outputs⟩
    | .found result => .stay { state with result }
    | .failed error => .stay { state with result := "error:" ++ error }
    | .form input =>
      let controls := match input with
        | .reset controls | .hydrateAdopt controls => controls
        | .submit submission => submission.controls
      let draft := state.draft.adopt (validateDraft props.limit) {} "draft" controls
      let active := draft.editing.snapshot.composition != .inactive
      let outputs := if active != (state.draft.editing.snapshot.composition != .inactive) then
          [EditorOutput.composition active] else []
      match input with
      | .submit _ =>
        let (draft, value) := draft.submit (validateDraft props.limit)
        ⟨{ state with draft }, .empty, outputs ++ (value.map EditorOutput.saved).toList⟩
      | _ => ⟨{ state with draft }, .empty, outputs⟩
    | .widget value => .stay { state with widget := value }
  view props state :=
    let identity := fun name => props.rootId ++ "-" ++ name ++ "-" ++ props.key
    let error := match state.draft.validation with
      | .ok _ => ""
      | .error (.tooLong limit actual) => s!"Use at most {limit} characters; entered {actual}."
      | .error .wrongDraft => "Expected a text draft."
    .html (.element ⟨.html, "section"⟩ [attr "data-key" props.key] [] [] [
      Forms.form ⟨"editor", .intercept, (fun input => some (.form input)), false⟩ [attr "id" (identity "form")] [
        .element ⟨.html, "label"⟩ [attr "for" (identity "draft")] [] [] [.text ("Draft " ++ props.key)],
        Forms.textInput { identity := "draft", state := state.draft.editing, handle := fun input => some (.edit input) }
          [attr "id" (identity "draft"), attr "name" "draft", attr "aria-describedby" (identity "error"),
            attr "aria-invalid" (if error.isEmpty then "false" else "true")],
        .element ⟨.html, "p"⟩ [attr "id" (identity "error"), attr "aria-live" "polite"] [] [] [.text error],
        .element ⟨.html, "button"⟩ [attr "id" (identity "save"), attr "type" "submit", attr "name" "intent", attr "value" "save"] [] [] [.text "Save"],
        .element ⟨.html, "button"⟩ [attr "id" (identity "reset"), attr "type" "reset"] [] [] [.text "Reset"]],
      .element ⟨.html, "output"⟩ [attr "id" (identity "result")] [] [] [.text state.result],
      .element ⟨.html, "output"⟩ [attr "id" (identity "receives")] [] [] [.text (toString state.receives)],
      .element ⟨.html, "output"⟩ [attr "id" (identity "widget-value")] [] [] [.text state.widget],
      .foreign {
        identity := "widget", adapter := "widget", host := ⟨.html, "aside"⟩
        attributes := [attr "id" (identity "widget"), attr "data-key" props.key]}])

def program : TreeProgram family effects where
  component
    | .app => app
    | .editor => editor

def makeProps (rootId : String) (limit : Nat) : Props := ⟨rootId, limit⟩

def appTreeMount (session : Nat) (props : Props) := prepareTreeMount program 64 session .app props

def appTreeInput (state : TreePrepared family effects) (input : TreeInput family) :=
  prepareTreeInput program 64 state.owners state.tree input

def appTreeProps (state : TreePrepared family effects) (props : Props) :=
  appTreeInput state ⟨.app, state.tree.reference, .props props, none, .ok []⟩

def widgetMessage (reference : InstanceRef) (value : String) : TreeMessage family :=
  { kind := .editor, target := reference, value := .widget value }

def outputValues (output : Browser.ExternalOutput family) : Array String :=
  match output with
  | ⟨.app, value⟩ => #[value]
  | ⟨.editor, _⟩ => #[]

def operationKey : Operation → String
  | .search key _ => key

def operationQuery : Operation → String
  | .search _ query => query

end Web.Integration.TreeBrowserFixture
