import Render.Page
import Forms.Controls

namespace Web.Integration.HydrationFixture

structure Model where
  baseline : String
  editing : Forms.EditingState
  clicks : Nat := 0
  adoptions : Nat := 0
  activations : Nat := 0

inductive Msg where
  | edit (input : Forms.Input)
  | form (input : Forms.FormInput)
  | click
  | activated

inductive Operation where
  | activate (root : String)

abbrev effects : EffectSig := ⟨Operation, fun _ => Unit, fun _ => Unit⟩

def initialText : String := "\nserver <&> 🦊"
def initial (value : String := initialText) : Model := { baseline := value, editing := { snapshot := { draft := .text value } } }
def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)
def element (name : String) (attrs : List Html.Attribute) (children : List (Html Msg)) : Html Msg :=
  .element ⟨.html, name⟩ attrs [] [] children

def updateForm (state : Model) (input : Forms.FormInput) : Model :=
  let controls := match input with | .reset controls | .hydrateAdopt controls => controls | .submit value => value.controls
  let editing := controls.foldl (fun current control => Forms.reduce {} current (.observe control.observation)) state.editing
  { state with editing, adoptions := state.adoptions + (match input with | .hydrateAdopt _ => 1 | _ => 0) }

def view (rootId : String) (state : Model) : Html Msg :=
  .located ⟨"HydrationFixture/Program.lean", 28, 1⟩ <| element "section" [] [
    element "p" [attr "data-summary" ""] [.text s!"{state.clicks}:{state.adoptions}:{state.activations}"],
    .element ⟨.html, "button"⟩ [attr "type" "button", attr "data-click" ""] []
      [{ eventType := .click, handle := fun _ => some .click }] [.text "Increment"],
    Forms.form { identity := "editor", mode := .intercept, handle := some ∘ .form } [] [
      .control { identity := "draft", state := state.editing, handle := some ∘ .edit }
        (element "textarea" [attr "id" (rootId ++ "-draft")] [.text state.baseline]),
      element "button" [attr "type" "reset"] [.text "Reset"]],
    element "pre" [attr "data-pre" ""] [.text "\nfirst\rsecond"],
    element "table" [] [element "tbody" [] [element "tr" [] [element "td" [] [.text "table"]]]],
    .element ⟨.svg, "svg"⟩ [attr "viewBox" "0 0 10 10"] [] [] [
      .element ⟨.svg, "foreignObject"⟩ [] [] [] [element "span" [] [.text "namespaces"]]],
    .keyed "rows--🦊" [("a", element "span" [] [.text "a", .text ""]), ("b", element "span" [] [.text "b"])],
    .conditional "visible" true (element "i" [] [.text "conditional"]) (.fragment []),
    .foreign {identity := "widget", adapter := "widget", host := ⟨.html, "aside"⟩, attributes := [attr "data-widget" ""]}]

def component : Component effects String Model Msg Empty (Html Msg) where
  init _ := initial
  activate rootId _ := .single (.start ⟨"activate"⟩ (TaskStart.ofTask
    (Task.perform (effects := effects) (.activate rootId)) (fun _ => .activated) (fun _ => .activated)))
  receive _ _ state := .stay state
  update _ state message := .stay <| match message with
    | .edit input => { state with editing := Forms.reduce {} state.editing input }
    | .form input => updateForm state input
    | .click => { state with clicks := state.clicks + 1 }
    | .activated => { state with activations := state.activations + 1 }
  view := view

def identity (rootId : String) : Render.Identity := ⟨"fixture-build", 1, 1, 1, rootId, "editor-v1", 4⟩
def appInit (props : String) := component.initialState props
def appRestore (props snapshot : String) : Except String (ComponentState String Model) :=
  if snapshot == "invalid" then .error "invalid snapshot" else .ok ⟨props, initial snapshot⟩
def appView (state : ComponentState String Model) := component.view state.props state.state
def appActivate (state : ComponentState String Model) := component.activate state.props state.state
def appUpdate (state : ComponentState String Model) (message : Msg) := component.transition state (.message message)
def appReceive (state : ComponentState String Model) (props : String) := component.transition state (.props props)
def decodeEnvelope (text rootId : String) := Render.Envelope.decode (identity rootId) Codec.string Codec.string text
def operationRoot : Operation → String | .activate rootId => rootId
def draftText (state : ComponentState String Model) : String :=
  match state.state.editing.snapshot.draft with | .text text => text | _ => ""
def composition (state : ComponentState String Model) : String :=
  match state.state.editing.snapshot.composition with | .inactive => "inactive" | .active => "active" | .uncertain => "uncertain"

def renderParts (rootId : String) (restore : Bool) : Except String (String × String) := do
  let state := if restore then initial "restored snapshot" else initial
  let html := view rootId state
  let envelope : Render.Envelope String String := ⟨identity rootId,
    if restore then .restore rootId "restored snapshot" else .initialize rootId, Render.paths html, none⟩
  let rendered ← (Render.root (identity rootId) html).mapError (fun error => error.code)
  let data ← (envelope.encode Codec.string Codec.string).mapError (fun _ => "envelope")
  return (rendered, data)

def renderValues (rootId : String) (restore : Bool) : Array String :=
  match renderParts rootId restore with | .ok (html, data) => #[html, data] | .error error => #[error]

end Web.Integration.HydrationFixture
