import Syntax.Syntax

open scoped Web.Syntax

namespace Web.Integration.SyntaxFixture

structure State where
  count : Nat := 0
  draft : String := ""

inductive Msg where
  | increment
  | edit (value : String)

def helper (value : String) : Html Msg := html! output [id := "draft"] { {Html.text value} }

def view (limit : Nat) (state : State) : Html Msg := html! section [id := "syntax"] {
  h1 [] { "Typed syntax" },
  button [id := "increment", disabled := (state.count ≥ limit),
    on click with ({ preventDefault := true } : Html.EventPolicy) := fun _ => some .increment] { "Increment" },
  input [id := "edit", prop value := state.draft,
    on input := fun payload => some (.edit payload.value)] {},
  output [id := "count", attr "aria-live" := "polite"] { {Html.text (toString state.count)} },
  {helper state.draft},
  custom (⟨.svg, "svg"⟩) [attr "viewBox" := "0 0 20 20"] {
    custom (⟨.svg, "circle"⟩) [attr "r" := "5"] {}
  },
  custom (⟨.html, "syntax-widget"⟩) [id := "widget", property (.customInteger "count" state.count),
    event ({ eventType := .custom "ready", handle := fun _ => some .increment })] {}
}

component! Counter where
  effects := EffectSig.empty
  props := Nat
  state := State
  messages := Msg
  outputs := Nat
  init := fun _ => {}
  receive := fun _ limit state => Step.stay { state with count := min state.count limit }
  update := fun limit state message => match message with
    | .increment =>
      let count := min limit (state.count + 1)
      { state := { state with count }, outputs := [count] }
    | .edit value => Step.stay { state with draft := value }
  view := view

def appInit (limit : Nat) := Counter.component.initialState limit
def appView (state : ComponentState Nat State) := Counter.view state.props state.state
def appActivate (state : ComponentState Nat State) := Counter.activate state.props state.state
def appUpdate (state : ComponentState Nat State) (message : Msg) := Counter.component.transition state (.message message)
def appReceive (state : ComponentState Nat State) (limit : Nat) := Counter.component.transition state (.props limit)
def increment : Msg := .increment
def edit (value : String) : Msg := .edit value
def stateCount (state : ComponentState Nat State) := state.state.count
def stateDraft (state : ComponentState Nat State) := state.state.draft
def actionName := (Counter.action "save").value

def resultValues : List String :=
  let initial := appInit 5
  let changed := appUpdate initial .increment
  let edited := appUpdate changed.state (.edit "a🦀é")
  let received := appReceive edited.state 0
  [toString initial.state.count, toString changed.state.state.count,
   toString (changed.outputs.headD 0), edited.state.state.draft,
   toString received.state.state.count, (appView edited.state).interpret.textContent, actionName]

end Web.Integration.SyntaxFixture
