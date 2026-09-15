import Core.Transition
import Forms.Controls

namespace Web.Integration.SystemInputFixture

def effects : EffectSig := ⟨Empty, Empty.elim, Empty.elim⟩

structure Model where
  fields : List Forms.EditingState := [
    { snapshot := {} },
    { snapshot := {} },
    { snapshot := {} },
    { snapshot := { draft := .checked false, capabilities := ⟨.checked, false⟩ } },
    { snapshot := { draft := .options ["first"], capabilities := ⟨.options, false⟩ } }]
  submissions : Nat := 0

inductive Msg where
  | edit (index : Nat) (input : Forms.Input)
  | form (input : Forms.FormInput)

def names : List String := ["text", "notes", "decimal", "enabled", "choice"]

def edit (fields : List Forms.EditingState) (index : Nat) (input : Forms.Input) : List Forms.EditingState :=
  fields.mapIdx fun current state => if current == index then Forms.reduce {} state input else state

def update (state : Model) : Msg → Step effects Model Msg Empty
  | .edit index input => .stay { state with fields := edit state.fields index input }
  | .form input =>
    let controls := match input with
      | .submit submission => submission.controls
      | .reset controls | .hydrateAdopt controls => controls
    let fields := controls.foldl (fun fields control =>
      edit fields (names.idxOf control.identity) (.observe control.observation)) state.fields
    .stay { state with fields, submissions := state.submissions + match input with | .submit _ => 1 | _ => 0 }

def attr (name value : String) : Html.Attribute := .text ⟨none, name⟩ (some value)

def label (name title : String) : Html Msg :=
  .element ⟨.html, "label"⟩ [attr "for" name] [] [] [.text title]

def field (state : Model) (index : Nat) (name : String) : Html.ControlBinding Msg :=
  {identity := name, state := state.fields[index]?.getD {snapshot := {}}, handle := fun input => some (.edit index input)}

def view (state : Model) : Html Msg :=
  .element ⟨.html, "main"⟩ [] [] [] [
    .element ⟨.html, "h1"⟩ [] [] [] [.text "Native form controls"],
    Forms.form ⟨"controls", .intercept, (fun input => some (.form input)), false⟩ [attr "aria-label" "Example form"] [
      label "text" "Name", Forms.textInput (field state 0 "text") [attr "id" "text", attr "name" "text"],
      label "notes" "Notes", Forms.textArea (field state 1 "notes") [attr "id" "notes", attr "name" "notes"],
      label "decimal" "Amount", Forms.decimalInput (field state 2 "decimal") [attr "id" "decimal", attr "name" "decimal"],
      label "enabled" "Enabled", Forms.checkbox (field state 3 "enabled") [attr "id" "enabled", attr "name" "enabled"],
      label "choice" "Choice", Forms.select (field state 4 "choice") [("first", "First"), ("second", "Second")]
        [attr "id" "choice", attr "name" "choice"],
      .element ⟨.html, "button"⟩ [attr "id" "submit", attr "type" "submit"] [] [] [.text "Submit"],
      .element ⟨.html, "button"⟩ [attr "id" "reset", attr "type" "reset"] [] [] [.text "Reset"]],
    .element ⟨.html, "output"⟩ [attr "id" "submissions", attr "aria-live" "polite"] [] [] [.text (toString state.submissions)]]

def component : Component effects Unit Model Msg Empty (Html Msg) where
  init _ := {}
  receive _ _ state := .stay state
  update _ := update
  view _ := view

def appInit (_props : Unit) := component.initialState ()
def appView (state : ComponentState Unit Model) := component.view state.props state.state
def appActivate (state : ComponentState Unit Model) := component.activate state.props state.state
def appUpdate (state : ComponentState Unit Model) (message : Msg) := component.transition state (.message message)
def appReceive (state : ComponentState Unit Model) (_props : Unit) := component.transition state (.props ())

end Web.Integration.SystemInputFixture
